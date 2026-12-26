import { createHash } from "node:crypto";
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import type { AppConfig } from "../config/app-config.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import { PrismaService } from "../database/prisma.service.js";
import { InstitutionAccess } from "../institutions/institution-access.service.js";
import { InstitutionLogos } from "../institutions/institution-logos.service.js";
import type { StoredSnapshot } from "../papers/paper-snapshot.js";
import type { ContentDoc } from "../questions/question-content.js";
import { MEDIA_STORAGE, type MediaStorage } from "../questions/question-media.js";
import type { Answer } from "../questions/question-rules.js";
import {
  documentHtml,
  KINDS,
  LAYOUT_VERSION,
  usedPictures,
  type Kind,
  type Secrets,
} from "./document-html.js";
import { loadPictures } from "./document-pictures.js";
import { Unprintable, type Problem } from "./document-problems.js";
import { Renderer, RendererAbsent, RendererBusy } from "./renderer.js";

/** How often a document is tried when something goes wrong that may pass. */
export const MAX_ATTEMPTS = 4;
/** Longer than any attempt takes. If the server stops meanwhile, another takes the job. */
const LEASE_MS = 5 * 60_000;
const RETRY_MS = [5_000, 30_000, 120_000];
const POLL_MS = 1_000;
/** How long a document waits when the renderer is not running. */
const ABSENT_MS = 15_000;

type Job = {
  id: string;
  paper_id: string;
  institution_id: string;
  kind: string;
  set_label: string;
  attempts: number;
};

/**
 * Makes the documents that institutions asked for, one at a time. The database holds the
 * queue, so nothing is lost when the server stops, and a job belongs to one worker until
 * its lease ends. A worker writes its result only while the job is still its own.
 */
@Injectable()
export class DocumentWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private readonly stop = new AbortController();
  private readonly logger = new Logger(DocumentWorker.name);
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(InstitutionAccess) private readonly access: InstitutionAccess,
    @Inject(InstitutionLogos) private readonly logos: InstitutionLogos,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage | null,
    @Inject(Renderer) private readonly renderer: Renderer,
  ) {}

  onModuleInit() {
    // Tests call drain themselves.
    if (!this.renderer.configured || !this.storage || this.config.nodeEnv === "test") return;
    this.timer = setInterval(() => {
      this.running ??= this.drain()
        .catch((error: unknown) => {
          this.logger.warn({ err: error }, "The document queue is unavailable");
        })
        .finally(() => {
          this.running = undefined;
        });
    }, POLL_MS);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    this.stop.abort();
    await this.running;
  }

  /** Works until nothing is due. */
  async drain() {
    while (!this.stop.signal.aborted) {
      const job = await this.claim();
      if (!job || !(await this.work(job))) return;
    }
  }

  private async claim() {
    const now = new Date();
    const [job] = await this.db.$queryRaw<Job[]>`
      UPDATE paper_documents SET status = 'RUNNING', attempts = attempts + 1,
             available_at = ${new Date(now.getTime() + LEASE_MS)}
       WHERE id = (SELECT id FROM paper_documents
                    WHERE status IN ('QUEUED', 'RUNNING') AND available_at <= ${now}
                    ORDER BY available_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, paper_id, institution_id, kind, set_label, attempts`;
    return job;
  }

  /** False when the renderer is occupied, so that the queue waits for it. */
  private async work(job: Job): Promise<boolean> {
    const started = Date.now();
    try {
      await this.clear(job);
      // Counts attempts that ended with their server as well.
      if (job.attempts > MAX_ATTEMPTS) {
        await this.fail(job, "failed");
        return true;
      }
      const made = await this.make(job);
      if (made)
        this.logger.log(
          { documentId: job.id, kind: job.kind, pages: made.pages, ms: Date.now() - started },
          "Document made",
        );
      return true;
    } catch (error) {
      if (error instanceof Unprintable) {
        if (error.problem === "access_ended")
          this.logger.log({ documentId: job.id }, "Not made: the institution's access has ended");
        else this.logger.error({ err: error, documentId: job.id }, "A document cannot be made");
        await this.fail(job, error.problem);
        return true;
      }
      // None of these is the document's fault, and none counts.
      const waiting = error instanceof RendererBusy || this.stop.signal.aborted;
      if (!waiting || error instanceof RendererAbsent)
        this.logger.warn({ err: error, documentId: job.id }, "Making a document failed");
      if (!waiting && job.attempts >= MAX_ATTEMPTS) {
        await this.fail(job, "failed");
        return true;
      }
      let delay = RETRY_MS[job.attempts - 1];
      if (waiting) delay = error instanceof RendererAbsent ? ABSENT_MS : POLL_MS;
      await this.db.paperDocument.updateMany({
        where: this.mine(job),
        data: {
          status: "QUEUED",
          attempts: waiting ? job.attempts - 1 : job.attempts,
          availableAt: new Date(Date.now() + delay),
        },
      });
      return !waiting;
    }
  }

  private readonly mine = (job: Job) => ({
    id: job.id,
    status: "RUNNING",
    attempts: job.attempts,
  });

  private fail(job: Job, problem: Problem) {
    return this.db.paperDocument.updateMany({
      where: this.mine(job),
      data: { status: "FAILED", problem, finishedAt: new Date() },
    });
  }

  // Its own name for every attempt: a late worker never touches a finished file.
  private readonly key = (job: Job, attempt = job.attempts) =>
    `documents/${job.institution_id}/${job.id}-${attempt}.pdf`;

  /**
   * Removes what earlier attempts left when their server stopped between the file and its
   * row. This job has no finished file, and a late worker can no longer finish one.
   */
  private async clear(job: Job) {
    if (job.attempts > 1) await this.storage?.sweep(`documents/${job.institution_id}`);
    for (let attempt = 1; attempt < job.attempts; attempt++)
      await this.storage?.discard(this.key(job, attempt));
  }

  private async make(job: Job) {
    const { storage } = this;
    if (!storage) throw new Error("Media storage is not configured.");
    const html = await this.compose(job, storage);
    const { pdf, pages, renderer } = await this.renderer.print(html, this.stop.signal);
    const storageKey = this.key(job);
    // Left by an attempt that ended between its file and its row, after a restored backup.
    await storage.discard(storageKey);
    await storage.put(storageKey, pdf);
    try {
      const { count } = await this.db.paperDocument.updateMany({
        where: this.mine(job),
        data: {
          status: "READY",
          finishedAt: new Date(),
          storageKey,
          sha256: createHash("sha256").update(pdf).digest("hex"),
          byteSize: pdf.length,
          pages,
          layout: LAYOUT_VERSION,
          renderer,
        },
      });
      if (count) return { pages };
      await storage.discard(storageKey);
      return null;
    } catch (error) {
      // The row may have been written although the answer was lost: then the file stays.
      const row = await this.db.paperDocument.findUnique({
        where: { id: job.id },
        select: { storageKey: true },
      });
      if (row?.storageKey === storageKey) return { pages };
      await storage.discard(storageKey);
      throw error;
    }
  }

  /** Reads everything at one instant, after checking that the institution may still have it. */
  private async compose(job: Job, storage: MediaStorage) {
    const kind = KINDS.find((k) => k === job.kind);
    if (!kind) throw new Unprintable("not_printable", "Unknown kind of document");
    const { paper, secrets, assets, logo } = await this.access.snapshot(async (tx) => {
      const { content } = await tx.paperSnapshot.findUniqueOrThrow({
        where: { paperId: job.paper_id },
      });
      // Written by the finalization of the paper and immutable since.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      const frozen = content as StoredSnapshot;
      if (!(await this.access.stillEntitled(tx, job.institution_id, frozen.categoryId)))
        throw new Unprintable("access_ended", "The institution's access has ended");
      const answers = kind === "PAPER" ? undefined : await this.answers(tx, frozen);
      const used = usedPictures(frozen, kind, answers ?? new Map());
      const rows = await tx.mediaAsset.findMany({
        where: { id: { in: used.map((u) => u.assetId) }, categoryId: frozen.categoryId },
        select: {
          id: true,
          storageKey: true,
          sha256: true,
          mimeType: true,
          width: true,
          height: true,
        },
      });
      const image =
        frozen.logo &&
        (await this.logos.bytes(tx, job.institution_id, frozen.logo.id).catch((error: unknown) => {
          if (error instanceof ConflictException)
            throw new Unprintable("logo_unavailable", "The frozen logo is not intact");
          throw error;
        }));
      return { paper: frozen, secrets: answers, assets: rows, logo: image };
    });
    const pictures = await loadPictures(
      storage,
      new Map(assets.map((a) => [a.id, a])),
      usedPictures(paper, kind, secrets ?? new Map()),
    );
    return this.html(paper, kind, job.set_label, secrets, pictures, logo);
  }

  private html(
    paper: StoredSnapshot,
    kind: Kind,
    set: string,
    secrets: Secrets | undefined,
    pictures: Awaited<ReturnType<typeof loadPictures>>,
    logo: { mimeType: string; bytes: Buffer } | null | undefined,
  ) {
    try {
      return documentHtml({
        paper,
        kind,
        set,
        secrets,
        pictures,
        logo: logo ? `data:${logo.mimeType};base64,${logo.bytes.toString("base64")}` : undefined,
      });
    } catch (error) {
      if (error instanceof Unprintable) throw error;
      // The same content always fails in the same way.
      throw new Unprintable("not_printable", error instanceof Error ? error.message : "Layout");
    }
  }

  /** The answers and solutions of the exact revisions the paper names. */
  private async answers(
    tx: Parameters<Parameters<InstitutionAccess["snapshot"]>[0]>[0],
    paper: StoredSnapshot,
  ): Promise<Secrets> {
    const rows = await tx.questionSecret.findMany({
      where: {
        revisionId: { in: paper.sections.flatMap((s) => s.questions.map((q) => q.revisionId)) },
      },
    });
    return new Map(
      rows.map((r) => [
        r.revisionId,
        // Checked when they were saved, and immutable since publication.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        { answer: r.answer as Answer | null, solution: r.solution as ContentDoc | null },
      ]),
    );
  }
}
