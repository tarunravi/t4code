import { normalizeColor } from "@t3tools/bots/look";
import {
  botReactionFromMessage,
  type BotReactionEmoji,
} from "@t3tools/client-runtime/state/bot-chat";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import {
  botExchange,
  workedSeconds,
  type BotChatEntry,
} from "@t3tools/client-runtime/state/bot-chat";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { themeColorWithContrast } from "../../lib/mobileTheme";

/** Bot bubbles: light gray on a light page, dark gray on a dark page. Text stays 17pt. */
export const BOT_CHAT_BOT_BUBBLE_LIGHT = "#F0F0F0";
export const BOT_CHAT_BOT_BUBBLE_DARK = "#2A2A2A";

/**
 * The person's bubble is that bot's own colour. `fill` is the palette colour
 * (`normalizeColor`); `text` stays readable on it. A blue bot is a blue bubble.
 */
export function botUserBubble(bot: { readonly color?: string | null; readonly handle: string }): {
  readonly fill: string;
  readonly text: string;
} {
  const color = normalizeColor(bot.color, bot.handle);
  return { fill: color.fill, text: themeColorWithContrast(color.eye, color.fill) };
}

/** Symmetrical horizontal edge inset for floating header controls on bot screens. */
export const BOT_HEADER_TRAILING_CLEARANCE = 16;

export function botBubbleColor(appearance: "light" | "dark"): string {
  return appearance === "dark" ? BOT_CHAT_BOT_BUBBLE_DARK : BOT_CHAT_BOT_BUBBLE_LIGHT;
}

/**
 * The composer's round button. A black, white, or gray bot has no colour that
 * reads on both pages, so those use the same blue as an unread dot.
 */
export function botSendFill(bot: { readonly color?: string | null; readonly handle: string }): {
  readonly fill: string;
  readonly icon: string;
} {
  const color = normalizeColor(bot.color, bot.handle);
  if (color.id === "black" || color.id === "white" || color.id === "gray") {
    return { fill: "#2A92FE", icon: "#FFFFFF" };
  }
  return { fill: color.fill, icon: color.eye };
}

export type BotChatBubble =
  | {
      readonly id: string;
      readonly side: "user" | "bot";
      readonly text: string;
      readonly reaction?: BotReactionEmoji;
    }
  | {
      readonly id: string;
      readonly side: "from";
      readonly name: string;
      readonly text: string;
      readonly reaction?: BotReactionEmoji;
    }
  | {
      readonly id: string;
      readonly side: "messaged";
      readonly name: string;
    }
  | {
      readonly id: string;
      readonly side: "worked";
      readonly seconds: number | null;
    };

interface BotChatTurnRow {
  readonly item: {
    readonly id?: string;
    readonly type: string;
    readonly status?: string;
    readonly text?: string;
    readonly messageId?: string;
    readonly senderThreadId?: string;
    readonly toolName?: string | null;
    readonly title?: string | null;
    readonly input?: unknown;
    readonly output?: unknown;
  };
}

/**
 * What this bot should send another bot. The turn stays on this chat; the
 * `message_bot` call is what shows up as "Messaged …".
 */
export function botToBotRequest(name: string, message: string): string {
  return m(msg`Message ${{ name }} this, with message_bot, and wait for the reply: ${{ message }}`);
}

/**
 * User lines, bot lines, a "Message to" mark for each message this bot sent
 * another bot, and a "Message from" line when that other bot's name is known.
 */
export function botChatBubbles(
  items: ReadonlyArray<BotChatTurnRow>,
  senderName?: (senderThreadId: string) => string | null,
): readonly BotChatBubble[] {
  const bubbles: BotChatBubble[] = [];
  for (const row of items) {
    const { item } = row;
    if (item.type === "dynamic_tool") {
      const exchange = botExchange(item as OrchestrationV2TurnItem);
      if (exchange !== null) {
        const name = (exchange.targetName ?? exchange.target).trim();
        if (name.length > 0) bubbles.push({ id: exchange.id, side: "messaged", name });
      }
      continue;
    }
    if (item.type !== "user_message" && item.type !== "assistant_message") continue;
    const text = item.text?.trim() ?? "";
    if (text.length === 0 || item.messageId === undefined) continue;
    const fromAnotherBot = item.type === "user_message" && item.senderThreadId !== undefined;
    if (fromAnotherBot) {
      const name = senderName?.(item.senderThreadId ?? "")?.trim() ?? "";
      bubbles.push(
        name.length > 0
          ? { id: item.messageId, side: "from", name, text }
          : { id: item.messageId, side: "bot", text },
      );
      continue;
    }
    bubbles.push({
      id: item.messageId,
      side: item.type === "assistant_message" ? "bot" : "user",
      text,
    });
  }
  return bubbles;
}

/**
 * The chat in entry order. A finished run is only how long it took. A run
 * that is still going stays out of the transcript; the face line covers it.
 */
export function bubblesFromEntries(
  entries: readonly BotChatEntry[],
  senderName?: (senderThreadId: string) => string | null,
): readonly BotChatBubble[] {
  const bubbles: BotChatBubble[] = [];
  for (const entry of entries) {
    switch (entry.kind) {
      case "user": {
        const text = entry.text.trim();
        if (text.length > 0) bubbles.push({ id: entry.id, side: "user", text });
        break;
      }
      case "bot": {
        const text = entry.text.trim();
        if (text.length > 0) bubbles.push({ id: entry.id, side: "bot", text });
        break;
      }
      case "inbound": {
        const text = entry.text.trim();
        if (text.length === 0) break;
        const name = senderName?.(entry.senderThreadId)?.trim() ?? "";
        bubbles.push(
          name.length > 0
            ? { id: entry.id, side: "from", name, text }
            : { id: entry.id, side: "bot", text },
        );
        break;
      }
      case "messaged": {
        const name = (entry.exchange.targetName ?? entry.exchange.target).trim();
        if (name.length > 0) bubbles.push({ id: entry.exchange.id, side: "messaged", name });
        break;
      }
      case "tools": {
        if (entry.tools.some((tool) => tool.state === "running")) break;
        if (entry.tools.length === 0) break;
        bubbles.push({ id: entry.id, side: "worked", seconds: workedSeconds(entry) });
        break;
      }
      default:
        break;
    }
  }
  return bubbles;
}

/** Puts a saved thumbs up or thumbs down on the message it was sent for. */
export function withMessageReactions(
  bubbles: readonly BotChatBubble[],
  items: ReadonlyArray<{ readonly item: { readonly type: string; readonly text?: string } }>,
): readonly BotChatBubble[] {
  const reactions = new Map<string, BotReactionEmoji>();
  for (const { item } of items) {
    if (item.type !== "user_message" || item.text === undefined) continue;
    const reaction = botReactionFromMessage(item.text);
    if (reaction !== null) reactions.set(reaction.messageId, reaction.emoji);
  }
  if (reactions.size === 0) return bubbles;
  return bubbles.map((bubble) => {
    const reaction = reactions.get(bubble.id);
    if (
      reaction === undefined ||
      (bubble.side !== "user" && bubble.side !== "bot" && bubble.side !== "from")
    ) {
      return bubble;
    }
    return { ...bubble, reaction };
  });
}

/** Texts the person just sent that the thread projection has not shown yet. */
export function pendingUserBubbles(
  loaded: readonly BotChatBubble[],
  pending: readonly string[],
): readonly string[] {
  const counts = new Map<string, number>();
  for (const bubble of loaded) {
    if (bubble.side !== "user") continue;
    counts.set(bubble.text, (counts.get(bubble.text) ?? 0) + 1);
  }
  return pending.filter((text) => {
    const left = counts.get(text) ?? 0;
    if (left > 0) {
      counts.set(text, left - 1);
      return false;
    }
    return true;
  });
}
