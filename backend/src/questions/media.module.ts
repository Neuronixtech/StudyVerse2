import { Module } from "@nestjs/common";
import type { AppConfig } from "../config/app-config.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import { FilesystemMediaStorage, MEDIA_STORAGE } from "./question-media.js";

/**
 * Private storage for question images and institution logos: the local filesystem when
 * MEDIA_STORAGE_DIR is set. Without it, uploads and image reads answer 503 and everything
 * else works.
 */
@Module({
  providers: [
    {
      provide: MEDIA_STORAGE,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        config.media.storageDir ? new FilesystemMediaStorage(config.media.storageDir) : null,
    },
  ],
  exports: [MEDIA_STORAGE],
})
export class MediaModule {}
