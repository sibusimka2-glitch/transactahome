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
 * Self-hosted pipeline on a RunPod serverless GPU endpoint running our
 * worker/tour-processing container (ffmpeg → COLMAP → splatfacto → .splat).
 *
 * Configuration:
 *   RUNPOD_API_KEY       RunPod API key
 *   RUNPOD_ENDPOINT_ID   serverless endpoint id running the worker image
 *   TOUR_CALLBACK_SECRET shared secret; the worker presents it as a Bearer
 *                        token on POST /api/tour3d/processing-callback
 *   PUBLIC_BASE_URL      optional; where the worker calls back
 *                        (default https://transactahome.onrender.com)
 *
 * The worker reads the video straight from R2 and writes the finished splat
 * straight back to R2 — only metadata travels through this process, so the
 * flow also works when a job outlives an API container.
 */
export class SelfHostedTourProcessingProvider implements TourProcessingProvider {
  constructor(
    private readonly apiKey = process.env["RUNPOD_API_KEY"] ?? "",
    private readonly endpointId = process.env["RUNPOD_ENDPOINT_ID"] ?? "",
    private readonly callbackBaseUrl = process.env["PUBLIC_BASE_URL"] ?? "https://transactahome.onrender.com",
  ) {
    if (!this.apiKey || !this.endpointId) {
      throw new Error("RUNPOD_API_KEY / RUNPOD_ENDPOINT_ID not set — SelfHostedTourProcessingProvider unavailable");
    }
  }

  async submitScene(job: TourSceneJob): Promise<void> {
    await db.update(tourScenesTable)
      .set({ status: "processing" })
      .where(eq(tourScenesTable.id, job.sceneId));

    try {
      const response = await fetch(`https://api.runpod.ai/v2/${this.endpointId}/run`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          input: {
            sceneId: job.sceneId,
            videoKey: job.sourceVideoKey,
            callbackUrl: `${this.callbackBaseUrl}/api/tour3d/processing-callback`,
          },
        }),
      });
      if (!response.ok) {
        throw new Error(`RunPod enqueue failed: ${response.status} ${await response.text()}`);
      }
      const body = (await response.json()) as { id?: string };
      logger.info({ sceneId: job.sceneId, runpodJobId: body.id }, "Tour scene submitted to GPU worker");
    } catch (error) {
      logger.error({ err: error, sceneId: job.sceneId }, "Failed to submit tour scene to GPU worker");
      await db.update(tourScenesTable)
        .set({
          status: "failed",
          errorMessage: "Could not start 3D processing. Please try re-uploading the room video.",
        })
        .where(eq(tourScenesTable.id, job.sceneId));
    }
  }
}

function selectProvider(): TourProcessingProvider {
  if (process.env["RUNPOD_API_KEY"] && process.env["RUNPOD_ENDPOINT_ID"] && process.env["TOUR_CALLBACK_SECRET"]) {
    logger.info("Tour processing: self-hosted GPU pipeline (RunPod)");
    return new SelfHostedTourProcessingProvider();
  }
  logger.info("Tour processing: mock provider (set RUNPOD_* + TOUR_CALLBACK_SECRET for the real pipeline)");
  return new MockTourProcessingProvider();
}

/** Active provider — chosen from the environment at boot. */
export const tourProcessingProvider: TourProcessingProvider = selectProvider();
