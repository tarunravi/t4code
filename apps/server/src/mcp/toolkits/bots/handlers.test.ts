import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  BotId,
  EnvironmentId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestratorMcpThreadReadResult,
  type OrchestratorMcpThreadSendInput,
  type OrchestratorMcpThreadWaitResult,
  type Project,
  type RuntimeMode,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import * as BotServices from "../../../testUtils/botServices.ts";
import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../config.ts";
import * as BotMemory from "../../../bots/BotMemory.ts";
import * as BotStore from "../../../bots/BotStore.ts";
import * as BotTurnContext from "../../../bots/BotTurnContext.ts";
import * as BotDatabase from "../../../bots/BotDatabase.ts";
import { capSpentKey, usageDay } from "../../../bots/BotUsage.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as BotsHandlers from "./handlers.ts";
import { BotsToolkit } from "./tools.ts";

const CLAUDE = ProviderInstanceId.make("claudeAgent");

interface World {
  /** One bot database per test, shared by its sessions. */
  readonly database: string;
  readonly sends: Array<OrchestratorMcpThreadSendInput>;
  readonly botThreads: Map<string, ThreadId>;
  /** Thread ids whose shell reports a running turn. */
  readonly running: Set<string>;
  wait: Pick<OrchestratorMcpThreadWaitResult, "status" | "timedOut">;
  reply: string;
  readonly secrets?: Record<string, string>;
  readonly upstream?: (url: string, method: string, auth: string | undefined) => Response;
}

type Caller =
  | { readonly kind: "client"; readonly access: "full-access" | "approval-required" | "read-only" }
  | { readonly kind: "bot"; readonly threadId: string; readonly runtimeMode?: RuntimeMode }
  | { readonly kind: "no-orchestration" };

const botIdOf = (threadId: string) => threadId.replace(/^bot-main:/u, "");

const harness = (
  world: World,
  caller: Caller,
  extraLayer: Layer.Layer<never, never, never> = Layer.empty,
) => {
  const store = BotStore.layer.pipe(Layer.provide(BotDatabase.layerAt(world.database)));
  const bots = Layer.mergeAll(
    store,
    BotMemory.layer,
    BotTurnContext.layer.pipe(Layer.provide(Layer.mergeAll(store, BotMemory.layer))),
  );
  const shell = (threadId: string) =>
    ({
      id: ThreadId.make(threadId),
      projectId: `bot-project:${botIdOf(threadId)}`,
      managedByBotId: botIdOf(threadId),
      runtimeMode: caller.kind === "bot" ? (caller.runtimeMode ?? "full-access") : "full-access",
      interactionMode: "default",
      archivedAt: null,
      deletedAt: null,
      activeRunId: RunId.make("run-caller"),
      providerInstanceId: CLAUDE,
      pendingBackgroundTasks: [],
      status: "completed",
      activityRunStatus: world.running.has(threadId) ? "running" : null,
    }) as never;
  const scope: McpInvocationContext.McpInvocationScope = {
    environmentId: EnvironmentId.make("environment"),
    requestNamespace: "test",
    issuedAt: 0,
    capabilities: new Set<McpInvocationContext.McpCapability>(
      caller.kind === "no-orchestration"
        ? []
        : caller.kind === "bot"
          ? ["orchestration", "bot"]
          : ["orchestration"],
    ),
    thread:
      caller.kind === "bot"
        ? {
            threadId: ThreadId.make(caller.threadId),
            providerSessionId: "session",
            providerInstanceId: CLAUDE,
          }
        : undefined,
    client:
      caller.kind === "client"
        ? { sessionId: "session-1", label: "Claude Code", access: caller.access }
        : undefined,
  };
  return Layer.mergeAll(
    bots,
    Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
    ServerSettings.layerTest(),
    BotServices.orchestration({
      dispatch: (command) =>
        Effect.sync(() => {
          if (command.type === "thread.create" && command.managedByBotId !== undefined) {
            world.botThreads.set(command.managedByBotId, command.threadId);
          }
          return { sequence: 1, storedEvents: [] };
        }),
      findManagedBotThreadId: (botId) => Effect.succeed(world.botThreads.get(botId) ?? null),
      listManagedBotThreadIds: (botId) => {
        const threadId = world.botThreads.get(botId);
        return Effect.succeed(threadId === undefined ? [] : [threadId]);
      },
      findThread: (threadId) =>
        Effect.succeed(
          world.botThreads.get(botIdOf(threadId)) === threadId ? shell(threadId) : null,
        ),
      getThreadShell: (threadId) => Effect.succeed(shell(threadId)),
    }),
    BotServices.threads({
      getThreadShell: (threadId) => Effect.succeed(shell(threadId)),
      getShellSnapshot: (options) =>
        Effect.succeed({ threads: (options?.threadIds ?? []).map(shell) } as never),
      getThreadRecords: (_threadId, _fields, filter) =>
        Effect.succeed({
          messages: [
            { role: "assistant", runId: filter?.messageRunIds?.[0], text: "Thinking." },
            { role: "assistant", runId: filter?.messageRunIds?.[0], text: world.reply },
          ],
        } as never),
    }),
    BotServices.mcp({
      sendToThread: (_scope, input) =>
        Effect.sync(() => {
          world.sends.push(input);
          return {
            threadId: input.threadId,
            messageId: "message-1",
            runId: RunId.make(`run-${world.sends.length}`),
            status: "queued",
            delivery: "queued",
          } as never;
        }),
      waitForThread: (_scope, input) =>
        Effect.succeed({
          threadId: input.threadId,
          runId: input.runId ?? null,
          ...world.wait,
        }),
      readThread: (_scope, input) =>
        Effect.succeed({
          items: [
            {
              type: "assistant_message",
              text: "Hi there.",
              createdBy: "agent",
              creationSource: "server",
              runId: "run-1",
              updatedAt: "2",
            },
            {
              type: "user_message",
              text: "Hello",
              createdBy: "agent",
              creationSource: "mcp",
              senderThreadId: "coordinator",
              runId: "run-1",
              updatedAt: "1",
            },
          ].slice(0, input.limit),
        } as unknown as OrchestratorMcpThreadReadResult),
    }),
    BotServices.projects({
      bootstrap: ({ projectId }) =>
        Effect.succeed({ created: true, project: { id: projectId } as Project }),
    }),
    extraLayer,
    Layer.effect(
      ServerSecretStore.ServerSecretStore,
      Effect.gen(function* () {
        const secretStore = yield* ServerSecretStore.ServerSecretStore;
        for (const [name, value] of Object.entries(world.secrets ?? {})) {
          yield* secretStore.set(name, new TextEncoder().encode(value)).pipe(Effect.orDie);
        }
        return secretStore;
      }),
    ).pipe(Layer.provide(ServerSecretStore.layer.pipe(Layer.provide(SecureRandom.layerWebCrypto)))),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() => {
          const response = world.upstream
            ? world.upstream(request.url, request.method, request.headers.authorization)
            : new Response(null, { status: 404 });
          return HttpClientResponse.fromWeb(request, response);
        }),
      ),
    ),
  ).pipe(
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-bots-mcp-" }).pipe(
        Layer.provide(NodeServices.layer),
      ),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
};

const newWorld = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bots-mcp-" });
  return {
    database: path.join(directory, "bots.sqlite"),
    sends: [],
    botThreads: new Map(),
    running: new Set(),
    wait: { status: "completed", timedOut: false },
    reply: "Kai here.",
  } as World;
});

/** Calls each tool in one environment, as one MCP session would. */
const session = (
  world: World,
  caller: Caller,
  extraLayer: Layer.Layer<never, never, never> = Layer.empty,
) =>
  Effect.gen(function* () {
    const dependencies = harness(world, caller, extraLayer);
    const toolkit = yield* BotsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(BotsHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const context = yield* Layer.build(dependencies);
    const call = (name: keyof typeof BotsToolkit.tools, params: object) =>
      toolkit.handle(name as never, params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map(
          (parts) => parts.at(-1)?.result as unknown as Record<string, unknown> & { code?: string },
        ),
        Effect.provide(context),
      );
    return { call, context };
  });

it.layer(NodeServices.layer)("bot MCP tools", (it) => {
  it.effect("lists created bots with model, Character Mode, status and chat thread", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const world = yield* newWorld;
        const { call } = yield* session(world, { kind: "client", access: "full-access" });
        expect(
          yield* call("t3_bot_create", { name: "Lumi", characterMode: true, character: "lumi" }),
        ).toMatchObject({ handle: "lumi", characterMode: true });
        yield* call("t3_bot_create", { name: "Kai", characterMode: true, character: "kai" });
        const first = (yield* call("t3_bot_list", {})) as { bots: Array<Record<string, unknown>> };
        expect(first.bots.map((bot) => bot.handle).toSorted()).toEqual(["kai", "lumi"]);
        const lumi = first.bots.find((bot) => bot.handle === "lumi")!;
        expect(lumi).toMatchObject({
          name: "Lumi",
          main: false,
          characterMode: true,
          pet: true,
          status: "idle",
          threadId: `bot-main:${lumi.id as string}`,
        });
        expect(lumi.effectiveModel).toHaveProperty("instanceId");

        world.running.add(`bot-main:${lumi.id as string}`);
        const read = (yield* call("t3_bot_list", { bot: "@lumi", messages: 2 })) as {
          bots: Array<Record<string, unknown>>;
          messages: Array<{ type: string; text: string }>;
        };
        expect(read.bots).toHaveLength(1);
        expect(read.bots[0]).toMatchObject({ handle: "lumi", status: "working" });
        // Oldest first.
        expect(read.messages.map((message) => message.text)).toEqual(["Hello", "Hi there."]);
        expect(read.messages[0]).toMatchObject({
          creationSource: "mcp",
          senderThreadId: "coordinator",
        });

        expect(yield* call("t3_bot_list", { bot: "nobody" })).toMatchObject({
          code: "invalid_request",
        });
      }),
    ),
  );

  it.effect("messages a bot as the agent, queued, and waits for its reply on request", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const world = yield* newWorld;
        const { call } = yield* session(world, { kind: "client", access: "full-access" });
        yield* call("t3_bot_create", { name: "Kai", characterMode: true, character: "kai" });
        const sent = yield* call("t3_bot_send", { bot: "Kai", message: "Hello Kai" });
        expect(sent).toMatchObject({ status: "sent", reply: null, bot: { handle: "kai" } });
        expect(world.sends[0]).toMatchObject({ message: "Hello Kai", mode: "queue" });
        expect(String(world.sends[0]?.threadId)).toMatch(/^bot-main:/u);

        const replied = yield* call("t3_bot_send", { bot: "kai", message: "Hi", waitSeconds: 5 });
        expect(replied).toMatchObject({ status: "replied", reply: "Kai here." });

        world.wait = { status: "running", timedOut: true };
        expect(
          yield* call("t3_bot_send", { bot: "kai", message: "Again", waitSeconds: 1 }),
        ).toMatchObject({ status: "timed_out", reply: null });

        world.wait = { status: "failed", timedOut: false };
        expect(
          yield* call("t3_bot_send", { bot: "kai", message: "Again", waitSeconds: 1 }),
        ).toMatchObject({ status: "failed" });
      }),
    ),
  );

  it.effect("refuses a send past the bot's daily cap, before anything is sent", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const world = yield* newWorld;
        const { call, context } = yield* session(world, { kind: "client", access: "full-access" });
        yield* call("t3_bot_create", { name: "Kai", characterMode: true, character: "kai" });
        const store = yield* Effect.provide(BotStore.BotStore, context);
        const kai = (yield* store.getByHandle("kai"))!;
        yield* store.update(kai.id, { dailyTokenCap: 10 });
        yield* store.writeJsonSetting(capSpentKey(kai.id, usageDay(yield* DateTime.now)), true);
        expect(yield* call("t3_bot_send", { bot: "kai", message: "Hi" })).toMatchObject({
          code: "capability_denied",
        });
        expect(world.sends).toHaveLength(0);
      }),
    ),
  );

  it.effect("a bot's own thread keeps message_bot's rules", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const world = yield* newWorld;
        const setup = yield* session(world, { kind: "client", access: "full-access" });
        yield* setup.call("t3_bot_create", {
          name: "Lumi",
          characterMode: true,
          character: "lumi",
        });
        const listed = (yield* setup.call("t3_bot_list", {})) as {
          bots: Array<{ handle: string; threadId: string }>;
        };
        const lumiThread = listed.bots.find((bot) => bot.handle === "lumi")!.threadId;
        const { call } = yield* session(world, { kind: "bot", threadId: lumiThread });
        expect(yield* call("t3_bot_send", { bot: "lumi", message: "Me?" })).toMatchObject({
          code: "invalid_request",
          message: expect.stringContaining("can't message itself"),
        });
      }),
    ),
  );

  it.effect("creates a bot and updates its settings", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const world = yield* newWorld;
        const { call } = yield* session(world, { kind: "client", access: "full-access" });
        const created = yield* call("t3_bot_create", { name: "Nova", shape: "cloud" });
        expect(created).toMatchObject({
          handle: "nova",
          name: "Nova",
          main: false,
          look: { shape: "cloud" },
        });

        const updated = yield* call("t3_bot_update", {
          bot: "nova",
          characterMode: true,
          preferredModel: { instanceId: "codex", model: "gpt-6.2" },
          dailyTokenCap: 5000,
          main: true,
        });
        expect(updated).toMatchObject({
          characterMode: true,
          pet: true,
          main: true,
          dailyTokenCap: 5000,
          preferredModel: { instanceId: "codex", model: "gpt-6.2" },
        });
        const bots = (yield* call("t3_bot_list", {})) as {
          bots: Array<{ handle: string; main: boolean }>;
        };
        expect(bots.bots.filter((bot) => bot.main).map((bot) => bot.handle)).toEqual(["nova"]);

        expect(
          yield* call("t3_bot_update", { bot: "nova", pet: false, preferredModel: null }),
        ).toMatchObject({ characterMode: true, pet: false, preferredModel: null });
        expect(yield* call("t3_bot_update", { bot: "nova", dailyTokenCap: -1 })).toMatchObject({
          code: "invalid_request",
        });
        expect(yield* call("t3_bot_create", { name: "Bad", character: "kai" })).toMatchObject({
          code: "invalid_request",
          message: expect.stringContaining("characterMode"),
        });

        const asBot = yield* session(world, {
          kind: "bot",
          threadId: created.threadId as string,
        });
        const byBot = yield* asBot.call("t3_bot_create", {
          name: "Scout",
          characterMode: true,
          character: "lumi",
        });
        expect(byBot).toMatchObject({
          handle: "scout",
          name: "Scout",
          character: "lumi",
          characterMode: true,
          threadId: `bot-main:${byBot.id}`,
          projectId: `bot-project:${byBot.id}`,
        });

        const limitedBot = yield* session(world, {
          kind: "bot",
          threadId: created.threadId as string,
          runtimeMode: "approval-required",
        });
        expect(yield* limitedBot.call("t3_bot_create", { name: "Denied" })).toMatchObject({
          code: "capability_denied",
        });
        expect(world.botThreads.size).toBe(2);

        const drafted = yield* asBot.call("email_send", {
          to: ["alex@example.com"],
          subject: "Re: Status update",
          body: "Following up.",
        });
        expect(drafted).toMatchObject({ status: "pending" });
        expect(String(drafted.message)).toContain("Send email");
        const store = yield* Effect.provide(BotStore.BotStore, asBot.context);
        const saved = yield* store.listEmailActions(
          BotId.make(String(created.id)),
          created.threadId as string,
        );
        expect(saved).toEqual([
          expect.objectContaining({
            id: drafted.actionId,
            status: "pending",
            to: ["alex@example.com"],
          }),
        ]);
      }),
    ),
  );

  it.effect("reads need orchestration access; changes need write or full access", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const world = yield* newWorld;
        const none = yield* session(world, { kind: "no-orchestration" });
        expect(yield* none.call("t3_bot_list", {})).toMatchObject({ code: "capability_denied" });

        const readOnly = yield* session(world, { kind: "client", access: "read-only" });
        expect(yield* readOnly.call("t3_bot_list", {})).toHaveProperty("bots");
        for (const [tool, params] of [
          ["t3_bot_send", { bot: "kai", message: "Hi" }],
          ["t3_bot_create", { name: "Nova" }],
          ["t3_bot_update", { bot: "kai", characterMode: true }],
        ] as const) {
          expect(yield* readOnly.call(tool, params)).toMatchObject({ code: "capability_denied" });
        }
        expect(world.sends).toHaveLength(0);
        expect(
          yield* readOnly.call("email_send", {
            to: ["ada@example.com"],
            subject: "Hello",
            body: "Hi",
          }),
        ).toMatchObject({ code: "invalid_request" });

        // Changing bots is changing the environment: it needs full access, like projects.
        const limited = yield* session(world, { kind: "client", access: "approval-required" });
        expect(yield* limited.call("t3_bot_create", { name: "Nova" })).toHaveProperty("code");
        expect(
          yield* limited.call("t3_bot_update", { bot: "kai", characterMode: true }),
        ).toHaveProperty("code");
      }),
    ),
  );

  it.effect("discovers and targets bots across reachable linked machines", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const world = yield* newWorld;
        const t1Id = EnvironmentId.make("spark-t1");
        const forwarded: Array<{ tool: string; environmentId: string; params: unknown }> = [];
        const remoteBots = [
          {
            id: "bot-wren",
            handle: "wren",
            name: "Wren",
            main: true,
            character: "custom",
            characterMode: false,
            pet: false,
            look: { shape: "hex", color: "blue" },
            effectiveModel: { instanceId: "codex", model: "gpt-5.4" },
            preferredModel: null,
            dailyTokenCap: null,
            status: "idle",
            threadId: "bot-main:bot-wren",
            projectId: "bot-project:bot-wren",
          },
          {
            id: "bot-desk",
            handle: "desk-helper",
            name: "Desk Helper",
            main: false,
            character: "custom",
            characterMode: false,
            pet: false,
            look: { shape: "cloud", color: "green" },
            effectiveModel: { instanceId: "codex", model: "gpt-5.4" },
            preferredModel: null,
            dailyTokenCap: null,
            status: "idle",
            threadId: "bot-main:bot-desk",
            projectId: "bot-project:bot-desk",
          },
        ];
        const peerLayer = BotServices.peers({
          links: (scope) =>
            Effect.succeed({
              environmentId: scope.environmentId,
              links: [
                {
                  environmentId: t1Id,
                  label: "Spark T1",
                  status: "reachable",
                  access: "full-access",
                  expiresAt: "2099-01-01T00:00:00.000Z",
                  lastError: null,
                },
              ],
              notListed: "",
            }),
          call: (_scope, tool, environmentId, params) =>
            Effect.sync(() => {
              forwarded.push({ tool: tool.name, environmentId, params });
              if (tool.name === "t3_bot_list") {
                const target = (params as { bot?: string }).bot;
                if (target !== undefined) {
                  const found = remoteBots.filter(
                    (bot) =>
                      bot.handle === target.replace(/^@/u, "").toLowerCase() ||
                      bot.name.toLowerCase() === target.toLowerCase(),
                  );
                  return { bots: found } as never;
                }
                return { bots: remoteBots } as never;
              }
              if (tool.name === "t3_bot_send") {
                return {
                  status: "sent",
                  bot: { id: "bot-wren", handle: "wren", name: "Wren" },
                  threadId: "bot-main:bot-wren",
                  runId: "run-remote-1",
                  reply: null,
                } as never;
              }
              return {} as never;
            }),
        });
        const { call } = yield* session(
          world,
          { kind: "client", access: "full-access" },
          peerLayer as unknown as Layer.Layer<never, never, never>,
        );
        yield* call("t3_bot_create", { name: "Grok" });

        const all = (yield* call("t3_bot_list", {})) as {
          bots: Array<{ handle: string; environmentId?: string; environmentLabel?: string }>;
        };
        expect(all.bots.map((bot) => bot.handle)).toEqual(["grok", "wren", "desk-helper"]);
        expect(all.bots.find((bot) => bot.handle === "wren")).toMatchObject({
          environmentId: "spark-t1",
          environmentLabel: "Spark T1",
        });

        const byName = (yield* call("t3_bot_list", { bot: "Wren" })) as {
          bots: Array<{ handle: string; environmentId?: string }>;
        };
        expect(byName.bots).toHaveLength(1);
        expect(byName.bots[0]).toMatchObject({ handle: "wren", environmentId: "spark-t1" });

        const targeted = (yield* call("t3_bot_list", { environmentId: "spark-t1" })) as {
          bots: Array<{ handle: string }>;
        };
        expect(targeted.bots.map((bot) => bot.handle)).toEqual(["wren", "desk-helper"]);

        const sent = yield* call("t3_bot_send", {
          environmentId: "spark-t1",
          bot: "wren",
          message: "Check desk",
        });
        expect(sent).toMatchObject({ status: "sent", bot: { handle: "wren" } });
        expect(forwarded.some((entry) => entry.tool === "t3_bot_send")).toBe(true);
      }),
    ),
  );

  it.effect(
    "runs real Gmail read/search, Stripe, RevenueCat, Tailscale, Cloudflare tools and gates refunds",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const world: World = {
            ...(yield* newWorld),
            secrets: {
              "bot-gmail-oauth-client-id": "cid",
              "bot-gmail-oauth-client-secret": "csec",
              "bot-gmail-oauth-refresh-token": "1//refresh",
              "bot-stripe-restricted-key": "rk_test_abc123456",
              "bot-revenuecat-v2-secret-key": "sk_rc_secret_12345",
              "bot-revenuecat-project-id": "proj_123",
              "bot-tailscale-api-key": "tskey-api-12345",
              "bot-tailscale-tailnet": "example.ts.net",
              "bot-cloudflare-api-token": "cf-token-1234567890123456",
              "bot-cloudflare-account-id": "acc_1",
            },
            upstream: (url, method, auth) => {
              if (url === "https://oauth2.googleapis.com/token") {
                return Response.json({ access_token: "ya29.test" });
              }
              if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages?")) {
                return Response.json({ messages: [{ id: "m1" }] });
              }
              if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/m1?")) {
                return Response.json({
                  id: "m1",
                  threadId: "t1",
                  snippet: "Status update",
                  labelIds: ["INBOX"],
                  payload: {
                    mimeType: "text/plain",
                    headers: [
                      { name: "From", value: "alex@example.com" },
                      { name: "To", value: "ada@example.com" },
                      { name: "Subject", value: "Status update" },
                      { name: "Date", value: "Tue, 8 Dec 2026 12:00:00 -0500" },
                    ],
                    body: { data: Buffer.from("The update is ready.").toString("base64url") },
                  },
                });
              }
              if (
                url === "https://api.stripe.com/v1/balance" &&
                auth === "Bearer rk_test_abc123456"
              ) {
                return Response.json({ available: [{ amount: 4200, currency: "usd" }] });
              }
              if (url.startsWith("https://api.stripe.com/v1/customers")) {
                return Response.json({ data: [{ id: "cus_1", email: "buyer@example.com" }] });
              }
              if (url.startsWith("https://api.stripe.com/v1/charges")) {
                return Response.json({ data: [{ id: "ch_123", amount: 1500 }] });
              }
              if (url === "https://api.stripe.com/v1/refunds" && method === "POST") {
                throw new Error("stripe_refund tool must NEVER call Stripe refunds API directly!");
              }
              if (url === "https://api.revenuecat.com/v2/projects/proj_123/metrics/overview") {
                return Response.json({ metrics: [{ id: "mrr", value: 1200 }] });
              }
              if (url === "https://api.revenuecat.com/v2/projects/proj_123/customers/user_42") {
                return Response.json({ id: "user_42", active_entitlements: { items: [] } });
              }
              if (url === "https://api.tailscale.com/api/v2/tailnet/example.ts.net/devices") {
                return Response.json({ devices: [{ name: "spark-t1" }] });
              }
              if (url.startsWith("https://api.cloudflare.com/client/v4/zones?")) {
                return Response.json({
                  success: true,
                  result: [{ id: "z1", name: "example.com" }],
                });
              }
              if (url === "https://api.cloudflare.com/client/v4/zones") {
                return Response.json({
                  success: true,
                  result: [{ id: "z1", name: "example.com" }],
                });
              }
              if (url.startsWith("https://api.cloudflare.com/client/v4/zones/z1/dns_records")) {
                return Response.json({
                  success: true,
                  result: [{ id: "r1", type: "A", name: "example.com" }],
                });
              }
              if (url === "https://api.cloudflare.com/client/v4/accounts/acc_1/workers/scripts") {
                return Response.json({ success: true, result: [{ id: "edge-worker" }] });
              }
              return new Response(null, { status: 404 });
            },
          };
          const setup = yield* session(world, { kind: "client", access: "full-access" });
          const bot = yield* setup.call("t3_bot_create", { name: "Wren" });
          const asBot = yield* session(world, { kind: "bot", threadId: bot.threadId as string });

          const emails = (yield* asBot.call("email_search", { query: "status" })) as {
            messages: Array<{ id: string; subject: string }>;
          };
          expect(emails.messages).toHaveLength(1);
          expect(emails.messages[0]).toMatchObject({ id: "m1", subject: "Status update" });

          const msg = yield* asBot.call("email_read", { messageId: "m1" });
          expect(msg).toMatchObject({ id: "m1", body: "The update is ready." });

          expect(yield* asBot.call("stripe_balance", {})).toMatchObject({
            balance: { available: [{ amount: 4200, currency: "usd" }] },
          });
          expect(
            yield* asBot.call("stripe_customers", { email: "buyer@example.com" }),
          ).toMatchObject({
            customers: { data: [{ id: "cus_1" }] },
          });
          expect(yield* asBot.call("stripe_charges", { limit: 5 })).toMatchObject({
            charges: { data: [{ id: "ch_123" }] },
          });
          // Refund MUST only propose pending approval, never execute directly!
          const refund = yield* asBot.call("stripe_refund", {
            chargeId: "ch_123",
            amountCents: 500,
            reason: "requested_by_customer",
          });
          expect(refund).toMatchObject({ status: "pending" });

          expect(yield* asBot.call("revenuecat_overview", {})).toMatchObject({
            overview: { metrics: [{ id: "mrr", value: 1200 }] },
          });
          expect(
            yield* asBot.call("revenuecat_subscriber", { customerId: "user_42" }),
          ).toMatchObject({
            subscriber: { id: "user_42" },
          });
          expect(yield* asBot.call("tailscale_devices", {})).toMatchObject({
            devices: { devices: [{ name: "spark-t1" }] },
          });
          expect(yield* asBot.call("cloudflare_zones", {})).toMatchObject({
            zones: { result: [{ id: "z1" }] },
          });
          expect(yield* asBot.call("cloudflare_dns_records", { zoneId: "z1" })).toMatchObject({
            records: { result: [{ id: "r1" }] },
          });
          expect(yield* asBot.call("cloudflare_workers", {})).toMatchObject({
            workers: { result: [{ id: "edge-worker" }] },
          });
        }),
      ),
  );

  it.effect(
    "connector list returns catalog actions and does not connect built-ins named at create",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const world = yield* newWorld;
          const { call } = yield* session(world, { kind: "client", access: "full-access" });
          expect(
            yield* call("t3_bot_create", { name: "Wren", connectors: ["stripe", "email"] }),
          ).toMatchObject({ handle: "wren" });
          const listed = (yield* call("t3_bot_add_connector", {
            bot: "wren",
            name: "Field Notes",
            description: "Pages this bot can read.",
            connected: true,
          })) as {
            connectors?: ReadonlyArray<{
              id: string;
              kind: string;
              connected: boolean;
              category?: string;
              actions?: ReadonlyArray<{ id: string; approval: boolean }>;
            }>;
          };
          const stripe = listed.connectors?.find((row) => row.id === "stripe");
          expect(stripe).toMatchObject({ connected: false, category: "finance" });
          expect(stripe?.actions).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ id: "stripe_refund", approval: true }),
            ]),
          );
          const notes = listed.connectors?.find((row) => row.id === "field-notes");
          expect(notes).toMatchObject({ kind: "custom", connected: true });
          expect(notes?.actions ?? []).not.toEqual(
            expect.arrayContaining([expect.objectContaining({ id: "email_send" })]),
          );
        }),
      ),
  );

  it.effect("email_connect starts Google sign-in and does not take a mailbox", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const bare = yield* newWorld;
        const client = yield* session(bare, { kind: "client", access: "full-access" });
        expect(yield* client.call("email_connect", {})).toMatchObject({ code: "invalid_request" });
        const bot = yield* client.call("t3_bot_create", { name: "Wren" });
        const missing = yield* client.call("email_connect", { bot: bot.handle });
        expect(missing).toMatchObject({ code: "invalid_request" });
        expect(String(missing.message)).toContain("Missing from the secret store");
        expect(missing.authorizationUrl).toBeUndefined();

        const world: World = {
          ...bare,
          secrets: {
            "bot-gmail-oauth-client-id": "desktop-client.apps.googleusercontent.com",
            "bot-gmail-oauth-client-secret": "fake-client-secret",
          },
        };
        const connected = yield* session(world, { kind: "client", access: "full-access" });
        const started = yield* connected.call("email_connect", { bot: "wren" });
        expect(started.connected).toBe(false);
        expect(String(started.authorizationUrl)).toContain("https://accounts.google.com/");
        expect(started.from).toBeUndefined();
        const url = new URL(String(started.authorizationUrl));
        const redirect = url.searchParams.get("redirect_uri") ?? "";
        const state = url.searchParams.get("state") ?? "";
        const status = yield* HttpClient.get(
          `${redirect}?state=${encodeURIComponent(state)}&code=4/fake`,
        ).pipe(
          Effect.map((response) => response.status),
          Effect.provide(FetchHttpClient.layer),
        );
        expect(status).toBeGreaterThanOrEqual(400);
      }),
    ),
  );
});
