import { describe, expect, it } from "@effect/vitest";
import { BOT_COLORS } from "@t3tools/bots/look";
import {
  layerRemoteHttpClient,
  makeEnvironmentHttpApiGroupClient,
  makeEnvironmentHttpApiUrlBuilder,
} from "@t3tools/client-runtime/rpc";
import { effectiveBotModel, presentThreadShell } from "@t3tools/client-runtime/state/models";
import { presentPendingBackgroundWork } from "@t3tools/client-runtime/state/thread-execution";
import {
  BotId,
  EnvironmentId,
  MessageId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as DateTime from "effect/DateTime";
import { Atom, AtomRegistry } from "effect/reactivity";

import { themeColorContrastRatio } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { makeRawThreadShell, makeThreadShellFixture } from "../../test-fixtures";
import { botListRowsAtom } from "./botListOrder";
import {
  belongsOnBotChat,
  botChatAccent,
  botComputerStatus,
  botForThread,
  botNameColor,
  botRowIndicator,
  botRowTimestamp,
  botThreadPreview,
  isBotManagedThread,
  visibleChatBackgroundTasks,
} from "./botPresentation";

const kai = {
  id: BotId.make("kai"),
  threadId: ThreadId.make("primary-kai"),
  handle: "kai",
  name: "Kai",
  main: true,
};
const lumi = {
  id: BotId.make("lumi"),
  threadId: ThreadId.make("primary-lumi"),
  handle: "lumi",
  name: "Lumi",
  main: false,
};

const thread = (id: ThreadId, managedByBotId?: BotId) => ({
  id,
  source: { managedByBotId },
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
  delegatedFrom: null,
});

describe("bot thread presentation", () => {
  it("resolves the primary thread by ID and additional chats by their bot owner", () => {
    expect(botForThread([lumi, kai], thread(kai.threadId))).toBe(kai);
    expect(botForThread([lumi, kai], thread(ThreadId.make("another-chat"), lumi.id))).toBe(lumi);
    expect(botForThread([lumi, kai], thread(ThreadId.make("ordinary")))).toBeUndefined();
  });

  it("keeps bot-managed chat presentation before the roster loads", () => {
    expect(isBotManagedThread(thread(ThreadId.make("bot-main:kai")))).toBe(true);
    expect(isBotManagedThread(thread(kai.threadId, kai.id))).toBe(true);
    expect(isBotManagedThread(thread(ThreadId.make("ordinary")))).toBe(false);
  });

  it("hides a bot chat from the thread list, including one the roster knows first", () => {
    const environmentId = EnvironmentId.make("local");
    const ordinary = {
      ...thread(ThreadId.make("ordinary")),
      environmentId,
    };
    const managed = {
      ...thread(ThreadId.make("bot-main:kai")),
      environmentId,
    };
    const listed = {
      ...thread(kai.threadId),
      environmentId,
    };
    const keys = new Set([scopedThreadKey(environmentId, kai.threadId)]);
    expect(belongsOnBotChat(ordinary, keys)).toBe(false);
    expect(belongsOnBotChat(managed, new Set())).toBe(true);
    expect(belongsOnBotChat(listed, keys)).toBe(true);
  });

  it("reads a missing computer as idle and a live one by its control state", () => {
    expect(botComputerStatus(null)).toBe("idle");
    expect(botComputerStatus({ controlState: "detached" })).toBe("idle");
    expect(botComputerStatus({ controlState: "ready" })).toBe("awake");
    expect(botComputerStatus({ controlState: "awaiting_help" })).toBe("needs-you");
    expect(botComputerStatus({ controlState: "human_control" })).toBe("in-control");
  });

  it("shows only helpers when a bot has both a helper and shell work in the background", () => {
    const pendingBackgroundTasks = [
      { kind: "command", taskId: "command", description: "vp check" },
      { kind: "subagent", taskId: "helper", description: "Check the Notion guide" },
    ] as const;
    const tasks = visibleChatBackgroundTasks({
      ...thread(ThreadId.make("bot-main:kai")),
      pendingBackgroundTasks,
    });
    expect(presentPendingBackgroundWork(tasks)).toMatchObject({
      title: "Waiting · Check the Notion guide",
      items: [{ taskId: "helper" }],
    });
    expect(
      visibleChatBackgroundTasks({ ...thread(ThreadId.make("ordinary")), pendingBackgroundTasks }),
    ).toBe(pendingBackgroundTasks);
  });

  it("uses helper presentation for local and remote delegates with inherited bot ownership", () => {
    const helper = thread(ThreadId.make("helper"), kai.id);
    const local = {
      ...helper,
      lineage: {
        rootThreadId: kai.threadId,
        parentThreadId: kai.threadId,
        relationshipToParent: "subagent" as const,
      },
    };
    const remote = {
      ...helper,
      delegatedFrom: {
        environmentId: EnvironmentId.make("remote"),
        threadId: kai.threadId,
        title: kai.name,
      },
    };
    for (const child of [local, remote]) {
      expect(isBotManagedThread(child)).toBe(false);
      expect(botForThread([kai], child)).toBeUndefined();
    }
  });

  it("turns multiline messages into row previews and skips empty messages", () => {
    expect(botThreadPreview({ text: "  Report ready.\n\n  See the attachment.  " })).toBe(
      "Report ready. See the attachment.",
    );
    expect(botThreadPreview({ text: " \n\t" })).toBeNull();
    expect(botThreadPreview(null)).toBeNull();
  });

  it("dates a row by its latest message", () => {
    const updatedAt = DateTime.makeUnsafe("2026-12-02T17:57:00.000Z");
    expect(botRowTimestamp({ updatedAt })).toBe("2026-12-02T17:57:00.000Z");
    expect(botRowTimestamp(null)).toBeNull();
    expect(botRowTimestamp(undefined)).toBeNull();
  });

  it("orders the open roster by replies across machines, including additional chats", () => {
    const local = EnvironmentId.make("local");
    const remote = EnvironmentId.make("remote");
    const localKai = { ...kai, environmentId: local };
    const localLumi = { ...lumi, environmentId: local };
    const remoteKai = { ...kai, environmentId: remote };
    const remoteLumi = { ...lumi, environmentId: remote };
    const alias = { ...remoteKai, threadId: ThreadId.make("bot-thread:kai:1") };
    const at = (n: number) => DateTime.makeUnsafe(n * 1000);
    const shell = (bot: typeof localKai, fields: Partial<OrchestrationV2ThreadShell>) =>
      presentThreadShell(
        bot.environmentId,
        makeRawThreadShell({ id: bot.threadId, managedByBotId: bot.id, ...fields }),
      );
    const request = {
      id: MessageId.make("request"),
      role: "user" as const,
      text: "Please check",
      updatedAt: at(8),
    };
    const waiting = {
      latestVisibleMessage: request,
      latestRunCompletedAt: at(9),
      latestBotReplyAt: at(1),
    };
    const initial = [
      shell(localKai, waiting),
      shell(localLumi, { latestBotReplyAt: at(2) }),
      shell(remoteKai, { latestBotReplyAt: at(1) }),
      shell(remoteLumi, { latestBotReplyAt: null, latestVisibleMessage: request }),
      shell(alias, { latestBotReplyAt: null }),
    ];
    const shells = new Map(
      initial.map((item) => [scopedThreadKey(item.environmentId, item.id), Atom.make(item)]),
    );
    const rows = (connectionState: string) =>
      botListRowsAtom(
        [remoteLumi, remoteKai, localKai, localLumi],
        new Map([local, remote].map((id) => [id, { connectionState }])),
        {
          quietThreadShellsAtom: Atom.make(initial),
          threadShellAtom: ({ environmentId, threadId }) =>
            shells.get(scopedThreadKey(environmentId, threadId))!,
        },
      );
    const registry = AtomRegistry.make();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    const update = (bot: typeof localKai, fields: Partial<OrchestrationV2ThreadShell>) =>
      registry.set(
        shells.get(scopedThreadKey(bot.environmentId, bot.threadId))!,
        shell(bot, fields),
      );
    const open = rows("connected");
    using _mounted = { [Symbol.dispose]: registry.mount(open) };
    const order = (list = open) => registry.get(list).map((row) => row.bot);
    expect(order()).toEqual([localLumi, localKai, remoteKai, remoteLumi]);
    expect(registry.get(open)[1]?.activity.preview).toBe(request.text);

    update(alias, { latestBotReplyAt: at(3) });
    expect(order()).toEqual([remoteKai, localLumi, localKai, remoteLumi]);
    update(localKai, { ...waiting, status: "running", latestRunStartedAt: at(10) });
    expect(order()).toEqual([remoteKai, localLumi, localKai, remoteLumi]);
    update(localKai, { latestBotReplyAt: at(11) });
    expect(order()).toEqual([localKai, remoteKai, localLumi, remoteLumi]);
    update(localKai, {
      latestVisibleMessage: { ...request, updatedAt: at(12) },
      latestBotReplyAt: at(11),
    });
    expect(order(rows("reconnecting"))).toEqual([localKai, remoteKai, localLumi, remoteLumi]);
    expect(order(rows("connected"))).toEqual([localKai, remoteKai, localLumi, remoteLumi]);

    update(remoteLumi, { pinnedAt: at(1) });
    expect(order()).toEqual([remoteLumi, localKai, remoteKai, localLumi]);
    update(remoteLumi, { latestBotReplyAt: null });
    update(alias, { latestBotReplyAt: null });
    expect(order()).toEqual([localKai, localLumi, remoteKai, remoteLumi]);

    const reply = { ...request, role: "assistant" as const, text: "Ready", updatedAt: at(13) };
    update(localLumi, { latestVisibleMessage: reply });
    expect(order()).toEqual([localLumi, localKai, remoteKai, remoteLumi]);
    update(localLumi, { latestVisibleMessage: { ...request, updatedAt: at(14) } });
    expect(order()).toEqual([localLumi, localKai, remoteKai, remoteLumi]);
    update(remoteLumi, {
      latestVisibleMessage: { ...reply, text: "  " },
      latestRunCompletedAt: at(15),
    });
    expect(order()).toEqual([localLumi, localKai, remoteKai, remoteLumi]);
    update(localLumi, { latestVisibleMessage: reply, latestBotReplyAt: null });
    expect(order()).toEqual([localKai, remoteKai, localLumi, remoteLumi]);
  });

  it("marks a row that waits on the user ahead of one with an unread reply", () => {
    const idle = makeThreadShellFixture({ pendingBackgroundTasks: [] });
    const unread = makeThreadShellFixture({
      lastVisitedAt: "2026-12-02T17:00:00.000Z",
      latestRun: {
        runId: RunId.make("run-1"),
        status: "completed",
        requestedAt: "2026-12-02T17:15:00.000Z",
        startedAt: "2026-12-02T17:15:00.000Z",
        completedAt: "2026-12-02T17:30:00.000Z",
        assistantMessageId: null,
      },
    });
    const read = { ...unread, lastVisitedAt: "2026-12-02T18:00:00.000Z" };

    expect(botRowIndicator(undefined)).toBeNull();
    expect(botRowIndicator(idle)).toBeNull();
    expect(botRowIndicator(unread)).toBe("unread");
    expect(botRowIndicator(read)).toBeNull();
    expect(botRowIndicator({ ...unread, hasPendingUserInput: true })).toBe("attention");
    expect(botRowIndicator({ ...idle, hasPendingApprovals: true })).toBe("attention");
    expect(botRowIndicator({ ...idle, pendingSubagentRequest: "user_input" })).toBe("attention");
    expect(
      botRowIndicator({
        ...idle,
        pendingBackgroundTasks: [
          { taskId: "login", kind: "command", awaited: true, needsUserAction: true },
        ],
      }),
    ).toBe("attention");
    expect(botRowIndicator([unread, read, { ...idle, pendingSubagentRequest: "approval" }])).toBe(
      "attention",
    );
  });

  it("colours a bot chat's user bubbles with the bot, except colours that would vanish", () => {
    for (const { id, fill } of BOT_COLORS) {
      const accent = botChatAccent({ color: id, handle: "forge" });
      if (id === "black" || id === "white" || id === "gray") {
        expect(accent).toBeNull();
      } else {
        expect(accent?.fill).toBe(fill);
        expect(themeColorContrastRatio(accent!.foreground, fill), id).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(botNameColor({ color: "blue", handle: "minecraft" }, ["#000000"])).toBe("#2A92FE");
    expect(botNameColor({ color: "white", handle: "grok" }, ["#FFFFFF"])).toBeNull();
    const amber = botNameColor({ color: "amber", handle: "kai" }, ["#FFFFFF"]);
    expect(amber).not.toBeNull();
    expect(themeColorContrastRatio(amber!, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
  });

  it.effect(
    "uses the bot roster, thread creation, and settings routes through the environment HTTP client",
    () =>
      Effect.gen(function* () {
        const baseUrl = "https://t3.example";
        const model = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
        const effectiveModel = { ...model, model: "gpt-5.5" };
        const requests: Array<readonly [string | undefined, string, string | null]> = [];
        const fetch: typeof globalThis.fetch = async (url, init) => {
          requests.push([
            init?.method,
            String(url),
            new Headers(init?.headers).get("authorization"),
          ]);
          if (init?.method === "DELETE") return new Response(null, { status: 204 });
          if (init?.method === "PATCH") {
            expect(await new Response(init.body).json()).toEqual({ preferredModel: model });
            return Response.json({
              bot: { ...kai, preferredModel: model, defaultModel: model, effectiveModel },
            });
          }
          return init?.method === "POST"
            ? Response.json({ threadId: "another-chat" }, { status: 201 })
            : Response.json({
                bots: [
                  { ...kai, shape: "tablet", color: "teal", modelPath: "/unused", effectiveModel },
                  { ...lumi, threadId: null, defaultModel: model },
                ],
              });
        };
        const params = { handle: kai.handle };
        const headers = { authorization: "Bearer test-session" };
        const [roster, created, saved, archived] = yield* Effect.gen(function* () {
          const client = yield* makeEnvironmentHttpApiGroupClient(baseUrl, "bots");
          return [
            yield* client.list({ headers }),
            yield* client.createThread({ headers, params }),
            yield* client.updateSettings({ headers, params, payload: { preferredModel: model } }),
            yield* client.archive({ headers, params }),
          ] as const;
        }).pipe(Effect.provide(layerRemoteHttpClient(fetch)));
        const urls = makeEnvironmentHttpApiUrlBuilder(baseUrl).bots;
        expect(requests).toEqual([
          ["GET", urls.list(), headers.authorization],
          ["POST", urls.createThread({ params }), headers.authorization],
          ["PATCH", urls.updateSettings({ params }), headers.authorization],
          ["DELETE", urls.archive({ params }), headers.authorization],
        ]);
        expect(created.threadId).toBe("another-chat");
        expect(saved.bot.preferredModel).toEqual(model);
        expect(saved.bot.defaultModel).toEqual(model);
        expect(effectiveBotModel(saved.bot)).toEqual(effectiveModel);
        expect(archived).toBeUndefined();
        expect(roster.bots).toEqual([
          { ...kai, shape: "tablet", color: "teal", effectiveModel },
          { ...lumi, threadId: null, defaultModel: model },
        ]);
        expect(roster.bots.map(effectiveBotModel)).toEqual([effectiveModel, model]);
      }),
  );
});
