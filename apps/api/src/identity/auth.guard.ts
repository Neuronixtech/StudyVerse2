import {
  applyDecorators,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  SetMetadata,
  UnsupportedMediaTypeException,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request, Response } from "express";
import { ApiCookieAuth, ApiResponse } from "@nestjs/swagger";
import { Sessions, type SessionPolicy } from "./session.service.js";
import { keyed, normalizeEmail } from "./security.js";

const access = "studyverse:access";
export const HealthRoute = () => SetMetadata(access, "health");
export const BrowserRoute = (policy: SessionPolicy | "public") =>
  applyDecorators(
    SetMetadata(access, policy),
    ...(policy === "public"
      ? []
      : [
          ApiCookieAuth("browserSession"),
          ApiResponse({ status: 401, description: "Invalid or expired session" }),
        ]),
    ApiResponse({ status: 400, description: "Invalid request or proof" }),
    ApiResponse({ status: 403, description: "Forbidden" }),
    ApiResponse({ status: 429, description: "Rate limit exceeded" }),
  );
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(Sessions) private readonly sessions: Sessions,
  ) {}
  async canActivate(context: ExecutionContext) {
    const policy = this.reflector.getAllAndOverride<SessionPolicy | "health" | "public">(access, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (policy === "health") return true;
    const http = context.switchToHttp();
    const req = http.getRequest<Request>(),
      res = http.getResponse<Response>();
    res.set("Cache-Control", "private, no-store");
    if (!policy) throw new ForbiddenException();
    const cfg = this.sessions.settings;
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      if (
        req.get("origin") !== cfg.origin ||
        req.get("x-studyverse-request") !== "1" ||
        (req.get("sec-fetch-site") && req.get("sec-fetch-site") !== "same-origin")
      )
        throw new ForbiddenException();
      if (!req.is("application/json")) throw new UnsupportedMediaTypeException();
    }
    const action = context.getHandler().name;
    const ip = req.ip ?? "unknown";
    await this.limit("ip:" + ip, 240, 60, res);
    if (req.method !== "GET") {
      await this.limit(action + ":ip:" + ip, 45, 900, res);
      const email: unknown = req.body?.email;
      if (typeof email === "string" && email.length <= 320) {
        const mail = ["register", "forgot", "resend"].includes(action);
        await this.limit(
          action + ":email:" + normalizeEmail(email),
          mail ? 3 : 5,
          mail ? 3600 : 900,
          res,
        );
      }
    }
    if (policy !== "public") {
      const proof = this.sessions.proof(req);
      if (proof && req.method !== "GET")
        await this.limit(action + ":session:" + proof, 10, 900, res);
      await this.sessions.current(this.sessions.db, req, policy);
    }
    return true;
  }
  private async limit(label: string, max: number, seconds: number, res: Response) {
    const key = keyed(this.sessions.settings, "rate", label);
    const [bucket] = await this.sessions.db.$queryRaw<{ hits: number; expires_at: Date }[]>`
      INSERT INTO auth_rate_buckets (key,hits,expires_at) VALUES (${key},1,now()+make_interval(secs=>${seconds}::int))
      ON CONFLICT (key) DO UPDATE SET
        hits=CASE WHEN auth_rate_buckets.expires_at<=now() THEN 1 ELSE LEAST(auth_rate_buckets.hits+1,${max + 1}::int) END,
        expires_at=CASE WHEN auth_rate_buckets.expires_at<=now() THEN EXCLUDED.expires_at ELSE auth_rate_buckets.expires_at END
      RETURNING hits,expires_at`;
    if (bucket.hits > max) {
      res.set(
        "Retry-After",
        String(Math.max(1, Math.ceil((bucket.expires_at.getTime() - Date.now()) / 1000))),
      );
      throw new HttpException("Please try again later.", 429);
    }
  }
}
