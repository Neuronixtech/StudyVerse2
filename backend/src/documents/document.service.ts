import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Request } from "express";
import type { Transaction } from "../identity/security.js";
import { InstitutionAccess } from "../institutions/institution-access.service.js";
import { languageProblems, revisionsOf, unprintableSecrets } from "../papers/paper-language.js";
import { setsOf } from "../papers/paper-sets.js";
import type { StoredSnapshot } from "../papers/paper-snapshot.js";
import { MEDIA_STORAGE, type MediaStorage } from "../questions/question-media.js";
import { audit } from "../questions/question.support.js";
import type { DocumentChoice } from "./document.dto.js";
import { KIND_NAME, KINDS } from "./document-html.js";
import { intactBytes } from "./document-pictures.js";
import { PROBLEMS } from "./document-problems.js";
import { Renderer } from "./renderer.js";

/** Documents one institution can have waiting: two papers with every document of four sets. */
export const MAX_WAITING = 24;

type Access = Awaited<ReturnType<InstitutionAccess["entitled"]>>;
const same = (a: { kind: string; set: string }) => (b: { kind: string; setLabel: string }) =>
  a.kind === b.kind && a.set === b.setLabel;
const waiting = { in: ["QUEUED", "RUNNING"] };

/** The PDF documents of an institution's own finalized papers. */
@Injectable()
export class Documents {
  private readonly logger = new Logger(Documents.name);
  constructor(
    @Inject(InstitutionAccess) private readonly access: InstitutionAccess,
    @Inject(Renderer) private readonly renderer: Renderer,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage | null,
  ) {}

  private get available() {
    return this.renderer.configured && this.storage !== null;
  }

  /** The institution's own paper in a licensed category, once it is finalized. */
  private async paper(tx: Transaction, access: Access, id: string) {
    const paper = await tx.examPaper.findFirst({
      where: {
        id,
        institutionId: access.institution.id,
        categoryId: { in: access.categories.map((c) => c.id) },
      },
      select: {
        status: true,
        title: true,
        presented: true,
        snapshot: { select: { content: true } },
        documents: true,
      },
    });
    if (!paper) throw new NotFoundException("Paper was not found.");
    if (paper.status === "DRAFT" || !paper.snapshot)
      throw new ConflictException({
        code: "not_finalized",
        message: "Finalize this paper first. Documents are made of finalized papers only.",
      });
    // Written by the finalization of the paper and immutable since.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const frozen = paper.snapshot.content as StoredSnapshot;
    const sets = setsOf(frozen).map((s) => s.label);
    const ready = paper.documents.filter((d) => d.status === "READY").length;
    // Papers finalized before this was checked. All their documents are refused alike:
    // never a question paper whose solutions cannot be printed.
    const problems =
      ready === sets.length * KINDS.length
        ? []
        : languageProblems(frozen, await unprintableSecrets(tx, revisionsOf(frozen)));
    return { ...paper, sets, problems };
  }

  private view({ sets, documents, problems }: Awaited<ReturnType<Documents["paper"]>>) {
    return {
      available: this.available,
      problems,
      items: sets.flatMap((set) =>
        KINDS.map((kind) => {
          const made = documents.find(same({ kind, set }));
          const problem = Object.entries(PROBLEMS).find(([code]) => code === made?.problem);
          return {
            kind,
            set,
            id: made?.id ?? null,
            status: !made
              ? "NONE"
              : made.status === "READY" || made.status === "FAILED"
                ? made.status
                : "WAITING",
            problem: made?.problem ? (problem?.[1] ?? PROBLEMS.failed) : null,
            pages: made?.pages ?? null,
            bytes: made?.byteSize ?? null,
            requestedAt: made?.requestedAt ?? null,
            finishedAt: made?.finishedAt ?? null,
          };
        }),
      ),
    };
  }

  list(req: Request, paperId: string) {
    return this.access.read(async (tx) => {
      const access = await this.access.entitled(tx, req);
      return this.view(await this.paper(tx, access, paperId));
    });
  }

  /**
   * Asks for documents. One that is ready or on its way stays as it is, so repeating a
   * request changes nothing; one that failed is tried again.
   */
  request(req: Request, paperId: string, choices: readonly DocumentChoice[]) {
    if (!this.available)
      throw new ServiceUnavailableException({
        code: "documents_unavailable",
        message: "This server is not set up to make PDF documents.",
      });
    // The account is locked, so requests of one institution follow one another.
    return this.access.write(req, async (tx, access) => {
      const paper = await this.paper(tx, access, paperId);
      if (choices.some((c) => !paper.sets.includes(c.set)))
        throw new BadRequestException({
          code: "unknown_set",
          message: "This paper has no such set.",
        });
      const wanted = [...new Map(choices.map((c) => [c.kind + c.set, c])).values()].flatMap((c) => {
        const made = paper.documents.find(same(c));
        return made && made.status !== "FAILED" ? [] : [{ kind: c.kind, set: c.set, id: made?.id }];
      });
      if (!wanted.length) return this.view(paper);
      if (paper.problems.length)
        throw new ConflictException({
          code: "not_english",
          message: PROBLEMS.not_english,
          errors: paper.problems.map((text) => ({ field: "paper", messages: [text] })),
        });
      const already = await tx.paperDocument.count({
        where: { institutionId: access.institution.id, status: waiting },
      });
      if (already + wanted.length > MAX_WAITING)
        throw new ConflictException({
          code: "too_many_documents",
          message: `Up to ${MAX_WAITING} documents can wait at a time. Try again when some are ready.`,
        });
      const now = new Date();
      const fresh = {
        status: "QUEUED",
        attempts: 0,
        availableAt: now,
        requestedAt: now,
        requestedById: access.user.id,
        problem: null,
        finishedAt: null,
      };
      for (const { id, kind, set } of wanted)
        if (id) await tx.paperDocument.update({ where: { id }, data: fresh });
        else
          await tx.paperDocument.create({
            data: {
              ...fresh,
              paperId,
              institutionId: access.institution.id,
              kind,
              setLabel: set,
            },
          });
      await audit(tx, req, access.user.id, "paper.documents.request", "ExamPaper", paperId, {
        documents: wanted.map((w) => ({ kind: w.kind, set: w.set })),
      });
      return this.view(await this.paper(tx, access, paperId));
    });
  }

  /**
   * One finished document, exactly as it was made. Access is checked each time, and every
   * download is recorded: solutions and keys hold answers.
   */
  file(req: Request, paperId: string, id: string) {
    return this.access.read(async (tx) => {
      const access = await this.access.entitled(tx, req);
      const paper = await this.paper(tx, access, paperId);
      const made = paper.documents.find((d) => d.id === id);
      if (!made || made.status !== "READY" || !made.storageKey || !made.sha256)
        throw new NotFoundException("Document was not found.");
      const bytes =
        this.storage &&
        (await intactBytes(this.storage, { storageKey: made.storageKey, sha256: made.sha256 }));
      if (!bytes) {
        this.logger.error({ documentId: id }, "A stored document is not intact");
        throw new ConflictException({
          code: "document_unavailable",
          message: "The stored document is missing or damaged. Contact Photon Educare.",
        });
      }
      await audit(tx, req, access.user.id, "paper.documents.download", "ExamPaper", paperId, {
        documentId: id,
        kind: made.kind,
        set: made.setLabel,
      });
      const kind = KINDS.find((k) => k === made.kind) ?? "PAPER";
      const name = [paper.title, paper.sets.length > 1 && "Set " + made.setLabel, KIND_NAME[kind]]
        .filter(Boolean)
        .join(" - ");
      return { bytes, name };
    });
  }
}
