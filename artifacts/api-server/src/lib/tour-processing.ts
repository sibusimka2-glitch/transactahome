/**
 * TourProcessingProvider — provider abstraction for turning a seller's
 * walkthrough video into a navigable 3D Gaussian-splat scene.
 *
 * MockTourProcessingProvider simulates the asynchronous cloud pipeline
 * (queued → processing → ready) and writes a procedurally generated, fully
 * navigable .splat scene, so the whole product demos end-to-end with no
 * commercial contract. Swap the singleton to a real provider (Luma AI or
 * equivalent splat-generation API) without touching the routes.
 */
import path from "node:path";
import fs from "node:fs/promises";
import { db, tourScenesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { uploadDirectory } from "./upload-storage";
import { persistUpload } from "./object-storage";
import { generateSyntheticRoomSplat } from "./splat-generator";
import { logger } from "./logger";

export interface TourSceneJob {
  sceneId: string;
  listingId: string;
  roomName: string;
  sourceVideoKey: string;
}

export interface TourProcessingProvider {
  /** Kick off asynchronous processing for one room scene. Must not throw for
   *  transient processing errors — mark the scene row failed instead. */
  submitScene(job: TourSceneJob): Promise<void>;
}

export class MockTourProcessingProvider implements TourProcessingProvider {
  /** Simulated processing latency: long enough that the UI's live status
   *  polling is observable, short enough for demos and e2e runs. */
  private readonly processingMs: number;

  constructor(processingMs = Number(process.env["MOCK_TOUR_PROCESSING_MS"] ?? 6000)) {
    this.processingMs = processingMs;
  }

  async submitScene(job: TourSceneJob): Promise<void> {
    await db.update(tourScenesTable)
      .set({ status: "processing" })
      .where(eq(tourScenesTable.id, job.sceneId));

    setTimeout(() => {
      void this.completeScene(job).catch(async (error) => {
        logger.error({ err: error, sceneId: job.sceneId }, "Mock tour processing failed");
        await db.update(tourScenesTable)
          .set({ status: "failed", errorMessage: "Processing failed. Please re-upload the room video." })
          .where(eq(tourScenesTable.id, job.sceneId));
      });
    }, this.processingMs);
  }

  private async completeScene(job: TourSceneJob): Promise<void> {
    const splat = generateSyntheticRoomSplat(job.sceneId, job.roomName);
    const splatFileKey = `tourscene_${job.sceneId}.splat`;
    await fs.writeFile(path.join(uploadDirectory, splatFileKey), splat);
    await persistUpload(splatFileKey);
    await db.update(tourScenesTable)
      .set({ status: "ready", splatFileKey, errorMessage: null })
      .where(eq(tourScenesTable.id, job.sceneId));
    logger.info({ sceneId: job.sceneId, bytes: splat.length }, "Tour scene ready");
  }
}

/**
 * Stub for a real Gaussian-splat generation service. Reads credentials from
 * the environment; implement upload-video → poll-job → download-splat here.
 */
export class CloudTourProcessingProvider implements TourProcessingProvider {
  constructor(
    private readonly apiKey = process.env["TOUR_PROCESSING_API_KEY"],
    private readonly apiBaseUrl = process.env["TOUR_PROCESSING_API_URL"],
  ) {
    if (!this.apiKey) {
      throw new Error("TOUR_PROCESSING_API_KEY is not set — CloudTourProcessingProvider unavailable");
    }
  }

  async submitScene(job: TourSceneJob): Promise<void> {
    throw new Error(
      `CloudTourProcessingProvider not implemented yet (would submit scene ${job.sceneId} to ${this.apiBaseUrl}).`,
    );
  }
}

/** Active provider — one line to swap for the real pipeline. */
export const tourProcessingProvider: TourProcessingProvider = new MockTourProcessingProvider();
