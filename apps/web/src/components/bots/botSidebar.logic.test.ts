import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { BotCard } from "./botRegistry.ts";
import { botReactionMessage } from "@t3tools/client-runtime/state/bot-chat";
import {
  botIsWorking,
  botPinKey,
  botPreview,
  botRespondedAt,
  mainFirst,
  orderSidebarBots,
  pinBot,
  unpinBot,
} from "./botSidebar.logic.ts";

const at = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));

const thread = (input: {
  readonly botId?: string;
  readonly message?: {
    readonly text: string;
    readonly at: string;
    readonly role?: "user" | "assistant" | "system";
  };
  readonly completedAt?: string;
  readonly status?:
    | "preparing"
    | "queued"
    | "starting"
    | "running"
    | "waiting"
    | "idle"
    | "completed"
    | "failed";
  readonly archived?: boolean;
  readonly deleted?: boolean;
}) =>
  ({
    archivedAt: input.archived === true ? "2026-11-01T00:00:00.000Z" : null,
    deletedAt: input.deleted === true ? "2026-11-01T00:00:00.000Z" : null,
    runtime:
      input.status === undefined
        ? null
        : { status: input.status, activeRunId: "run-1", providerInstanceId: "grok" },
    source: {
      managedByBotId: input.botId,
      latestVisibleMessage:
        input.message === undefined
          ? null
          : {
              id: "m",
              role: input.message.role ?? "assistant",
              text: input.message.text,
              updatedAt: DateTime.makeUnsafe(input.message.at),
            },
      latestRunCompletedAt:
        input.completedAt === undefined ? null : DateTime.makeUnsafe(input.completedAt),
    },
  }) as unknown as EnvironmentThreadShell;

describe("botPreview", () => {
  it("shows the newest message across the bot's threads on one line", () => {
    const threads = [
      thread({ botId: "kai", message: { text: "older", at: "2026-11-29T10:00:00.000Z" } }),
      thread({
        botId: "kai",
        message: { text: "**Done.**\n\nThe `build` passes.", at: "2026-11-30T10:00:00.000Z" },
      }),
      thread({ botId: "lumi", message: { text: "not Kai", at: "2026-11-30T11:00:00.000Z" } }),
      thread({
        botId: "kai",
        archived: true,
        message: { text: "archived", at: "2026-11-30T12:00:00.000Z" },
      }),
    ];
    expect(botPreview(threads, "kai")).toBe("Done. The build passes.");
  });

  it("shows a reaction as the emoji, not the note sent to the bot", () => {
    expect(
      botPreview(
        [
          thread({
            botId: "kai",
            message: {
              text: botReactionMessage("👍", "reply-1"),
              at: "2026-11-30T10:00:00.000Z",
            },
          }),
        ],
        "kai",
      ),
    ).toBe("👍");
  });

  it("is null before the bot's first message", () => {
    expect(botPreview([thread({ botId: "kai" })], "kai")).toBeNull();
  });
});

describe("botIsWorking", () => {
  it.each(["preparing", "queued", "starting", "running", "waiting"] as const)(
    "is true while one of the bot's own threads is %s",
    (status) => {
      expect(botIsWorking([thread({ botId: "kai", status })], "kai")).toBe(true);
    },
  );

  it.each(["idle", "completed", "failed"] as const)(
    "is false once the bot's thread is %s",
    (status) => {
      expect(botIsWorking([thread({ botId: "kai", status })], "kai")).toBe(false);
    },
  );

  it("ignores other bots and archived or deleted threads", () => {
    const threads = [
      thread({ botId: "lumi", status: "running" }),
      thread({ botId: "kai", status: "running", archived: true }),
      thread({ botId: "kai", status: "running", deleted: true }),
    ];
    expect(botIsWorking(threads, "kai")).toBe(false);
    expect(botIsWorking(threads, "lumi")).toBe(true);
  });
});

describe("mainFirst", () => {
  it("puts the main bot first and keeps the rest in order", () => {
    const bots = [
      { id: "a", main: false },
      { id: "b", main: false },
      { id: "c", main: true },
    ] as BotCard[];
    expect(mainFirst(bots).map((bot) => bot.id)).toEqual(["c", "a", "b"]);
  });
});

describe("botRespondedAt", () => {
  it("uses the newest assistant line and ignores other bots and archived threads", () => {
    const threads = [
      thread({ botId: "kai", message: { text: "older", at: "2026-11-29T10:00:00.000Z" } }),
      thread({ botId: "kai", message: { text: "newer", at: "2026-11-30T10:00:00.000Z" } }),
      thread({ botId: "lumi", message: { text: "later", at: "2026-12-01T10:00:00.000Z" } }),
      thread({
        botId: "kai",
        archived: true,
        message: { text: "archived", at: "2026-12-02T10:00:00.000Z" },
      }),
    ];
    expect(botRespondedAt(threads, "kai")).toBe(at("2026-11-30T10:00:00.000Z"));
    expect(botRespondedAt(threads, "nova")).toBe(0);
  });

  it("does not treat a newer user line as the bot responding", () => {
    const threads = [
      thread({
        botId: "kai",
        message: { text: "still waiting", at: "2026-12-02T10:00:00.000Z", role: "user" },
        completedAt: "2026-11-30T10:00:00.000Z",
      }),
    ];
    expect(botRespondedAt(threads, "kai")).toBe(at("2026-11-30T10:00:00.000Z"));
  });

  it("is 0 when the only line is from the user and no run has finished", () => {
    expect(
      botRespondedAt(
        [
          thread({
            botId: "kai",
            message: { text: "hello", at: "2026-12-02T10:00:00.000Z", role: "user" },
          }),
        ],
        "kai",
      ),
    ).toBe(0);
  });
});

describe("orderSidebarBots", () => {
  const bot = (id: string, environmentId = "env") => ({ id, environmentId });
  const respondedAt = (times: Record<string, number>) => (item: { id: string }) =>
    times[item.id] ?? 0;

  it("puts the newest response first", () => {
    const bots = [bot("lumi"), bot("kai"), bot("nova")];
    expect(
      orderSidebarBots(bots, {
        pinned: new Set(),
        respondedAt: respondedAt({
          kai: at("2026-12-02T10:00:00.000Z"),
          lumi: at("2026-12-01T10:00:00.000Z"),
        }),
      }).map((item) => item.id),
    ).toEqual(["kai", "lumi", "nova"]);
  });

  it("keeps a pinned bot above a newer response", () => {
    const lumi = bot("lumi");
    const kai = bot("kai");
    expect(
      orderSidebarBots([kai, lumi], {
        pinned: new Set([botPinKey(lumi)]),
        respondedAt: respondedAt({
          kai: at("2026-12-02T10:00:00.000Z"),
          lumi: at("2026-12-01T10:00:00.000Z"),
        }),
      }).map((item) => item.id),
    ).toEqual(["lumi", "kai"]);
  });

  it("orders pinned bots by response time too", () => {
    const bots = [bot("nova"), bot("kai"), bot("lumi")];
    expect(
      orderSidebarBots(bots, {
        pinned: new Set([botPinKey(bot("lumi")), botPinKey(bot("nova"))]),
        respondedAt: respondedAt({
          kai: at("2026-12-03T10:00:00.000Z"),
          lumi: at("2026-12-01T10:00:00.000Z"),
          nova: at("2026-12-02T10:00:00.000Z"),
        }),
      }).map((item) => item.id),
    ).toEqual(["nova", "lumi", "kai"]);
  });

  it("breaks equal response times by id", () => {
    const same = at("2026-12-01T10:00:00.000Z");
    expect(
      orderSidebarBots([bot("lumi"), bot("kai")], {
        pinned: new Set(),
        respondedAt: respondedAt({ kai: same, lumi: same }),
      }).map((item) => item.id),
    ).toEqual(["kai", "lumi"]);
  });
});

describe("pinBot", () => {
  const key = botPinKey({ environmentId: "env", id: "kai" });

  it("pins, keeps a second pin, and unpins", () => {
    const once = pinBot([], key);
    expect(once).toEqual([key]);
    expect(pinBot(once, key)).toEqual([key]);
    expect(unpinBot(once, key)).toEqual([]);
    expect(unpinBot([], key)).toEqual([]);
  });
});
