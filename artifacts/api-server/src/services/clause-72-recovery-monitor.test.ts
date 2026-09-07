import { beforeEach, describe, expect, it, vi } from "vitest";

const logger = vi.hoisted(() => ({
  error: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("../lib/logger", () => ({ logger }));

import {
  CLAUSE_72_RECOVERY_SIGNAL,
  createClause72RecoveryMonitor,
} from "./clause-72-resolver";

describe("72-hour clause recovery monitoring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("raises a startup-specific signal and resolves it once after recovery", async () => {
    const resolver = vi.fn()
      .mockRejectedValueOnce(new Error("database unavailable"))
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(0);
    const monitor = createClause72RecoveryMonitor(resolver);

    await monitor.runStartup();
    await monitor.runTimer();
    await monitor.runTimer();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        operationalSignal: CLAUSE_72_RECOVERY_SIGNAL,
        source: "startup",
        status: "active",
      }),
      expect.stringContaining("expired transactions may remain pending"),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        operationalSignal: CLAUSE_72_RECOVERY_SIGNAL,
        resolved: 2,
        source: "startup_recovery",
        status: "resolved",
      }),
      "72-hour clause startup recovery signal resolved",
    );
    expect(logger.info.mock.calls.filter(([, message]) =>
      message === "72-hour clause startup recovery signal resolved"
    )).toHaveLength(1);
  });

  it("reports minute-timer failures separately from startup recovery", async () => {
    const monitor = createClause72RecoveryMonitor(
      vi.fn().mockRejectedValue(new Error("timer failed")),
    );

    await monitor.runTimer();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        operationalSignal: "clause_72_timer_failure",
        source: "minute_timer",
        status: "active",
      }),
      "72-hour clause resolver timer error",
    );
    expect(logger.error).not.toHaveBeenCalled();
  });
});