import { HttpException, Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import type { AppConfig } from "../config/app-config.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import { boundedTransaction } from "../database/bounded-transaction.js";
import { PrismaService } from "../database/prisma.service.js";
import { Authorization, type AuthorizedActor } from "../identity/authorization.js";
import type { Transaction } from "../identity/security.js";
import { TAXONOMY_MANAGE, databaseProblem, page, type Page } from "./taxonomy.support.js";

export type Status = "active" | "archived" | "all";
export const statusWhere = (status?: Status) =>
  status === "all" ? {} : { isActive: (status ?? "active") === "active" };

@Injectable()
export class TaxonomyBase {
  constructor(
    @Inject(Authorization) protected readonly auth: Authorization,
    @Inject(PrismaService) protected readonly db: PrismaService,
    @Inject(APP_CONFIG) protected readonly config: AppConfig,
  ) {}

  /**
   * Reads run in one bounded transaction so a page and its total agree. The route guard
   * has already authorized the request against current data.
   */
  protected read<T>(work: (tx: Transaction) => Promise<T>) {
    return boundedTransaction(this.db, this.config.database.transactions, work);
  }

  protected async paged<T>(
    query: Page,
    count: (tx: Transaction) => Promise<number>,
    items: (tx: Transaction, take: number, skip: number) => Promise<T[]>,
  ) {
    const { limit, offset } = page(query);
    return this.read(async (tx) => {
      const total = await count(tx);
      const found = total > offset ? await items(tx, limit, offset) : [];
      return { items: found, total, limit, offset };
    });
  }

  /**
   * Every change: the session and taxonomy.manage are checked again inside the same
   * transaction that writes and audits, so a revoked or denied grant cannot finish a
   * change that started before the revocation committed.
   */
  protected async write<T>(
    req: Request,
    what: string,
    work: (tx: Transaction, actor: AuthorizedActor) => Promise<T>,
    scope: "taxonomy" | "global" = "taxonomy",
  ): Promise<T> {
    try {
      // A global change (the shared exam categories and subjects that courses, tests and
      // products also use) needs the Owner, checked again in this transaction; the route
      // declares the same policy, so this holds even if a route forgot to.
      return await this.auth.mutate(
        req,
        TAXONOMY_MANAGE,
        work,
        scope === "global" ? { policy: "owner" } : {},
      );
    } catch (error) {
      if (error instanceof HttpException) throw error;
      return databaseProblem(error, what);
    }
  }
}
