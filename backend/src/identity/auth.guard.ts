import {
  applyDecorators,
  ForbiddenException,
  SetMetadata,
  HttpException,
  Inject,
  Injectable,
  UnsupportedMediaTypeException,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { browserAccess, resolvePolicy } from "./access-policy.js";
import type { Request, Response } from "express";
import { ApiCookieAuth, ApiResponse } from "@nestjs/swagger";
import { Sessions, type SessionPolicy } from "./session.service.js";
import { keyed, normalizeEmail } from "./security.js";
import { Authorization } from "./authorization.js";

export { HealthRoute, RequirePermissions } from "./access-policy.js";
export const BrowserRoute = (policy: SessionPolicy | "public") =>
  applyDecorators(
    browserAccess(policy),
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
// Change limits, per action (route handler), for each 15 minutes: one bucket per action
// and session, and one per action and client IP. They are not shared across actions.
// The default suits account and Staff actions; "editing" is for authenticated
// content-management routes, where one person legitimately makes many small changes (a
// syllabus has hundreds of topics). It never applies to public routes, and the request
// limit per IP for each minute (all routes together) is unchanged.
const RATE_TIER = "studyverse:rate-tier";
export const CHANGE_LIMITS = {
  default: { session: 10, ip: 45 },
  editing: { session: 300, ip: 600 },
} as const;
export type RateTier = keyof typeof CHANGE_LIMITS;
export const EditingRoute = () => SetMetadata(RATE_TIER, "editing");
export function rateTier(handler: object, controller: object, policy: string): RateTier {
  const declared: unknown =
    Reflect.getMetadata(RATE_TIER, handler) ?? Reflect.getMetadata(RATE_TIER, controller);
  return declared === "editing" && policy !== "public" ? "editing" : "default";
}
// The bucket name for an action. Default-tier names are the handler name, as before.
// Editing-tier names carry the tier and controller, so an editing route never shares a
// bucket (and so a higher limit) with a default-tier handler of the same name.
export function rateAction(tier: RateTier, controller: object, handler: object) {
  return tier === "editing" ? `editing:${nameOf(controller)}.${nameOf(handler)}` : nameOf(handler);
}
function nameOf(target: object) {
  const name: unknown = Reflect.get(target, "name");
  return typeof name === "string" ? name : "";
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Authorization) private readonly authorization: Authorization,
  ) {}
  async canActivate(context: ExecutionContext) {
    const { access: policy } = resolvePolicy(context.getClass(), context.getHandler());
    if (policy === "health") return true;
    const http = context.switchToHttp();
    const req = http.getRequest<Request>(),
      res = http.getResponse<Response>();
    res.set("Cache-Control", "private, no-store");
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
    const tier = rateTier(context.getHandler(), context.getClass(), policy);
    const action = rateAction(tier, context.getClass(), context.getHandler());
    const ip = req.ip ?? "unknown";
    const changes = CHANGE_LIMITS[tier];
    await this.limit("ip:" + ip, 240, 60, res);
    if (req.method !== "GET") {
      await this.limit(action + ":ip:" + ip, changes.ip, 900, res);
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
        await this.limit(action + ":session:" + proof, changes.session, 900, res);
      await this.authorization.authorize(context);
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
