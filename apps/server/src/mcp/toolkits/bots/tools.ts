import { BotConnector, BUILTIN_CONNECTOR_IDS } from "@t3tools/bots/connectors";
import { BOT_CHARACTER_IDS, MAX_BOT_NAME } from "@t3tools/bots/settings";
import { OrchestratorMcpEnvironmentTarget, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ServerConfig from "../../../config.ts";
import * as BotMemory from "../../../bots/BotMemory.ts";
import * as BotStore from "../../../bots/BotStore.ts";
import * as BotTurnContext from "../../../bots/BotTurnContext.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import { McpBotRef } from "./ownership.ts";

const MessageBotResult = Schema.Struct({
  status: Schema.Literals(["replied", "timed_out", "waiting", "failed"]),
  bot: McpBotRef,
  from: McpBotRef,
  threadId: Schema.String,
  runId: Schema.String,
  handoffId: Schema.String,
  reply: Schema.NullOr(Schema.String),
  note: Schema.optional(Schema.String),
});

const MessageBotTool = Tool.make("message_bot", {
  description:
    "Message another bot and get its reply in this turn. It answers in its own chat with its own model and memory. Not for helpers: use `delegate_task`.",
  parameters: Schema.Struct({
    bot: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)).annotate({
      description: "Its name or handle, e.g. `Kai` or `@kai`.",
    }),
    message: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8_000)),
    timeoutSeconds: Schema.optional(
      Schema.Finite.annotate({ description: "How long to wait for the reply. Default 300." }),
    ),
  }),
  success: MessageBotResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    BotStore.BotStore,
    BotTurnContext.BotTurnContext,
    Orchestrator.OrchestratorV2,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Message another bot")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.botThreadsOnly);

const BotTarget = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)).annotate({
  description: "Handle, name or id.",
});

const ModelRef = Schema.Struct({ instanceId: Schema.String, model: Schema.String });

/** A bot as MCP shows it: what the Bots section shows, plus whether its chat is busy. */
export const McpBot = Schema.Struct({
  ...McpBotRef.fields,
  environmentId: Schema.optional(Schema.String),
  environmentLabel: Schema.optional(Schema.String),
  main: Schema.Boolean,
  character: Schema.Literals(BOT_CHARACTER_IDS),
  characterMode: Schema.Boolean,
  pet: Schema.Boolean,
  look: Schema.Struct({ shape: Schema.String, color: Schema.String }),
  effectiveModel: ModelRef,
  preferredModel: Schema.NullOr(ModelRef),
  dailyTokenCap: Schema.NullOr(Schema.Number),
  status: Schema.Literals(["working", "waiting", "idle"]),
  threadId: Schema.NullOr(Schema.String),
  projectId: Schema.NullOr(Schema.String),
});
export type McpBot = typeof McpBot.Type;

const BotMessage = Schema.Struct({
  type: Schema.String,
  text: Schema.NullOr(Schema.String),
  createdBy: Schema.NullOr(Schema.String),
  creationSource: Schema.NullOr(Schema.String),
  senderThreadId: Schema.optional(Schema.String),
  runId: Schema.NullOr(Schema.String),
  at: Schema.String,
});

const botDependencies = [
  McpInvocationContext.McpInvocationContext,
  BotStore.BotStore,
  BotMemory.BotMemory,
  BotTurnContext.BotTurnContext,
  Orchestrator.OrchestratorV2,
  ThreadManagementService.ThreadManagementService,
  OrchestratorMcpService.OrchestratorMcpService,
  ProjectService.ProjectService,
  ServerSettings.ServerSettingsService,
  ServerConfig.ServerConfig,
  Path.Path,
];

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: botDependencies,
};

export const BotListTool = Tool.make("t3_bot_list", {
  ...shared,
  description:
    "List bots: handle, model, Character Mode, status and chat `threadId`. Pass `environmentId` for a linked machine, or omit it to list bots here and across reachable linked machines. With `bot`, that bot and its newest `messages`.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    bot: Schema.optional(BotTarget),
    messages: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 50 })).annotate({
        description: "With `bot`. Default 10.",
      }),
    ),
  }),
  success: Schema.Struct({
    bots: Schema.Array(McpBot),
    messages: Schema.optional(Schema.Array(BotMessage)),
  }),
})
  .annotate(Tool.Title, "List T3 bots")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotSendTool = Tool.make("t3_bot_send", {
  ...shared,
  description:
    "Message a bot in its chat as this agent. Pass `environmentId` for a bot on a linked machine. It queues behind a running turn. `waitSeconds` returns its reply.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    bot: BotTarget,
    message: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8_000)),
    waitSeconds: Schema.optional(
      Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 900 })).annotate({
        description: "0 or absent: don't wait.",
      }),
    ),
  }),
  success: Schema.Struct({
    status: Schema.Literals(["sent", "replied", "timed_out", "waiting", "failed"]),
    bot: McpBotRef,
    threadId: Schema.String,
    runId: Schema.String,
    reply: Schema.NullOr(Schema.String),
    note: Schema.optional(Schema.String),
  }),
})
  .annotate(Tool.Title, "Message a T3 bot")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true);

const BotCreateTool = Tool.make("t3_bot_create", {
  ...shared,
  description:
    "Create a bot with its own chat, on the bot default model. In Character Mode, `character` chooses the custom, Lumi or Kai persona preset. Returns the bot id, handle, chat threadId and projectId.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_BOT_NAME)),
    shape: Schema.optional(Schema.String),
    color: Schema.optional(Schema.String),
    characterMode: Schema.optional(
      Schema.Boolean.annotate({
        description: "Show the character beside the chat. Default false.",
      }),
    ),
    character: Schema.optional(
      Schema.Literals(BOT_CHARACTER_IDS).annotate({
        description: "Persona preset. Lumi and Kai require characterMode true. Default custom.",
      }),
    ),
    connectors: Schema.optional(
      Schema.Array(Schema.Literals(BUILTIN_CONNECTOR_IDS)).annotate({
        description:
          "Built-in connectors to enable: email, stripe, revenuecat, tailscale, cloudflare. Omit to skip them.",
      }),
    ),
  }),
  success: McpBot,
})
  .annotate(Tool.Title, "Create a T3 bot")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false);

const BotAddConnectorTool = Tool.make("t3_bot_add_connector", {
  ...shared,
  description:
    "Add a connector for a bot, or connect a default (email, stripe, revenuecat, tailscale, cloudflare) by its name. Stores the name, a short description, and that it is connected. Token fields are dropped and never stored or returned.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    bot: BotTarget,
    name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_BOT_NAME)),
    description: Schema.optional(
      Schema.String.check(Schema.isMaxLength(160)).annotate({
        description: "One line. Ignored when name is a default connector.",
      }),
    ),
    connected: Schema.optional(
      Schema.Boolean.annotate({
        description: "Defaults to true. False disconnects a default or a custom connector.",
      }),
    ),
  }),
  success: Schema.Struct({ connectors: Schema.Array(BotConnector) }),
})
  .annotate(Tool.Title, "Add a bot connector")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const EmailSendTool = Tool.make("email_send", {
  ...shared,
  description:
    "Save an email draft in this chat. This does not send it. The user sends it with the Send email button, and no argument here can skip that button. Call this when the user asks to send email.",
  parameters: Schema.Struct({
    to: Schema.Array(Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(320)))
      .check(Schema.isMinLength(1), Schema.isMaxLength(5))
      .annotate({ description: "Recipients." }),
    cc: Schema.optional(
      Schema.Array(Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(320))).check(
        Schema.isMaxLength(5),
      ),
    ),
    subject: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
    body: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
  }),
  success: Schema.Struct({
    status: Schema.Literal("pending"),
    actionId: Schema.String,
    message: Schema.String,
  }),
})
  .annotate(Tool.Title, "Draft an email for the user to send")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false);

const BotUpdateTool = Tool.make("t3_bot_update", {
  ...shared,
  description: "Change a bot's settings. null clears a field back to its default.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    bot: BotTarget,
    preferredModel: Schema.optional(Schema.NullOr(ModelRef)),
    characterMode: Schema.optional(Schema.NullOr(Schema.Boolean)),
    pet: Schema.optional(Schema.NullOr(Schema.Boolean)),
    shape: Schema.optional(Schema.NullOr(Schema.String)),
    color: Schema.optional(Schema.NullOr(Schema.String)),
    dailyTokenCap: Schema.optional(Schema.NullOr(Schema.Int)),
    main: Schema.optional(Schema.Literal(true)),
  }),
  success: McpBot,
})
  .annotate(Tool.Title, "Update a T3 bot")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true);

export const BotsToolkit = Toolkit.make(
  MessageBotTool,
  BotListTool,
  BotSendTool,
  BotCreateTool,
  BotAddConnectorTool,
  BotUpdateTool,
  EmailSendTool,
);
