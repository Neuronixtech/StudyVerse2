import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { InstitutionAccess } from "./institution-access.service.js";
import { InstitutionAdmin } from "./institution-admin.service.js";
import { InstitutionEnrollment } from "./institution-enrollment.service.js";
import { InstitutionPortal } from "./institution-portal.service.js";
import {
  InstitutionAdminController,
  InstitutionInvitationController,
  InstitutionPortalController,
} from "./institution.controller.js";

/** Institutional access (Photon Exam Phase 4.1): institutions, invitations, periods and licences. */
@Module({
  imports: [IdentityModule],
  controllers: [
    InstitutionAdminController,
    InstitutionPortalController,
    InstitutionInvitationController,
  ],
  providers: [InstitutionAccess, InstitutionAdmin, InstitutionEnrollment, InstitutionPortal],
  exports: [InstitutionAccess],
})
export class InstitutionModule {}
