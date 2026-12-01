import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AccountController, AuthController } from "./auth.controller.js";
import { AuthGuard } from "./auth.guard.js";
import { GoogleIdentity } from "./google.service.js";
import { Identity } from "./identity.service.js";
import { AuthMail } from "./mail.service.js";
import { Passwords } from "./security.js";
import { Passkeys } from "./passkeys.service.js";
import { Sessions } from "./session.service.js";
import { AcceptInvitationController, StaffController } from "./staff.controller.js";
import { Staff } from "./staff.service.js";

@Module({
  controllers: [AuthController, AccountController, StaffController, AcceptInvitationController],
  providers: [
    Sessions,
    Passkeys,
    Passwords,
    AuthMail,
    Identity,
    Staff,
    GoogleIdentity,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class IdentityModule {}
