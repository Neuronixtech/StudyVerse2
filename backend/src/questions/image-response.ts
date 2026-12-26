import { StreamableFile } from "@nestjs/common";
import type { Response } from "express";

/** Image bytes: inline, never cached by shared caches, never interpreted as a document. */
export function image(res: Response, file: { mimeType: string; bytes: Buffer }) {
  res.set({
    "Content-Type": file.mimeType,
    "Content-Disposition": "inline",
    "Cache-Control": "private, no-store",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  return new StreamableFile(file.bytes);
}
