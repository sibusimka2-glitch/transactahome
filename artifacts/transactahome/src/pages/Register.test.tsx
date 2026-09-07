import { describe, expect, it } from "vitest"

import { getRegistrationErrorMessage } from "./Register"

describe("registration failure notifications", () => {
  it("reassures users that signup can be retried after a retryable registration failure", () => {
    const message = getRegistrationErrorMessage({
      data: {
        code: "REGISTRATION_RETRYABLE",
        error: "Registration failed",
      },
    })

    expect(message).toBe(
      "Your account was not created. You can safely try signing up again.",
    )
  })

  it("keeps the duplicate-email API message unchanged", () => {
    expect(getRegistrationErrorMessage({
      data: {
        code: "EMAIL_ALREADY_EXISTS",
        error: "An account with this email already exists.",
      },
    })).toBe("An account with this email already exists.")
  })

  it("keeps generic registration failures unchanged", () => {
    expect(getRegistrationErrorMessage({})).toBe(
      "An error occurred during registration.",
    )
  })
})