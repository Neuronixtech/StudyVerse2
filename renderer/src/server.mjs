import { chmodSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { DocumentProblem, print, sweep } from "./browser.mjs";

/**
 * Turns finished HTML into a PDF. It listens on a socket file that only the API shares:
 * the container has no network. It takes HTML and nothing else, no address and no path,
 * and prints one document at a time.
 */
const SOCKET = process.env.RENDERER_SOCKET ?? "/run/renderer/print.sock";
const MAX_BYTES = 64 * 1024 * 1024;
const TIMEOUT_MS = Number(process.env.RENDERER_TIMEOUT_MS ?? 90_000);

const log = (event, details = {}) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...details }));

/** One document, within the time limit. No process and no file of it remains. */
async function run(html) {
  let timer;
  const work = print(html);
  // After a timeout the sweep below ends it, and nobody waits for how.
  work.catch(() => undefined);
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("The time limit was reached.")), TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    sweep();
  }
}

let busy = false;
let renderer;

async function read(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > MAX_BYTES) return null;
    parts.push(part);
  }
  return Buffer.concat(parts, size).toString("utf8");
}

const server = createServer(async (req, res) => {
  const refuse = (status, code) => {
    res.writeHead(status, { "Content-Type": "application/json", Connection: "close" });
    res.end(JSON.stringify({ code }));
  };
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ renderer, busy }));
  }
  if (req.method !== "POST" || req.url !== "/print") return refuse(404, "not_found");
  if (busy) return refuse(503, "busy");
  busy = true;
  const started = Date.now();
  try {
    const html = await read(req);
    if (html === null) return refuse(413, "too_large");
    const done = await run(html);
    log("printed", { ms: Date.now() - started, pages: done.pages, bytes: done.pdf.length });
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": done.pdf.length,
      "X-Pages": done.pages,
      "X-Renderer": done.renderer,
    });
    res.end(done.pdf);
  } catch (error) {
    // The reason only, never the content of a document.
    const known = error instanceof DocumentProblem;
    log("failed", { ms: Date.now() - started, reason: String(error?.message ?? error).split("\n")[0] });
    if (!res.headersSent && !res.destroyed) refuse(known ? 422 : 500, known ? "document" : "failed");
  } finally {
    busy = false;
  }
});

// Prove that everything works, Chromium's sandbox first of all, before accepting work.
// There is no way to switch the sandbox off: without it this service does not start.
try {
  sweep();
  ({ renderer } = await run("<!doctype html><title>Self test</title><p>Ready</p>"));
} catch (error) {
  log("not_started", { reason: String(error?.message ?? error).slice(0, 2000) });
  process.exit(1);
}
rmSync(SOCKET, { force: true });
server.requestTimeout = 60_000;
server.listen(SOCKET, () => {
  chmodSync(SOCKET, 0o600);
  log("ready", { renderer });
});
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    sweep();
    process.exit(0);
  });
