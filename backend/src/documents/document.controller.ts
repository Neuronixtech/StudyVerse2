import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  StreamableFile,
} from "@nestjs/common";
import { ApiBody, ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { createValidationPipe as valid } from "../common/errors/validation.js";
import { BrowserRoute } from "../identity/auth.guard.js";
import { DocumentsDto } from "./document.dto.js";
import { PaperDocuments } from "./document.responses.js";
import { Documents } from "./document.service.js";

@Controller("institution/papers/:id/documents")
@ApiTags("institution")
@BrowserRoute("session")
export class DocumentController {
  constructor(@Inject(Documents) private readonly documents: Documents) {}

  @Get()
  @ApiResponse({ status: 200, type: PaperDocuments })
  @ApiResponse({ status: 409, description: "not_finalized: a draft has no documents" })
  list(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.documents.list(req, id);
  }

  @Post()
  @HttpCode(202)
  @ApiBody({ type: DocumentsDto })
  @ApiResponse({
    status: 202,
    type: PaperDocuments,
    description:
      "The documents will be made. Those ready or waiting stay as they are; failed ones are tried again.",
  })
  @ApiResponse({ status: 400, description: "unknown_set" })
  @ApiResponse({
    status: 409,
    description:
      "not_finalized, too_many_documents, or not_english: the paper has text that cannot be printed (errors lists where). Nothing will be made.",
  })
  @ApiResponse({ status: 503, description: "documents_unavailable" })
  request(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(valid(DocumentsDto)) dto: DocumentsDto,
  ) {
    return this.documents.request(req, id, dto.documents);
  }

  @Get(":documentId/file")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The PDF, as a download." })
  @ApiResponse({ status: 404, description: "Not ready, or not a document of this paper." })
  @ApiResponse({ status: 409, description: "document_unavailable: the stored file is damaged" })
  async file(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("documentId", ParseUUIDPipe) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { bytes, name } = await this.documents.file(req, id, documentId);
    // A plain name for every system, and the full one, in any script, beside it.
    const plain = name
      .replace(/[^\w .()-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    const full = name
      .replace(/[\p{Cc}\\/:*?"<>|]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^(.{0,200}).*$/u, "$1");
    const encoded = encodeURIComponent(full).replace(
      /['()*]/g,
      (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
    );
    res.set({
      "Content-Type": "application/pdf",
      "Content-Length": String(bytes.length),
      "Content-Disposition": `attachment; filename="${plain || "document"}.pdf"; filename*=UTF-8''${encoded}.pdf`,
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
    return new StreamableFile(bytes);
  }
}
