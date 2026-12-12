import { isT3McpTool } from "@t3tools/shared/t3McpToolPresentation";
import { botReactionFromMessage } from "./botReaction.ts";

export {
  BOT_REACTIONS,
  botReactionFromMessage,
  botReactionMessage,
  type BotReactionEmoji,
} from "./botReaction.ts";
import { formatSubagentDisplayTitle } from "./subagentDisplay.ts";
import * as DateTime from "effect/DateTime";
import {
  PROVIDER_DISPLAY_NAMES,
  type ChatAttachment,
  type OrchestrationMessageContext,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
  type RunId,
} from "@t3tools/contracts";

/** Whether a step is still going, finished, or ended badly. */
export type BotChatStepState = "running" | "done" | "failed";

/** A sent message's receipt, when the thread already recorded one. */
export function messageReceipt(status: string): "delivered" | "seen" | null {
  return status === "delivered" || status === "seen" ? status : null;
}

/** One tool call, as a single "✓ Tool → short result" line with optional detail. */
export interface BotChatTool {
  readonly id: string;
  /** Built-in tools are named by kind, so the view can translate them; others carry `name`. */
  readonly kind: "shell" | "edit" | "search" | "web" | "tool";
  readonly name: string | null;
  /** The short result. With `count`, it is what was looked for and `count` is what came back. */
  readonly result: string;
  readonly count: number | null;
  readonly detail: string | null;
  readonly state: BotChatStepState;
  /** A plain sentence for the live one-liner, when the tool already has one. */
  readonly phrase: string | null;
  /** What the step did, such as the command or tool name, not its output. */
  readonly action: string;
}

/** Work a helper (subagent) did for the bot. */
export interface BotChatHelper {
  readonly id: string;
  /** Null when neither a title nor a provider names it; the view says "Helper". */
  readonly name: string | null;
  readonly text: string | null;
  readonly state: BotChatStepState;
}

/** One `message_bot` call: what this bot sent another bot, and the reply it got. */
export interface BotExchange {
  readonly id: string;
  /** The bot as the caller named it, and as the server resolved it once it answered. */
  readonly target: string;
  readonly targetId: string | null;
  readonly targetHandle: string | null;
  readonly targetName: string | null;
  readonly message: string;
  readonly reply: string | null;
  /** Why there is no reply: a timeout, a refusal or a failed turn. */
  readonly note: string | null;
  readonly state: BotChatStepState;
}

export type BotChatEntry =
  | {
      readonly kind: "user";
      readonly id: string;
      readonly text: string;
      readonly runId: RunId | null;
      /** Files sent with the message. The transcript draws images from these. */
      readonly attachments: ReadonlyArray<ChatAttachment>;
      /** Quote and image references that point back at their sources. */
      readonly context: OrchestrationMessageContext | undefined;
      /** Set only when this message already has a delivered or seen receipt. */
      readonly receipt?: "delivered" | "seen";
    }
  /** A message another thread's agent sent; the view credits it when that thread is a bot's. */
  | {
      readonly kind: "inbound";
      readonly id: string;
      readonly text: string;
      readonly senderThreadId: string;
      readonly steered: boolean;
      /** The run that answers the message, once the thread assigns one. */
      readonly runId: RunId | null;
    }
  | { readonly kind: "messaged"; readonly id: string; readonly exchange: BotExchange }
  | {
      readonly kind: "bot";
      readonly id: string;
      readonly itemId: string;
      readonly text: string;
      readonly streaming: boolean;
      readonly runId: RunId | null;
      readonly replyPhase: "final_answer" | "unphased" | null;
    }
  | {
      readonly kind: "tools";
      readonly id: string;
      readonly tools: readonly BotChatTool[];
      /** When the first step started and the last one finished, in epoch ms; null if unknown. */
      readonly startedAtMs: number | null;
      readonly endedAtMs: number | null;
    }
  | { readonly kind: "helpers"; readonly id: string; readonly helpers: readonly BotChatHelper[] }
  | {
      readonly kind: "notice";
      readonly id: string;
      readonly text: string;
      readonly tone: "info" | "error";
      readonly runId: RunId | null;
    };

/** A one-line result is cut here; the detail keeps the whole thing. */
const RESULT_CHARS = 72;

function oneLine(text: string, max = RESULT_CHARS): string {
  const line = text.replace(/\s+/gu, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

function lastLine(text: string): string {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  return lines.at(-1) ?? "";
}

function stepState(item: OrchestrationV2TurnItem): BotChatStepState {
  switch (item.status) {
    case "failed":
    case "cancelled":
    case "interrupted":
      return "failed";
    case "completed":
    case "idle":
      return "done";
    default:
      return "running";
  }
}

function stringify(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** The text parts of MCP or ACP tool content: `{ text }` or `{ content: { text } }`. */
function contentText(parts: readonly unknown[]): string {
  return parts
    .flatMap((part: unknown) => {
      if (typeof part !== "object" || part === null) return [];
      const text = (part as { text?: unknown }).text;
      if (typeof text === "string") return [text];
      const inner = (part as { content?: { text?: unknown } }).content?.text;
      return typeof inner === "string" ? [inner] : [];
    })
    .join("\n");
}

/** Text a tool returned, from MCP's `{ content: [{ type: "text", text }] }`, ACP content or a plain value. */
function toolOutputText(output: unknown): string | null {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) {
    const text = contentText(output);
    if (text !== "") return text;
  }
  if (typeof output === "object" && output !== null && "content" in output) {
    const content = (output as { readonly content: unknown }).content;
    if (Array.isArray(content)) {
      const text = contentText(content);
      if (text !== "") return text;
    }
  }
  return stringify(output);
}

/** `mcp__server__tool` reads as `server tool`; other names stay as they are. */
function toolDisplayName(name: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/u.exec(name);
  if (mcp === null) return name;
  return `${mcp[1]!.replace(/[-_]+/gu, " ")} ${mcp[2]!.replace(/_+/gu, " ")}`;
}

/** The last part of a path, so a tool line names `module0.ts` rather than the whole path. */
function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, "");
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1) || path;
}

const INPUT_SUMMARY_KEYS = ["file_path", "filePath", "path", "command", "pattern", "query", "url"];

/** What a tool was pointed at, from its input: a file name, a command or a query. */
function inputSummary(input: unknown): string | null {
  if (typeof input !== "object" || input === null) return null;
  const record = input as Record<string, unknown>;
  for (const key of INPUT_SUMMARY_KEYS) {
    const value = record[key];
    if (typeof value !== "string" || value.trim() === "") continue;
    return key.toLowerCase().includes("path") ? baseName(value) : oneLine(value, 48);
  }
  return null;
}

function toolNameOf(item: Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>) {
  const name = item.toolName ?? item.title;
  return name === null || name.trim() === "" ? null : toolDisplayName(name);
}

/** A status sentence, not a file path or a tool id. */
function activityPhrase(value: string | null | undefined): string | null {
  if (value == null) return null;
  const text = value.trim().replace(/\s+/gu, " ");
  if (text.length < 8 || text.length > 90 || !text.includes(" ")) return null;
  if (/[\\/]/.test(text) || /^[a-z0-9_.:-]+$/iu.test(text)) return null;
  return text;
}

/** The tool line for an item, or null when the item is not tool activity. */
function botChatTool(item: OrchestrationV2TurnItem): BotChatTool | null {
  const state = stepState(item);
  switch (item.type) {
    case "command_execution": {
      const output = item.output ?? "";
      const result =
        state === "running"
          ? oneLine(item.input)
          : item.exitCode !== undefined && item.exitCode !== 0
            ? `exit ${item.exitCode}`
            : oneLine(lastLine(output)) || oneLine(item.input);
      return {
        id: item.id,
        kind: "shell",
        name: null,
        result,
        count: null,
        detail: output === "" ? `$ ${item.input}` : `$ ${item.input}\n${output}`,
        state: item.outputIndicatesFailure === true ? "failed" : state,
        phrase: null,
        action: oneLine(item.input),
      };
    }
    case "file_change": {
      const counts = [
        item.additions === undefined ? null : `+${item.additions}`,
        item.deletions === undefined ? null : `−${item.deletions}`,
      ]
        .filter((part) => part !== null)
        .join(" ");
      return {
        id: item.id,
        kind: "edit",
        name: null,
        result: counts === "" ? baseName(item.fileName) : `${baseName(item.fileName)} ${counts}`,
        count: null,
        detail: item.diffStr ?? null,
        state,
        phrase: null,
        action: baseName(item.fileName),
      };
    }
    case "file_search": {
      const results = item.results ?? [];
      return {
        id: item.id,
        kind: "search",
        name: null,
        result: oneLine(item.pattern ?? "", 40),
        count: state === "running" ? null : results.length,
        detail: results.length === 0 ? null : results.map((result) => result.fileName).join("\n"),
        state,
        phrase: null,
        action: oneLine(item.pattern ?? "", 48),
      };
    }
    case "web_search": {
      const results = item.results ?? [];
      const query = item.patterns?.[0] ?? "";
      return {
        id: item.id,
        kind: "web",
        name: null,
        result: oneLine(query, 40),
        count: state === "running" ? null : results.length,
        detail:
          results.length === 0
            ? null
            : results.map((result) => result.title ?? result.url ?? "").join("\n"),
        state,
        phrase: null,
        action: oneLine(query, 48),
      };
    }
    case "dynamic_tool": {
      const output = toolOutputText(item.output);
      const input = stringify(item.input);
      const name = toolNameOf(item);
      const target = inputSummary(item.input);
      const phrase = activityPhrase(item.title);
      return {
        id: item.id,
        kind: "tool",
        name,
        // What the tool was pointed at reads better than its output's last line (a read's file
        // contents); a tool without a target shows its result.
        result: target ?? (output === null ? "" : oneLine(lastLine(output) || output)),
        count: null,
        detail: [input, output].filter((part) => part !== null).join("\n\n") || null,
        state,
        phrase,
        action: phrase ?? (name === null ? "" : target === null ? name : `${name} ${target}`),
      };
    }
    default:
      return null;
  }
}

/** Tool steps on the bot's own thread, newest first. The activity tab lists these. */
export function workStepsFromItems(items: readonly OrchestrationV2TurnItem[]): readonly {
  readonly id: string;
  readonly action: string;
  readonly state: BotChatStepState;
  readonly at: string;
}[] {
  const steps: Array<{
    id: string;
    action: string;
    state: BotChatStepState;
    at: string;
  }> = [];
  for (const item of items) {
    const tool = botChatTool(item);
    if (tool === null || tool.action.trim() === "") continue;
    const at = item.completedAt ?? item.startedAt ?? item.updatedAt;
    steps.push({
      id: tool.id,
      action: tool.action,
      state: tool.state,
      at: DateTime.formatIso(at),
    });
  }
  return steps.reverse();
}

/** What the live one-liner should say. A ready sentence wins; otherwise the view names the action. */
export function botActivity(
  tool: BotChatTool,
):
  | { readonly kind: "phrase"; readonly text: string }
  | { readonly kind: "shell"; readonly command: string | null }
  | { readonly kind: "edit"; readonly file: string | null }
  | { readonly kind: "search"; readonly query: string | null }
  | { readonly kind: "web"; readonly query: string | null }
  | { readonly kind: "tool"; readonly name: string; readonly target: string | null } {
  if (tool.phrase !== null) return { kind: "phrase", text: tool.phrase };
  const target = tool.result.trim();
  const named = target === "" ? null : target;
  switch (tool.kind) {
    case "shell":
      return { kind: "shell", command: named };
    case "edit":
      return { kind: "edit", file: named };
    case "search":
      return { kind: "search", query: named };
    case "web":
      return { kind: "web", query: named };
    case "tool":
      return { kind: "tool", name: tool.name ?? "Working", target: named };
  }
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

/**
 * The tool's result. The server sends clients only its summary (`botMessage`);
 * the full result is structured content, or the JSON text MCP sends beside it.
 */
function messageBotResult(output: unknown): Record<string, unknown> | null {
  const direct = record(output);
  const summary = record(direct?.botMessage);
  if (summary !== null) {
    return summary.replyTruncated === true && typeof summary.reply === "string"
      ? { ...summary, reply: `${summary.reply.trimEnd()}…` }
      : summary;
  }
  if (direct !== null && ("status" in direct || "code" in direct)) return direct;
  const structured = record(direct?.structuredContent);
  if (structured !== null) return structured;
  const raw = toolOutputText(output);
  if (raw === null) return null;
  try {
    return record(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Recognize the built-in tool and its T3 MCP aliases. */
export function isMessageBotItem(item: OrchestrationV2TurnItem): boolean {
  if (item.type !== "dynamic_tool") return false;
  const name = item.toolName;
  if (name !== "message_bot" && !isT3McpTool(name, "message_bot")) return false;
  // A refused call (including self and loop requests) remains a tool failure.
  // Only a delivered failure has an actual bot on the result.
  const result = messageBotResult(item.output);
  return !(result?.code || (result?.status === "failed" && !result.bot));
}

/** A `message_bot` call as an exchange, or null for any other item. */
export function botExchange(item: OrchestrationV2TurnItem): BotExchange | null {
  if (item.type !== "dynamic_tool" || !isMessageBotItem(item)) return null;
  const input = record(item.input);
  const result = messageBotResult(item.output);
  const bot = record(result?.bot);
  const status = text(result?.status);
  const reply = text(result?.reply);
  const state = stepState(item);
  return {
    id: item.id,
    target: text(input?.bot)?.trim() ?? text(bot?.name) ?? "",
    targetId: text(bot?.id),
    targetHandle: text(bot?.handle),
    targetName: text(bot?.name),
    message: text(input?.message) ?? "",
    reply,
    note: text(result?.note) ?? text(result?.message),
    // A refusal comes back as `{ code, message }`, with no status.
    state:
      state === "running"
        ? "running"
        : status === "failed" || (result !== null && status === null)
          ? "failed"
          : status === null
            ? state
            : "done",
  };
}

/** Whether two exchanges went to the same bot. */
export function sameBot(a: BotExchange, b: BotExchange): boolean {
  if (a.targetId !== null && b.targetId !== null) return a.targetId === b.targetId;
  const key = (exchange: BotExchange) =>
    (exchange.targetHandle ?? exchange.target).replace(/^@+/u, "").toLowerCase();
  return key(a) === key(b);
}

function helperName(item: Extract<OrchestrationV2TurnItem, { type: "subagent" }>): string | null {
  if (item.title !== null && item.title.trim() !== "") {
    return formatSubagentDisplayTitle(item.title);
  }
  return PROVIDER_DISPLAY_NAMES[item.driver] ?? null;
}

const epochMs = (value: DateTime.Utc | null) =>
  value === null ? null : DateTime.toEpochMillis(value);

const earliest = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.min(a, b);
const latest = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.max(a, b);

/**
 * How long a run of steps worked, in whole seconds; null while a step runs or
 * the times are unknown. Under a second rounds up, so it never reads 0s.
 */
export function workedSeconds(
  entry: Pick<Extract<BotChatEntry, { kind: "tools" }>, "tools" | "startedAtMs" | "endedAtMs">,
): number | null {
  if (entry.tools.some((tool) => tool.state === "running")) return null;
  if (entry.startedAtMs === null || entry.endedAtMs === null) return null;
  return Math.max(1, Math.round((entry.endedAtMs - entry.startedAtMs) / 1000));
}

/**
 * The bot conversation as chat entries: the user's messages, the bot's replies,
 * each run of tool calls folded into one block, and each run of helpers into
 * one "Messages from …" block. Reasoning, checkpoints, system notices and other
 * bookkeeping stay out of the chat; the normal thread view still shows them.
 */
export function buildBotChatEntries(
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
): BotChatEntry[] {
  const entries: BotChatEntry[] = [];
  for (const { item } of items) {
    const exchange = botExchange(item);
    if (exchange !== null) {
      entries.push({ kind: "messaged", id: item.id, exchange });
      continue;
    }
    const tool = botChatTool(item);
    if (tool !== null) {
      const previous = entries.at(-1);
      const startedAtMs = epochMs(item.startedAt);
      const endedAtMs = epochMs(item.completedAt);
      if (previous?.kind === "tools") {
        entries[entries.length - 1] = {
          ...previous,
          tools: [...previous.tools, tool],
          startedAtMs: earliest(previous.startedAtMs, startedAtMs),
          endedAtMs: latest(previous.endedAtMs, endedAtMs),
        };
      } else {
        entries.push({
          kind: "tools",
          id: `tools:${item.id}`,
          tools: [tool],
          startedAtMs,
          endedAtMs,
        });
      }
      continue;
    }
    switch (item.type) {
      case "user_message": {
        if (botReactionFromMessage(item.text) !== null) break;
        const attachments = item.attachments ?? [];
        // A photo with no caption still belongs in the chat.
        const hasImage = attachments.some((attachment) => attachment.type === "image");
        if (item.text.trim() === "" && !hasImage) break;
        const receipt = messageReceipt(item.status);
        entries.push(
          item.createdBy === "agent" &&
            item.creationSource === "mcp" &&
            item.senderThreadId !== undefined &&
            item.senderThreadId !== item.threadId &&
            item.linkedSender === undefined &&
            item.scheduledTaskId === undefined &&
            !item.workflowScript &&
            !item.idleCompaction
            ? {
                kind: "inbound",
                id: item.id,
                text: item.text,
                senderThreadId: item.senderThreadId,
                steered:
                  item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer",
                runId: item.runId,
              }
            : {
                kind: "user",
                id: item.id,
                text: item.text,
                runId: item.runId,
                attachments,
                context: item.context,
                ...(receipt === null ? {} : { receipt }),
              },
        );
        break;
      }
      case "assistant_message":
        if (item.text.trim() !== "" || item.streaming) {
          entries.push({
            kind: "bot",
            id: item.id,
            itemId: item.id,
            text: item.text,
            streaming: item.streaming,
            runId: item.runId,
            replyPhase:
              item.delivery === "async"
                ? null
                : item.phase === undefined
                  ? "unphased"
                  : item.phase === "final_answer"
                    ? "final_answer"
                    : null,
          });
        }
        break;
      case "subagent": {
        const helper: BotChatHelper = {
          id: item.id,
          name: helperName(item),
          text: item.result ?? item.progress ?? null,
          state: stepState(item),
        };
        const previous = entries.at(-1);
        if (previous?.kind === "helpers") {
          entries[entries.length - 1] = { ...previous, helpers: [...previous.helpers, helper] };
        } else {
          entries.push({ kind: "helpers", id: `helpers:${item.id}`, helpers: [helper] });
        }
        break;
      }
      case "error":
        entries.push({
          kind: "notice",
          id: item.id,
          text: item.failure.message,
          tone: "error",
          runId: item.runId,
        });
        break;
      default:
        break;
    }
  }
  return entries;
}

/** When each chat entry appeared, from the turn item's own start time. */
export function botChatTranscriptMarks(
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
): ReadonlyArray<{ readonly id: string; readonly atMs: number }> {
  const timeById = new Map<string, number>();
  for (const { item } of items) {
    timeById.set(item.id, DateTime.toEpochMillis(item.startedAt ?? item.updatedAt));
  }
  return buildBotChatEntries(items).map((entry) => {
    const sourceId = entry.id.replace(/^(?:tools|helpers):/u, "");
    return { id: entry.id, atMs: timeById.get(sourceId) ?? 0 };
  });
}

/**
 * Lines the person just sent that the transcript does not show yet.
 * Trimmed text matches, and each user entry covers one copy, so two identical
 * lines both stay until both are user entries. Blank text is left out.
 */
export function pendingBotUserTexts(
  entries: readonly BotChatEntry[],
  sent: readonly string[],
): string[] {
  const shown = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind !== "user") continue;
    const key = entry.text.trim();
    shown.set(key, (shown.get(key) ?? 0) + 1);
  }
  const pending: string[] = [];
  for (const text of sent) {
    const key = text.trim();
    if (key === "") continue;
    const remaining = shown.get(key) ?? 0;
    if (remaining > 0) {
      shown.set(key, remaining - 1);
      continue;
    }
    pending.push(text);
  }
  return pending;
}

/** Distinct helper names, in order of first appearance; `fallback` names an unnamed one. */
export function helperNames(helpers: readonly BotChatHelper[], fallback: string): string[] {
  return [...new Set(helpers.map((helper) => helper.name ?? fallback))];
}

/** What the exchange views need to find a bot: the registry's id, handle and name. */
export interface BotIdentity {
  readonly id: string;
  readonly handle: string;
  readonly name: string;
}

/** The bot an exchange went to: by id once the server answered, else by the name the caller used. */
export function botForExchange<Bot extends BotIdentity>(
  bots: readonly Bot[],
  exchange: BotExchange,
): Bot | null {
  if (exchange.targetId !== null) {
    const byId = bots.find((bot) => bot.id === exchange.targetId);
    if (byId !== undefined) return byId;
  }
  const wanted = (exchange.targetHandle ?? exchange.target).replace(/^@+/u, "").toLowerCase();
  return (
    bots.find((bot) => bot.handle.toLowerCase() === wanted) ??
    bots.find((bot) => bot.name.toLowerCase() === wanted) ??
    null
  );
}

/** One message in a side conversation: written by the first or the second bot. */
export interface SideMessage {
  readonly id: string;
  readonly from: "first" | "second";
  readonly text: string | null;
  readonly note: string | null;
  readonly state: BotChatStepState;
}

/** The sender's exchanges with one bot, as alternating messages. */
function sideMessagesFromExchanges(exchanges: readonly BotExchange[]): SideMessage[] {
  return exchanges.flatMap((exchange) => [
    {
      id: `${exchange.id}:sent`,
      from: "first" as const,
      text: exchange.message,
      note: null,
      state: "done" as const,
    },
    {
      id: `${exchange.id}:reply`,
      from: "second" as const,
      text: exchange.reply,
      note: exchange.note,
      state: exchange.state,
    },
  ]);
}

/**
 * A conversation this chat's bot started: every exchange from this chat with
 * the bot the anchor exchange went to. This bot writes first.
 */
export function sentSideConversation(
  entries: readonly BotChatEntry[],
  exchangeId: string,
): { readonly anchor: BotExchange; readonly messages: SideMessage[] } | null {
  const exchanges = entries.flatMap((entry) => (entry.kind === "messaged" ? [entry.exchange] : []));
  const anchor = exchanges.find((exchange) => exchange.id === exchangeId);
  if (anchor === undefined) return null;
  return {
    anchor,
    messages: sideMessagesFromExchanges(exchanges.filter((other) => sameBot(anchor, other))),
  };
}

/**
 * A conversation another bot started: each message and the answering run's final reply.
 * Providers without message phases use the last eligible message from the run.
 */
export function receivedSideMessages(
  entries: readonly BotChatEntry[],
  fromSender: (senderThreadId: string) => boolean,
  working: boolean,
): SideMessage[] {
  const lastBotByRun = new Map<
    RunId,
    { index: number; entry: Extract<BotChatEntry, { kind: "bot" }> }
  >();
  const lastErrorByRun = new Map<
    RunId,
    { index: number; entry: Extract<BotChatEntry, { kind: "notice" }> }
  >();
  const prompts = new Map<RunId, number>();
  entries.forEach((entry, index) => {
    if (!("runId" in entry) || entry.runId === null) return;
    if (entry.kind === "user" || entry.kind === "inbound") {
      prompts.set(entry.runId, (prompts.get(entry.runId) ?? 0) + 1);
    }
    if (entry.kind === "bot" && entry.replyPhase !== null) {
      const previous = lastBotByRun.get(entry.runId);
      if (entry.replyPhase === "final_answer" || previous?.entry.replyPhase !== "final_answer") {
        lastBotByRun.set(entry.runId, { index, entry });
      }
    } else if (entry.kind === "notice" && entry.tone === "error") {
      lastErrorByRun.set(entry.runId, { index, entry });
    }
  });

  const messages: SideMessage[] = [];
  let unansweredId: string | null = null;
  const replyFor = (entry: Extract<BotChatEntry, { kind: "bot" }>): SideMessage => ({
    id: entry.id,
    from: "second",
    text: entry.text,
    note: null,
    state: entry.streaming ? "running" : "done",
  });
  for (const entry of entries) {
    if (entry.kind === "inbound" && fromSender(entry.senderThreadId)) {
      messages.push({ id: entry.id, from: "first", text: entry.text, note: null, state: "done" });
      unansweredId = null;
      if (entry.steered || entry.runId === null || prompts.get(entry.runId) !== 1) continue;
      const bot = lastBotByRun.get(entry.runId);
      const error = lastErrorByRun.get(entry.runId);
      if (error !== undefined && (bot === undefined || error.index > bot.index)) {
        messages.push({
          id: error.entry.id,
          from: "second",
          text: null,
          note: error.entry.text,
          state: "failed",
        });
        unansweredId = null;
      } else if (bot !== undefined) {
        messages.push(replyFor(bot.entry));
        unansweredId = null;
      } else {
        unansweredId = entry.id;
      }
    }
  }
  if (unansweredId !== null && working && messages.at(-1)?.id === unansweredId) {
    messages.push({
      id: `${unansweredId}:reply`,
      from: "second",
      text: null,
      note: null,
      state: "running",
    });
  }
  return messages;
}
