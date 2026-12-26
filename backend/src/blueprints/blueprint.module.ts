import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { InstitutionModule } from "../institutions/institution.module.js";
import { TaxonomyModule } from "../taxonomy/taxonomy.module.js";
import { BlueprintAdmin } from "./blueprint-admin.service.js";
import { ExpertTemplates } from "./blueprint-template.service.js";
import { BlueprintAdminController, ExpertTemplateController } from "./blueprint.controller.js";

/** Photon Expert (Phase 6C): examination blueprints and the templates institutions copy. */
@Module({
  imports: [IdentityModule, TaxonomyModule, InstitutionModule],
  controllers: [BlueprintAdminController, ExpertTemplateController],
  providers: [BlueprintAdmin, ExpertTemplates],
})
export class BlueprintModule {}
