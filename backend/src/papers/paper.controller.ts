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
} from "@nestjs/common";
import { ApiBody, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { createValidationPipe as valid } from "../common/errors/validation.js";
import { BrowserRoute, EditingRoute } from "../identity/auth.guard.js";
import {
  DiscardDto,
  DrawDto,
  DrawScopeDto,
  DuplicateDto,
  FinalizeDto,
  LibraryQuery,
  PaperDto,
  UsageDto,
} from "./paper.dto.js";
import { PaperGeneration } from "./paper-generation.service.js";
import {
  DrawOutcome,
  PaperCopy,
  PaperFinalized,
  PaperSaved,
  PaperStatus,
  PaperDetail,
  PaperEdit,
  PaperLibraryPage,
  PaperId,
  PaperUsage,
  RuleAvailability,
} from "./paper.responses.js";
import { Papers } from "./paper.service.js";

@Controller("institution/papers")
@ApiTags("institution")
@BrowserRoute("session")
@EditingRoute()
export class PaperController {
  constructor(
    @Inject(Papers) private readonly papers: Papers,
    @Inject(PaperGeneration) private readonly generation: PaperGeneration,
  ) {}
  @Get()
  @ApiResponse({ status: 200, type: PaperLibraryPage })
  list(@Req() req: Request, @Query(valid(LibraryQuery)) query: LibraryQuery) {
    return this.papers.list(req, query);
  }
  @Post("draws")
  @HttpCode(200)
  @ApiBody({ type: DrawDto })
  @ApiResponse({
    status: 200,
    type: DrawOutcome,
    description:
      "Questions for an unsaved draft, or the shortages that prevent the selection. Never part of a selection.",
  })
  @ApiResponse({ status: 403, description: "subscription_inactive or institution_only" })
  @ApiResponse({ status: 404, description: "Not a licensed category." })
  @ApiResponse({ status: 409, description: "bank_changed or request_reused" })
  draw(@Req() req: Request, @Body(valid(DrawDto)) dto: DrawDto) {
    return this.generation.draw(req, dto);
  }
  @Post("draws/availability")
  @HttpCode(200)
  @ApiBody({ type: DrawScopeDto })
  @ApiResponse({
    status: 200,
    type: RuleAvailability,
    description: "Advisory counts for each rule. Nothing is reserved.",
  })
  availability(@Req() req: Request, @Body(valid(DrawScopeDto)) dto: DrawScopeDto) {
    return this.generation.availability(req, dto);
  }
  @Post("usage")
  @HttpCode(200)
  @ApiBody({ type: UsageDto })
  @ApiResponse({
    status: 200,
    type: PaperUsage,
    description: "The institution's own earlier uses of these questions. Nothing is changed.",
  })
  usage(@Req() req: Request, @Body(valid(UsageDto)) dto: UsageDto) {
    return this.papers.usage(req, dto);
  }
  @Get(":id")
  @ApiResponse({ status: 200, type: PaperDetail })
  detail(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.papers.get(req, id);
  }
  @Post()
  @ApiBody({ type: PaperDto })
  @ApiResponse({ status: 201, type: PaperSaved })
  create(@Req() req: Request, @Body(valid(PaperDto)) dto: PaperDto) {
    return this.papers.save(req, null, dto);
  }
  @Put(":id")
  @ApiBody({ type: PaperDto })
  @ApiResponse({ status: 200, type: PaperSaved })
  @ApiResponse({ status: 409, description: "edit_conflict or paper_finalized" })
  save(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(valid(PaperDto)) dto: PaperDto,
  ) {
    return this.papers.save(req, id, dto);
  }
  @Post(":id/discard")
  @HttpCode(200)
  @ApiBody({ type: DiscardDto })
  @ApiResponse({ status: 200, type: PaperId })
  discard(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(valid(DiscardDto)) dto: DiscardDto,
  ) {
    return this.papers.discard(req, id, dto.expectedEdit);
  }
  @Post(":id/shuffle")
  @HttpCode(200)
  @ApiBody({ type: DiscardDto })
  @ApiResponse({
    status: 200,
    type: PaperEdit,
    description: "New orders for sets B to D. Every earlier preview is out of date.",
  })
  @ApiResponse({ status: 409, description: "edit_conflict or paper_finalized" })
  shuffle(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(valid(DiscardDto)) dto: DiscardDto,
  ) {
    return this.papers.shuffle(req, id, dto.expectedEdit);
  }
  @Post(":id/finalize")
  @HttpCode(200)
  @ApiBody({ type: FinalizeDto })
  @ApiResponse({
    status: 200,
    type: PaperFinalized,
    description:
      "The paper is frozen and its questions are recorded as used. Repeating the same request returns the same result.",
  })
  @ApiResponse({
    status: 409,
    description:
      "incomplete (errors lists the points), stale_preview, edit_conflict or paper_finalized. Nothing was changed.",
  })
  finalize(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(valid(FinalizeDto)) dto: FinalizeDto,
  ) {
    return this.papers.finalize(req, id, dto);
  }
  @Post(":id/archive")
  @HttpCode(200)
  @ApiResponse({ status: 200, type: PaperStatus })
  @ApiResponse({ status: 409, description: "invalid_transition: the paper is a draft" })
  archive(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.papers.archive(req, id);
  }
  @Post(":id/restore")
  @HttpCode(200)
  @ApiResponse({ status: 200, type: PaperStatus })
  @ApiResponse({ status: 409, description: "invalid_transition: the paper is a draft" })
  restore(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.papers.restore(req, id);
  }
  @Post(":id/duplicate")
  @ApiBody({ type: DuplicateDto })
  @ApiResponse({
    status: 201,
    type: PaperCopy,
    description: "A new draft, or the one this key already made. No use of a question is recorded.",
  })
  @ApiResponse({
    status: 409,
    description:
      "syllabus_inactive, request_reused (the key copied another paper) or copy_discarded (the copy it made is gone)",
  })
  duplicate(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(valid(DuplicateDto)) dto: DuplicateDto,
  ) {
    return this.papers.duplicate(req, id, dto.requestKey);
  }
}
