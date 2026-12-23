import { Module } from "@nestjs/common";
import { InstitutionModule } from "../institutions/institution.module.js";
import { Papers } from "./paper.service.js";
import { PaperController } from "./paper.controller.js";

@Module({ imports: [InstitutionModule], controllers: [PaperController], providers: [Papers] })
export class PaperModule {}
