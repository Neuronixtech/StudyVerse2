import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { TaxonomyCatalogue } from "./catalogue.service.js";
import { TaxonomySelectors } from "./selectors.service.js";
import { TaxonomySyllabi } from "./syllabus.service.js";
import { TaxonomyController, TaxonomySelectorController } from "./taxonomy.controller.js";

/** Academic taxonomy (Phase 4): categories, boards, levels, syllabi and their content. */
@Module({
  imports: [IdentityModule],
  controllers: [TaxonomyController, TaxonomySelectorController],
  providers: [TaxonomyCatalogue, TaxonomySyllabi, TaxonomySelectors],
  exports: [TaxonomySelectors],
})
export class TaxonomyModule {}
