import {
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
} from "@nestjs/common";
import nodemailer from "nodemailer";
import { Sessions } from "./session.service.js";
import { day, digest, lockUser, minute, randomProof, type Transaction } from "./security.js";
import { renderIdentityMail, type MailKind } from "./mail-templates.js";
export type { MailKind } from "./mail-templates.js";

@Injectable()
export class AuthMail implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private readonly logger = new Logger(AuthMail.name);
  constructor(@Inject(Sessions) private readonly sessions: Sessions) {}
  onModuleInit() {
    if (!this.sessions.config.auth || this.sessions.config.nodeEnv === "test") return;
    this.timer = setInterval(() => {
      if (!this.running)
        this.running = this.drain()
          .catch(() => {
            this.logger.warn("Identity mail dispatch unavailable");
          })
          .finally(() => {
            this.running = undefined;
          });
    }, 3000);
    this.timer.unref();
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }
  async enqueue(tx: Transaction, kind: MailKind, id: string) {
    // The caller holds the user or invitation lock. A leased job is already a pending send.
    const where = {
      aggregateType: "identity",
      aggregateId: id,
      eventType: kind,
      status: "PENDING" as const,
    };
    if (!(await tx.outboxEvent.findFirst({ where, select: { id: true } })))
      await tx.outboxEvent.create({ data: { ...where, payload: {} } });
  }
  async deliver(
    to: string,
    path: string,
    proof: string,
    details: { kind: MailKind; expiresAt: Date },
  ) {
    const cfg = this.sessions.settings;
    const transport = nodemailer.createTransport(cfg.smtpUrl, {
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    // The token stays in the URL fragment, so it never reaches a server log.
    const mail = renderIdentityMail(details.kind, {
      link: cfg.origin + path + "#token=" + proof,
      recipient: to,
      expiresInMs: details.expiresAt.getTime() - Date.now(),
    });
    try {
      await transport.sendMail({
        // Nodemailer encodes and quotes the display name itself.
        from: cfg.fromName ? { name: cfg.fromName, address: cfg.from } : cfg.from,
        to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      });
    } finally {
      transport.close();
    }
  }
  async drain() {
    const db = this.sessions.db;
    await db.authRateBucket.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await db.adminPasskeyChallenge.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await db.oidcTransaction.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    for (let i = 0; i < 10; i++) {
      const message = await db.$transaction(async (tx) => {
        const [row] = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM outbox_events WHERE aggregate_type='identity' AND status='PENDING' AND available_at<=now() ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`;
        if (!row) return null;
        const job = await tx.outboxEvent.update({
          where: { id: row.id },
          data: { attempts: { increment: 1 }, availableAt: new Date(Date.now() + 5 * minute) },
        });
        if (
          job.eventType !== "STAFF_INVITATION" &&
          job.eventType !== "INSTITUTION_INVITATION" &&
          job.eventType !== "PASSWORD_RESET" &&
          job.eventType !== "EMAIL_VERIFICATION"
        )
          throw new Error("Unknown identity mail intent");
        const proof = randomProof();
        const issued = await this.issue(tx, job.eventType, job.aggregateId, job.createdAt, proof);
        if (!issued)
          await tx.outboxEvent.update({
            where: { id: job.id },
            data: { status: "DISPATCHED", dispatchedAt: new Date() },
          });
        return { job, proof, issued };
      });
      if (!message) break;
      if (!message.issued) continue;
      const { job, issued, proof } = message;
      const where = { id: job.id, status: "PENDING" as const, attempts: job.attempts };
      try {
        await this.deliver(issued.email, issued.path, proof, {
          kind: issued.kind,
          expiresAt: issued.expiresAt,
        });
      } catch {
        await db.outboxEvent.updateMany({
          where,
          data: {
            status: job.attempts >= 5 ? "FAILED" : "PENDING",
            lastError: "delivery_failed",
            availableAt: new Date(Date.now() + minute * job.attempts),
          },
        });
        continue;
      }
      await db.$transaction(async (tx) => {
        const marked = await tx.outboxEvent.updateMany({
          where,
          data: { status: "DISPATCHED", dispatchedAt: new Date(), lastError: null },
        });
        if (marked.count && job.eventType === "EMAIL_VERIFICATION")
          await tx.authEvent.create({
            data: { userId: job.aggregateId, type: "EMAIL_VERIFICATION_SENT" },
          });
      });
    }
  }
  private async issue(
    tx: Transaction,
    kind: MailKind,
    id: string,
    requestedAt: Date,
    proof: string,
  ) {
    if (kind === "STAFF_INVITATION") {
      const invite = await tx.adminInvitation.findUnique({ where: { id } });
      if (!invite) return null;
      const changed = await tx.adminInvitation.updateMany({
        where: { id, status: "PENDING", expiresAt: { gt: new Date() } },
        data: { tokenHash: digest(proof) },
      });
      return changed.count
        ? { kind, email: invite.email, path: "/admin/invite", expiresAt: invite.expiresAt }
        : null;
    }
    if (kind === "INSTITUTION_INVITATION") {
      const invite = await tx.institutionInvitation.findUnique({
        where: { id },
        include: { institution: { select: { contactEmail: true } } },
      });
      if (!invite) return null;
      // Only a live invitation of an active institution without an account is sent.
      const changed = await tx.institutionInvitation.updateMany({
        where: {
          id,
          status: "PENDING",
          expiresAt: { gt: new Date() },
          institution: { status: "ACTIVE", userId: null },
        },
        data: { tokenHash: digest(proof) },
      });
      return changed.count
        ? {
            kind,
            email: invite.institution.contactEmail,
            path: "/institution/accept",
            expiresAt: invite.expiresAt,
          }
        : null;
    }
    await lockUser(tx, id);
    const user = await tx.user.findUnique({ where: { id }, include: { credential: true } });
    if (!user || user.status !== "ACTIVE") return null;
    if (kind === "EMAIL_VERIFICATION" && (user.emailVerifiedAt || user.credential)) return null;
    if (
      kind === "PASSWORD_RESET" &&
      (!user.emailVerifiedAt || !user.credential || user.credential.passwordChangedAt > requestedAt)
    )
      return null;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (kind === "EMAIL_VERIFICATION" ? day : 30 * minute));
    await tx.authToken.updateMany({
      where: { userId: id, purpose: kind, consumedAt: null },
      data: { consumedAt: now },
    });
    await tx.authToken.create({
      data: {
        userId: id,
        purpose: kind,
        tokenHash: digest(proof),
        expiresAt,
      },
    });
    return {
      kind,
      email: user.email,
      expiresAt,
      path: kind === "EMAIL_VERIFICATION" ? "/verify-email" : "/reset-password",
    };
  }
}
