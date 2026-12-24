import { ServiceUnavailableException } from "@nestjs/common";
import type { TransactionLimits } from "../config/app-config.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { PrismaService } from "./prisma.service.js";

/** Seconds a client is asked to wait before trying a busy operation again. */
export const RETRY_AFTER_SECONDS = 2;

// PostgreSQL conditions that end one transaction without implying anything about the
// data: lock_not_available, query_canceled (statement timeout), deadlock_detected,
// serialization_failure, idle_in_transaction_session_timeout, admin and crash shutdown.
const TRANSIENT_SQLSTATES = new Set([
  "55P03",
  "57014",
  "40P01",
  "40001",
  "25P03",
  "57P01",
  "57P02",
  "57P03",
]);
// Prisma: database unreachable, operation timed out, server closed the connection,
// transaction API (start wait or interactive timeout exceeded), write conflict.
const TRANSIENT_PRISMA = new Set(["P1001", "P1002", "P1008", "P1017", "P2028", "P2034"]);
// The pg driver's own messages for pool acquisition timeouts and lost connections.
const TRANSIENT_DRIVER = [
  "timeout exceeded when trying to connect",
  "Client has encountered a connection error and is not queryable",
  "Connection terminated",
];

const field = (value: unknown, key: string): unknown =>
  value && typeof value === "object" ? Reflect.get(value, key) : undefined;

const ms = (value: number) => String(value) + "ms";

/** True for failures that a later, identical attempt may not meet. */
export function isTransientDatabaseError(error: unknown): boolean {
  const prismaCode = field(error, "code");
  if (typeof prismaCode === "string" && TRANSIENT_PRISMA.has(prismaCode)) return true;
  const cause = field(field(field(error, "meta"), "driverAdapterError"), "cause");
  const sqlState = field(cause, "originalCode") ?? field(cause, "code");
  if (typeof sqlState === "string" && TRANSIENT_SQLSTATES.has(sqlState)) return true;
  const message = field(error, "message");
  return (
    error instanceof Error &&
    typeof message === "string" &&
    TRANSIENT_DRIVER.some((text) => message.includes(text))
  );
}

/** 503 with Retry-After. The transaction was rolled back; nothing was changed. */
export class TransientDatabaseException extends ServiceUnavailableException {
  constructor(cause?: unknown) {
    super(
      {
        message: "The service is busy. Nothing was changed. Try again shortly.",
        code: "database_busy",
        retryAfterSeconds: RETRY_AFTER_SECONDS,
      },
      { cause },
    );
  }
}

/**
 * Runs work in one interactive transaction with bounded waits (AUTHZ-08). The
 * PostgreSQL limits are set with set_config(..., true), so they end with the
 * transaction and never leak to the pooled connection. A transient failure becomes
 * TransientDatabaseException after rollback. Nothing is retried here: work may include
 * caller-supplied steps whose repetition has not been shown to be safe.
 */
export async function boundedTransaction<T>(
  db: PrismaService,
  limits: TransactionLimits,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  isolationLevel?: Prisma.TransactionIsolationLevel,
): Promise<T> {
  try {
    return await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT
          set_config('lock_timeout', ${ms(limits.lockTimeoutMs)}, true),
          set_config('statement_timeout', ${ms(limits.statementTimeoutMs)}, true),
          set_config('idle_in_transaction_session_timeout', ${ms(limits.idleTimeoutMs)}, true)`;
        return work(tx);
      },
      { maxWait: limits.maxWaitMs, timeout: limits.timeoutMs, isolationLevel },
    );
  } catch (error) {
    if (isTransientDatabaseError(error)) throw new TransientDatabaseException(error);
    throw error;
  }
}
