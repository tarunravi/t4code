import { describe, expect, it } from "vite-plus/test";

import { botListSignal } from "./threadStatus.ts";

const finished = {
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  pendingSubagentRequest: null,
  pendingBackgroundTasks: [],
  latestRun: { status: "completed" as const, completedAt: "2026-12-10T22:00:00.000Z" },
  lastVisitedAt: "2026-12-10T21:00:00.000Z",
};

describe("botListSignal", () => {
  it("hides Done while a helper is still running", () => {
    expect(botListSignal({ threads: [finished] })).toBe("done");
    expect(botListSignal({ threads: [finished], workOngoing: true })).toBe(null);
  });

  it("still says Needs you while that work is running", () => {
    expect(
      botListSignal({
        threads: [{ ...finished, hasPendingUserInput: true }],
        workOngoing: true,
      }),
    ).toBe("needs-you");
  });
});
