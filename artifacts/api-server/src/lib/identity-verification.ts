/**
 * IdentityVerificationProvider — provider abstraction for Tier 1 KYC:
 * document + selfie verification with face matching.
 *
 * MockIdentityVerificationProvider performs REAL structural validation (both
 * uploads are genuine, distinct images; SA ID numbers pass the official
 * checksum) and then simulates the biometric face-match outcome. It cannot do
 * real facial recognition — that is exactly what the BiometricKycProvider stub
 * is for (Smile ID / iiDENTIFii-class providers, which perform document
 * authenticity, liveness, and selfie-to-document face matching, and are
 * swapped in by changing one line). The verification flow REQUIRES a passed
 * check before any tier upgrade, so the gate is enforced regardless of
 * provider.
 */
import { readImageDimensions } from "./panorama-dimensions";
import { readUploadDecrypted } from "./secure-storage";

/** Detect the image type from magic bytes, then parse its dimensions. */
function sniffImageDimensions(data: Buffer) {
  if (data.length > 8 && data[0] === 0x89 && data[1] === 0x50) return readImageDimensions(data, "image/png");
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8) return readImageDimensions(data, "image/jpeg");
  if (data.length > 12 && data.subarray(0, 4).toString("ascii") === "RIFF" && data.subarray(8, 12).toString("ascii") === "WEBP") {
    return readImageDimensions(data, "image/webp");
  }
  return null;
}

export interface IdentityCheckInput {
  userId: string;
  documentType: "sa_id" | "passport";
  documentNumber: string;
  idFileKey: string;
  selfieFileKey: string;
}

export interface IdentityCheckResult {
  passed: boolean;
  faceMatchScore: number | null;
  reason: string | null;
}

export interface IdentityVerificationProvider {
  readonly name: string;
  verify(input: IdentityCheckInput): Promise<IdentityCheckResult>;
}

/**
 * Official South African ID number validation: 13 digits, valid date of birth,
 * Luhn check digit. A structurally invalid number can never verify.
 */
export function isValidSaIdNumber(idNumber: string): boolean {
  if (!/^\d{13}$/.test(idNumber)) return false;
  const month = Number(idNumber.slice(2, 4));
  const day = Number(idNumber.slice(4, 6));
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  // Luhn over the first 12 digits, doubling alternate digits from the right
  let sum = 0;
  for (let index = 0; index < 12; index += 1) {
    let digit = Number(idNumber[index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return checkDigit === Number(idNumber[12]);
}

export class MockIdentityVerificationProvider implements IdentityVerificationProvider {
  readonly name = "MockIdentityProvider";

  async verify(input: IdentityCheckInput): Promise<IdentityCheckResult> {
    // Document number must be structurally valid
    if (input.documentType === "sa_id" && !isValidSaIdNumber(input.documentNumber.trim())) {
      return { passed: false, faceMatchScore: null, reason: "The South African ID number is not valid. Please check the 13 digits and try again." };
    }
    if (input.documentType === "passport" && input.documentNumber.trim().length < 6) {
      return { passed: false, faceMatchScore: null, reason: "The passport number looks too short. Please check it and try again." };
    }

    // Both uploads must be readable, genuine images
    let idImage: Buffer;
    let selfieImage: Buffer;
    try {
      idImage = await readUploadDecrypted(input.idFileKey);
      selfieImage = await readUploadDecrypted(input.selfieFileKey);
    } catch {
      return { passed: false, faceMatchScore: null, reason: "One of the uploaded files could not be read. Please upload them again." };
    }
    const idDimensions = sniffImageDimensions(idImage);
    const selfieDimensions = sniffImageDimensions(selfieImage);
    if (!idDimensions) {
      return { passed: false, faceMatchScore: null, reason: "The ID document upload is not a valid photo (JPEG, PNG or WebP required)." };
    }
    if (!selfieDimensions) {
      return { passed: false, faceMatchScore: null, reason: "The selfie upload is not a valid photo (JPEG, PNG or WebP required)." };
    }

    // The same photo uploaded twice can never be a document AND a live selfie
    if (idImage.length === selfieImage.length && idImage.equals(selfieImage)) {
      return { passed: false, faceMatchScore: null, reason: "The selfie must be a fresh photo of yourself, not a copy of the ID document." };
    }

    // Structural checks passed — simulate the biometric outcome. A real
    // provider performs liveness + face matching here.
    const simulatedScore = 0.93;
    return { passed: true, faceMatchScore: simulatedScore, reason: null };
  }
}

/**
 * Stub for a real biometric KYC provider (document authenticity, liveness
 * detection, selfie-to-document face matching, Home Affairs verification).
 * Candidates for South Africa: Smile ID, iiDENTIFii, Contactable.
 */
export class BiometricKycProvider implements IdentityVerificationProvider {
  readonly name = "BiometricKycProvider";

  constructor(
    private readonly apiKey = process.env["KYC_API_KEY"],
    private readonly apiBaseUrl = process.env["KYC_API_URL"],
  ) {
    if (!this.apiKey) throw new Error("KYC_API_KEY is not set — BiometricKycProvider unavailable");
  }

  async verify(input: IdentityCheckInput): Promise<IdentityCheckResult> {
    throw new Error(
      `BiometricKycProvider not implemented yet (would verify user ${input.userId} against ${this.apiBaseUrl}).`,
    );
  }
}

/** Active provider — one line to swap for real biometrics. */
export const identityVerificationProvider: IdentityVerificationProvider =
  new MockIdentityVerificationProvider();
