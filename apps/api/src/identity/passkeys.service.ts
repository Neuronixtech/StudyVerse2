import { Inject, Injectable } from "@nestjs/common";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { Request } from "express";
import { Sessions } from "./session.service.js";
import { denied, digest, lockUser, minute, randomProof, type Transaction } from "./security.js";

function binary(obj: object, key: string): string {
  const value: unknown = Reflect.get(obj, key);
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw denied();
  return value;
}

@Injectable()
export class Passkeys {
  constructor(@Inject(Sessions) private readonly sessions: Sessions) {}
  private get rpID() {
    return new URL(this.sessions.settings.origin).hostname;
  }
  async begin(
    tx: Transaction,
    user: { id: string; email: string; passkeyRecoveryHash: string | null },
    code?: string,
  ) {
    const saved = await tx.adminPasskey.findUnique({ where: { userId: user.id } });
    const enroll = !!code;
    if (enroll ? digest(code) !== user.passkeyRecoveryHash : !saved) throw denied();
    const options = enroll
      ? await generateRegistrationOptions({
          rpID: this.rpID,
          rpName: "StudyVerse",
          userName: user.email,
          userID: Uint8Array.from(Buffer.from(user.id)),
          attestationType: "none",
          authenticatorSelection: { userVerification: "required" },
        })
      : await generateAuthenticationOptions({
          rpID: this.rpID,
          userVerification: "required",
          allowCredentials: [{ id: saved!.credentialId }],
        });
    const ticket = randomProof();
    await tx.adminPasskeyChallenge.create({
      data: {
        ticketHash: digest(ticket),
        userId: user.id,
        challenge: options.challenge,
        enrollment: enroll,
        expiresAt: new Date(Date.now() + 5 * minute),
      },
    });
    return { ticket, step: enroll ? ("register" as const) : ("authenticate" as const), options };
  }
  async finish(req: Request, ticket: string, input: Record<string, unknown>) {
    if (!ticket) throw denied();
    const db = this.sessions.db;
    return db.$transaction(async (tx) => {
      const where = { ticketHash: digest(ticket) };
      const seen = await tx.adminPasskeyChallenge.findUnique({ where });
      if (!seen) throw denied();
      await lockUser(tx, seen.userId);
      if (
        !(
          await tx.adminPasskeyChallenge.deleteMany({
            where: { ...where, expiresAt: { gt: new Date() } },
          })
        ).count
      )
        throw denied();
      const user = await tx.user.findUniqueOrThrow({
        where: { id: seen.userId },
        include: { passkey: true, roles: { include: { role: true } } },
      });
      if (
        user.status !== "ACTIVE" ||
        !user.emailVerifiedAt ||
        !user.roles.some((r) => ["OWNER", "STAFF"].includes(r.role.key))
      )
        throw denied();
      if (input.type !== "public-key" || !input.response || typeof input.response !== "object")
        throw denied();
      const base = {
        id: binary(input, "id"),
        rawId: binary(input, "rawId"),
        type: "public-key" as const,
        clientExtensionResults: {},
      };
      const params = {
        expectedChallenge: seen.challenge,
        expectedOrigin: this.sessions.settings.origin,
        expectedRPID: this.rpID,
        requireUserVerification: true,
      };
      let recoveryCode: string | undefined;
      const clientDataJSON = binary(input.response, "clientDataJSON");
      if (seen.enrollment) {
        const verified = await verifyRegistrationResponse({
          ...params,
          response: {
            ...base,
            response: {
              clientDataJSON,
              attestationObject: binary(input.response, "attestationObject"),
            },
          },
        }).catch(() => {
          throw denied();
        });
        if (!verified.verified || !verified.registrationInfo) throw denied();
        const key = verified.registrationInfo.credential;
        const data = {
          credentialId: key.id,
          publicKey: Uint8Array.from(key.publicKey),
          counter: BigInt(key.counter),
        };
        await tx.adminPasskey.upsert({
          where: { userId: user.id },
          create: { ...data, userId: user.id },
          update: data,
        });
        recoveryCode = randomProof();
        await tx.user.update({
          where: { id: user.id },
          data: { passkeyRecoveryHash: digest(recoveryCode) },
        });
        await this.sessions.revokeAll(tx, user.id);
        await tx.auditLog.create({
          data: {
            actorUserId: user.id,
            targetType: "User",
            targetId: user.id,
            action: user.passkey ? "passkey.recover" : "passkey.enroll",
          },
        });
      } else {
        if (!user.passkey || user.passkey.credentialId !== base.id) throw denied();
        const verified = await verifyAuthenticationResponse({
          ...params,
          credential: {
            id: user.passkey.credentialId,
            publicKey: Uint8Array.from(user.passkey.publicKey),
            counter: Number(user.passkey.counter),
          },
          response: {
            ...base,
            response: {
              clientDataJSON,
              authenticatorData: binary(input.response, "authenticatorData"),
              signature: binary(input.response, "signature"),
            },
          },
        }).catch(() => {
          throw denied();
        });
        if (!verified.verified) throw denied();
        await tx.adminPasskey.update({
          where: { userId: user.id },
          data: { counter: BigInt(verified.authenticationInfo.newCounter) },
        });
      }
      const session = await this.sessions.issue(tx, user.id, true, req, undefined, new Date());
      await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
      await tx.authEvent.create({
        data: {
          type: "LOGIN_SUCCEEDED",
          method: "PASSWORD",
          userId: user.id,
          metadata: { factor: "webauthn" },
        },
      });
      return { session, recoveryCode };
    });
  }
}
