// Runs inside the locked-down container, against the running service. See
// infrastructure/scripts/verify-renderer.sh, which also checks the container from outside.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { test } from "node:test";
import { constants, inflateSync } from "node:zlib";

const SOCKET = process.env.RENDERER_SOCKET ?? "/run/renderer/print.sock";
const POLICY = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">`;
const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function call(method, path, body) {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: SOCKET, method, path }, (res) => {
      const parts = [];
      res.on("data", (p) => parts.push(p)).on("end", () =>
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }),
      );
    });
    req.on("error", reject);
    req.end(body);
  });
}
const print = (html) => call("POST", "/print", html);
const code = (answer) => JSON.parse(answer.body.toString()).code;
const chromiums = () =>
  readdirSync("/proc").filter((pid) => {
    try {
      return /^\d+$/.test(pid) && readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("chrom");
    } catch {
      return false;
    }
  }).length;
/** Nothing of a document stays behind: no browser process and no file. */
function clean() {
  assert.equal(chromiums(), 0, "browser processes remain");
  assert.deepEqual(readdirSync("/tmp").filter((f) => !f.startsWith("node-")), [], "files remain");
}

test("prints a document, says how many pages it has and what printed it", async () => {
  const page = `<p style="break-after:page">One <img src="${PIXEL}"></p>`;
  const done = await print(`<!doctype html>${POLICY}<title>T</title>${page.repeat(2)}<p>Three</p>`);
  assert.equal(done.status, 200);
  assert.equal(done.body.subarray(0, 5).toString(), "%PDF-");
  assert.equal(done.headers["x-pages"], "3");
  assert.match(done.headers["x-renderer"], /^chromium\/[\d.]+ fonts\/[0-9a-f]{12}$/);
  clean();
});

test("the same document gives the same file, apart from its dates", async () => {
  const html = `<!doctype html><title>T</title><p>Same &amp; again</p><img src="${PIXEL}">`;
  const without = (b) => b.toString("latin1").replace(/\/(CreationDate|ModDate) \([^)]*\)/g, "");
  const [a, b] = [await print(html), await print(html)];
  assert.equal(without(a.body), without(b.body));
});

test("letters, signs of science and mathematical letters each have a font that draws them", async () => {
  const fonts = `font-family:"Liberation Serif","DejaVu Sans","DejaVu Math TeX Gyre",serif`;
  const text = "R\u00e9sum\u00e9 \u03b1\u03b2\u03a9 \u2264\u2260\u221e \u21cc\u211d \ud835\udc65\ud835\udefc";
  const done = await print(`<!doctype html><p style='${fonts}'>${text}</p>`);
  const used = new Set([...done.body.toString("latin1").matchAll(/\/FontName \/[A-Z]{6}\+([\w-]+)/g)].map((m) => m[1]));
  // Any other font would be the last resort of the system, which prints empty boxes.
  assert.deepEqual([...used].sort(), ["DejaVuMathTeXGyre-Regular", "DejaVuSans", "LiberationSerif"]);
});

/** How often the empty box is printed: it is glyph 0 of every font. */
function boxes(pdf) {
  let found = 0;
  for (let at = pdf.indexOf("stream\n"); at !== -1; at = pdf.indexOf("stream\n", at + 7)) {
    let content;
    try {
      const options = { finishFlush: constants.Z_SYNC_FLUSH };
      content = inflateSync(pdf.subarray(at + 7), options).toString("latin1");
    } catch {
      continue; // The end of a stream, or one that is not compressed.
    }
    for (const [, glyphs] of content.matchAll(/<([0-9A-F]+)> Tj/g))
      // Two bytes for each glyph, or one where the browser draws the bold of a font itself.
      found += glyphs.match(/.{4}|../g).filter((glyph) => /^0+$/.test(glyph)).length;
  }
  return found;
}

test("every character that papers may contain is printed, and none as an empty box", async () => {
  // Mounted by verify-renderer.sh: the list that decides which papers can be finalized.
  const { PRINTABLE, UNPRINTABLE } = await import("/printable.ts");
  const all = PRINTABLE.trim().split(/\s+/).flatMap((range) => {
    const [from, to = from] = range.split("-").map((code) => parseInt(code, 16));
    return Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i));
  });
  assert.ok(all.length > 4000 && !all.some((c) => UNPRINTABLE.test(c)));
  const fonts = `font-family:"Liberation Serif","DejaVu Sans","DejaVu Math TeX Gyre",serif`;
  const page = (text, style = "") => print(`<!doctype html><meta charset="utf-8"><p style='${fonts};${style}'>${text}</p>`);
  const text = all.map((c) => `&#${c.codePointAt(0)};`).join(" ");
  for (const style of ["", "font-weight:bold", "font-style:italic", "font-weight:bold;font-style:italic"])
    assert.equal(boxes((await page(text, style)).body), 0, style);
  // The same check does find a character that the fonts lack.
  assert.ok(boxes((await page("\u0939")).body) > 0);
});

test("scripts of a document never run", async () => {
  // If they ran, the page would be two pages long.
  const add = `document.body.innerHTML='<p style=break-after:page>1</p><p>2</p>'`;
  for (const html of [
    `<body>x<script>${add}</script>`,
    `<body onload="${add}">x`,
    `<body><img src="${PIXEL}" onload="${add}">`,
    `<body><svg onload="${add}"></svg>`,
  ]) {
    const done = await print(`<!doctype html>${html}`);
    assert.equal(done.status, 200);
    assert.equal(done.headers["x-pages"], "1");
  }
});

test("a document reaches no address, by any route, and is refused for trying", async () => {
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(req.url);
    res.end("x");
  });
  await new Promise((resolve) => server.listen(9999, "127.0.0.1", resolve));
  const at = "http://127.0.0.1:9999";
  const attempts = {
    navigation: `${POLICY}<meta http-equiv="refresh" content="0;url=${at}/refresh">x`,
    picture: `<img src="${at}/img">`,
    stylesheet: `<link rel="stylesheet" href="${at}/css">x`,
    "imported style": `<style>@import "${at}/import";</style>x`,
    background: `<p style="background:url(${at}/bg)">x</p>`,
    font: `<style>@font-face{font-family:F;src:url(${at}/font)}p{font-family:F}</style><p>x</p>`,
    frame: `<iframe src="${at}/frame"></iframe>`,
    object: `<object data="${at}/object"></object>`,
    media: `<video src="${at}/video" autoplay></video>`,
    "svg image": `<svg><image href="${at}/svg"/></svg>`,
    prefetch: `<link rel="prefetch" href="${at}/prefetch"><link rel="preconnect" href="${at}">x`,
  };
  try {
    for (const [name, html] of Object.entries(attempts)) {
      const done = await print(`<!doctype html>${html}`);
      assert.deepEqual(hits, [], name);
      // A preconnect or prefetch may simply be ignored; everything else is an error.
      if (name !== "prefetch") assert.equal(done.status, 422, name);
      clean();
    }
  } finally {
    server.close();
  }
});

test("a document reads no file of the container", async () => {
  for (const target of ["file:///etc/passwd", "file:///app/src/server.mjs"])
    for (const html of [
      `<iframe src="${target}"></iframe>`,
      `<object data="${target}"></object>`,
      `<img src="${target}">`,
      `<link rel="stylesheet" href="${target}">x`,
      `<meta http-equiv="refresh" content="0;url=${target}">x`,
    ]) {
      const done = await print(`<!doctype html>${html}`);
      assert.doesNotMatch(done.body.toString("latin1"), /root:|createServer/);
      if (done.status === 200) assert.equal(done.headers["x-pages"], "1");
    }
  clean();
});

test("a picture or font that cannot be shown fails the document", async () => {
  const bad = await print(`<!doctype html><img src="data:image/png;base64,AAAA">`);
  assert.equal(bad.status, 422);
  assert.equal(code(bad), "document");
  const font = `<style>@font-face{font-family:F;src:url(data:font/woff2;base64,AAAA)}p{font-family:F}</style><p>x</p>`;
  assert.equal((await print(`<!doctype html>${font}`)).status, 422);
});

test("one document at a time: another is told to wait", async () => {
  const both = await Promise.all([print("<!doctype html><p>1"), print("<!doctype html><p>2")]);
  assert.deepEqual(both.map((d) => d.status).sort(), [200, 503]);
  assert.equal(code(both.find((d) => d.status === 503)), "busy");
  assert.equal((await print("<!doctype html><p>3")).status, 200);
});

test("it takes documents only, and no more than 64 MB", async () => {
  assert.equal((await call("GET", "/print?url=http://example.test")).status, 404);
  assert.equal((await call("POST", "/print?path=/etc/passwd", "x")).status, 404);
  assert.equal((await call("POST", "/", "x")).status, 404);
  const big = await print(Buffer.alloc(65 * 1024 * 1024, 32)).catch((e) => ({ status: e.code }));
  assert.ok([413, "EPIPE", "ECONNRESET"].includes(big.status), String(big.status));
  assert.equal((await print("<!doctype html><p>after")).status, 200);
});

test("the container is locked down", () => {
  const status = readFileSync("/proc/self/status", "utf8");
  assert.match(status, /^Uid:\s+1000\s/m);
  assert.match(status, /^CapEff:\s+0+$/m);
  assert.match(status, /^CapBnd:\s+0+$/m);
  assert.match(status, /^NoNewPrivs:\s+1$/m);
  assert.match(status, /^Seccomp:\s+2$/m);
  assert.throws(() => writeFileSync("/app/x", "x"), /EROFS|EACCES/);
  // Loopback alone: no route to anywhere.
  const interfaces = readFileSync("/proc/net/dev", "utf8").split("\n").slice(2).filter((l) => l.trim());
  assert.ok(interfaces.every((l) => /^\s*(lo|tunl0|sit0|ip6tnl0|gre0|gretap0|erspan0|ip_vti0|ip6_vti0|ip6gre0):/.test(l)), interfaces.join());
  assert.equal(readFileSync("/proc/net/route", "utf8").trim().split("\n").length, 1);
});
