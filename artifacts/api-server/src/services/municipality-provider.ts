/**
 * MunicipalityRequestProvider — stub for automating rates/levy clearance figure requests.
 *
 * In production this would integrate with municipality e-services APIs or generate
 * and send a formal clearance request letter. For now it simulates the workflow:
 *   1. Request figures → provider generates a reference number and schedules async response
 *   2. ~3-10 business days later (mocked as a short delay) → figures arrive as a notification
 *   3. Human step: confirm payment and upload the issued certificate
 *
 * The provider is pluggable — swap the mock for a real API adapter without changing callers.
 */

export interface ClearanceFiguresRequest {
  caseId: string;
  clearanceType: "rates" | "levy";
  propertyAddress: string;
  municipality: string;
  ownerName: string;
  transferDate?: string;
}

export interface ClearanceFiguresResponse {
  reference: string;
  estimatedFigures?: number;   // ZAR cents — mock estimate
  dueByDate?: string;          // ISO date string
  message: string;
  responseDelayMs: number;     // how long until mock figures arrive
}

export interface MunicipalityProvider {
  requestFigures(req: ClearanceFiguresRequest): Promise<ClearanceFiguresResponse>;
}

// ─── Mock implementation ──────────────────────────────────────────────────────

export const MockMunicipalityProvider: MunicipalityProvider = {
  async requestFigures(req) {
    // Simulate sending the request letter and getting an acknowledgement
    await new Promise(resolve => setTimeout(resolve, 300));

    const reference = `CLR-${Date.now().toString(36).toUpperCase()}-${req.clearanceType.toUpperCase()}`;
    const estimatedFigures = req.clearanceType === "rates"
      ? Math.round((150_00 + Math.random() * 500_00) * 12)  // 12 months of rates estimate
      : Math.round((50_00 + Math.random() * 200_00) * 12);  // 12 months of levy estimate

    // Mock: figures will "arrive" in 5 seconds (represents 3-5 business days in prod)
    const responseDelayMs = 5000 + Math.random() * 3000;

    return {
      reference,
      estimatedFigures,
      dueByDate: new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0],
      message: `Clearance request submitted to ${req.municipality}. Reference: ${reference}. Figures expected within 5-10 business days.`,
      responseDelayMs,
    };
  },
};

export const municipalityProvider = MockMunicipalityProvider;
