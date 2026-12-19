import { Module } from "@nestjs/common";
import { RoutePolicyValidator } from "./access-policy.js";
import { APP_GUARD, DiscoveryModule } from "@nestjs/core";
import { AccountController, AuthController } from "./auth.controller.js";
import { AuthGuard } from "./auth.guard.js";
import { Authorization } from "./authorization.js";
import { GoogleIdentity } from "./google.service.js";
import { Identity } from "./identity.service.js";
import { AuthMail } from "./mail.service.js";
import { Passwords } from "./security.js";
import { Passkeys } from "./passkeys.service.js";
import { Sessions } from "./session.service.js";
import { AcceptInvitationController, StaffController } from "./staff.controller.js";
import { Staff } from "./staff.service.js";

@Module({
  imports: [DiscoveryModule],
  controllers: [AuthController, AccountController, StaffController, AcceptInvitationController],
  providers: [
    RoutePolicyValidator,
    Authorization,
    Sessions,
    Passkeys,
    Passwords,
    AuthMail,
    Identity,
    Staff,
    GoogleIdentity,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  // Institution access reuses the session, password, mail and account services.
  exports: [Authorization, Sessions, Passwords, AuthMail, Identity],
})
export class IdentityModule {}
