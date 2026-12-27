import { createHash } from "node:crypto";
import sharp from "sharp";
import type { MediaStorage } from "../questions/question-media.js";
import type { ImageSize, Picture, Pictures, Place } from "./document-content.js";
import { Unprintable } from "./document-problems.js";

/** Print sizes in points: at most this wide, and never enlarged beyond 96 pixels an inch. */
const WIDTH: Record<Place, Record<ImageSize, number>> = {
  text: { small: 144, medium: 288, large: 516 },
  option: { small: 85, medium: 110, large: 230 },
};
const HEIGHT: Record<Place, number> = { text: 520, option: 220 };
/** Pixels for each point of print: 200 dots an inch. */
const DENSITY = 200 / 72;
/**
 * All pictures of one document together. Measured: 150 pictures with 90 million pixels
 * need 1.4 GB in the renderer, which has 2 GB. With more, every picture is embedded a
 * little coarser; its printed size stays.
 */
const MAX_PIXELS = 90_000_000;
/** Above this, a picture is a photograph rather than a drawing, and compressed as one. */
const MAX_DRAWING = 600_000;

export type StoredPicture = {
  id: string;
  storageKey: string;
  sha256: string;
  mimeType: string;
  width: number;
  height: number;
};
type Use = { assetId: string; size: ImageSize; place: Place };

const printed = (width: number, height: number, { size, place }: Pick<Use, "size" | "place">) => {
  const scale = Math.min(0.75, WIDTH[place][size] / width, HEIGHT[place] / height);
  return { width: width * scale, height: height * scale };
};
const round = (n: number) => Math.round(n * 100) / 100;

/** The bytes of a stored file, if they are still exactly the recorded ones. */
export async function intactBytes(
  storage: MediaStorage,
  file: { storageKey: string; sha256: string },
) {
  const bytes = await storage.get(file.storageKey).catch(() => null);
  return bytes && createHash("sha256").update(bytes).digest("hex") === file.sha256 ? bytes : null;
}

/**
 * Reads and checks every picture a document shows, and makes it no larger than its print
 * needs. A missing or changed file ends the document: nothing is left out or replaced.
 */
export async function loadPictures(
  storage: MediaStorage,
  stored: ReadonlyMap<string, StoredPicture>,
  uses: readonly Use[],
): Promise<Pictures> {
  const widest = new Map<string, number>();
  for (const use of uses) {
    const asset = stored.get(use.assetId);
    if (!asset) throw new Unprintable("picture_unavailable", `No picture ${use.assetId}`);
    // Whichever way a photograph is turned: enough pixels for its longer side.
    const { width, height } = printed(asset.width, asset.height, use);
    const need = Math.ceil(Math.max(width, height) * DENSITY);
    widest.set(asset.id, Math.max(need, widest.get(asset.id) ?? 0));
  }
  const pixels = uses.reduce((sum, use) => {
    const asset = stored.get(use.assetId);
    if (!asset) return sum;
    const side = Math.min(widest.get(asset.id) ?? 0, Math.max(asset.width, asset.height));
    return (
      sum +
      (side * side * Math.min(asset.width, asset.height)) / Math.max(asset.width, asset.height)
    );
  }, 0);
  const coarser = Math.min(1, Math.sqrt(MAX_PIXELS / pixels));

  const ready = new Map<string, { uri: string; width: number; height: number }>();
  // One after another: a paper can show hundreds.
  for (const [id, need] of widest) {
    const asset = stored.get(id);
    const bytes = asset && (await intactBytes(storage, asset));
    if (!bytes) throw new Unprintable("picture_unavailable", `Picture ${id} is not intact`);
    if (asset.mimeType === "image/gif") {
      // The decoder is closed to this format. The renderer shows its first image.
      const { width, height } = asset;
      ready.set(id, { uri: `data:image/gif;base64,${bytes.toString("base64")}`, width, height });
      continue;
    }
    const side = Math.ceil(need * coarser);
    // The picture's own size, turned as its camera says, which is how it is shown.
    const { autoOrient } = await sharp(bytes).metadata();
    const image = () =>
      sharp(bytes)
        .autoOrient()
        .resize({ width: side, height: side, fit: "inside", withoutEnlargement: true })
        .toColourspace("srgb");
    const jpeg = () => image().flatten({ background: "white" }).jpeg({ quality: 88 }).toBuffer();
    let type = "png";
    let data: Buffer;
    if (asset.mimeType === "image/jpeg") {
      type = "jpeg";
      data = await jpeg();
    } else {
      data = await image().png({ compressionLevel: 9 }).toBuffer();
      if (data.length > MAX_DRAWING) {
        type = "jpeg";
        data = await jpeg();
      }
    }
    ready.set(id, {
      uri: `data:image/${type};base64,${data.toString("base64")}`,
      width: autoOrient.width,
      height: autoOrient.height,
    });
  }
  return (assetId, size, place): Picture => {
    const picture = ready.get(assetId);
    if (!picture) throw new Error("A picture was not collected.");
    const { width, height } = printed(picture.width, picture.height, { size, place });
    return { uri: picture.uri, width: round(width), height: round(height) };
  };
}
