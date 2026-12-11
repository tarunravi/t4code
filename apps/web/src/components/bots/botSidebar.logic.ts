import { botReactionFromMessage } from "@t3tools/client-runtime/state/bot-chat";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import * as DateTime from "effect/DateTime";

import type { BotCard } from "./botRegistry.ts";

export { botIsWorking } from "@t3tools/client-runtime/state/shell";

type BotThread = Pick<EnvironmentThreadShell, "archivedAt" | "deletedAt" | "runtime" | "source">;

const botThreads = <T extends BotThread>(threads: readonly T[], botId: string) =>
  threads.filter(
    (thread) =>
      thread.source.managedByBotId === botId &&
      thread.archivedAt === null &&
      thread.deletedAt === null,
  );

/** The main bot first; the rest keep their order. */
export const mainFirst = (bots: readonly BotCard[]): BotCard[] =>
  bots.toSorted((a, b) => Number(b.main) - Number(a.main));

/** localStorage key for sidebar pins. Values are {@link botPinKey}. */
export const PINNED_BOTS_KEY = "t3code:sidebar:pinned-bots";

export const botPinKey = (bot: { readonly environmentId: string; readonly id: string }): string =>
  JSON.stringify([bot.environmentId, bot.id]);

export function pinBot(pinned: readonly string[], key: string): string[] {
  return pinned.includes(key) ? [...pinned] : [...pinned, key];
}

export function unpinBot(pinned: readonly string[], key: string): string[] {
  return pinned.filter((item) => item !== key);
}

/**
 * When the bot last responded, in epoch milliseconds, or 0 when it never has.
 * The newest assistant line counts. A newer user line does not: the last finished run does.
 */
export function botRespondedAt(threads: readonly BotThread[], botId: string): number {
  let latest = 0;
  for (const thread of botThreads(threads, botId)) {
    const message = thread.source.latestVisibleMessage;
    const assistantAt =
      message !== null && message.role === "assistant"
        ? DateTime.toEpochMillis(message.updatedAt)
        : 0;
    const completed = thread.source.latestRunCompletedAt;
    const completedAt = completed == null ? 0 : DateTime.toEpochMillis(completed);
    const at = message?.role === "assistant" ? Math.max(assistantAt, completedAt) : completedAt;
    if (at > latest) latest = at;
  }
  return latest;
}

/** Pinned bots stay above the rest. Each group is newest response first. */
export function orderSidebarBots<T extends { readonly id: string; readonly environmentId: string }>(
  bots: readonly T[],
  options: {
    readonly pinned: ReadonlySet<string>;
    readonly respondedAt: (bot: T) => number;
  },
): T[] {
  return bots.toSorted((left, right) => {
    const leftPinned = options.pinned.has(botPinKey(left));
    const rightPinned = options.pinned.has(botPinKey(right));
    if (leftPinned !== rightPinned) return leftPinned ? -1 : 1;
    const byTime = options.respondedAt(right) - options.respondedAt(left);
    if (byTime !== 0) return byTime;
    if (left.environmentId !== right.environmentId) {
      return left.environmentId < right.environmentId ? -1 : 1;
    }
    if (left.id !== right.id) return left.id < right.id ? -1 : 1;
    return 0;
  });
}

/** The newest visible message across the bot's threads, on one line; null before the first. */
export function botPreview(threads: readonly BotThread[], botId: string): string | null {
  let latest: { readonly text: string; readonly at: number } | null = null;
  for (const thread of botThreads(threads, botId)) {
    const message = thread.source.latestVisibleMessage;
    if (message === null) continue;
    const at = DateTime.toEpochMillis(message.updatedAt);
    if (latest === null || at > latest.at) latest = { text: message.text, at };
  }
  if (latest === null) return null;
  const reaction = botReactionFromMessage(latest.text);
  if (reaction !== null) return reaction.emoji;
  // Markdown markers read as noise in a one-line preview.
  const line = latest.text
    .replace(/[`*_#>~[\]]+/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return line.length === 0 ? null : line;
}
