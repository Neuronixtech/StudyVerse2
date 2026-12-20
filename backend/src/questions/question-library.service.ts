import { createHash, randomUUID } from "node:crypto";
import {
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import type { Request } from "express";
import type { AppConfig } from "../config/app-config.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import { boundedTransaction } from "../database/bounded-transaction.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { Authorization } from "../identity/authorization.js";
import type { Transaction } from "../identity/security.js";
import { hasContent, readContent } from "./question-content.js";
import {
  IMAGE_LIMITS,
  MEDIA_STORAGE,
  decodeBase64,
  extensionOf,
  inspectImage,
  type MediaStorage,
} from "./question-media.js";
import type { CreatePassageDto, PassageQuery, UploadImageDto } from "./question.dto.js";
import {
  LIST_LIMITS,
  QUESTION_ANSWERS,
  QUESTION_WRITE,
  audit,
  databaseProblem,
  invalidContent,
  invalidImage,
  jsonInput,
  mediaUnavailable,
} from "./question.support.js";
import { excerpt } from "./question.views.js";

const passageSelect = {
  id: true,
  familyId: true,
  number: true,
  categoryId: true,
  title: true,
  language: true,
  body: true,
  createdAt: true,
  createdBy: { select: { id: true, displayName: true } },
} as const satisfies Prisma.QuestionPassageSelect;

const imageNotFound = () => new NotFoundException("Image was not found.");

/**
 * Shared passages and uploaded images of the question bank. Both are immutable once
 * created and belong to one exam category; questions can only use those of their own
 * category (database composite keys).
 */
@Injectable()
export class QuestionLibrary {
  private readonly logger = new Logger("QuestionLibrary");

  constructor(
    @Inject(Authorization) private readonly auth: Authorization,
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage | null,
  ) {}

  private read<T>(work: (tx: Transaction) => Promise<T>) {
    return boundedTransaction(this.db, this.config.database.transactions, work);
  }

  // ----- Passages --------------------------------------------------------------------

  listPassages(query: PassageQuery) {
    const limit = query.limit ?? LIST_LIMITS.pageSize;
    const offset = query.offset ?? 0;
    const where: Prisma.QuestionPassageWhereInput = {
      categoryId: query.categoryId,
      ...(query.q ? { title: { contains: query.q, mode: "insensitive" } } : {}),
    };
    return this.read(async (tx) => {
      const total = await tx.questionPassage.count({ where });
      const rows =
        total > offset
          ? await tx.questionPassage.findMany({
              where,
              take: limit,
              skip: offset,
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              select: {
                ...passageSelect,
                searchText: true,
                _count: { select: { questions: true } },
              },
            })
          : [];
      return {
        items: rows.map(({ searchText, _count, body: _body, ...p }) => ({
          ...p,
          excerpt: excerpt(searchText, 160),
          questionCount: _count.questions,
        })),
        total,
        limit,
        offset,
      };
    });
  }

  /**
   * One passage version, the versions of its family, and the group of questions that use
   * the family: each question's newest and published revisions, with the passage version
   * and order each one is pinned to. A published question keeps the version it was
   * published with; a new version reaches it only through a new question revision. This
   * group is what paper generation (Phase 6) keeps together.
   */
  passage(id: string) {
    return this.read(async (tx) => {
      const found = await tx.questionPassage.findUnique({ where: { id }, select: passageSelect });
      if (!found) throw new NotFoundException("Passage was not found.");
      const versions = await tx.questionPassage.findMany({
        where: { familyId: found.familyId },
        orderBy: { number: "asc" },
        select: { id: true, number: true, title: true, createdAt: true },
      });
      const versionNumber = new Map(versions.map((v) => [v.id, v.number]));
      const revisions = await tx.questionRevision.findMany({
        where: {
          passageId: { in: versions.map((v) => v.id) },
          OR: [{ headOf: { some: {} } }, { currentOf: { some: {} } }],
        },
        orderBy: [
          { passageOrder: { sort: "asc", nulls: "last" } },
          { itemId: "asc" },
          { number: "asc" },
        ],
        select: {
          id: true,
          itemId: true,
          number: true,
          state: true,
          passageId: true,
          passageOrder: true,
          item: { select: { isArchived: true } },
        },
      });
      const questions = revisions.map((r) => ({
        itemId: r.itemId,
        revisionId: r.id,
        revisionNumber: r.number,
        state: r.state,
        isArchived: r.item.isArchived,
        passageId: r.passageId ?? "",
        passageVersion: versionNumber.get(r.passageId ?? "") ?? 0,
        passageOrder: r.passageOrder,
      }));
      return { ...found, versions, questions };
    });
  }

  /** A new passage, or a corrected one in the same family (a new number). */
  async createPassage(req: Request, data: CreatePassageDto) {
    const read = readContent(data.body, "body", {});
    if (!read.facts) throw invalidContent(read.errors);
    if (!hasContent(read.facts))
      throw invalidContent([{ field: "body", messages: ["The passage needs content."] }]);
    const facts = read.facts;
    try {
      const id = await this.auth.mutate(req, QUESTION_WRITE, async (tx, actor) => {
        let familyId: string = randomUUID();
        let number = 1;
        if (data.familyId) {
          await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"passage:" + data.familyId}, 0))`;
          const latest = await tx.questionPassage.findFirst({
            where: { familyId: data.familyId },
            orderBy: { number: "desc" },
            select: { number: true, categoryId: true },
          });
          if (!latest) throw new NotFoundException("Passage was not found.");
          if (latest.categoryId !== data.categoryId)
            throw invalidContent([
              { field: "categoryId", messages: ["A revised passage stays in its exam category."] },
            ]);
          familyId = data.familyId;
          number = latest.number + 1;
        }
        if (facts.assets.length) {
          const found = await tx.mediaAsset.count({
            where: { id: { in: facts.assets }, categoryId: data.categoryId },
          });
          if (found !== facts.assets.length)
            throw invalidContent([
              { field: "images", messages: ["An image was not found in this exam category."] },
            ]);
        }
        const created = await tx.questionPassage.create({
          data: {
            familyId,
            number,
            categoryId: data.categoryId,
            title: data.title.trim(),
            language: data.language ?? "en",
            body: jsonInput(facts.doc),
            searchText: facts.text.slice(0, 30_000),
            createdById: actor.userId,
          },
          select: { id: true },
        });
        if (facts.assets.length)
          await tx.questionPassageAsset.createMany({
            data: facts.assets.map((assetId) => ({
              passageId: created.id,
              assetId,
              categoryId: data.categoryId,
            })),
          });
        await audit(
          tx,
          req,
          actor.userId,
          "question.passage.create",
          "QuestionPassage",
          created.id,
          {
            familyId,
            number,
          },
        );
        return created.id;
      });
      return this.passage(id);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      return databaseProblem(error);
    }
  }

  // ----- Images ----------------------------------------------------------------------

  /**
   * Stores an uploaded image. The bytes are identified by their own signature (the
   * declared type must agree), bounded in size and dimensions, and kept in media
   * storage; the database records immutable metadata. The same image uploaded again
   * to the same category returns the existing record.
   */
  async upload(req: Request, data: UploadImageDto) {
    if (!this.storage) throw mediaUnavailable();
    const bytes = decodeBase64(data.data);
    if (!bytes?.length) throw invalidImage("The image data is not valid base64.");
    if (bytes.length > IMAGE_LIMITS.bytes) throw invalidImage("Images can be at most 3 MB.");
    const image = inspectImage(bytes);
    if (!image)
      throw invalidImage("Upload a PNG, JPEG, WebP or GIF image up to 10,000 pixels a side.");
    if (image.type !== data.mimeType)
      throw invalidImage("The file is not the type it claims to be.");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const id = randomUUID();
    const storageKey = `${data.categoryId}/${id}.${extensionOf(image.type)}`;
    let stored = false;
    try {
      return await this.auth.mutate(req, QUESTION_WRITE, async (tx, actor) => {
        await tx.$queryRaw`SELECT id FROM exam_categories WHERE id = ${data.categoryId}::uuid FOR SHARE`;
        const existing = await tx.mediaAsset.findFirst({
          where: { categoryId: data.categoryId, sha256, byteSize: bytes.length },
          select: assetSelect,
        });
        if (existing) return existing;
        const category = await tx.examCategory.count({ where: { id: data.categoryId } });
        if (!category) throw new NotFoundException("Exam category was not found.");
        await this.storage!.put(storageKey, bytes);
        stored = true;
        const created = await tx.mediaAsset.create({
          data: {
            id,
            categoryId: data.categoryId,
            sha256,
            mimeType: image.type,
            byteSize: bytes.length,
            width: image.width,
            height: image.height,
            storageKey,
            uploadedById: actor.userId,
          },
          select: assetSelect,
        });
        await audit(tx, req, actor.userId, "question.media.upload", "MediaAsset", id, {
          categoryId: data.categoryId,
          bytes: bytes.length,
        });
        return created;
      });
    } catch (error) {
      // The metadata row did not commit: remove the bytes written for it.
      if (stored) await this.storage.discard(storageKey).catch(() => undefined);
      if (error instanceof HttpException) throw error;
      return databaseProblem(error);
    }
  }

  /**
   * An image for administrators (question.read). Images that appear only in an answer
   * guide or solution, or that nobody uses yet, also need question.answers.read unless
   * the reader uploaded them.
   */
  async adminImage(req: Request, assetId: string) {
    const actor = await this.auth.check(req, { mode: "all", keys: ["question.read"] });
    const asset = await this.read(async (tx) => {
      const found = await tx.mediaAsset.findUnique({
        where: { id: assetId },
        select: {
          storageKey: true,
          mimeType: true,
          uploadedById: true,
          _count: { select: { revisionUses: { where: { usage: "PROMPT" } }, passageUses: true } },
        },
      });
      if (!found) throw imageNotFound();
      return found;
    });
    const promptImage = asset._count.revisionUses > 0 || asset._count.passageUses > 0;
    if (!promptImage && asset.uploadedById !== actor.userId) {
      const restricted = await this.auth.check(req, QUESTION_ANSWERS).then(
        () => true,
        (error: unknown) => {
          if (error instanceof ForbiddenException) return false;
          throw error;
        },
      );
      if (!restricted) throw imageNotFound();
    }
    return this.bytes(asset);
  }

  /** Reads stored bytes for a row the caller is allowed to see. */
  async bytes(asset: { storageKey: string; mimeType: string }) {
    if (!this.storage) throw mediaUnavailable();
    try {
      return { mimeType: asset.mimeType, bytes: await this.storage.get(asset.storageKey) };
    } catch (error) {
      this.logger.error({ err: error }, "A stored question image could not be read");
      throw imageNotFound();
    }
  }
}

const assetSelect = {
  id: true,
  categoryId: true,
  mimeType: true,
  byteSize: true,
  width: true,
  height: true,
  createdAt: true,
} as const satisfies Prisma.MediaAssetSelect;
