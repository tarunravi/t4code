import { describe, expect, it } from "vite-plus/test";

import {
  historyActivityRows,
  historyRowsForBot,
  historyRowsFromRunningRoutines,
  historyRowsFromSubagentItems,
  historyRowsFromThreadItems,
} from "./botHistory.ts";
import { botReactionMessage } from "./botReaction.ts";

describe("historyRowsFromThreadItems", () => {
  it("lists the bot's own requests when it never opened a child thread", () => {
    const rows = historyRowsFromThreadItems(
      [
        {
          id: "u1",
          type: "user_message",
          text: "Sign the two disclosures.",
          status: "completed",
          at: "2026-12-09T15:00:00.000Z",
        },
        { id: "c1", type: "command_execution", status: "completed" },
        {
          id: "u2",
          type: "user_message",
          text: "Upload the documents.",
          status: "completed",
          at: "2026-12-09T16:00:00.000Z",
        },
        { id: "c2", type: "command_execution", status: "running" },
        {
          id: "react",
          type: "user_message",
          text: botReactionMessage("👍", "reply-1"),
          status: "completed",
          at: "2026-12-09T16:05:00.000Z",
        },
      ],
      "env-1",
      "bot-main:boss",
    );
    expect(rows.map((row) => [row.title, row.running, row.openThreadId])).toEqual([
      ["Upload the documents.", true, "bot-main:boss"],
      ["Sign the two disclosures.", false, "bot-main:boss"],
    ]);
  });
});

describe("historyActivityRows", () => {
  const bot = { environmentId: "env", threadId: "bot-main:pip" };
  const helper = historyRowsForBot(
    [
      {
        id: "child",
        environmentId: "env",
        title: "Neon root-cause the Rowan sheet",
        description: "Act as the implementation sub-agent and then paste the whole brief",
        at: "2026-12-10T06:05:00.000Z",
        running: true,
        deleted: false,
        parentThreadId: bot.threadId,
        relationship: "subagent",
        delegatedFrom: null,
      },
    ],
    bot,
  );

  it("lists the subagent task, not the user message", () => {
    expect(historyActivityRows(helper).map((row) => [row.title, row.description])).toEqual([
      ["Neon root-cause the Rowan sheet", ""],
    ]);
  });

  it("adds a routine that is running and leaves a finished one out", () => {
    const routines = historyRowsFromRunningRoutines(
      [
        {
          id: "sweep",
          title: "Afternoon sweep",
          enabled: true,
          lastRunStatus: "running",
          lastRunAt: "2026-12-10T20:00:00.000Z",
          updatedAt: "2026-12-10T20:00:00.000Z",
        },
        {
          id: "morning",
          title: "Morning sweep",
          enabled: true,
          lastRunStatus: "succeeded",
          lastRunAt: "2026-12-10T13:00:00.000Z",
          updatedAt: "2026-12-10T13:00:00.000Z",
        },
      ],
      bot.environmentId,
      bot.threadId,
    );
    expect(historyActivityRows(helper, routines).map((row) => row.title)).toEqual([
      "Afternoon sweep",
      "Neon root-cause the Rowan sheet",
    ]);
  });

  it("keeps a subagent that has not opened a thread yet", () => {
    const rows = historyRowsFromSubagentItems(
      [
        {
          id: "item-1",
          type: "subagent",
          prompt: "Audit the glitchy rig\n\nRead every clip and write the file.",
          status: "running",
          at: "2026-12-10T16:00:00.000Z",
          childThreadId: null,
        },
        {
          id: "item-2",
          type: "user_message",
          prompt: "why ru using gemini neon",
        },
        {
          id: "item-3",
          type: "subagent",
          prompt: "Already listed",
          childThreadId: "child",
        },
      ],
      bot.environmentId,
      bot.threadId,
      new Set(["child"]),
    );
    expect(rows.map((row) => [row.title, row.running, row.openThreadId])).toEqual([
      ["Audit the glitchy rig", true, bot.threadId],
    ]);
  });

  it("is empty for a bot that has not started a task", () => {
    expect(historyActivityRows([])).toEqual([]);
  });
});
