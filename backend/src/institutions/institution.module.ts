import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { MediaModule } from "../questions/media.module.js";
import { InstitutionAccess } from "./institution-access.service.js";
import { InstitutionAdmin } from "./institution-admin.service.js";
import { InstitutionEnrollment } from "./institution-enrollment.service.js";
import { InstitutionLogos } from "./institution-logos.service.js";
import { InstitutionPortal } from "./institution-portal.service.js";
import {
  InstitutionAdminController,
  InstitutionInvitationController,
  InstitutionPortalController,
} from "./institution.controller.js";

/**
 * Institutional access (Photon Exam Phase 4.1): institutions, invitations, periods and
 * licences; and the branding printed on their papers.
 */
@Module({
  imports: [IdentityModule, MediaModule],
  controllers: [
    InstitutionAdminController,
    InstitutionPortalController,
    InstitutionInvitationController,
  ],
  providers: [
    InstitutionAccess,
    InstitutionAdmin,
    InstitutionEnrollment,
    InstitutionLogos,
    InstitutionPortal,
  ],
  exports: [InstitutionAccess, InstitutionLogos],
})
export class InstitutionModule {}
