import type {
  BotDelivery,
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { isT3McpTool } from "@t3tools/shared/t3McpToolPresentation";
import type { HttpClient } from "effect/http";
import type { Atom } from "effect/reactivity";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import { executeConnectedEnvironmentHttpRequest } from "./environmentHttpAuth.ts";
import { createEnvironmentQueryAtomFamily } from "./runtime.ts";
import { isMessageBotItem, type SideMessage } from "./botChat.ts";

export function createBotDeliveryQuery<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | HttpClient.HttpClient | R, E>,
) {
  const query = createEnvironmentQueryAtomFamily(runtime, {
    label: "bots:exchanges",
    staleTimeMs: 0,
    refreshIntervalMs: 5_000,
    isFinal: ({ exchanges }) => exchanges.length === 1 && exchanges[0]?.reply != null,
    execute: (input: { handle: string; threadId: string; messageId: string }) => {
      const params = { handle: input.handle };
      const query = { threadId: input.threadId, messageId: input.messageId };
      return executeConnectedEnvironmentHttpRequest({
        group: "bots",
        method: "GET",
        url: (urls) => urls.exchanges({ params, query }),
        timeoutMs: 8_000,
        request: ({ client, headers }) => client.exchanges({ headers, params, query }),
      });
    },
  });
  return (environmentId: EnvironmentId, handle: string, threadId: string | null, messageId = "") =>
    threadId === null ? null : query({ environmentId, input: { handle, threadId, messageId } });
}

type Peer = { readonly id: string; readonly name: string };

export function botDeliveryConversation<B extends Peer>(
  bots: readonly B[],
  delivery: BotDelivery | undefined,
) {
  if (!delivery) return null;
  const first = bots.find((bot) => bot.id === delivery.fromBotId);
  const second = bots.find((bot) => bot.id === delivery.toBotId);
  if (!first || !second || first.id === second.id) return null;
  if (!delivery.message) return { first, second, messages: [] };
  const messages: SideMessage[] = [
    { id: delivery.messageId, from: "first", text: delivery.message, note: null, state: "done" },
  ];
  if (delivery.state !== "shared" && (delivery.reply !== null || delivery.state !== "done")) {
    messages.push({
      id: delivery.replyItemId ?? `${delivery.messageId}:reply`,
      from: "second",
      text: delivery.reply,
      note: null,
      state: delivery.state,
    });
  }
  return { first, second, messages };
}

/** Merge by durable ids only. The two timelines never share positions or tool histories. */
export function projectBotDeliveries<B extends Peer>(
  deliveries: readonly BotDelivery[],
  threadId: string | null,
  bots: readonly B[],
) {
  const incoming = new Set<string>();
  const answers = new Set<string>();
  const outgoing = new Set<string>();
  const sentRuns = new Set<string>();
  let waitingForHandoff = false;
  const markers = deliveries.flatMap((delivery) => {
    const received = delivery.targetThreadId === threadId;
    const peer = bots.find((bot) => bot.id === (received ? delivery.fromBotId : delivery.toBotId));
    if (!peer || delivery.fromBotId === delivery.toBotId) return [];
    if (received) {
      incoming.add(delivery.messageId);
      if (delivery.replyItemId) answers.add(delivery.replyItemId);
    } else if (delivery.sourceThreadId === threadId) {
      outgoing.add(delivery.messageId);
      if (
        delivery.senderThreadId === threadId &&
        delivery.state === "running" &&
        delivery.messageId.startsWith("bot-message:")
      )
        waitingForHandoff = true;
      if (delivery.state !== "shared") sentRuns.add(delivery.runId);
    } else return [];
    return [
      {
        id: `delivery:${delivery.messageId}`,
        atMs: Date.parse(delivery.createdAt),
        messageId: delivery.messageId,
        peer,
        received,
      },
    ];
  });
  return {
    markers,
    incoming,
    keep({ item }: Pick<OrchestrationV2ProjectedTurnItem, "item">) {
      if (item.type === "user_message") return !incoming.has(item.messageId);
      if (item.type === "assistant_message") return !answers.has(item.id);
      if (item.type !== "dynamic_tool") return true;
      // The synchronous tool can still be waiting when the recipient has
      // already received its marker. It gets its durable id on completion.
      if (!item.output && item.status === "running" && waitingForHandoff && isMessageBotItem(item))
        return false;
      if (!item.output || typeof item.output !== "object") return true;
      const output = item.output as { messageId?: string; runId?: string };
      if (isT3McpTool(item.toolName, "t3_thread_send")) {
        return !output.messageId || !outgoing.has(output.messageId);
      }
      if (
        item.toolName === "message_bot" ||
        isT3McpTool(item.toolName, "message_bot") ||
        item.toolName === "t3_bot_send" ||
        isT3McpTool(item.toolName, "t3_bot_send")
      ) {
        if (output.messageId) return !outgoing.has(output.messageId);
        return !output.runId || !sentRuns.has(output.runId);
      }
      return true;
    },
  };
}

export function insertBotMarkers<
  T extends { readonly id: string },
  M extends { readonly atMs: number },
  U extends { readonly id: string },
>(
  rows: readonly T[],
  times: Map<string, number>,
  markers: readonly M[],
  makeRow: (marker: M) => U,
): (T | U)[] {
  const merged: (T | U)[] = [];
  let index = 0;
  const insert = (marker: M) => {
    const row = makeRow(marker);
    times.set(row.id, marker.atMs);
    merged.push(row);
  };
  for (const row of rows) {
    while (index < markers.length && markers[index]!.atMs <= (times.get(row.id) ?? Infinity)) {
      insert(markers[index++]!);
    }
    merged.push(row);
  }
  while (index < markers.length) insert(markers[index++]!);
  return merged;
}
