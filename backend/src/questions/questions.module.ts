import { Module } from "@nestjs/common";
import type { AppConfig } from "../config/app-config.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { InstitutionModule } from "../institutions/institution.module.js";
import { TaxonomyModule } from "../taxonomy/taxonomy.module.js";
import { QuestionAdmin } from "./question-admin.service.js";
import { InstitutionQuestionBank } from "./question-bank.service.js";
import { QuestionLibrary } from "./question-library.service.js";
import { FilesystemMediaStorage, MEDIA_STORAGE } from "./question-media.js";
import {
  InstitutionQuestionBankController,
  QuestionAdminController,
} from "./question.controller.js";

/**
 * The central question bank (Photon Exam Phase 5): authoring, review and publication
 * for administrators, and browsing of published questions for licensed institutions.
 * Image storage is the local filesystem when MEDIA_STORAGE_DIR is set; without it,
 * uploads and image reads answer 503 and everything else works.
 */
@Module({
  imports: [IdentityModule, TaxonomyModule, InstitutionModule],
  controllers: [QuestionAdminController, InstitutionQuestionBankController],
  providers: [
    QuestionAdmin,
    QuestionLibrary,
    InstitutionQuestionBank,
    {
      provide: MEDIA_STORAGE,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        config.media.storageDir ? new FilesystemMediaStorage(config.media.storageDir) : null,
    },
  ],
})
export class QuestionsModule {}
