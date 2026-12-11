import { BotId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botsOnMachine, botCreateCall, resolveOpenBot } from "./botMachines.ts";
import { botForThread, createBot, type BotCard } from "./botRegistry.ts";

const env = EnvironmentId.make("env-1");

const card = (id: string, threadId: string | null, main: boolean): BotCard => ({
  id,
  environmentId: env,
  handle: id,
  name: id,
  main,
  character: "custom",
  threadId,
  characterState: "idle",
  modelPath: null,
  coreScriptUrl: null,
  sealed: false,
  dailyTokenCap: null,
  shape: "hex",
  color: "blue",
});

const thread = (id: string, owner?: string) => ({
  id: ThreadId.make(id),
  ...(owner === undefined ? {} : { managedByBotId: BotId.make(owner) }),
  lineage: { rootThreadId: ThreadId.make(id), parentThreadId: null, relationshipToParent: null },
});

describe("botForThread", () => {
  const bots = [card("lumi", "bot-main:lumi", true), card("kai", "bot-main:kai", false)];

  it("shows the bot on its primary and additional chats", () => {
    expect(botForThread(bots, thread("bot-main:kai", "kai"))?.id).toBe("kai");
    expect(botForThread(bots, thread("bot-main:lumi"))?.id).toBe("lumi");
    expect(botForThread(bots, thread("another-chat", "kai"))?.id).toBe("kai");
  });

  it("does not present a helper or ordinary thread as a bot", () => {
    expect(botForThread(bots, thread("thread-123"))).toBeNull();
    const parentId = ThreadId.make("bot-main:kai");
    expect(
      botForThread(bots, {
        ...thread("native-helper", "kai"),
        lineage: {
          rootThreadId: parentId,
          parentThreadId: parentId,
          relationshipToParent: "subagent",
        },
      }),
    ).toBeNull();
  });

  it("does not treat a bot on another machine as this thread's bot", () => {
    const mac = EnvironmentId.make("mac");
    const spark = EnvironmentId.make("env-spark");
    const bots = [
      { ...card("grok", "thread-grok", true), environmentId: mac },
      { ...card("grok", "thread-grok", false), id: "grok-t1", environmentId: spark },
    ];
    expect(
      botForThread(bots, { ...thread("thread-grok", "grok-t1"), environmentId: spark })?.id,
    ).toBe("grok-t1");
    expect(botForThread(bots, { ...thread("thread-grok", "grok"), environmentId: mac })?.id).toBe(
      "grok",
    );
  });
});

describe("bots on a machine", () => {
  const mac = EnvironmentId.make("mac");
  const spark = EnvironmentId.make("env-spark");
  const bots = [
    { handle: "grok", environmentId: mac, name: "Grok" },
    { handle: "grok", environmentId: spark, name: "Grok" },
    { handle: "dot", environmentId: spark, name: "Dot" },
  ];

  it("keeps a Mac bot and a T1 bot with the same name", () => {
    expect(botsOnMachine(bots, null).map((bot) => bot.environmentId)).toEqual([mac, spark, spark]);
  });

  it("choosing T1 leaves the Mac bot out", () => {
    expect(botsOnMachine(bots, spark).map((bot) => bot.handle)).toEqual(["grok", "dot"]);
  });

  it("opens the T1 bot when the link names that machine", () => {
    expect(resolveOpenBot(bots, { bot: "grok", environment: spark })?.environmentId).toBe(spark);
  });

  it("does not guess the Mac bot when the name exists twice", () => {
    expect(resolveOpenBot(bots, { bot: "grok" })).toBeNull();
  });

  it("still opens a handle that exists on only one machine", () => {
    expect(resolveOpenBot(bots, { bot: "dot" })?.environmentId).toBe(spark);
  });
});

describe("createBot", () => {
  it("posts the name and look to the chosen machine", async () => {
    const spark = EnvironmentId.make("env-spark");
    const calls: unknown[] = [];
    const result = await createBot(
      {
        name: "Grok",
        shape: "hex",
        color: "blue",
        characterMode: false,
        character: "custom",
      },
      spark,
      async (call) => {
        calls.push(call);
        return {
          ok: true,
          error: null,
          json: {
            bot: {
              id: "bot-grok",
              handle: "grok",
              name: "Grok",
              main: false,
              character: "custom",
              threadId: "thread-grok",
              characterState: "idle",
              modelPath: null,
              coreScriptUrl: null,
              sealed: false,
              dailyTokenCap: null,
              shape: "hex",
              color: "blue",
            },
          },
        };
      },
    );
    expect(calls).toEqual([
      botCreateCall(spark, {
        name: "Grok",
        shape: "hex",
        color: "blue",
        characterMode: false,
        character: "custom",
      }),
    ]);
    expect(result).toMatchObject({ bot: { environmentId: spark, handle: "grok", shape: "hex" } });
  });
});
