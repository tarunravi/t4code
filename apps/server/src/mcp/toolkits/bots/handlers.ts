import { parseEmailDraft, parseStripeRefundDraft } from "@t3tools/bots/connectorActions";
import {
  EMAIL_OAUTH_CLIENT_SECRETS,
  emailOAuthClient,
  parseConnectorWrite,
  presentConnectors,
} from "@t3tools/bots/connectors";
import { parseBotSettingsPatch, parseNewBotInput } from "@t3tools/bots/settings";
import { brainProjectDirectory, DEFAULT_BOT_PROJECTS_DIR } from "@t3tools/bots/workDirectory";
import { OrchestratorMcpFailure, RunId, ThreadId } from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as BotMessaging from "../../../bots/BotMessaging.ts";
import * as BotRuntime from "../../../bots/BotRuntime.ts";
import * as BotStore from "../../../bots/BotStore.ts";
import * as BotTurnContext from "../../../bots/BotTurnContext.ts";
import {
  cloudflareListDnsRecords,
  cloudflareListWorkers,
  cloudflareListZones,
  listGmailMessages,
  readConnectorSecret,
  readAllBuiltinConnectorStatus,
  readGmailMessage,
  readGmailReplyContext,
  revenueCatGetOverview,
  revenueCatGetSubscriber,
  stripeGetBalance,
  stripeListCharges,
  stripeListCustomers,
  tailscaleListDevices,
} from "../../../bots/connectorClients.ts";
import { beginGmailSignIn, presentBot } from "../../../bots/http.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as PeerForwarding from "../../../peer/PeerForwarding.ts";
import { callerLinkOrigin } from "../../linkOrigin.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller } from "../../threadAccess.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import { refRow } from "./ownership.ts";
import { BotListTool, BotsToolkit, type McpBot } from "./tools.ts";

const failureCode = (reason: BotMessaging.BotMessageError["reason"]) => {
  switch (reason) {
    case "not_a_bot_thread":
    case "cap":
      return "capability_denied" as const;
    case "unknown_bot":
    case "no_thread":
      return "thread_not_found" as const;
    case "delivery":
      return "orchestration_error" as const;
    default:
      return "invalid_request" as const;
  }
};

const fail = (code: OrchestratorMcpFailure["code"], message: string) =>
  Effect.fail(new OrchestratorMcpFailure({ code, message }));

/** The caller's Second Brain project folder, when this chat already lives in one. */
const brainDirectoryForCaller = Effect.fn("BotsMcp.brainDirectoryForCaller")(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threadId = scope.thread?.threadId;
  if (threadId === undefined) return null;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const records = yield* threads.getThreadRecords(threadId, []);
  const projects = yield* ProjectService.ProjectService;
  const project = yield* projects.getById(records.thread.projectId);
  if (Option.isNone(project)) return null;
  const configured = yield* Config.String("T3CODE_BOT_PROJECTS_DIR").pipe(Config.option);
  const projectsDir =
    configured._tag === "Some" && configured.value.trim().length > 0
      ? configured.value.trim()
      : DEFAULT_BOT_PROJECTS_DIR;
  return brainProjectDirectory(project.value.workspaceRoot, projectsDir);
});

const errorText = (cause: unknown) =>
  cause instanceof Error && cause.message !== "" ? cause.message : String(cause);

const storeFailure = (cause: unknown) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message: errorText(cause) });

const LIVE = new Set(["queued", "preparing", "starting", "running"]);

/** The bot cards the Bots section shows, each with whether its chat is busy now. */
const describeBots = Effect.fn("BotsMcp.describeBots")(function* (
  bots: ReadonlyArray<BotStore.StoredBot>,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const threadIds = bots.flatMap((bot) =>
    bot.mainThreadId === null ? [] : [ThreadId.make(bot.mainThreadId)],
  );
  const shells =
    threadIds.length === 0
      ? []
      : (yield* threads
          .getShellSnapshot({ location: "active", threadIds })
          .pipe(Effect.orElseSucceed(() => ({ threads: [] })))).threads;
  const statusOf = new Map(
    shells.map((shell) => [shell.id as string, OrchestratorMcpService.listedThreadStatus(shell)]),
  );
  return yield* Effect.forEach(bots, (bot) =>
    Effect.gen(function* () {
      const card = yield* presentBot(bot).pipe(Effect.mapError(storeFailure));
      const status = bot.mainThreadId === null ? undefined : statusOf.get(bot.mainThreadId);
      return {
        ...refRow(bot),
        environmentId: scope.environmentId,
        main: card.main,
        character: card.character,
        characterMode: card.characterMode,
        pet: card.pet,
        look: { shape: card.shape, color: card.color },
        effectiveModel: card.effectiveModel,
        preferredModel: card.preferredModel,
        dailyTokenCap: card.dailyTokenCap,
        status:
          status === "waiting"
            ? "waiting"
            : status !== undefined && LIVE.has(status)
              ? "working"
              : "idle",
        threadId: card.threadId,
        projectId: bot.projectId,
      } satisfies McpBot;
    }),
  );
});

/** Every active bot. Thread recovery happens in the bot runtime. */
const loadBots = Effect.gen(function* () {
  return yield* (yield* BotStore.BotStore).list().pipe(Effect.mapError(storeFailure));
});

/** Reachable linked environments' bots, when this caller is local and links are enabled. */
const reachableLinkedBots = Effect.fn("BotsMcp.reachableLinkedBots")(function* (input: {
  readonly bot?: string | undefined;
  readonly messages?: number | undefined;
}) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.linkedEnvironments === false) return [];
  const forwarding = yield* Effect.serviceOption(PeerForwarding.PeerForwarding);
  if (Option.isNone(forwarding)) return [];
  const linksResult = yield* forwarding.value.links(scope).pipe(Effect.orElseSucceed(() => null));
  if (linksResult === null) return [];
  const reachable = linksResult.links.filter((link) => link.status === "reachable");
  if (reachable.length === 0) return [];
  return yield* Effect.forEach(
    reachable,
    (link) =>
      forwarding.value
        .call(scope, BotListTool, link.environmentId, {
          environmentId: link.environmentId,
          ...(input.bot === undefined ? {} : { bot: input.bot }),
          ...(input.messages === undefined ? {} : { messages: input.messages }),
        })
        .pipe(
          Effect.map((result) => ({
            link,
            bots: result.bots.map((bot) => ({
              ...bot,
              environmentId: bot.environmentId ?? link.environmentId,
              environmentLabel: bot.environmentLabel ?? link.label,
            })),
            messages: result.messages,
          })),
          Effect.orElseSucceed(() => null),
        ),
    { concurrency: "unbounded" },
  ).pipe(Effect.map((results) => results.filter((entry) => entry !== null)));
});

const findBot = Effect.fn("BotsMcp.findBot")(function* (target: string) {
  const bots = yield* loadBots;
  const bot =
    bots.find((candidate) => candidate.id === target.trim()) ??
    BotMessaging.resolveBot(bots, target);
  if (bot !== null) return bot;
  const names = bots.map((candidate) => `${candidate.name} (@${candidate.handle})`).join(", ");
  return yield* fail(
    "invalid_request",
    `No bot is called "${target}". Bots: ${names === "" ? "none" : names}.`,
  );
});

/** Messages a bot from any MCP caller other than another bot's own thread. */
const sendAsAgent = Effect.fn("BotsMcp.sendAsAgent")(function* (input: {
  readonly bot: BotStore.StoredBot;
  readonly message: string;
  readonly waitSeconds: number | undefined;
}) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const service = yield* OrchestratorMcpService.OrchestratorMcpService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const { bot } = input;
  if (bot.mainThreadId === null) {
    return yield* fail("thread_not_found", `${bot.name} has no conversation to message yet.`);
  }
  const threadId = ThreadId.make(bot.mainThreadId);
  // The turn start enforces the cap too; checking first reports it instead of a failed run.
  yield* (yield* BotTurnContext.BotTurnContext)
    .gate({ id: threadId, managedByBotId: bot.id })
    .pipe(
      Effect.mapError(
        (error) =>
          new OrchestratorMcpFailure({ code: "capability_denied", message: error.message }),
      ),
    );
  // The same send as `t3_thread_send`: attributed to this agent over MCP, never steering the user.
  const sent = yield* service.sendToThread(scope, {
    threadId,
    message: input.message,
    mode: "queue",
  });
  const base = { bot: refRow(bot), threadId, runId: sent.runId };
  if (input.waitSeconds === undefined || input.waitSeconds <= 0) {
    return { ...base, status: "sent" as const, reply: null };
  }
  const waited = yield* service.waitForThread(scope, {
    threadId,
    runId: sent.runId,
    timeoutMs: input.waitSeconds * 1_000,
  });
  if (waited.timedOut) {
    return {
      ...base,
      status: "timed_out" as const,
      reply: null,
      note: `${bot.name} hasn't replied yet. Read it later with t3_bot_list; don't send again.`,
    };
  }
  if (waited.status === "waiting") {
    return {
      ...base,
      status: "waiting" as const,
      reply: null,
      note: `${bot.name} is waiting on the user.`,
    };
  }
  const records = yield* threads
    .getThreadRecords(threadId, ["messages"], {
      messageRunIds: [RunId.make(sent.runId)],
      messageRoles: ["assistant"],
    })
    .pipe(Effect.orElseSucceed(() => ({ messages: [] })));
  const reply =
    records.messages
      .filter((message) => message.role === "assistant" && message.text.trim() !== "")
      .at(-1)
      ?.text.trim() ?? null;
  if (waited.status !== "completed") {
    return {
      ...base,
      status: "failed" as const,
      reply,
      note: `${bot.name}'s turn ended ${waited.status.replace("_", " ")}.`,
    };
  }
  return { ...base, status: "replied" as const, reply };
});

const handlers = {
  message_bot: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const thread = scope.thread;
      if (thread === undefined || !scope.capabilities.has("bot")) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only a bot's own thread can message another bot.",
        });
      }
      return yield* BotMessaging.messageBot({
        callerThreadId: thread.threadId,
        target: input.bot,
        message: input.message,
        timeoutMs: input.timeoutSeconds === undefined ? undefined : input.timeoutSeconds * 1_000,
      }).pipe(
        Effect.mapError(
          (error) =>
            new OrchestratorMcpFailure({ code: failureCode(error.reason), message: error.message }),
        ),
      );
    }),
  ),
  t3_bot_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      // Like the Bots HTTP list, which needs the orchestration read scope.
      const caller = yield* readCaller();
      const canQueryLinks = callerLinkOrigin(caller) === undefined;
      if (input.bot === undefined) {
        const localBots = yield* describeBots(yield* loadBots);
        if (!canQueryLinks) return { bots: localBots };
        const linked = yield* reachableLinkedBots({});
        return { bots: [...localBots, ...linked.flatMap((entry) => entry.bots)] };
      }
      const localList = yield* loadBots;
      const local =
        localList.find((candidate) => candidate.id === input.bot!.trim()) ??
        BotMessaging.resolveBot(localList, input.bot);
      if (local === null) {
        if (canQueryLinks) {
          const linked = yield* reachableLinkedBots({
            bot: input.bot,
            messages: input.messages,
          });
          const match = linked.find((entry) => entry.bots.length > 0);
          if (match !== undefined) {
            return match.messages === undefined
              ? { bots: match.bots }
              : { bots: match.bots, messages: match.messages };
          }
          const allLinked = yield* reachableLinkedBots({});
          const remoteNames = allLinked.flatMap((entry) =>
            entry.bots.map((bot) => `${bot.name} (@${bot.handle} on ${entry.link.label})`),
          );
          const localNames = localList.map(
            (candidate) => `${candidate.name} (@${candidate.handle})`,
          );
          const allNames = [...localNames, ...remoteNames].join(", ");
          return yield* fail(
            "invalid_request",
            `No bot is called "${input.bot}". Bots: ${allNames === "" ? "none" : allNames}.`,
          );
        }
        const localNames = localList
          .map((candidate) => `${candidate.name} (@${candidate.handle})`)
          .join(", ");
        return yield* fail(
          "invalid_request",
          `No bot is called "${input.bot}". Bots: ${localNames === "" ? "none" : localNames}.`,
        );
      }
      const bots = yield* describeBots([local]);
      const count = input.messages ?? 10;
      if (count === 0 || local.mainThreadId === null) return { bots };
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const read = yield* service.readThread(scope, {
        threadId: ThreadId.make(local.mainThreadId),
        view: "messages",
        limit: count,
      });
      // Newest first from the read; oldest first reads as a chat.
      const messages = read.items.toReversed().map((item) => ({
        type: item.type,
        text: item.text,
        createdBy: item.createdBy,
        creationSource: item.creationSource,
        ...(item.senderThreadId === undefined ? {} : { senderThreadId: item.senderThreadId }),
        runId: item.runId,
        at: item.updatedAt,
      }));
      return { bots, messages };
    }),
  ),
  // No thread id is known before the bot resolves; the orchestrator still holds the send to the
  // caller's modes, which this declaration hands it as for `t3_thread_send`.
  t3_bot_send: McpToolAccess.writesThreads(
    () => [],
    (input) =>
      Effect.gen(function* () {
        const bot = yield* findBot(input.bot);
        const scope = yield* McpInvocationContext.McpInvocationContext;
        if (scope.thread === undefined || !scope.capabilities.has("bot")) {
          return yield* sendAsAgent({
            bot,
            message: input.message,
            waitSeconds: input.waitSeconds,
          });
        }
        // A bot's own thread keeps message_bot's chain, loop and cap rules.
        const result = yield* BotMessaging.messageBot({
          callerThreadId: scope.thread.threadId,
          target: bot.handle,
          message: input.message,
          timeoutMs:
            input.waitSeconds === undefined || input.waitSeconds <= 0
              ? undefined
              : input.waitSeconds * 1_000,
        }).pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: failureCode(error.reason),
                message: error.message,
              }),
          ),
        );
        return {
          status: result.status,
          bot: result.bot,
          threadId: result.threadId,
          runId: result.runId,
          reply: result.reply,
          ...(result.note === undefined ? {} : { note: result.note }),
        };
      }),
  ),
  t3_bot_create: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const parsed = parseNewBotInput(input);
      if (!parsed.ok) return yield* fail("invalid_request", parsed.error);
      // A bot created from another bot's chat belongs in that Second Brain project,
      // as its own folder. A missing project must not block creating the bot.
      const brainDirectory =
        parsed.input.workDirectory === undefined
          ? yield* brainDirectoryForCaller().pipe(Effect.catchCause(() => Effect.succeed(null)))
          : null;
      const bot = yield* BotRuntime.createBot(
        brainDirectory === null ? parsed.input : { ...parsed.input, workDirectory: brainDirectory },
      ).pipe(Effect.mapError(storeFailure));
      if (bot === null) return yield* fail("invalid_request", "Too many bots share that name.");
      const [described] = yield* describeBots([bot]);
      return described ?? (yield* fail("orchestration_error", "The new bot was not found."));
    }),
  ),
  t3_bot_add_connector: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const bot = yield* findBot(input.bot);
      const store = yield* BotStore.BotStore;
      const existing = yield* store.listConnectors(bot.id).pipe(Effect.mapError(storeFailure));
      const parsed = parseConnectorWrite(
        {
          name: input.name,
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.transport === undefined ? {} : { transport: input.transport }),
          ...(input.endpointUrl === undefined ? {} : { endpointUrl: input.endpointUrl }),
          ...(input.command === undefined ? {} : { command: input.command }),
          ...(input.headerName === undefined ? {} : { headerName: input.headerName }),
          ...(input.connected === undefined ? {} : { connected: input.connected }),
        },
        existing,
      );
      if (!parsed.ok) return yield* fail("invalid_request", parsed.error);
      yield* store.saveConnector(bot.id, parsed.row).pipe(Effect.mapError(storeFailure));
      const builtinStatus = yield* readAllBuiltinConnectorStatus();
      const connectors = presentConnectors(
        yield* store.listConnectors(bot.id).pipe(Effect.mapError(storeFailure)),
        builtinStatus,
      );
      return { connectors };
    }),
  ),
  email_connect: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const store = yield* BotStore.BotStore;
      const bot =
        input.bot !== undefined
          ? yield* findBot(input.bot)
          : scope.thread === undefined
            ? null
            : yield* store.findByThread(scope.thread.threadId).pipe(Effect.mapError(storeFailure));
      if (bot === null || bot.archivedAt !== null) {
        return yield* fail(
          "invalid_request",
          "Name the bot whose Gmail to connect. Connecting does not send mail.",
        );
      }
      const names = EMAIL_OAUTH_CLIENT_SECRETS.gmail;
      const ready = emailOAuthClient("gmail", {
        clientId: yield* readConnectorSecret(names.clientId),
        clientSecret: yield* readConnectorSecret(names.clientSecret),
        redirectUri: yield* readConnectorSecret(names.redirectUri),
      });
      if (!ready.ok) return yield* fail("invalid_request", ready.error);
      const started = yield* beginGmailSignIn(bot, "gmail", ready.client, "server");
      if (!started.body.ok) return yield* fail("invalid_request", started.body.error);
      return { connected: false as const, authorizationUrl: started.body.authorizationUrl };
    }),
  ),
  email_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* readCaller();
      return yield* listGmailMessages({
        ...(input.query === undefined ? {} : { query: input.query }),
        ...(input.maxResults === undefined ? {} : { maxResults: input.maxResults }),
        ...(input.labelIds === undefined ? {} : { labelIds: input.labelIds }),
      }).pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
    }),
  ),
  email_search: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* readCaller();
      return yield* listGmailMessages({
        query: input.query,
        ...(input.maxResults === undefined ? {} : { maxResults: input.maxResults }),
      }).pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
    }),
  ),
  email_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* readCaller();
      return yield* readGmailMessage(input.messageId).pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
    }),
  ),
  email_send: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* readCaller();
      const draft = parseEmailDraft(input);
      if (!draft.ok) return yield* fail("invalid_request", draft.error);
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const threadId = scope.thread?.threadId;
      if (threadId === undefined) {
        return yield* fail("invalid_request", "Draft an email from the bot's chat.");
      }
      const replyToMessageId = input.replyToMessageId?.trim();
      const reply =
        replyToMessageId === undefined || replyToMessageId.length === 0
          ? null
          : yield* readGmailReplyContext(replyToMessageId).pipe(
              Effect.mapError(
                (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
              ),
            );
      const store = yield* BotStore.BotStore;
      const bot = yield* store
        .findByThread(threadId)
        .pipe(Effect.mapError((cause) => storeFailure(cause)));
      if (bot === null) {
        return yield* fail("invalid_request", "Draft an email from the bot's chat.");
      }
      const proposed = yield* store
        .proposeEmailSend(bot.id, threadId, { ...draft.draft, reply })
        .pipe(Effect.mapError((cause) => storeFailure(cause)));
      return {
        status: "pending" as const,
        actionId: proposed.id,
        message:
          "The draft is the chat card. The user sends it with Send email. Do not paste the body into the chat. You cannot send it.",
      };
    }),
  ),
  stripe_balance: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      yield* readCaller();
      const balance = yield* stripeGetBalance().pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
      return { balance };
    }),
  ),
  stripe_customers: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* readCaller();
      const customers = yield* stripeListCustomers({
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        ...(input.email === undefined ? {} : { email: input.email }),
      }).pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
      return { customers };
    }),
  ),
  stripe_charges: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* readCaller();
      const charges = yield* stripeListCharges({
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        ...(input.customer === undefined ? {} : { customer: input.customer }),
      }).pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
      return { charges };
    }),
  ),
  stripe_refund: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* readCaller();
      const draft = parseStripeRefundDraft(input);
      if (!draft.ok) return yield* fail("invalid_request", draft.error);
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const threadId = scope.thread?.threadId;
      if (threadId === undefined) {
        return yield* fail("invalid_request", "Propose a Stripe refund from the bot's chat.");
      }
      const store = yield* BotStore.BotStore;
      const bot = yield* store.findByThread(threadId).pipe(Effect.mapError(storeFailure));
      if (bot === null) {
        return yield* fail("invalid_request", "Propose a Stripe refund from the bot's chat.");
      }
      const proposed = yield* store
        .proposeStripeRefund(bot.id, threadId, draft.draft)
        .pipe(Effect.mapError(storeFailure));
      return {
        status: "pending" as const,
        actionId: proposed.id,
        message:
          "The Stripe refund proposal is saved pending human approval. You cannot execute refunds directly.",
      };
    }),
  ),
  revenuecat_overview: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      yield* readCaller();
      const overview = yield* revenueCatGetOverview().pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
      return { overview };
    }),
  ),
  revenuecat_subscriber: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* readCaller();
      const subscriber = yield* revenueCatGetSubscriber(input.customerId).pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
      return { subscriber };
    }),
  ),
  tailscale_devices: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      yield* readCaller();
      const devices = yield* tailscaleListDevices().pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
      return { devices };
    }),
  ),
  cloudflare_zones: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* readCaller();
      const zones = yield* cloudflareListZones(
        input.name === undefined ? {} : { name: input.name },
      ).pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
      return { zones };
    }),
  ),
  cloudflare_dns_records: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* readCaller();
      const records = yield* cloudflareListDnsRecords({
        zoneId: input.zoneId,
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.type === undefined ? {} : { type: input.type }),
      }).pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
      return { records };
    }),
  ),
  cloudflare_workers: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      yield* readCaller();
      const workers = yield* cloudflareListWorkers().pipe(
        Effect.mapError(
          (message) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
        ),
      );
      return { workers };
    }),
  ),
  t3_bot_update: McpToolAccess.writesEnvironment(({ bot: target, ...patch }) =>
    Effect.gen(function* () {
      const bot = yield* findBot(target);
      const parsed = parseBotSettingsPatch(patch);
      if (!parsed.ok) return yield* fail("invalid_request", parsed.error);
      const updated = yield* BotRuntime.updateBotSettings(bot, parsed.patch).pipe(
        Effect.mapError(storeFailure),
      );
      if (updated === null) return yield* fail("invalid_request", `${bot.name} was not found.`);
      const [described] = yield* describeBots([updated]);
      return described ?? (yield* fail("orchestration_error", `${bot.name} was not found.`));
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof BotsToolkit.tools>;

export const layer = McpToolAccess.toLayer(BotsToolkit, handlers);
