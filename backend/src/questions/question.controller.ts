import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from "@nestjs/common";
import { ApiBody, ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { createValidationPipe } from "../common/errors/validation.js";
import { BrowserRoute, EditingRoute, RequirePermissions } from "../identity/auth.guard.js";
import { QuestionAdmin } from "./question-admin.service.js";
import { InstitutionQuestionBank } from "./question-bank.service.js";
import { QuestionLibrary } from "./question-library.service.js";
import {
  AdminQuestionQuery,
  ApproveDto,
  CreatePassageDto,
  CreateQuestionDto,
  ExpectedEditDto,
  OptionalReasonDto,
  PassageQuery,
  QuestionFilterQuery,
  ReasonDto,
  SaveDraftDto,
  UploadImageDto,
} from "./question.dto.js";
import {
  AdminQuestionPage,
  BankEditionList,
  BankOutline,
  BankPyqFacets,
  BankQuestion,
  BankQuestionPage,
  MediaAssetView,
  PassageDetail,
  PassagePage,
  QuestionDetail,
  QuestionRevisionView,
  QuestionSecretView,
} from "./question.responses.js";
import {
  QUESTION_ANSWERS,
  QUESTION_PUBLISH,
  QUESTION_READ,
  QUESTION_REVIEW,
  QUESTION_WRITE,
} from "./question.support.js";

const id = new ParseUUIDPipe();
const valid = createValidationPipe;

/** Image bytes: inline, never cached by shared caches, never interpreted as a document. */
function image(res: Response, file: { mimeType: string; bytes: Buffer }) {
  res.set({
    "Content-Type": file.mimeType,
    "Content-Disposition": "inline",
    "Cache-Control": "private, no-store",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  return new StreamableFile(file.bytes);
}

/**
 * The central question bank (Photon Exam Phase 5), for the Owner and Staff holding the
 * question permissions. Each route states its minimum requirement; services re-check
 * it inside the same transaction as the change, and escalate where the request does
 * more (a draft carrying an answer also needs question.answers.read). Publication
 * needs a recent sign-in; archival and restoration need a recent Owner sign-in.
 */
@Controller("admin/question-bank")
@ApiTags("question-bank")
@BrowserRoute("session")
@EditingRoute()
export class QuestionAdminController {
  constructor(
    @Inject(QuestionAdmin) private readonly admin: QuestionAdmin,
    @Inject(QuestionLibrary) private readonly library: QuestionLibrary,
  ) {}

  // ----- Questions -----
  @Get("questions")
  @RequirePermissions(QUESTION_READ)
  @ApiResponse({ status: 200, type: AdminQuestionPage })
  listQuestions(@Query(valid(AdminQuestionQuery)) q: AdminQuestionQuery) {
    return this.admin.list(q);
  }

  @Post("questions")
  @RequirePermissions(QUESTION_WRITE)
  @ApiBody({ type: CreateQuestionDto })
  @ApiResponse({ status: 201, type: QuestionDetail })
  @ApiResponse({ status: 400, description: "invalid_content, with field errors" })
  createQuestion(@Req() req: Request, @Body(valid(CreateQuestionDto)) data: CreateQuestionDto) {
    return this.admin.create(req, data);
  }

  @Get("questions/:itemId")
  @RequirePermissions(QUESTION_READ)
  @ApiResponse({ status: 200, type: QuestionDetail })
  question(@Param("itemId", id) itemId: string) {
    return this.admin.detail(itemId);
  }

  @Post("questions/:itemId/revisions")
  @RequirePermissions(QUESTION_WRITE)
  @ApiBody({ type: ExpectedEditDto })
  @ApiResponse({
    status: 201,
    type: QuestionDetail,
    description: "A draft copied from the published version.",
  })
  @ApiResponse({
    status: 409,
    description: "An open revision already exists, or the edit is stale.",
  })
  startRevision(
    @Req() req: Request,
    @Param("itemId", id) itemId: string,
    @Body(valid(ExpectedEditDto)) data: ExpectedEditDto,
  ) {
    return this.admin.startRevision(req, itemId, data.expectedEdit);
  }

  @Post("questions/:itemId/archive")
  @BrowserRoute("recentOwner")
  @ApiResponse({ status: 403, description: "owner_only: archiving and restoring are Owner-only." })
  @RequirePermissions(QUESTION_PUBLISH)
  @HttpCode(200)
  @ApiBody({ type: OptionalReasonDto })
  @ApiResponse({ status: 200, type: QuestionDetail })
  archiveQuestion(
    @Req() req: Request,
    @Param("itemId", id) itemId: string,
    @Body(valid(OptionalReasonDto)) data: OptionalReasonDto,
  ) {
    return this.admin.archive(req, itemId, data);
  }

  @Post("questions/:itemId/restore")
  @BrowserRoute("recentOwner")
  @ApiResponse({ status: 403, description: "owner_only: archiving and restoring are Owner-only." })
  @RequirePermissions(QUESTION_PUBLISH)
  @HttpCode(200)
  @ApiBody({ type: ExpectedEditDto })
  @ApiResponse({ status: 200, type: QuestionDetail })
  restoreQuestion(
    @Req() req: Request,
    @Param("itemId", id) itemId: string,
    @Body(valid(ExpectedEditDto)) data: ExpectedEditDto,
  ) {
    return this.admin.restore(req, itemId, data.expectedEdit);
  }

  // ----- Revisions -----
  @Get("revisions/:revisionId")
  @RequirePermissions(QUESTION_READ)
  @ApiResponse({ status: 200, type: QuestionRevisionView })
  revision(@Param("revisionId", id) revisionId: string) {
    return this.admin.revision(revisionId);
  }

  @Get("revisions/:revisionId/secret")
  @RequirePermissions(QUESTION_ANSWERS)
  @ApiResponse({
    status: 200,
    type: QuestionSecretView,
    description: "Audited as question.answers.read.",
  })
  revisionSecret(@Req() req: Request, @Param("revisionId", id) revisionId: string) {
    return this.admin.secret(req, revisionId);
  }

  @Put("revisions/:revisionId")
  @RequirePermissions(QUESTION_WRITE)
  @ApiBody({ type: SaveDraftDto })
  @ApiResponse({ status: 200, type: QuestionDetail })
  @ApiResponse({ status: 409, description: "Not a draft, or the edit is stale." })
  saveDraft(
    @Req() req: Request,
    @Param("revisionId", id) revisionId: string,
    @Body(valid(SaveDraftDto)) data: SaveDraftDto,
  ) {
    return this.admin.saveDraft(req, revisionId, data);
  }

  @Post("revisions/:revisionId/submit")
  @RequirePermissions(QUESTION_WRITE)
  @HttpCode(200)
  @ApiBody({ type: ExpectedEditDto })
  @ApiResponse({ status: 200, type: QuestionDetail })
  @ApiResponse({ status: 409, description: "incomplete, with field errors" })
  submitRevision(
    @Req() req: Request,
    @Param("revisionId", id) revisionId: string,
    @Body(valid(ExpectedEditDto)) data: ExpectedEditDto,
  ) {
    return this.admin.submit(req, revisionId, data.expectedEdit);
  }

  @Post("revisions/:revisionId/approve")
  @RequirePermissions(QUESTION_REVIEW)
  @HttpCode(200)
  @ApiBody({ type: ApproveDto })
  @ApiResponse({ status: 200, type: QuestionDetail })
  @ApiResponse({ status: 403, description: "self_review: Staff cannot approve their own work." })
  approveRevision(
    @Req() req: Request,
    @Param("revisionId", id) revisionId: string,
    @Body(valid(ApproveDto)) data: ApproveDto,
  ) {
    return this.admin.approve(req, revisionId, data);
  }

  @Post("revisions/:revisionId/reject")
  @RequirePermissions(QUESTION_REVIEW)
  @HttpCode(200)
  @ApiBody({ type: ReasonDto })
  @ApiResponse({ status: 200, type: QuestionDetail })
  rejectRevision(
    @Req() req: Request,
    @Param("revisionId", id) revisionId: string,
    @Body(valid(ReasonDto)) data: ReasonDto,
  ) {
    return this.admin.reject(req, revisionId, data);
  }

  @Post("revisions/:revisionId/publish")
  @BrowserRoute("recent")
  @RequirePermissions(QUESTION_PUBLISH)
  @HttpCode(200)
  @ApiBody({ type: ExpectedEditDto })
  @ApiResponse({ status: 200, type: QuestionDetail })
  publishRevision(
    @Req() req: Request,
    @Param("revisionId", id) revisionId: string,
    @Body(valid(ExpectedEditDto)) data: ExpectedEditDto,
  ) {
    return this.admin.publish(req, revisionId, data.expectedEdit);
  }

  @Post("revisions/:revisionId/discard")
  @RequirePermissions(QUESTION_WRITE)
  @HttpCode(200)
  @ApiBody({ type: ExpectedEditDto })
  @ApiResponse({ status: 200, type: QuestionDetail })
  discardRevision(
    @Req() req: Request,
    @Param("revisionId", id) revisionId: string,
    @Body(valid(ExpectedEditDto)) data: ExpectedEditDto,
  ) {
    return this.admin.discard(req, revisionId, data.expectedEdit);
  }

  @Post("revisions/:revisionId/duplicate")
  @RequirePermissions(QUESTION_WRITE)
  @ApiResponse({
    status: 201,
    type: QuestionDetail,
    description: "A new question, starting as a draft.",
  })
  duplicateRevision(@Req() req: Request, @Param("revisionId", id) revisionId: string) {
    return this.admin.duplicate(req, revisionId);
  }

  // ----- Passages and case studies -----
  @Get("passages")
  @RequirePermissions(QUESTION_READ)
  @ApiResponse({ status: 200, type: PassagePage })
  listPassages(@Query(valid(PassageQuery)) q: PassageQuery) {
    return this.library.listPassages(q);
  }

  @Post("passages")
  @RequirePermissions(QUESTION_WRITE)
  @ApiBody({ type: CreatePassageDto })
  @ApiResponse({ status: 201, type: PassageDetail })
  createPassage(@Req() req: Request, @Body(valid(CreatePassageDto)) data: CreatePassageDto) {
    return this.library.createPassage(req, data);
  }

  @Get("passages/:passageId")
  @RequirePermissions(QUESTION_READ)
  @ApiResponse({ status: 200, type: PassageDetail })
  passage(@Param("passageId", id) passageId: string) {
    return this.library.passage(passageId);
  }

  // ----- Images -----
  @Post("media")
  @RequirePermissions(QUESTION_WRITE)
  @ApiBody({ type: UploadImageDto })
  @ApiResponse({ status: 201, type: MediaAssetView })
  @ApiResponse({ status: 400, description: "Not a supported, well-formed image." })
  @ApiResponse({ status: 503, description: "Image storage is not configured." })
  uploadImage(@Req() req: Request, @Body(valid(UploadImageDto)) data: UploadImageDto) {
    return this.library.upload(req, data);
  }

  @Get("media/:assetId")
  @RequirePermissions(QUESTION_READ)
  @ApiProduces("image/png", "image/jpeg", "image/webp", "image/gif")
  @ApiResponse({ status: 200, description: "The image bytes." })
  async adminImage(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param("assetId", id) assetId: string,
  ) {
    return image(res, await this.library.adminImage(req, assetId));
  }
}

/**
 * Published questions for institutions, within their licensed categories and only while
 * the subscription is active. Never answers or solutions. Every route re-derives the
 * licence, so direct IDs outside it are simply not found.
 */
@Controller("institution/question-bank")
@ApiTags("institution")
@BrowserRoute("session")
export class InstitutionQuestionBankController {
  constructor(@Inject(InstitutionQuestionBank) private readonly bank: InstitutionQuestionBank) {}

  @Get("questions")
  @ApiResponse({ status: 200, type: BankQuestionPage })
  @ApiResponse({ status: 403, description: "subscription_inactive or institution_only" })
  bankQuestions(@Req() req: Request, @Query(valid(QuestionFilterQuery)) q: QuestionFilterQuery) {
    return this.bank.list(req, q);
  }

  @Get("questions/:itemId")
  @ApiResponse({ status: 200, type: BankQuestion })
  @ApiResponse({ status: 404, description: "Not a published question in a licensed category." })
  bankQuestion(@Req() req: Request, @Param("itemId", id) itemId: string) {
    return this.bank.question(req, itemId);
  }

  @Get("categories/:categoryId/editions")
  @ApiResponse({ status: 200, type: BankEditionList })
  bankEditions(@Req() req: Request, @Param("categoryId", id) categoryId: string) {
    return this.bank.editions(req, categoryId);
  }

  @Get("editions/:versionId/outline")
  @ApiResponse({ status: 200, type: BankOutline })
  bankOutline(@Req() req: Request, @Param("versionId", id) versionId: string) {
    return this.bank.outline(req, versionId);
  }

  @Get("facets")
  @ApiResponse({ status: 200, type: BankPyqFacets })
  bankFacets(
    @Req() req: Request,
    @Query("category", new ParseUUIDPipe({ optional: true })) category?: string,
  ) {
    return this.bank.pyqFacets(req, category);
  }

  @Get("media/:assetId")
  @ApiProduces("image/png", "image/jpeg", "image/webp", "image/gif")
  @ApiResponse({ status: 200, description: "The image bytes." })
  async bankImage(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param("assetId", id) assetId: string,
  ) {
    return image(res, await this.bank.image(req, assetId));
  }
}
