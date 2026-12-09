import { describe, expect, it } from "vite-plus/test";

import { historyRowsFromThreadItems } from "./botHistory.ts";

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
