import { request } from "node:http";
import { Inject, Injectable } from "@nestjs/common";
import type { AppConfig } from "../config/app-config.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import { Unprintable } from "./document-problems.js";

/** The renderer prints one document at a time, and is printing another. */
export class RendererBusy extends Error {}
/** Nobody listens: the renderer is starting again, or is not running. */
export class RendererAbsent extends RendererBusy {}

/** Longer than the renderer allows itself, so that its own answer comes first. */
const TIMEOUT_MS = 150_000;
const MAX_PDF = 100 * 1024 * 1024;

export type Printed = { pdf: Buffer; pages: number; renderer: string };

/** The container that turns finished HTML into a PDF, reached through a shared socket. */
@Injectable()
export class Renderer {
  private readonly socketPath?: string;
  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.socketPath = config.documents.rendererSocket;
  }
  get configured() {
    return this.socketPath !== undefined;
  }

  print(html: string, signal: AbortSignal): Promise<Printed> {
    const { socketPath } = this;
    if (!socketPath) throw new Error("No renderer is configured.");
    return new Promise((resolve, reject) => {
      const body = Buffer.from(html, "utf8");
      const req = request(
        {
          socketPath,
          method: "POST",
          path: "/print",
          headers: { "Content-Type": "text/html; charset=utf-8", "Content-Length": body.length },
          signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        },
        (res) => {
          const parts: Buffer[] = [];
          let size = 0;
          res.on("data", (part: Buffer) => {
            size += part.length;
            if (size > MAX_PDF) res.destroy(new Error("The document is too large."));
            else parts.push(part);
          });
          res.on("error", reject);
          res.on("end", () => {
            const pdf = Buffer.concat(parts, size);
            if (res.statusCode === 503) return reject(new RendererBusy());
            if (res.statusCode === 422 || res.statusCode === 413)
              return reject(
                new Unprintable("not_printable", `The renderer refused: ${res.statusCode}`),
              );
            const pages = Number(res.headers["x-pages"]);
            const renderer = res.headers["x-renderer"];
            if (
              res.statusCode !== 200 ||
              !res.complete ||
              pdf.subarray(0, 5).toString("latin1") !== "%PDF-" ||
              !(pages > 0) ||
              typeof renderer !== "string"
            )
              return reject(new Error(`The renderer answered ${res.statusCode}`));
            resolve({ pdf, pages, renderer: renderer.slice(0, 100) });
          });
        },
      );
      req.on("error", (error: NodeJS.ErrnoException) => {
        const absent = error.code === "ENOENT" || error.code === "ECONNREFUSED";
        reject(absent ? new RendererAbsent("The renderer is not running.") : error);
      });
      req.end(body);
    });
  }
}
