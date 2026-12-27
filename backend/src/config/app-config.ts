// class-transformer's decorators use reflect-metadata, and this module runs before
// Nest (which would otherwise load the polyfill) starts.
import "reflect-metadata";
import { readAuthConfig, type AuthConfig } from "../identity/auth-config.js";
import { plainToInstance, Transform, Type } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
  Validate,
  ValidatorConstraint,
  validateSync,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from "class-validator";

export const NODE_ENVS = ["development", "test", "production"] as const;
export type NodeEnv = (typeof NODE_ENVS)[number];

export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Validated, typed settings for the API process. Built once at startup. */
export interface AppConfig {
  nodeEnv: NodeEnv;
  auth?: AuthConfig;
  http: {
    host: string;
    port: number;
    /** Largest accepted JSON body (Backend_architecture.md §9.7). */
    jsonBodyLimit: string;
    /** Exact origins allowed for cross-origin browser requests; empty = same-origin only. */
    corsOrigins: string[];
    /** Express "trust proxy": false, true, or the number of proxy hops (Caddy = 1). */
    trustProxy: boolean | number;
  };
  log: { level: LogLevel };
  database: {
    url: string;
    poolMax: number;
    connectTimeoutMs: number;
    /** Bounds for authorization and Staff administration transactions (AUTHZ-08). */
    transactions: TransactionLimits;
  };
  health: { databaseTimeoutMs: number };
  swagger: { enabled: boolean };
  /**
   * Question bank images (Phase 5). Without a directory, uploads and image reads answer
   * 503 media_unavailable; everything else works.
   */
  media: { storageDir?: string };
  /**
   * The socket of the container that prints PDF documents. Without it, or without media
   * storage, asking for a document answers 503 documents_unavailable.
   */
  documents: { rendererSocket?: string };
}

/**
 * Bounds applied to each authorization transaction. maxWaitMs limits waiting for a
 * pooled connection to start it; timeoutMs limits the whole interactive transaction.
 * The PostgreSQL timeouts are set for that transaction only (SET LOCAL semantics).
 */
export interface TransactionLimits {
  maxWaitMs: number;
  timeoutMs: number;
  lockTimeoutMs: number;
  statementTimeoutMs: number;
  idleTimeoutMs: number;
}

/** Fixed rather than configurable: no endpoint needs large JSON bodies (§9.7). */
export const JSON_BODY_LIMIT = "100kb";
/**
 * The exceptions: uploads of a question image or an institution's logo carry their bytes
 * base64-encoded in JSON (the API accepts JSON only). Images are at most 3 MiB, about
 * 4 MiB encoded.
 */
export const MEDIA_UPLOAD_PATHS = [
  "/api/v1/admin/question-bank/media",
  "/api/v1/admin/institutions/:id/logo",
  "/api/v1/institution/branding/logo",
];
export const MEDIA_UPLOAD_BODY_LIMIT = "5mb";

@ValidatorConstraint({ name: "isPostgresUrl" })
class IsPostgresUrl implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== "string") return false;
    try {
      const url = new URL(value);
      return (
        (url.protocol === "postgresql:" || url.protocol === "postgres:") && url.hostname !== ""
      );
    } catch {
      return false;
    }
  }
  defaultMessage(args: ValidationArguments): string {
    // Never echo the value: connection strings contain passwords.
    return `${args.property} must be a postgresql:// connection URL`;
  }
}

const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i;

@ValidatorConstraint({ name: "isOriginList" })
class IsOriginList implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === "string" && splitList(value).every((origin) => ORIGIN.test(origin));
  }
  defaultMessage(args: ValidationArguments): string {
    return `${args.property} must be a comma-separated list of exact origins such as https://studyverse.example (no paths or wildcards)`;
  }
}

const parseBoolean = (value: unknown): unknown =>
  value === "true" ? true : value === "false" ? false : value;

const splitList = (value: string): string[] =>
  value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

/** The environment variables the API reads, with their rules and defaults. */
class EnvironmentVariables {
  @IsIn(NODE_ENVS)
  NODE_ENV!: NodeEnv;

  @IsString()
  @MinLength(1)
  HOST = "127.0.0.1";

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3001;

  @IsIn(LOG_LEVELS)
  LOG_LEVEL: LogLevel = "info";

  @Validate(IsPostgresUrl)
  DATABASE_URL!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  DATABASE_POOL_MAX: number = 10;

  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(60_000)
  DATABASE_CONNECT_TIMEOUT_MS: number = 5_000;

  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(30_000)
  HEALTH_DB_TIMEOUT_MS: number = 2_000;

  // Starting values for AUTHZ-08, measured by contention tests rather than production load.
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(60_000)
  AUTHZ_TX_MAX_WAIT_MS: number = 3_000;

  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(120_000)
  AUTHZ_TX_TIMEOUT_MS: number = 10_000;

  @Type(() => Number)
  @IsInt()
  @Min(10)
  @Max(60_000)
  AUTHZ_LOCK_TIMEOUT_MS: number = 2_000;

  @Type(() => Number)
  @IsInt()
  @Min(10)
  @Max(120_000)
  AUTHZ_STATEMENT_TIMEOUT_MS: number = 5_000;

  @Type(() => Number)
  @IsInt()
  @Min(10)
  @Max(120_000)
  AUTHZ_IDLE_TIMEOUT_MS: number = 5_000;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => parseBoolean(value))
  @IsBoolean({ message: "SWAGGER_ENABLED must be true or false" })
  SWAGGER_ENABLED?: boolean;

  @Validate(IsOriginList)
  CORS_ORIGINS = "";

  @Matches(/^(true|false|[0-9]{1,2})$/, {
    message: "TRUST_PROXY must be true, false or a number of proxy hops",
  })
  TRUST_PROXY = "false";

  @IsOptional()
  @Matches(/^\/[A-Za-z0-9._/-]{1,250}$/, {
    message: "MEDIA_STORAGE_DIR must be an absolute directory path",
  })
  MEDIA_STORAGE_DIR?: string;

  // A socket file rather than an address: the renderer has no network.
  @IsOptional()
  @Matches(/^\/[A-Za-z0-9._/-]{1,90}$/, {
    message: "DOCUMENT_RENDERER_SOCKET must be an absolute path",
  })
  DOCUMENT_RENDERER_SOCKET?: string;
}

const KNOWN_KEYS = Object.keys(new EnvironmentVariables()).concat([
  "NODE_ENV",
  "DATABASE_URL",
  "SWAGGER_ENABLED",
  "MEDIA_STORAGE_DIR",
  "DOCUMENT_RENDERER_SOCKET",
]);

export class ConfigValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment configuration:\n  - ${problems.join("\n  - ")}`);
    this.name = "ConfigValidationError";
  }
}

/**
 * Validates the environment and returns typed settings. Throws ConfigValidationError
 * naming every invalid variable. Values are never included in the error: they can be
 * secrets.
 */
export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const known = Object.fromEntries(
    [...new Set(KNOWN_KEYS)].filter((key) => env[key] !== undefined).map((key) => [key, env[key]]),
  );
  const vars = plainToInstance(EnvironmentVariables, known);
  const errors = validateSync(vars, { forbidUnknownValues: true });
  if (errors.length > 0) {
    throw new ConfigValidationError(
      errors.flatMap((error) => Object.values(error.constraints ?? {})).toSorted(),
    );
  }

  const trustProxy =
    vars.TRUST_PROXY === "true"
      ? true
      : vars.TRUST_PROXY === "false"
        ? false
        : Number(vars.TRUST_PROXY);

  const auth = readAuthConfig(env);
  return {
    ...(auth ? { auth } : {}),
    nodeEnv: vars.NODE_ENV,
    http: {
      host: vars.HOST,
      port: vars.PORT,
      jsonBodyLimit: JSON_BODY_LIMIT,
      corsOrigins: splitList(vars.CORS_ORIGINS),
      trustProxy,
    },
    log: { level: vars.LOG_LEVEL },
    database: {
      url: vars.DATABASE_URL,
      poolMax: vars.DATABASE_POOL_MAX,
      connectTimeoutMs: vars.DATABASE_CONNECT_TIMEOUT_MS,
      transactions: {
        maxWaitMs: vars.AUTHZ_TX_MAX_WAIT_MS,
        timeoutMs: vars.AUTHZ_TX_TIMEOUT_MS,
        lockTimeoutMs: vars.AUTHZ_LOCK_TIMEOUT_MS,
        statementTimeoutMs: vars.AUTHZ_STATEMENT_TIMEOUT_MS,
        idleTimeoutMs: vars.AUTHZ_IDLE_TIMEOUT_MS,
      },
    },
    health: { databaseTimeoutMs: vars.HEALTH_DB_TIMEOUT_MS },
    // API docs are on by default except in production (§9.7).
    swagger: { enabled: vars.SWAGGER_ENABLED ?? vars.NODE_ENV !== "production" },
    media: vars.MEDIA_STORAGE_DIR ? { storageDir: vars.MEDIA_STORAGE_DIR } : {},
    documents: vars.DOCUMENT_RENDERER_SOCKET
      ? { rendererSocket: vars.DOCUMENT_RENDERER_SOCKET }
      : {},
  };
}
