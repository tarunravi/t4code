import {
  BotConnector,
  BUILTIN_CONNECTOR_IDS,
  CUSTOM_CONNECTOR_TRANSPORTS,
} from "@t3tools/bots/connectors";
import { BOT_CHARACTER_IDS, MAX_BOT_NAME } from "@t3tools/bots/settings";
import { OrchestratorMcpEnvironmentTarget, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import { HttpClient } from "effect/http";

import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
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
  ServerSecretStore.ServerSecretStore,
  HttpClient.HttpClient,
  FileSystem.FileSystem,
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
    "Create a bot with its own chat, on the bot default model. Called from a bot whose workspace is a Second Brain project, the new bot gets its own folder at personal/projects/<that project>/<handle>/ with AGENT.md. Do not put it inside the parent bot's bot/ directory, and do not pass a work directory unless the user named a different folder. In Character Mode, `character` chooses the custom, Lumi or Kai persona preset. Returns the bot id, handle, chat threadId and projectId.",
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
          "Accepted for older clients. Naming email, stripe, revenuecat, tailscale, or cloudflare does not connect or enable them. Omit this. A built-in connects only after its own credential setup.",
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
    "Add or configure a custom connector for a bot (MCP HTTP, HTTP API, or stdio). Built-in connectors (Gmail, Stripe, RevenueCat, Tailscale, Cloudflare) require credential setup in the Connectors panel, never a switch. Secret/token fields are never accepted or stored here.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    bot: BotTarget,
    name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_BOT_NAME)),
    description: Schema.optional(
      Schema.String.check(Schema.isMaxLength(160)).annotate({
        description: "One line describing what this connector does.",
      }),
    ),
    transport: Schema.optional(
      Schema.Literals(CUSTOM_CONNECTOR_TRANSPORTS).annotate({
        description: "Transport type: mcp-http, http-api, or stdio.",
      }),
    ),
    endpointUrl: Schema.optional(
      Schema.String.check(Schema.isMaxLength(512)).annotate({
        description: "HTTP(S) endpoint URL for mcp-http or http-api connectors.",
      }),
    ),
    command: Schema.optional(
      Schema.String.check(Schema.isMaxLength(512)).annotate({
        description: "Launch command for stdio connectors.",
      }),
    ),
    headerName: Schema.optional(
      Schema.String.check(Schema.isMaxLength(64)).annotate({
        description: "HTTP header name used when the user attaches a secret in Connectors UI.",
      }),
    ),
    connected: Schema.optional(
      Schema.Boolean.annotate({
        description: "Defaults to true for custom connectors. False disconnects a connector.",
      }),
    ),
  }),
  success: Schema.Struct({ connectors: Schema.Array(BotConnector) }),
})
  .annotate(Tool.Title, "Add a bot connector")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const GmailMessageSummarySchema = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  from: Schema.String,
  to: Schema.String,
  subject: Schema.String,
  date: Schema.String,
  snippet: Schema.String,
  labelIds: Schema.Array(Schema.String),
});

const EmailConnectTool = Tool.make("email_connect", {
  ...shared,
  description:
    "Start the Gmail sign-in this app already uses. Returns Google's address for the user to open. The mailbox is whichever Google account they sign in with. This does not send mail, and it does not take a from-address or a token.",
  parameters: Schema.Struct({
    bot: Schema.optional(BotTarget),
  }),
  success: Schema.Struct({
    connected: Schema.Literal(false),
    authorizationUrl: Schema.String,
  }),
})
  .annotate(Tool.Title, "Start Gmail sign-in")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true);

const EmailListTool = Tool.make("email_list", {
  ...shared,
  description: "List recent Gmail messages from the connected mailbox. Read-only.",
  parameters: Schema.Struct({
    query: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
    maxResults: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 25 }))),
    labelIds: Schema.optional(Schema.Array(Schema.String.check(Schema.isMaxLength(64)))),
  }),
  success: Schema.Struct({ messages: Schema.Array(GmailMessageSummarySchema) }),
})
  .annotate(Tool.Title, "List Gmail messages")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const EmailSearchTool = Tool.make("email_search", {
  ...shared,
  description:
    "Search Gmail messages using Gmail search syntax (e.g. from:, subject:, is:unread). Read-only.",
  parameters: Schema.Struct({
    query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
    maxResults: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 25 }))),
  }),
  success: Schema.Struct({ messages: Schema.Array(GmailMessageSummarySchema) }),
})
  .annotate(Tool.Title, "Search Gmail messages")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const EmailReadTool = Tool.make("email_read", {
  ...shared,
  description: "Read a single Gmail message by its messageId. Read-only.",
  parameters: Schema.Struct({
    messageId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  }),
  success: Schema.Struct({
    id: Schema.String,
    threadId: Schema.String,
    from: Schema.String,
    to: Schema.String,
    cc: Schema.String,
    subject: Schema.String,
    date: Schema.String,
    snippet: Schema.String,
    body: Schema.String,
    labelIds: Schema.Array(Schema.String),
  }),
})
  .annotate(Tool.Title, "Read a Gmail message")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const EmailSendTool = Tool.make("email_send", {
  ...shared,
  description:
    "Save an email draft in this chat. This does not send it. The chat card is the draft, and the user sends it with the Send email button. Do not paste the draft into the chat. No argument here can skip that button. For a reply, pass replyToMessageId from email_read.",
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
    replyToMessageId: Schema.optional(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)).annotate({
        description: "Gmail message id from email_read when this draft replies in that thread.",
      }),
    ),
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

const StripeBalanceTool = Tool.make("stripe_balance", {
  ...shared,
  description: "Read the connected Stripe account balance. Read-only.",
  success: Schema.Struct({ balance: Schema.Unknown }),
})
  .annotate(Tool.Title, "Read Stripe balance")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const StripeCustomersTool = Tool.make("stripe_customers", {
  ...shared,
  description: "List Stripe customers (optionally filtered by email). Read-only.",
  parameters: Schema.Struct({
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
    email: Schema.optional(Schema.String.check(Schema.isMaxLength(320))),
  }),
  success: Schema.Struct({ customers: Schema.Unknown }),
})
  .annotate(Tool.Title, "List Stripe customers")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const StripeChargesTool = Tool.make("stripe_charges", {
  ...shared,
  description: "List recent Stripe charges (optionally filtered by customer id). Read-only.",
  parameters: Schema.Struct({
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
    customer: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
  }),
  success: Schema.Struct({ charges: Schema.Unknown }),
})
  .annotate(Tool.Title, "List Stripe charges")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const StripeRefundTool = Tool.make("stripe_refund", {
  ...shared,
  description:
    "Propose a Stripe refund for human approval. Does NOT execute the refund; stores a pending approval request.",
  parameters: Schema.Struct({
    chargeId: Schema.String.check(Schema.isMinLength(4), Schema.isMaxLength(128)),
    amountCents: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000_000 })),
    ),
    reason: Schema.optional(Schema.Literals(["duplicate", "fraudulent", "requested_by_customer"])),
  }),
  success: Schema.Struct({
    status: Schema.Literal("pending"),
    actionId: Schema.String,
    message: Schema.String,
  }),
})
  .annotate(Tool.Title, "Propose a Stripe refund for user approval")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false);

const RevenueCatOverviewTool = Tool.make("revenuecat_overview", {
  ...shared,
  description:
    "Read RevenueCat project overview metrics (MRR, active subscriptions, revenue). Read-only.",
  success: Schema.Struct({ overview: Schema.Unknown }),
})
  .annotate(Tool.Title, "Read RevenueCat metrics overview")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const RevenueCatSubscriberTool = Tool.make("revenuecat_subscriber", {
  ...shared,
  description: "Look up a RevenueCat customer/subscriber by customerId. Read-only.",
  parameters: Schema.Struct({
    customerId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  }),
  success: Schema.Struct({ subscriber: Schema.Unknown }),
})
  .annotate(Tool.Title, "Read a RevenueCat subscriber")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const TailscaleDevicesTool = Tool.make("tailscale_devices", {
  ...shared,
  description: "List devices and network status in the connected Tailscale tailnet. Read-only.",
  success: Schema.Struct({ devices: Schema.Unknown }),
})
  .annotate(Tool.Title, "List Tailscale devices")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const CloudflareZonesTool = Tool.make("cloudflare_zones", {
  ...shared,
  description: "List Cloudflare DNS zones (optionally filtered by domain name). Read-only.",
  parameters: Schema.Struct({
    name: Schema.optional(Schema.String.check(Schema.isMaxLength(253))),
  }),
  success: Schema.Struct({ zones: Schema.Unknown }),
})
  .annotate(Tool.Title, "List Cloudflare zones")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const CloudflareDnsRecordsTool = Tool.make("cloudflare_dns_records", {
  ...shared,
  description: "List DNS records in a Cloudflare zone. Read-only.",
  parameters: Schema.Struct({
    zoneId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
    name: Schema.optional(Schema.String.check(Schema.isMaxLength(253))),
    type: Schema.optional(Schema.String.check(Schema.isMaxLength(16))),
  }),
  success: Schema.Struct({ records: Schema.Unknown }),
})
  .annotate(Tool.Title, "List Cloudflare DNS records")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const CloudflareWorkersTool = Tool.make("cloudflare_workers", {
  ...shared,
  description: "List Cloudflare Workers scripts in the configured account. Read-only.",
  success: Schema.Struct({ workers: Schema.Unknown }),
})
  .annotate(Tool.Title, "List Cloudflare Workers")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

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
  EmailConnectTool,
  EmailListTool,
  EmailSearchTool,
  EmailReadTool,
  EmailSendTool,
  StripeBalanceTool,
  StripeCustomersTool,
  StripeChargesTool,
  StripeRefundTool,
  RevenueCatOverviewTool,
  RevenueCatSubscriberTool,
  TailscaleDevicesTool,
  CloudflareZonesTool,
  CloudflareDnsRecordsTool,
  CloudflareWorkersTool,
);
