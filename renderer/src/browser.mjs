import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { arrange } from "./arrange.mjs";

/** A document that cannot be printed as it is. Asking again would not help. */
export class DocumentProblem extends Error {}

const FONTS = "/usr/share/fonts/documents";
const fonts = createHash("sha256");
for (const file of readdirSync(FONTS).sort()) fonts.update(file).update(readFileSync(join(FONTS, file)));
const FONT_VERSION = fonts.digest("hex").slice(0, 12);

/** Every process of a browser. A health check, for example, is none of them. */
const browserProcesses = () =>
  readdirSync("/proc").filter((pid) => {
    try {
      return /^\d+$/.test(pid) && readFileSync(`/proc/${pid}/comm`, "utf8").startsWith("chrome");
    } catch {
      return false;
    }
  });

/** Ends whatever is left of a browser and empties the temporary folder. */
export function sweep() {
  for (const pid of browserProcesses())
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {
      // It ended by itself.
    }
  for (const name of readdirSync(tmpdir())) rmSync(join(tmpdir(), name), { recursive: true, force: true });
}

/**
 * True when a page's process runs inside Chromium's own sandbox: in a process namespace of
 * its own, with a system call filter that is stricter than the container's. Chromium
 * refuses to start when it cannot build the sandbox; this proves that it did.
 */
function sandboxed() {
  const status = (pid) => {
    try {
      // Chromium rewrites the arguments of its processes with spaces in between.
      const args = readFileSync(`/proc/${pid}/cmdline`, "utf8").split(/[\0 ]/);
      if (args.includes("--no-sandbox")) return "off";
      if (!args.includes("--type=renderer")) return "other";
      const text = readFileSync(`/proc/${pid}/status`, "utf8");
      const spaces = /^NSpid:\s+(.+)$/m.exec(text)?.[1].split(/\s+/).length ?? 0;
      const filters = Number(/^Seccomp_filters:\s+(\d+)$/m.exec(text)?.[1] ?? 0);
      return spaces > own.spaces && filters > own.filters ? "on" : "off";
    } catch {
      return "other";
    }
  };
  const text = readFileSync("/proc/self/status", "utf8");
  const own = {
    spaces: /^NSpid:\s+(.+)$/m.exec(text)[1].split(/\s+/).length,
    filters: Number(/^Seccomp_filters:\s+(\d+)$/m.exec(text)[1]),
  };
  const found = browserProcesses().map(status);
  return found.includes("on") && !found.includes("off");
}

/**
 * Prints one document in a browser of its own. Its scripts never run, and it can load
 * nothing: everything it shows is embedded. The caller sweeps afterwards.
 */
export async function print(html) {
  const browser = await chromium.launch({
    chromiumSandbox: true,
    timeout: 20_000,
    // Nothing of the container's settings, which a platform may add to.
    env: { HOME: process.env.HOME ?? "/tmp", PATH: process.env.PATH ?? "" },
  });
  let requested = 0;
  const outside = () => new DocumentProblem("The document asked for something that is not embedded.");
  try {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      offline: true,
      acceptDownloads: false,
      serviceWorkers: "block",
      viewport: { width: 1000, height: 1000 },
    });
    // A content policy does not stop a page from navigating. This does.
    await context.route("**/*", (route) => {
      requested++;
      return route.abort();
    });
    const page = await context.newPage();
    await page.emulateMedia({ media: "print" });
    await page.setContent(html, { waitUntil: "load", timeout: 30_000 });
    if (!sandboxed()) throw new Error("Chromium's sandbox is not active.");
    const { problem } = await page.evaluate(arrange);
    if (problem) throw new DocumentProblem(problem);
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, tagged: true });
    // Checked last, so that an attempt made while printing counts too.
    if (requested || page.url() !== "about:blank") throw outside();
    return {
      pdf,
      pages: pdf.toString("latin1").match(/\/Type \/Page\b/g)?.length ?? 0,
      renderer: `chromium/${browser.version()} fonts/${FONT_VERSION}`,
    };
  } catch (error) {
    // A page that tries to leave also breaks what was being done with it.
    throw requested ? outside() : error;
  } finally {
    await browser.close().catch(() => undefined);
  }
}
