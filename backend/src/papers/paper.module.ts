import { Module } from "@nestjs/common";
import { InstitutionModule } from "../institutions/institution.module.js";
import { PaperGeneration } from "./paper-generation.service.js";
import { Papers } from "./paper.service.js";
import { PaperController } from "./paper.controller.js";

@Module({
  imports: [InstitutionModule],
  controllers: [PaperController],
  providers: [Papers, PaperGeneration],
})
export class PaperModule {}
