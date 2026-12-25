import { Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { InstitutionAccess } from "./institution-access.service.js";
import { yearStarts } from "../questions/question-usage.js";
import { licensed, localDate, notLicensed, subscriptionView } from "./institution.support.js";

/** The most published syllabus editions listed for one category. */
const SYLLABI_SHOWN = 50;

/** What a signed-in institution reads. Every query is scoped by the session's institution. */
@Injectable()
export class InstitutionPortal {
  constructor(@Inject(InstitutionAccess) private readonly access: InstitutionAccess) {}

  /**
   * The institution, its subscription and its licensed categories. Available while the
   * subscription is inactive, so the institution sees when access ended and can renew.
   */
  overview(req: Request) {
    return this.access.read(async (tx) => {
      const { institution, subscription } = await this.access.principal(tx, req);
      const licences = await this.access.licences(tx, institution.id);
      return {
        institution: {
          id: institution.id,
          name: institution.name,
          contactEmail: institution.contactEmail,
        },
        subscription: subscriptionView(subscription),
        licensedCategories: licences.map((l) => l.category),
      };
    });
  }

  /** Active licensed categories, for choosing content. Refused unless the subscription is active. */
  categories(req: Request) {
    return this.access.read(async (tx) => {
      const { categories } = await this.access.entitled(tx, req);
      return { items: categories };
    });
  }

  /**
   * One licensed category and its published syllabus editions. Any other category is
   * "not found", whether it exists or not.
   */
  category(req: Request, categoryId: string) {
    return this.access.read(async (tx) => {
      const { categories, now } = await this.access.entitled(tx, req);
      const category = categories.find((c) => c.id === categoryId);
      if (!category) throw notLicensed();
      const versions = await tx.syllabusVersion.findMany({
        // Scoped twice: the requested category, and only within the licence list.
        where: {
          AND: [{ categoryId: category.id }, { categoryId: licensed(categories.map((c) => c.id)) }],
          state: "ACTIVE",
          syllabus: { isActive: true, programme: { isActive: true } },
        },
        orderBy: [
          { syllabus: { academicYear: "desc" } },
          { syllabus: { name: "asc" } },
          { id: "asc" },
        ],
        take: SYLLABI_SHOWN,
        select: {
          id: true,
          edition: true,
          syllabus: {
            select: {
              name: true,
              academicYear: true,
              programme: {
                select: { board: { select: { name: true } }, level: { select: { name: true } } },
              },
            },
          },
          offerings: {
            orderBy: { position: "asc" },
            select: { id: true, label: true, _count: { select: { chapters: true } } },
          },
        },
      });
      const years = await yearStarts(
        tx,
        versions.map((v) => v.id),
        localDate(now),
      );
      return {
        category,
        syllabi: versions.map((v) => ({
          versionId: v.id,
          name: v.syllabus.name,
          academicYear: v.syllabus.academicYear,
          edition: v.edition,
          board: v.syllabus.programme.board?.name ?? null,
          level: v.syllabus.programme.level?.name ?? null,
          yearStartsOn: years.get(v.id) ?? null,
          subjects: v.offerings.map((o) => ({
            id: o.id,
            label: o.label,
            chapterCount: o._count.chapters,
          })),
        })),
      };
    });
  }
}
