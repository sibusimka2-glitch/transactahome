import { describe, expect, it } from "vitest";
import { assertExplicitReseedAllowed } from "./seed";

describe("explicit reseed production guard", () => {
  it.each(["development", "test"])(
    "allows an explicit reseed in %s",
    environment => {
      expect(() => assertExplicitReseedAllowed(environment, [])).not.toThrow();
    },
  );

  it("refuses a production reseed by default", () => {
    expect(() => assertExplicitReseedAllowed("production", [])).toThrow(
      /Refusing to reseed a production database/,
    );
  });

  it("requires the deliberate production destruction confirmation", () => {
    expect(() =>
      assertExplicitReseedAllowed("production", [
        "--confirm-production-data-destruction",
      ]),
    ).not.toThrow();
  });

  it("does not accept a similar or partial confirmation", () => {
    expect(() =>
      assertExplicitReseedAllowed("production", [
        "--confirm-production-data",
      ]),
    ).toThrow(/Refusing to reseed a production database/);
  });
});