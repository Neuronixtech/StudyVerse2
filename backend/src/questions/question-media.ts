import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

/**
 * Where question images and institution logos are kept. The database holds only immutable metadata and the
 * storage key; the bytes live here. Replace the filesystem implementation with object
 * storage by providing another MediaStorage: keys and the interface stay the same.
 */
export interface MediaStorage {
  /** Stores new bytes under a fresh key; never overwrites. */
  put(key: string, bytes: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  /** Removes bytes whose metadata row never committed. */
  discard(key: string): Promise<void>;
  /** Removes the unfinished files that a server left in a folder when it stopped. */
  sweep(folder: string): Promise<void>;
}
export const MEDIA_STORAGE = Symbol("MEDIA_STORAGE");

const KEY = /^[a-z0-9][a-z0-9/_.-]{0,199}$/;

/** No upload takes this long to write. */
const ABANDONED_MS = 60_000;
/** A local directory (a Docker volume in Compose). Writes are atomic renames. */
export class FilesystemMediaStorage implements MediaStorage {
  private readonly root: string;
  constructor(directory: string) {
    this.root = resolve(directory);
  }

  private path(key: string) {
    if (!KEY.test(key) || key.includes("..")) throw new Error("Invalid media key.");
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) throw new Error("Invalid media key.");
    return path;
  }

  async put(key: string, bytes: Buffer) {
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true });
    const temporary = join(dirname(path), `.upload-${randomUUID()}`);
    try {
      const handle = await open(temporary, "wx", 0o640);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  get(key: string) {
    return readFile(this.path(key));
  }

  async discard(key: string) {
    await rm(this.path(key), { force: true });
  }

  async sweep(folder: string) {
    const path = this.path(folder);
    const names = await readdir(path).catch(() => []);
    for (const name of names.filter((n) => n.startsWith(".upload-"))) {
      const file = join(path, name);
      const written = await stat(file).catch(() => null);
      if (written && Date.now() - written.mtimeMs > ABANDONED_MS) await rm(file, { force: true });
    }
  }
}

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
export const IMAGE_LIMITS = { bytes: 3 * 1024 * 1024, side: 10_000, pixels: 40_000_000 } as const;
const EXTENSION: Record<ImageType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};
export const extensionOf = (type: ImageType) => EXTENSION[type];

export type ImageFacts = { type: ImageType; width: number; height: number };

const startsWith = (bytes: Buffer, signature: number[], at = 0) =>
  signature.every((byte, i) => bytes[at + i] === byte);

function jpegSize(bytes: Buffer): { width: number; height: number } | undefined {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return undefined;
    const marker = bytes[at + 1];
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      at += 2;
      continue;
    }
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2) return undefined;
    // Start-of-frame markers, excluding DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + length;
  }
  return undefined;
}

function webpSize(bytes: Buffer): { width: number; height: number } | undefined {
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8 " && bytes.length >= 30)
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X" && bytes.length >= 30)
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  return undefined;
}

/**
 * Identifies an image by its own bytes (never the file name or the declared type) and
 * reads its dimensions. Only PNG, JPEG, WebP and GIF; SVG and anything else is refused.
 */
export function inspectImage(bytes: Buffer): ImageFacts | undefined {
  let found: ImageFacts | undefined;
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) && bytes.length >= 24) {
    if (bytes.toString("ascii", 12, 16) !== "IHDR") return undefined;
    found = { type: "image/png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  } else if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    const size = jpegSize(bytes);
    if (size) found = { type: "image/jpeg", ...size };
  } else if (
    bytes.length >= 16 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    const size = webpSize(bytes);
    if (size) found = { type: "image/webp", ...size };
  } else if (bytes.length >= 10 && /^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6))) {
    found = { type: "image/gif", width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  }
  if (!found) return undefined;
  const { width, height } = found;
  if (
    width < 1 ||
    height < 1 ||
    width > IMAGE_LIMITS.side ||
    height > IMAGE_LIMITS.side ||
    width * height > IMAGE_LIMITS.pixels
  )
    return undefined;
  return found;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** Strict base64: the transport encoding of an upload, decoded before storage. */
export function decodeBase64(data: string): Buffer | undefined {
  if (data.length % 4 !== 0 || !BASE64.test(data)) return undefined;
  const bytes = Buffer.from(data, "base64");
  return bytes.toString("base64") === data ? bytes : undefined;
}
