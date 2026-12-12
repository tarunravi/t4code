import {
  botReactionFromMessage,
  buildBotChatEntries,
  isMessageBotItem,
} from "@t3tools/client-runtime/state/bot-chat";
import {
  historyRowsForBot,
  historyTaskTitle,
  type BotHistoryRow,
} from "@t3tools/client-runtime/state/bot-history";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  threadRuntimeIsActive,
  type indexBotActivity,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  getUserQueuedThreadRuns,
  resolveActiveThreadRun,
} from "@t3tools/client-runtime/state/thread-workflows";
import {
  isSubagentShellActive,
  partitionProjectionSubagents,
} from "@t3tools/client-runtime/state/thread-subagents";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import {
  isOrchestrationV2WorkActive,
  type MessageId,
  type EnvironmentId,
  type ScopedThreadRef,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import { msg, part, plural } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import { bubblesFromEntries, withMessageReactions, type BotChatBubble } from "./botChatBubbles";
import { botRowIndicator, botRowTimestamp, botThreadPreview } from "./botPresentation";

type Detail = Pick<OrchestrationV2ThreadProjection, "messages" | "runs">;
type Rows = OrchestrationV2ThreadProjection["visibleTurnItems"];

export interface SentBotMessage {
  readonly messageId: MessageId;
  readonly sequence: number | undefined;
  readonly text: string;
}

// Tool names, descriptions, targets, helper titles and outputs can all contain private input.
function workLabel(item: OrchestrationV2TurnItem) {
  switch (item.type) {
    case "command_execution":
      return msg("Running a command");
    case "file_change":
      return msg("Editing a file");
    case "file_search":
      return msg("Searching files");
    case "web_search":
      return msg("Searching the web");
    case "dynamic_tool":
      if (item.toolName === "ReadFile" || item.toolName === "Read") return msg("Read file");
      if (item.toolName === "Glob" || item.toolName === "rg") return msg("Searching files");
      if (item.toolName === "ApplyPatch" || item.toolName === "Edit") return msg("Editing a file");
      if (item.toolName === "Shell" || item.toolName === "Bash") return msg("Running a command");
      return isMessageBotItem(item) ? msg("Waiting for a reply") : msg("Using a tool");
    case "subagent":
      return msg("Subagent work");
    default:
      return null;
  }
}

export function botListActivity(
  index: ReturnType<typeof indexBotActivity>,
  bot: {
    readonly environmentId: EnvironmentId;
    readonly id: string;
    readonly threadId: string | null;
  },
  connected: boolean,
  latest?: EnvironmentThreadShell["source"]["latestVisibleMessage"],
) {
  const primary = bot.threadId ? index.thread(bot.environmentId, bot.threadId) : undefined;
  const { ownedThreads, helpers, working } = index.forBot(bot.environmentId, bot.id, bot.threadId);
  const threads =
    primary && !ownedThreads.includes(primary) ? [primary, ...ownedThreads] : ownedThreads;
  const busy =
    working ||
    threads.some(
      (thread) =>
        thread.remoteWorking ||
        (thread.runningSubagentCount ?? 0) > 0 ||
        backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks),
    );
  const indicator = helpers.some((helper) => helper.needsAttention)
    ? ("attention" as const)
    : botRowIndicator(threads, busy);
  return {
    threads,
    indicator,
    working: busy && connected && indicator !== "attention",
    preview:
      latest?.role === "system" || (latest && botReactionFromMessage(latest.text))
        ? null
        : botThreadPreview(latest),
    timestamp: botRowTimestamp(latest),
  };
}

/** Only the open chat's direct children belong in its history and progress indicator. */
export function botHelperHistory(
  parent: ScopedThreadRef | null,
  threads: readonly EnvironmentThreadShell[],
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "subagents"> | null,
  hidingThreads: boolean,
): readonly BotHistoryRow[] {
  if (parent === null) return [];
  const { eligible, rolledBackOnlyChildThreadIds } = partitionProjectionSubagents(projection);
  const children = historyRowsForBot(
    threads.map((thread) => ({
      id: thread.id,
      environmentId: thread.environmentId,
      title: thread.title,
      description: "",
      at: thread.updatedAt,
      running:
        (thread.runtime
          ? threadRuntimeIsActive(thread.runtime)
          : isSubagentShellActive(thread.source)) ||
        thread.remoteWorking === true ||
        backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks),
      deleted:
        thread.deletedAt !== null ||
        thread.archivedAt !== null ||
        thread.lineage.sideChat === true ||
        (thread.environmentId === parent.environmentId &&
          rolledBackOnlyChildThreadIds.has(thread.id)),
      parentThreadId: thread.lineage.parentThreadId,
      relationship: thread.lineage.relationshipToParent,
      delegatedFrom: thread.delegatedFrom ?? null,
    })),
    parent,
  );
  // Compact snapshots and linked environments can omit a child shell. Only a real
  // thread reference can fill that gap, and a missing shell cannot prove tag visibility.
  if (hidingThreads || eligible.length === 0) return children;
  const known = new Set(
    threads.map((t) => threadKey({ environmentId: t.environmentId, threadId: t.id })),
  );
  const missing = new Map<string, BotHistoryRow>();
  for (const agent of eligible) {
    const ref =
      agent.childThreadId === null
        ? agent.remoteChild
        : { environmentId: parent.environmentId, threadId: agent.childThreadId };
    if (!ref || agent.threadId !== parent.threadId) continue;
    const key = threadKey(ref);
    if (known.has(key) || key === threadKey(parent)) continue;
    const at = DateTime.formatIso(agent.updatedAt);
    const prior = missing.get(key);
    if (prior && prior.at > at) continue;
    missing.set(key, {
      id: ref.threadId,
      environmentId: ref.environmentId,
      title: historyTaskTitle(agent.title ?? agent.remoteChild?.title ?? ""),
      description: "",
      running: isOrchestrationV2WorkActive(agent.status),
      at,
    });
  }
  return [...children, ...missing.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function botLiveStatus(
  input: {
    readonly shell: EnvironmentThreadShell | null;
    readonly detail: Detail | null;
    readonly items: Rows;
    readonly status: EnvironmentThreadState["status"];
    readonly syncError: boolean;
    readonly connection: EnvironmentThreadShell["connectionPhase"];
    readonly needsInput: boolean;
    readonly helperWorking?: boolean;
    readonly sending: boolean;
  },
  resolve: MessageResolver = m,
) {
  const { shell, detail, items, connection, status } = input;
  const paused = (label: string | null) => ({ working: false, label });
  if (status === "deleted" || shell?.deletedAt || shell?.archivedAt) return paused(null);
  if (connection === "reconnecting" || connection === "connecting") {
    return paused(resolve(msg("Reconnecting…")));
  }
  if (connection && connection !== "connected") return paused(resolve(msg("Offline")));
  if (input.syncError) return paused(resolve(msg("Could not sync messages")));
  if (
    input.needsInput ||
    shell?.hasPendingUserInput ||
    shell?.hasPendingApprovals ||
    shell?.pendingSubagentRequest
  ) {
    return paused(resolve(msg("Needs you")));
  }
  const active = (label: string) => ({ working: true, label });
  if (status === "cached" && !input.sending) return paused(resolve(msg("Syncing messages…")));
  if (status !== "live" && !input.sending && !threadRuntimeIsActive(shell?.runtime)) {
    return paused(status === "empty" && !shell ? null : resolve(msg("Syncing messages…")));
  }
  const run = status === "live" && detail ? resolveActiveThreadRun(detail) : null;
  const shellId = shell?.runtime?.activeRunId ?? shell?.latestRun?.runId;
  const shellRun =
    status === "live" && detail?.runs.findLast((candidate) => candidate.id === shellId);
  const helpers =
    input.helperWorking ||
    (shell?.source.activeSubagents?.length ?? shell?.runningSubagentCount ?? 0) > 0;
  const background = backgroundWorkHoldsCompletion(shell?.pendingBackgroundTasks ?? []);
  const shellFinished =
    run && shell?.latestRun?.runId === run.id && shell.latestRun.completedAt !== null;
  const current = (run && !shellFinished) || (!shellRun && threadRuntimeIsActive(shell?.runtime));
  if (current || helpers || background || shell?.remoteWorking || input.sending) {
    const id = run?.id ?? shellId;
    let count = 0;
    if (status === "live" && current && id) {
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i]!.item;
        if (item.runId !== id) continue;
        const label = workLabel(item);
        if (!label) continue;
        if (item.status === "pending" || item.status === "running" || item.status === "waiting") {
          return active(resolve(label));
        }
        if (item.status === "completed" && item.type !== "subagent") count++;
      }
    }
    if (helpers || shell?.remoteWorking) return active(resolve(msg("Subagent work")));
    if (background) return active(resolve(msg("Background work")));
    if (count) {
      const summary = resolve(
        msg`${plural(
          { count },
          {
            one: part`Used ${{ count }} tool`,
            other: part`Used ${{ count }} tools`,
          },
        )}`,
      );
      return active(`${resolve(msg("Working"))} · ${summary}`);
    }
    return active(resolve(msg("Working")));
  }
  const latest = shellFinished ? shell?.latestRun : (detail?.runs.at(-1) ?? shell?.latestRun);
  switch (latest?.status) {
    case "queued":
      return "queueHeld" in latest && latest.queueHeld
        ? paused(resolve(msg("Queued")))
        : active(resolve(msg("Queued")));
    case "failed":
      return paused(resolve(msg("Failed")));
    case "cancelled":
    case "interrupted":
      return paused(resolve(msg("Stopped")));
    default:
      return paused(null);
  }
}

export function botTimeline(
  items: Rows,
  detail: Detail | null,
  sent: readonly SentBotMessage[],
  sequence: number,
  senderName?: (threadId: string) => string | null,
) {
  const messages = new Map(detail?.messages.map((message) => [message.id, message]));
  const runs = new Map(detail?.runs.map((run) => [run.id, run]));
  const seen = new Set<MessageId>();
  const bubbles: BotChatBubble[] = [];
  const markAt = new Map<string, number>();
  for (const { item } of items) {
    const at = DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);
    if (item.type === "user_message") {
      seen.add(item.messageId);
      if (item.createdBy === "system" || item.workflowScript || item.idleCompaction) continue;
    } else if (item.type !== "assistant_message" && !isMessageBotItem(item)) {
      const run = item.runId && runs.get(item.runId);
      if (!run || run.status !== "completed" || !run.startedAt || !run.completedAt) continue;
      const id = `worked:${run.id}`;
      if (markAt.has(id) || !workLabel(item)) continue;
      const elapsed =
        DateTime.toEpochMillis(run.completedAt) - DateTime.toEpochMillis(run.startedAt);
      if (elapsed <= 0) continue;
      markAt.set(id, at);
      bubbles.push({ id, side: "worked", seconds: Math.max(1, Math.round(elapsed / 1000)) });
      continue;
    }
    // A message delta can precede its turn-item mirror. Never introduce a non-visible message.
    let visible = item;
    if (item.type === "assistant_message" && item.streaming) {
      const message = messages.get(item.messageId);
      if (
        message?.role === "assistant" &&
        message.runId === item.runId &&
        message.text.length > item.text.length &&
        message.text.startsWith(item.text)
      ) {
        visible = { ...item, text: message.text };
      }
    }
    markAt.set(item.id, at);
    bubbles.push(...bubblesFromEntries(buildBotChatEntries([{ item: visible }]), senderName));
  }
  // Promotion can reach the subscription before its visible user item.
  const queued = detail ? getUserQueuedThreadRuns(detail) : [];
  const active = detail && resolveActiveThreadRun(detail);
  for (const run of active ? [active, ...queued] : queued) {
    const message = messages.get(run.userMessageId);
    if (
      !message ||
      seen.has(message.id) ||
      message.role !== "user" ||
      message.createdBy !== "user" ||
      message.delegatedCompletion ||
      message.notification ||
      message.workflowScript ||
      message.idleCompaction ||
      botReactionFromMessage(message.text)
    ) {
      continue;
    }
    seen.add(message.id);
    bubbles.push(
      ...bubblesFromEntries([
        {
          kind: "user",
          id: message.id,
          text: message.context?.guest?.text ?? message.text,
          runId: run.id,
          attachments: message.attachments,
          context: message.context,
        },
      ]),
    );
  }
  const pending = sent.filter(
    (entry) =>
      !seen.has(entry.messageId) &&
      (entry.sequence === undefined ? !messages.has(entry.messageId) : entry.sequence > sequence),
  );
  for (const entry of pending) {
    bubbles.push({ id: entry.messageId, side: "user", text: entry.text });
  }
  return { bubbles: withMessageReactions(bubbles, items), markAt, pending };
}
