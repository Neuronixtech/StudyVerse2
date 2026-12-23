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
import { DiscardDto, PageQuery, PaperDto } from "./paper.dto.js";
import { PaperSaved, PaperDetail, PaperLibraryPage, PaperId } from "./paper.responses.js";
import { Papers } from "./paper.service.js";

@Controller("institution/papers")
@ApiTags("institution")
@BrowserRoute("session")
@EditingRoute()
export class PaperController {
  constructor(@Inject(Papers) private readonly papers: Papers) {}
  @Get()
  @ApiResponse({ status: 200, type: PaperLibraryPage })
  list(@Req() req: Request, @Query(valid(PageQuery)) query: PageQuery) {
    return this.papers.list(req, query.offset ?? 0);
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
