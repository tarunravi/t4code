import { expect, it } from "vite-plus/test";

import {
  groupHistoryRows,
  historyLine,
  historyRowsForBot,
  routineLiveState,
  routinesForBot,
  type BotHistoryCandidate,
} from "./botInspector.logic.ts";

it("keeps only scheduled tasks already bound to this bot", () => {
  const tasks = [
    { id: "nightly", threadId: "thread-wren" },
    { id: "other", threadId: "thread-dot" },
    { id: "unbound", threadId: null },
  ];
  expect(routinesForBot(tasks, "thread-wren").map((task) => task.id)).toEqual(["nightly"]);
  expect(routinesForBot(tasks, null)).toEqual([]);
  expect(routinesForBot([], "thread-wren")).toEqual([]);
});

it("reads a routine as paused or as its live state", () => {
  const task = (
    patch: Partial<{
      enabled: boolean;
      lastRunStatus: "never" | "running" | "succeeded" | "failed";
      type: string;
    }> = {},
  ) => ({
    enabled: patch.enabled ?? true,
    lastRunStatus: patch.lastRunStatus ?? "never",
    schedule: { type: patch.type ?? "cron" },
  });
  expect(routineLiveState(task({ enabled: false, lastRunStatus: "failed" }))).toBe("paused");
  expect(routineLiveState(task({ lastRunStatus: "running" }))).toBe("running");
  expect(routineLiveState(task({ lastRunStatus: "failed" }))).toBe("failed");
  expect(routineLiveState(task({ type: "webhook" }))).toBe("listening");
  expect(routineLiveState(task({ lastRunStatus: "succeeded" }))).toBe("succeeded");
  expect(routineLiveState(task())).toBe("scheduled");
});

const bot = { environmentId: "env-wren", threadId: "thread-wren" };

function child(
  input: Partial<BotHistoryCandidate> & Pick<BotHistoryCandidate, "id">,
): BotHistoryCandidate {
  return {
    environmentId: "env-wren",
    title: input.id,
    description: "",
    at: "2026-12-08T15:00:00.000Z",
    running: false,
    deleted: false,
    parentThreadId: "thread-wren",
    relationship: "subagent",
    delegatedFrom: null,
    ...input,
  };
}

it("lists a running child and a finished child, newest first, and skips everyone else", () => {
  const rows = historyRowsForBot(
    [
      child({
        id: "finished",
        title: "Check prices",
        description: "Compared the three suppliers.\n\n- done",
        at: "2026-12-08T14:00:00.000Z",
        running: false,
      }),
      child({
        id: "running",
        title: " Draft the note ",
        description: "Writing the first paragraph.",
        at: "2026-12-08T16:00:00.000Z",
        running: true,
      }),
      child({ id: "forked", relationship: "fork" }),
      child({ id: "other-parent", parentThreadId: "thread-dot" }),
      child({ id: "gone", deleted: true }),
      child({
        id: "remote",
        environmentId: "env-mac",
        parentThreadId: null,
        relationship: null,
        delegatedFrom: { environmentId: "env-wren", threadId: "thread-wren" },
        title: "On the Mac",
        at: "2026-12-08T13:00:00.000Z",
      }),
    ],
    bot,
  );
  expect(rows.map((row) => row.id)).toEqual(["running", "finished", "remote"]);
  expect(rows[0]).toMatchObject({
    title: "Draft the note",
    description: "",
    running: true,
  });
  expect(rows[1]?.description).toBe("");
  expect(historyRowsForBot([], bot)).toEqual([]);
  expect(historyRowsForBot([child({ id: "finished" })], { ...bot, threadId: null })).toEqual([]);
});

it("groups history into today, yesterday, and older days", () => {
  const now = new Date(2026, 11, 8, 17, 0, 0).getTime();
  const today = new Date(2026, 11, 8, 9, 30, 0).toISOString();
  const yesterday = new Date(2026, 11, 7, 18, 0, 0).toISOString();
  const older = new Date(2026, 11, 6, 11, 0, 0).toISOString();
  const rows = historyRowsForBot(
    [
      child({ id: "older", at: older, title: "Older" }),
      child({ id: "today", at: today, title: "Today row", running: true }),
      child({ id: "yesterday", at: yesterday, title: "Yesterday row" }),
    ],
    bot,
  );
  expect(
    groupHistoryRows(rows, now).map((group) => [group.day, group.rows.map((row) => row.id)]),
  ).toEqual([
    ["today", ["today"]],
    ["yesterday", ["yesterday"]],
    ["date", ["older"]],
  ]);
  expect(historyLine("  `one`\n*two*  ")).toBe("one two");
});
