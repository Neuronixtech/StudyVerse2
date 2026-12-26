import { Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";
import { InstitutionAccess } from "../institutions/institution-access.service.js";
import { localDate, notLicensed } from "../institutions/institution.support.js";
import { checkSupply } from "../papers/paper-generation.service.js";
import { normalReuse, requireHistory, yearStarts } from "../questions/question-usage.js";
import type { ReuseDto } from "../questions/question.dto.js";
import { PAGE, type TemplateQuery } from "./blueprint.dto.js";
import {
  editionOut,
  editionSelect,
  placedRules,
  placesOf,
  scopeOf,
  sectionSelect,
  sectionsOf,
  templateNotOffered,
} from "./blueprint.views.js";

/**
 * What an institution may see: the published version of an active template, for an
 * active edition of a category it is licensed for now. Drafts, earlier versions, who
 * wrote a template and where its pattern comes from are never shown.
 */
const offered = (categories: string[]) =>
  ({
    state: "PUBLISHED",
    categoryId: { in: categories },
    blueprint: { isActive: true },
    version: { state: "ACTIVE" },
  }) as const satisfies Prisma.BlueprintVersionWhereInput;

const rowSelect = {
  id: true,
  number: true,
  description: true,
  categoryId: true,
  subjects: true,
  minutes: true,
  presented: true,
  toAnswer: true,
  total: true,
  publishedAt: true,
  version: editionSelect,
  blueprint: { select: { name: true, category: { select: { id: true, name: true } } } },
} as const satisfies Prisma.BlueprintVersionSelect;
type Row = Prisma.BlueprintVersionGetPayload<{ select: typeof rowSelect }>;
const rowOut = ({ id, blueprint, version, categoryId: _category, ...v }: Row) => ({
  ...v,
  versionId: id,
  ...blueprint,
  edition: editionOut(version),
});

@Injectable()
export class ExpertTemplates {
  constructor(@Inject(InstitutionAccess) private readonly access: InstitutionAccess) {}

  list(req: Request, query: TemplateQuery) {
    const offset = query.offset ?? 0;
    return this.access.read(async (tx) => {
      const { categories } = await this.access.entitled(tx, req);
      const ids = categories.map((c) => c.id);
      if (query.categoryId && !ids.includes(query.categoryId)) throw notLicensed();
      const where: Prisma.BlueprintVersionWhereInput = {
        AND: [
          offered(query.categoryId ? [query.categoryId] : ids),
          query.q ? { blueprint: { name: { contains: query.q, mode: "insensitive" } } } : {},
        ],
      };
      const total = await tx.blueprintVersion.count({ where });
      const rows = await tx.blueprintVersion.findMany({
        where,
        orderBy: [{ blueprint: { name: "asc" } }, { id: "asc" }],
        take: PAGE,
        skip: offset,
        select: { ...rowSelect, _count: { select: { sections: true } } },
      });
      const offerings = await tx.offering.findMany({
        where: { id: { in: rows.flatMap((r) => r.subjects) } },
        orderBy: { position: "asc" },
        select: { id: true, label: true },
      });
      return {
        items: rows.map(({ _count, ...r }) => ({
          ...rowOut(r),
          subjects: offerings.filter((o) => r.subjects.includes(o.id)).map((o) => o.label),
          sections: _count.sections,
        })),
        total,
        limit: PAGE,
        offset,
      };
    });
  }

  detail(req: Request, id: string) {
    return this.access.read(async (tx) => {
      const row = await this.template(tx, req, id);
      const { labels } = await placesOf(tx, row);
      const { sections, instructions, maximum, ...rest } = row;
      const { id: edition } = row.version;
      const years = await yearStarts(tx, [edition], localDate(new Date()));
      return {
        ...rowOut(rest),
        instructions,
        maximum,
        sections,
        labels,
        yearStartsOn: years.get(edition) ?? null,
      };
    });
  }

  /** Whether the published questions can fill every section now. Nothing is reserved. */
  async supply(req: Request, id: string, reuse?: ReuseDto) {
    const { template, history } = await this.access.read(async (tx) => {
      const access = await this.access.entitled(tx, req);
      const found = await this.template(tx, req, id);
      const place = { categoryId: found.categoryId, versionId: found.version.id };
      return {
        template: found,
        history: await requireHistory(
          tx,
          access.institution.id,
          place,
          normalReuse(reuse),
          access.now,
        ),
      };
    });
    return checkSupply(
      (work) =>
        this.access.snapshot(async (tx) => {
          await this.template(tx, req, id);
          return work(tx);
        }),
      { ...scopeOf({ ...template, versionId: template.version.id }), history },
      placedRules(template.sections),
    );
  }

  private async template(tx: Transaction, req: Request, id: string) {
    const { categories } = await this.access.entitled(tx, req);
    const row = await tx.blueprintVersion.findFirst({
      where: { id, ...offered(categories.map((c) => c.id)) },
      select: { ...rowSelect, instructions: true, maximum: true, sections: sectionSelect },
    });
    if (!row) throw templateNotOffered();
    return { ...row, sections: sectionsOf(row.sections) };
  }
}
