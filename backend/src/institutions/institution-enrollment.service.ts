import { ConflictException, Inject, Injectable } from "@nestjs/common";
import type { AppConfig } from "../config/app-config.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import { boundedTransaction } from "../database/bounded-transaction.js";
import { PrismaService } from "../database/prisma.service.js";
import { digest, invalidLink, Passwords } from "../identity/security.js";
import type { AcceptInstitutionDto } from "./institution.dto.js";
import { audit, lockInstitution } from "./institution.support.js";

/**
 * Accepting an invitation creates the institution's own account: a new, verified user
 * holding only the INSTITUTION role, with the password the institution chose, bound to
 * the institution. It never converts an existing account. The proof is single-use and
 * expires; a replayed, superseded or expired link is refused.
 */
@Injectable()
export class InstitutionEnrollment {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(Passwords) private readonly passwords: Passwords,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async accept(req: Parameters<typeof audit>[1], input: AcceptInstitutionDto) {
    const where = { tokenHash: digest(input.token) };
    const candidate = await this.db.institutionInvitation.findUnique({ where });
    if (!candidate || candidate.status !== "PENDING" || candidate.expiresAt <= new Date())
      throw invalidLink();
    const passwordHash = await this.passwords.hash(input.newPassword);
    await boundedTransaction(this.db, this.config.database.transactions, async (tx) => {
      const row = await lockInstitution(tx, candidate.institutionId);
      if (row.status !== "ACTIVE" || row.user_id) throw invalidLink();
      const used = await tx.institutionInvitation.updateMany({
        where: { ...where, status: "PENDING", expiresAt: { gt: new Date() } },
        data: { status: "ACCEPTED", acceptedAt: new Date() },
      });
      if (!used.count) throw invalidLink();
      const institution = await tx.institution.findUniqueOrThrow({
        where: { id: candidate.institutionId },
        select: { id: true, name: true, contactEmail: true, normalizedContactEmail: true },
      });
      const email = institution.normalizedContactEmail;
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${email}, 4321))`;
      // Taken since the invitation was sent: refuse rather than attach to that account.
      if (await tx.user.findUnique({ where: { normalizedEmail: email }, select: { id: true } }))
        throw new ConflictException({
          message:
            "This email already has an account. Contact Photon Educare to finish setting up access.",
          code: "account_collision",
        });
      const user = await tx.user.create({
        data: {
          email: institution.contactEmail,
          normalizedEmail: email,
          displayName: institution.name.slice(0, 160),
          emailVerifiedAt: new Date(),
          credential: { create: { passwordHash } },
          roles: { create: { role: { connect: { key: "INSTITUTION" } } } },
        },
        select: { id: true },
      });
      await tx.institution.update({ where: { id: institution.id }, data: { userId: user.id } });
      await tx.authEvent.create({ data: { userId: user.id, type: "ACCOUNT_REGISTERED" } });
      await audit(tx, req, user.id, "invitation.accept", institution.id, {
        invitationId: candidate.id,
      });
    });
  }
}
