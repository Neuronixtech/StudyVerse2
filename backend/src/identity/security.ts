import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, createHmac, randomBytes } from "node:crypto";
import * as argon2 from "argon2";
import type { Request, Response } from "express";
import type { AuthConfig } from "./auth-config.js";
import type { Prisma } from "../generated/prisma/client.js";

export type Transaction = Prisma.TransactionClient;
export const minute = 60_000;
export const day = 1440 * minute;
export const randomProof = () => randomBytes(32).toString("base64url");
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const keyed = (cfg: AuthConfig, purpose: string, value: string) =>
  createHmac("sha256", Buffer.from(cfg.auditKey, "hex"))
    .update(purpose + "\0" + value)
    .digest("hex");
export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const denied = () =>
  new UnauthorizedException("Authentication required or credentials invalid.");
export const invalidLink = () => new BadRequestException("This link is invalid or has expired.");
/** An institution's name and account lifecycle belong to the Owner, not to the account. */
export const institutionManaged = () =>
  new ForbiddenException({
    message: "Photon Educare manages this institution account. Contact support to change it.",
    code: "institution_managed",
  });
/** Learner self-registration is closed in this release (AUTH_LEARNER_SIGNUP). */
export const signupClosed = () =>
  new ForbiddenException({
    message: "Self-registration is not available. Photon Educare creates accounts by invitation.",
    code: "signup_closed",
  });
export const isProof = (value: string) => /^[A-Za-z0-9_-]{43}$/.test(value);
export const requireAuthConfig = (config?: AuthConfig) => {
  if (!config) throw new ServiceUnavailableException("Authentication is unavailable.");
  return config;
};
export function readCookie(req: Request, name: string) {
  const matches = (req.headers.cookie ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(name + "="));
  if (matches.length !== 1) return "";
  const value = matches[0].slice(name.length + 1);
  return isProof(value) ? value : "";
}
/** A cookie holding free text (set with res.cookie, so URI-encoded), or "" when absent or ambiguous. */
export function readTextCookie(req: Request, name: string) {
  const matches = (req.headers.cookie ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(name + "="));
  if (matches.length !== 1) return "";
  try {
    return decodeURIComponent(matches[0].slice(name.length + 1));
  } catch {
    return "";
  }
}
export function cookieName(cfg: AuthConfig, purpose = "session") {
  return (cfg.origin.startsWith("https:") ? "__Host-" : "") + "studyverse_" + purpose;
}
export function cookie(
  res: Response,
  cfg: AuthConfig,
  purpose: string,
  value: string,
  maxAge: number,
) {
  res.cookie(cookieName(cfg, purpose), value, {
    httpOnly: true,
    secure: cfg.origin.startsWith("https:"),
    sameSite: "lax",
    path: "/",
    maxAge,
  });
}
export async function lockUser(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
}

const options = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
export function validatePassword(value: string) {
  const length = Array.from(value).length;
  if (
    length < 15 ||
    length > 128 ||
    /^(.)\1+$/u.test(value) ||
    /^(password|qwerty|123456|studyverse)[\d\W]*$/i.test(value)
  )
    throw new BadRequestException("Choose a less predictable password of 15 to 128 characters.");
}

@Injectable()
export class Passwords {
  private busy = 0;
  private dummy?: Promise<string>;
  private async bounded<T>(operation: () => Promise<T>) {
    if (this.busy >= 4) throw new HttpException("Please try again shortly.", 429);
    this.busy++;
    try {
      return await operation();
    } finally {
      this.busy--;
    }
  }
  hash(value: string) {
    validatePassword(value);
    return this.bounded(() => argon2.hash(value, options));
  }
  async verify(hash: string | undefined, value: string) {
    this.dummy ??= argon2.hash(randomProof(), options);
    const target = hash ?? (await this.dummy);
    const ok = await this.bounded(() => argon2.verify(target, value));
    return !!hash && ok;
  }
}
