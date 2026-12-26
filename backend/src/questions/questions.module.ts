import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { InstitutionModule } from "../institutions/institution.module.js";
import { TaxonomyModule } from "../taxonomy/taxonomy.module.js";
import { QuestionAdmin } from "./question-admin.service.js";
import { InstitutionQuestionBank } from "./question-bank.service.js";
import { QuestionLibrary } from "./question-library.service.js";
import { MediaModule } from "./media.module.js";
import {
  InstitutionQuestionBankController,
  QuestionAdminController,
} from "./question.controller.js";

/**
 * The central question bank (Photon Exam Phase 5): authoring, review and publication
 * for administrators, and browsing of published questions for licensed institutions.
 */
@Module({
  imports: [IdentityModule, TaxonomyModule, InstitutionModule, MediaModule],
  controllers: [QuestionAdminController, InstitutionQuestionBankController],
  providers: [QuestionAdmin, QuestionLibrary, InstitutionQuestionBank],
})
export class QuestionsModule {}
