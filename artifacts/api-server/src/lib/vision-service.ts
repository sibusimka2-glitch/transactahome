/**
 * VisionService — provider abstraction for photo AI analysis and compliance document triage.
 *
 * Active service: change the single export at the bottom to swap implementations.
 * MockVisionService  — fully offline, safe for development/CI.
 * RoboflowVisionService — reads workflow IDs + API key from environment; swap in for production.
 */

// ─── Result types ────────────────────────────────────────────────────────────

export interface PhotoAnalysisResult {
  /** Detected room category (e.g. "kitchen", "bedroom", "exterior") */
  roomType: string;
  /** Suggested feature tags (e.g. ["natural light", "built-in cupboards"]) */
  tags: string[];
  /** Quality assessment flag */
  qualityFlag: "ok" | "low_quality" | "duplicate";
}

export interface DocumentTriageResult {
  /** Whether the document appears to match the expected type */
  passed: boolean;
  /** Human-readable explanation shown to the seller */
  message: string;
}

// ─── Interface ────────────────────────────────────────────────────────────────

export interface VisionService {
  /**
   * Analyse a listing photo: detect room type, suggest feature tags, flag quality issues.
   * @param filename  Original upload filename (used as label fallback when roomLabel is absent)
   * @param roomLabel Seller-provided room label (takes priority over filename heuristics)
   */
  analyzeListingPhoto(
    filename: string,
    roomLabel: string | null,
  ): Promise<PhotoAnalysisResult>;

  /**
   * Triage a compliance document: verify it matches the expected South African document type.
   * @param itemKey  Compliance checklist key (e.g. "electrical_coc", "title_deed")
   * @param fileKey  Storage key of the uploaded file (for future real analysis)
   */
  triageComplianceDocument(
    itemKey: string,
    fileKey: string,
  ): Promise<DocumentTriageResult>;
}

// ─── Mock implementation ──────────────────────────────────────────────────────

export class MockVisionService implements VisionService {
  async analyzeListingPhoto(
    filename: string,
    roomLabel: string | null,
  ): Promise<PhotoAnalysisResult> {
    const label = (roomLabel ?? filename).toLowerCase();
    let roomType = "living area";
    const tags: string[] = [];

    if (label.includes("kitchen")) {
      roomType = "kitchen";
      tags.push("kitchen", "modern");
    } else if (label.includes("bed") || label.includes("room")) {
      roomType = "bedroom";
      tags.push("bedroom");
    } else if (label.includes("bath") || label.includes("toilet")) {
      roomType = "bathroom";
      tags.push("bathroom");
    } else if (
      label.includes("garden") ||
      label.includes("yard") ||
      label.includes("pool")
    ) {
      roomType = "exterior";
      tags.push("garden");
    } else if (label.includes("lounge") || label.includes("living")) {
      roomType = "living room";
      tags.push("lounge", "open-plan");
    } else if (label.includes("garage")) {
      roomType = "garage";
      tags.push("garage");
    } else if (label.includes("study") || label.includes("office")) {
      roomType = "study";
      tags.push("study");
    } else if (label.includes("braai") || label.includes("entertainment")) {
      roomType = "entertainment area";
      tags.push("built-in-braai", "entertainment");
    }

    if (Math.random() > 0.6) tags.push("modern finishes");
    if (Math.random() > 0.7) tags.push("natural light");
    if (Math.random() > 0.8) tags.push("built-in cupboards");

    return {
      roomType,
      tags: [...new Set(tags)],
      qualityFlag: Math.random() > 0.9 ? "low_quality" : "ok",
    };
  }

  async triageComplianceDocument(
    itemKey: string,
    fileKey: string,
  ): Promise<DocumentTriageResult> {
    // Simulate async processing latency
    await new Promise((r) => setTimeout(r, 120));

    const docTypeMap: Record<string, string> = {
      electrical_coc: "Electrical Certificate of Compliance",
      gas_coc: "Gas Certificate of Compliance",
      electric_fence_coc: "Electric Fence System Certificate",
      title_deed: "Title Deed",
      seller_id: "Identity Document",
      rates_clearance: "Municipal Rates Document",
      marital_status_declaration: "Affidavit / Declaration",
      levy_clearance: "Levy Clearance Certificate",
      borehole_registration: "Water Use Licence / Borehole Registration",
      plumbing_certificate: "Plumbing Certificate",
      tour_capture: "Video file",
    };

    const expectedType = docTypeMap[itemKey] ?? "Official document";
    // Deterministic triage: pass unless the file name deliberately signals a
    // mismatch ("wrong"/"flag" in the name). Random flags made the seller
    // demo and the e2e suite flaky; the flagged path stays testable by name.
    const normalizedKey = fileKey.toLowerCase();
    const passed = !normalizedKey.includes("wrong") && !normalizedKey.includes("flag");

    return {
      passed,
      message: passed
        ? `Document appears consistent with a ${expectedType}. Please note: this is an automated triage check only. Your transfer attorney will perform the authoritative verification.`
        : `This document does not appear to be a ${expectedType}. Please upload the correct document type. Automated triage only — contact your attorney if unsure.`,
    };
  }
}

// ─── Roboflow stub ────────────────────────────────────────────────────────────

/**
 * RoboflowVisionService — production implementation backed by Roboflow serverless workflows.
 *
 * Required environment variables:
 *   ROBOFLOW_API_KEY              — Roboflow workspace API key
 *   ROBOFLOW_PHOTO_WORKFLOW_ID    — workflow slug + version, e.g. "listing-photo-classifier/1"
 *   ROBOFLOW_DOCUMENT_WORKFLOW_ID — workflow slug + version, e.g. "compliance-doc-triage/1"
 *   ROBOFLOW_API_BASE_URL         — optional override (default: https://serverless.roboflow.com)
 *
 * To activate: replace `new MockVisionService()` with `new RoboflowVisionService()` below.
 */
export class RoboflowVisionService implements VisionService {
  private readonly apiKey: string;
  private readonly photoWorkflowId: string;
  private readonly documentWorkflowId: string;
  private readonly apiBaseUrl: string;

  constructor() {
    this.apiKey = process.env.ROBOFLOW_API_KEY ?? "";
    this.photoWorkflowId =
      process.env.ROBOFLOW_PHOTO_WORKFLOW_ID ?? "listing-photo-classifier/1";
    this.documentWorkflowId =
      process.env.ROBOFLOW_DOCUMENT_WORKFLOW_ID ?? "compliance-doc-triage/1";
    this.apiBaseUrl =
      process.env.ROBOFLOW_API_BASE_URL ?? "https://serverless.roboflow.com";

    if (!this.apiKey) {
      throw new Error(
        "RoboflowVisionService: ROBOFLOW_API_KEY is not set. " +
          "Use MockVisionService in development.",
      );
    }
  }

  async analyzeListingPhoto(
    filename: string,
    roomLabel: string | null,
  ): Promise<PhotoAnalysisResult> {
    // TODO: POST image to `${this.apiBaseUrl}/${this.photoWorkflowId}?api_key=${this.apiKey}`
    // Map classification predictions → PhotoAnalysisResult
    throw new Error(
      `RoboflowVisionService.analyzeListingPhoto not yet implemented. ` +
        `Workflow: ${this.photoWorkflowId}  file: ${filename}  label: ${roomLabel}`,
    );
  }

  async triageComplianceDocument(
    itemKey: string,
    fileKey: string,
  ): Promise<DocumentTriageResult> {
    // TODO: POST document to `${this.apiBaseUrl}/${this.documentWorkflowId}?api_key=${this.apiKey}`
    // Map classification predictions → DocumentTriageResult
    throw new Error(
      `RoboflowVisionService.triageComplianceDocument not yet implemented. ` +
        `Workflow: ${this.documentWorkflowId}  item: ${itemKey}  file: ${fileKey}`,
    );
  }
}

// ─── Active service singleton ─────────────────────────────────────────────────
// Swap `MockVisionService` → `RoboflowVisionService` when env vars are provisioned.

export const visionService: VisionService = new MockVisionService();
