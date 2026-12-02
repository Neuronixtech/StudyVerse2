import {
  AcceptedRequest,
  AuthOptions,
  CompletedPasskey,
  GoogleRedirect,
  PasskeyStep,
  Principal,
  UpdatedProfile,
} from "./auth.responses.js";
import { Passkeys } from "./passkeys.service.js";
import type { Sessions } from "./session.service.js";
import { createValidationPipe } from "../common/errors/validation.js";
import { ProblemDetailsSchema } from "../common/errors/problem-details.schema.js";
import { Body, Controller, Get, Patch, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import { ApiBody, ApiResponse, ApiTags, ApiExtraModels, getSchemaPath } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { BrowserRoute } from "./auth.guard.js";
import {
  ChangeDto,
  CloseDto,
  CurrentPasswordDto,
  EmailDto,
  GoogleDto,
  LoginDto,
  RegisterDto,
  ResetDto,
  ProfileDto,
  VerifyDto,
  PasskeyResponseDto,
} from "./auth.dto.js";
import { Identity } from "./identity.service.js";
import { GoogleIdentity } from "./google.service.js";
import { cookie, cookieName, minute, readCookie, randomProof, day } from "./security.js";

@ApiTags("identity")
@ApiExtraModels(Principal, PasskeyStep)
@Controller("auth")
export class AuthController {
  constructor(
    @Inject(Identity) private readonly identity: Identity,
    @Inject(Passkeys) private readonly passkeys: Passkeys,
    @Inject(GoogleIdentity) private readonly google: GoogleIdentity,
  ) {}
  private get sessions() {
    return this.identity.sessions;
  }
  private set(res: Response, issued: Awaited<ReturnType<Sessions["issue"]>>) {
    cookie(
      res,
      this.sessions.settings,
      "session",
      issued.raw,
      issued.expiresAt.getTime() - Date.now(),
    );
  }

  @Post("guest")
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @BrowserRoute("public")
  guest(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cfg = this.sessions.settings;
    if (!readCookie(req, cookieName(cfg, "guest")))
      cookie(res, cfg, "guest", randomProof(), day * 7);
  }
  @Get("options")
  @ApiResponse({ status: 200, type: AuthOptions })
  @BrowserRoute("public")
  options() {
    return {
      termsVersion: this.sessions.settings.termsVersion,
      google: !!this.sessions.settings.google,
    };
  }

  @Post("register")
  @ApiResponse({ status: 202, type: AcceptedRequest })
  @ApiResponse({
    status: 409,
    description: "This email is already registered.",
    content: {
      "application/problem+json": { schema: { $ref: getSchemaPath(ProblemDetailsSchema) } },
    },
  })
  @HttpCode(202)
  @BrowserRoute("public")
  @ApiBody({ type: RegisterDto })
  async register(@Body(createValidationPipe(RegisterDto)) data: RegisterDto) {
    await this.identity.register(data);
    return { accepted: true };
  }
  @Post("verification/resend")
  @ApiResponse({ status: 202, type: AcceptedRequest })
  @HttpCode(202)
  @BrowserRoute("public")
  @ApiBody({ type: EmailDto })
  async resend(@Body(createValidationPipe(EmailDto)) data: EmailDto) {
    await this.identity.db.$transaction((tx) =>
      this.identity.requestMail(tx, data.email, "EMAIL_VERIFICATION"),
    );
    return { accepted: true };
  }
  @Post("verify-email")
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @BrowserRoute("public")
  @ApiBody({ type: VerifyDto })
  verify(@Body(createValidationPipe(VerifyDto)) data: VerifyDto) {
    return this.identity.redeem(data, "EMAIL_VERIFICATION");
  }
  @Post("forgot-password")
  @ApiResponse({ status: 202, type: AcceptedRequest })
  @HttpCode(202)
  @BrowserRoute("public")
  @ApiBody({ type: EmailDto })
  async forgot(@Body(createValidationPipe(EmailDto)) data: EmailDto) {
    await this.identity.db.$transaction((tx) =>
      this.identity.requestMail(tx, data.email, "PASSWORD_RESET"),
    );
    return { accepted: true };
  }
  @Post("reset-password")
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @BrowserRoute("public")
  @ApiBody({ type: ResetDto })
  reset(@Body(createValidationPipe(ResetDto)) data: ResetDto) {
    return this.identity.redeem(data, "PASSWORD_RESET");
  }
  @Post("login")
  @ApiResponse({
    status: 200,
    schema: { oneOf: [{ $ref: getSchemaPath(Principal) }, { $ref: getSchemaPath(PasskeyStep) }] },
  })
  @HttpCode(200)
  @BrowserRoute("public")
  @ApiBody({ type: LoginDto })
  async login(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body(createValidationPipe(LoginDto)) data: LoginDto,
  ) {
    const issued = await this.identity.login(data, req);
    if ("ticket" in issued) {
      cookie(res, this.sessions.settings, "passkey", issued.ticket, 5 * minute);
      return { step: issued.step, options: issued.options };
    }
    this.set(res, issued);
    return issued.body;
  }
  @Post("passkey/complete")
  @ApiResponse({ status: 200, type: CompletedPasskey })
  @HttpCode(200)
  @BrowserRoute("public")
  @ApiBody({ type: PasskeyResponseDto })
  async passkey(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body(createValidationPipe(PasskeyResponseDto)) input: PasskeyResponseDto,
  ) {
    const name = cookieName(this.sessions.settings, "passkey");
    const result = await this.passkeys.finish(req, readCookie(req, name), input.credential);
    cookie(res, this.sessions.settings, "passkey", "", 0);
    this.set(res, result.session);
    return { principal: result.session.body, recoveryCode: result.recoveryCode };
  }
  @Get("session")
  @ApiResponse({ status: 200, type: Principal })
  @BrowserRoute("session")
  async current(@Req() req: Request) {
    return this.identity.db.$transaction(async (tx) => {
      const { session, rights } = await this.sessions.current(tx, req, "session", true);
      return this.sessions.view(session, rights);
    });
  }
  @Post("change-password")
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @BrowserRoute("session")
  @ApiBody({ type: ChangeDto })
  async change(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body(createValidationPipe(ChangeDto)) data: ChangeDto,
  ) {
    this.set(res, await this.identity.passwordAction(req, data.currentPassword, data.newPassword));
  }
  @Post("reauthenticate")
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @BrowserRoute("session")
  @ApiBody({ type: CurrentPasswordDto })
  async reauthenticate(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body(createValidationPipe(CurrentPasswordDto)) data: CurrentPasswordDto,
  ) {
    this.set(res, await this.identity.passwordAction(req, data.currentPassword));
  }
  @Post("logout")
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @BrowserRoute("public")
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.identity.logout(req);
    cookie(res, this.sessions.settings, "session", "", 0);
  }
  @Post("logout-all")
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @BrowserRoute("session")
  async logoutAll(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.identity.db.$transaction(async (tx) => {
      const { user } = await this.sessions.current(tx, req, "session", true);
      await this.sessions.revokeAll(tx, user.id);
    });
    cookie(res, this.sessions.settings, "session", "", 0);
  }
  @Post("google")
  @ApiResponse({ status: 200, type: GoogleRedirect })
  @HttpCode(200)
  @BrowserRoute("public")
  @ApiBody({ type: GoogleDto })
  async startGoogle(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body(createValidationPipe(GoogleDto)) data: GoogleDto,
  ) {
    const start = await this.google.begin(req, data);
    cookie(res, this.sessions.settings, "oidc", start.browser, 10 * minute);
    return { authorizationUrl: start.authorizationUrl };
  }
  @Get("google/callback")
  @ApiResponse({ status: 303 })
  @BrowserRoute("public")
  async googleCallback(@Req() req: Request, @Res() res: Response) {
    const browser = readCookie(req, cookieName(this.sessions.settings, "oidc"));
    cookie(res, this.sessions.settings, "oidc", "", 0);
    const result = await this.google.finish(req, browser);
    this.set(res, result);
    res.redirect(303, result.body.administrative ? "/admin" : "/dashboard");
  }
}

@Controller("me")
@ApiTags("identity")
export class AccountController {
  constructor(@Inject(Identity) private readonly identity: Identity) {}
  @Patch("profile")
  @ApiResponse({ status: 200, type: UpdatedProfile })
  @BrowserRoute("session")
  @ApiBody({ type: ProfileDto })
  async profile(@Req() req: Request, @Body(createValidationPipe(ProfileDto)) data: ProfileDto) {
    return this.identity.db.$transaction(async (tx) => {
      const { user } = await this.identity.sessions.current(tx, req, "session", true);
      await tx.user.update({
        where: { id: user.id },
        data: {
          displayName: data.displayName.trim(),
          phone: data.phone,
          city: data.city,
          targetExam: data.targetExam,
          targetYear: data.targetYear,
        },
      });
      return { updated: true };
    });
  }
  @Post("deactivate")
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @BrowserRoute("recent")
  @ApiBody({ type: CloseDto })
  async deactivate(
    @Body(createValidationPipe(CloseDto)) _data: CloseDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.identity.deactivate(req);
    cookie(res, this.identity.sessions.settings, "session", "", 0);
  }
}
