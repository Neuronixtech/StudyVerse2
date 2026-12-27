import { Module } from "@nestjs/common";
import { InstitutionModule } from "../institutions/institution.module.js";
import { MediaModule } from "../questions/media.module.js";
import { DocumentController } from "./document.controller.js";
import { Documents } from "./document.service.js";
import { DocumentWorker } from "./document-worker.js";
import { Renderer } from "./renderer.js";

/** PDF documents of finalized papers (Photon Exam Phase 7A). */
@Module({
  imports: [InstitutionModule, MediaModule],
  controllers: [DocumentController],
  providers: [Documents, DocumentWorker, Renderer],
})
export class DocumentModule {}
