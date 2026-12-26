import { createHash, randomUUID } from "node:crypto";
import { ConflictException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { Request } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";
import { MEDIA_STORAGE, type MediaStorage } from "../questions/question-media.js";
import { mediaUnavailable } from "../questions/question.support.js";
import { audit, stateChanged } from "./institution.support.js";
import type { LogoImage } from "./logo-image.js";

/** New logo versions one institution can store in a day. Every version is kept for good. */
export const LOGOS_PER_DAY = 20;

const logoSelect = {
  id: true,
  sha256: true,
  mimeType: true,
  width: true,
  height: true,
} as const satisfies Prisma.InstitutionLogoSelect;
/** The exact logo a paper prints. A finalized paper keeps this, byte for byte. */
export type PrintedLogo = Prisma.InstitutionLogoGetPayload<{ select: typeof logoSelect }>;

/** What is printed on an institution's papers now, read as one row. */
export function brandingOf(tx: Transaction, institutionId: string) {
  return tx.institution.findUniqueOrThrow({
    where: { id: institutionId },
    select: { name: true, edit: true, logo: { select: logoSelect } },
  });
}

/** A logo as the screens show it: its version and its shape. */
export const logoView = (logo: PrintedLogo | null) =>
  logo && { id: logo.id, width: logo.width, height: logo.height };

const damagedLogo = () =>
  new ConflictException({
    message:
      "The stored logo is missing or damaged. Nothing was put in its place. Contact Photon Educare.",
    code: "logo_unavailable",
  });

/** Institution logos: private, versioned files that are never changed or deleted. */
@Injectable()
export class InstitutionLogos {
  private readonly logger = new Logger(InstitutionLogos.name);
  constructor(@Inject(MEDIA_STORAGE) private readonly storage: MediaStorage | null) {}

  /**
   * Runs a change that may store a logo version. `store` returns the version of the image,
   * which is an earlier one when the institution had the same logo before. The file of a
   * version whose row did not commit is removed again.
   */
  async storing<T>(
    work: (
      store: (
        tx: Transaction,
        institutionId: string,
        userId: string,
        image: LogoImage,
      ) => Promise<string>,
    ) => Promise<T>,
  ): Promise<T> {
    const { storage } = this;
    if (!storage) throw mediaUnavailable();
    let written: string | undefined;
    try {
      return await work(async (tx, institutionId, userId, image) => {
        const { bytes, ...facts } = image;
        const known = await tx.institutionLogo.findUnique({
          where: { institutionId_sha256: { institutionId, sha256: facts.sha256 } },
          select: { ...logoSelect, storageKey: true },
        });
        if (known) {
          // The very same bytes: writing them again repairs a file that was lost.
          if (!(await this.intact(known))) await storage.put(known.storageKey, bytes);
          return known.id;
        }
        const today = await tx.institutionLogo.count({
          where: { institutionId, createdAt: { gt: new Date(Date.now() - 86_400_000) } },
        });
        if (today >= LOGOS_PER_DAY)
          throw new ConflictException({
            message: "The logo was changed too many times today. Try again tomorrow.",
            code: "logo_limit",
          });
        const id = randomUUID();
        const storageKey = `logos/${institutionId}/${id}.png`;
        await storage.put(storageKey, bytes);
        written = storageKey;
        await tx.institutionLogo.create({
          data: {
            ...facts,
            id,
            institutionId,
            byteSize: bytes.length,
            storageKey,
            uploadedById: userId,
          },
        });
        return id;
      });
    } catch (error) {
      if (written) await storage.discard(written).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Makes a version current, or none, for a caller that holds the institution's row locked.
   * The edit counter that the person saw must still be the institution's. Choosing what is
   * already current changes nothing.
   */
  async choose(
    tx: Transaction,
    req: Request,
    userId: string,
    institutionId: string,
    logoId: string | null,
    expectedEdit: number,
  ) {
    const { logo, edit } = await brandingOf(tx, institutionId);
    if (edit !== expectedEdit) throw stateChanged();
    const before = logo?.id ?? null;
    if (before === logoId) return;
    await tx.institution.update({
      where: { id: institutionId },
      data: { logoId, edit: { increment: 1 } },
    });
    await audit(tx, req, userId, logoId ? "logo.replace" : "logo.remove", institutionId, {
      before,
      after: logoId,
    });
  }

  private async load(logo: { storageKey: string; sha256: string }) {
    if (!this.storage) throw mediaUnavailable();
    const bytes = await this.storage.get(logo.storageKey);
    if (createHash("sha256").update(bytes).digest("hex") !== logo.sha256)
      throw new Error("The stored bytes are not the recorded ones.");
    return bytes;
  }

  private intact(logo: { storageKey: string; sha256: string }) {
    return this.load(logo).then(
      () => true,
      () => false,
    );
  }

  /**
   * The bytes of one version of an institution's own logo, checked against their recorded
   * digest. A missing or changed file is reported; no other logo ever stands in for it.
   */
  async bytes(tx: Transaction, institutionId: string, logoId: string) {
    if (!this.storage) throw mediaUnavailable();
    const logo = await tx.institutionLogo.findUnique({
      where: { id_institutionId: { id: logoId, institutionId } },
      select: { ...logoSelect, storageKey: true },
    });
    if (!logo) throw new NotFoundException("Logo was not found.");
    try {
      return { mimeType: logo.mimeType, bytes: await this.load(logo) };
    } catch (error) {
      this.logger.error({ err: error, logoId, institutionId }, "A stored logo is not intact");
      throw damagedLogo();
    }
  }
}
