import { deflateSync } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { inspectImage } from "../questions/question-media.js";
import { LOGO_LIMITS, normalizeLogo } from "./logo-image.js";

const RED = { r: 200, g: 20, b: 30, alpha: 1 };
const canvas = (width: number, height: number, background = RED) =>
  sharp({ create: { width, height, channels: 4, background } });
const send = (bytes: Buffer, type = "image/png") => normalizeLogo(bytes.toString("base64"), type);
const refused = (bytes: Buffer, reason: RegExp, type = "image/png") =>
  expect(send(bytes, type)).rejects.toThrow(reason);
/** A PNG chunk with its real checksum. */
function chunk(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}
const pixel = async (png: Buffer, left: number, top: number) => [
  ...(await sharp(png).extract({ left, top, width: 1, height: 1 }).ensureAlpha().raw().toBuffer()),
];

describe("Logo images", () => {
  it.each(["png", "jpeg", "webp"] as const)(
    "stores a %s as a PNG of the same shape",
    async (type) => {
      const logo = await send(await canvas(400, 100).toFormat(type).toBuffer(), "image/" + type);
      expect(logo).toMatchObject({ mimeType: "image/png", width: 400, height: 100 });
      expect(logo.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(inspectImage(logo.bytes)).toEqual({ type: "image/png", width: 400, height: 100 });
    },
  );

  it("keeps the proportions of a large logo, and never enlarges a small one", async () => {
    const wide = await send(await canvas(3000, 1500).png().toBuffer());
    expect(wide).toMatchObject({ width: LOGO_LIMITS.storedSide, height: 500 });
    const tall = await send(await canvas(600, 2400).png().toBuffer());
    expect(tall).toMatchObject({ width: 250, height: 1000 });
    expect(await send(await canvas(40, 32).png().toBuffer())).toMatchObject({
      width: 40,
      height: 32,
    });
  });

  it("keeps transparency", async () => {
    const clear = { r: 0, g: 0, b: 0, alpha: 0 };
    const badge = await canvas(40, 40).png().toBuffer();
    for (const type of ["png", "webp"] as const) {
      const file = await canvas(100, 100, clear)
        .composite([{ input: badge, left: 30, top: 30 }])
        .toFormat(type, type === "webp" ? { lossless: true } : {})
        .toBuffer();
      const { bytes } = await send(file, "image/" + type);
      expect((await pixel(bytes, 2, 2))[3]).toBe(0);
      expect(await pixel(bytes, 50, 50)).toEqual([200, 20, 30, 255]);
    }
  });

  it("applies the orientation of a photograph and drops its metadata", async () => {
    const photo = await canvas(300, 100)
      .jpeg()
      .withExif({ IFD0: { Copyright: "PRIVATE-OWNER" } })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const { bytes, width, height } = await send(photo, "image/jpeg");
    expect({ width, height }).toEqual({ width: 100, height: 300 });
    const { exif, icc, xmp, orientation } = await sharp(bytes).metadata();
    expect({ exif, icc, xmp, orientation }).toEqual({});
  });

  it("stores nothing that was hidden after the image", async () => {
    const png = await canvas(50, 50).png().toBuffer();
    const { bytes } = await send(Buffer.concat([png, Buffer.from("<script>alert(1)</script>")]));
    expect(bytes.includes("script")).toBe(false);
    // The same picture is the same version, whatever came with it.
    expect(bytes).toEqual((await send(png)).bytes);
  });

  it("refuses every other format, and files that claim to be something else", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="99" height="99"/>');
    await refused(svg, /PNG, JPEG or WebP/);
    await refused(await canvas(50, 50).gif().toBuffer(), /PNG, JPEG or WebP/);
    await refused(await canvas(50, 50).tiff().toBuffer(), /PNG, JPEG or WebP/);
    await refused(Buffer.from("%PDF-1.7 not an image at all"), /PNG, JPEG or WebP/);
    await refused(await canvas(50, 50).jpeg().toBuffer(), /not the type it claims/);
    await expect(normalizeLogo("not base64!", "image/png")).rejects.toThrow(/base64/);
    await expect(normalizeLogo("", "image/png")).rejects.toThrow(/base64/);
    // Even if a check above were passed, the decoder itself opens nothing else.
    for (const other of [svg, await canvas(50, 50).gif().toBuffer()])
      await expect(sharp(other).metadata()).rejects.toThrow();
  });

  it("refuses files that are too large, too small or damaged", async () => {
    await refused(Buffer.alloc(LOGO_LIMITS.bytes + 1), /at most 2 MB/);
    await refused(await canvas(400, 31).png().toBuffer(), /between 32 and 6000 pixels/);
    await refused(await canvas(6001, 40).png().toBuffer(), /between 32 and 6000 pixels/);
    for (const type of ["png", "jpeg", "webp"] as const) {
      const noise = sharp({
        create: {
          width: 200,
          height: 200,
          channels: 3,
          background: RED,
          noise: { type: "gaussian", mean: 128, sigma: 60 },
        },
      });
      const whole = await noise.toFormat(type).toBuffer();
      await refused(
        whole.subarray(0, whole.length >> 1),
        /damaged|PNG, JPEG or WebP/,
        "image/" + type,
      );
    }
    // A true signature and header, then anything.
    const head = (await canvas(64, 64).png().toBuffer()).subarray(0, 33);
    await refused(Buffer.concat([head, Buffer.from("not pixels at all")]), /damaged/);
  });

  it("refuses a small file that would unpack into a huge image, before unpacking it", async () => {
    const bomb = (width: number, height: number) => {
      const header = Buffer.alloc(13);
      header.writeUInt32BE(width, 0);
      header.writeUInt32BE(height, 4);
      header.set([8, 6, 0, 0, 0], 8);
      return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk("IHDR", header),
        chunk("IDAT", deflateSync(Buffer.alloc(1_000_000))),
        chunk("IEND", Buffer.alloc(0)),
      ]);
    };
    await refused(bomb(60_000, 60_000), /PNG, JPEG or WebP/);
    await refused(bomb(9000, 4000), /between 32 and 6000 pixels/);
    // Each side is allowed, together they are not.
    await refused(bomb(5900, 5900), /at most 20 megapixels/);
    // Pixels that the file does not contain.
    await refused(bomb(4000, 4000), /damaged/);
  });

  it("refuses animated images", async () => {
    const frames = Buffer.alloc(40 * 80 * 3, 90);
    frames.fill(200, 40 * 40 * 3);
    const animated = await sharp(frames, {
      raw: { width: 40, height: 80, channels: 3, pageHeight: 40 },
    })
      .webp({ loop: 0, delay: [100, 100] })
      .toBuffer();
    await refused(animated, /still image/, "image/webp");
  });
});
