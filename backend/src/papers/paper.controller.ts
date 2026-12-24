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
import { DiscardDto, DrawDto, DrawScopeDto, PageQuery, PaperDto } from "./paper.dto.js";
import { PaperGeneration } from "./paper-generation.service.js";
import {
  DrawOutcome,
  PaperSaved,
  PaperDetail,
  PaperLibraryPage,
  PaperId,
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
  list(@Req() req: Request, @Query(valid(PageQuery)) query: PageQuery) {
    return this.papers.list(req, query.offset ?? 0);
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
  @ApiResponse({ status: 409, description: "Draft edit conflict" })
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
}
