import { createHash } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import sharp from "sharp";
import { decodeBase64, inspectImage } from "../questions/question-media.js";

export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
/**
 * What may be uploaded, and the size a stored logo is fitted into. A logo is printed at
 * most about 85 mm wide, where 1000 pixels are 300 dots per inch.
 */
export const LOGO_LIMITS = {
  bytes: 2 * 1024 * 1024,
  minSide: 32,
  side: 6000,
  pixels: 20_000_000,
  storedSide: 1000,
} as const;

export const invalidLogo = (message: string) =>
  new BadRequestException({ message, code: "invalid_image" });

// The decoder can only ever open the three accepted formats. Everything else it knows (SVG,
// PDF, TIFF and so on) is switched off for the whole process.
sharp.block({ operation: ["VipsForeignLoad"] });
sharp.unblock({
  operation: ["VipsForeignLoadPngBuffer", "VipsForeignLoadJpegBuffer", "VipsForeignLoadWebpBuffer"],
});
sharp.cache(false);
sharp.concurrency(1);

export type LogoImage = Awaited<ReturnType<typeof normalizeLogo>>;

/**
 * Checks an uploaded logo and draws it again as a PNG, so what is stored is never the
 * uploaded file: no metadata, colour profile, trailing data or second format survives.
 * Its own signature decides what it is, and its declared size is checked before anything
 * is decoded. The proportions and transparency are kept; it is only ever made smaller.
 */
export async function normalizeLogo(data: string, declared: string) {
  const uploaded = decodeBase64(data);
  if (!uploaded?.length) throw invalidLogo("The image data is not valid base64.");
  if (uploaded.length > LOGO_LIMITS.bytes) throw invalidLogo("A logo can be at most 2 MB.");
  const facts = inspectImage(uploaded);
  if (!facts || !LOGO_TYPES.some((type) => type === facts.type))
    throw invalidLogo(
      `Upload a PNG, JPEG or WebP image of at most ${LOGO_LIMITS.side} pixels a side.`,
    );
  if (facts.type !== declared) throw invalidLogo("The file is not the type it claims to be.");
  const { width, height } = facts;
  if (
    Math.max(width, height) > LOGO_LIMITS.side ||
    width * height > LOGO_LIMITS.pixels ||
    Math.min(width, height) < LOGO_LIMITS.minSide
  )
    throw invalidLogo(
      `A logo must be between ${LOGO_LIMITS.minSide} and ${LOGO_LIMITS.side} pixels a side, and at most 20 megapixels.`,
    );
  const input = sharp(uploaded, { limitInputPixels: LOGO_LIMITS.pixels, failOn: "error" });
  let drawn: { data: Buffer; info: { width: number; height: number } };
  try {
    const { pages = 1 } = await input.metadata();
    if (pages > 1) throw invalidLogo("Upload a still image. Animated images cannot be printed.");
    drawn = await input
      .autoOrient()
      .resize({
        width: LOGO_LIMITS.storedSide,
        height: LOGO_LIMITS.storedSide,
        fit: "inside",
        withoutEnlargement: true,
      })
      .toColourspace("srgb")
      .png({ compressionLevel: 9 })
      .timeout({ seconds: 10 })
      .toBuffer({ resolveWithObject: true });
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw invalidLogo("This image is damaged and cannot be read. Export it again and retry.");
  }
  const bytes = drawn.data;
  return {
    bytes,
    mimeType: "image/png",
    width: drawn.info.width,
    height: drawn.info.height,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}
