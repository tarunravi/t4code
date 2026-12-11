/** The two reactions on a bot message. The chat shows the emoji; the bot is told in a hidden turn. */
export const BOT_REACTIONS = [
  { emoji: "👍", name: "thumbs up" },
  { emoji: "👎", name: "thumbs down" },
] as const;

export type BotReactionEmoji = (typeof BOT_REACTIONS)[number]["emoji"];

const REACTION_MESSAGE = /^A (thumbs up|thumbs down) was sent on message (\S+)\.$/;

/** What the bot reads. The chat hides this turn and draws the emoji on the target message. */
export function botReactionMessage(emoji: BotReactionEmoji, messageId: string): string {
  const name = emoji === "👍" ? "thumbs up" : "thumbs down";
  return `A ${name} was sent on message ${messageId}.`;
}

export function botReactionFromMessage(
  text: string,
): { readonly emoji: BotReactionEmoji; readonly messageId: string } | null {
  const match = text.trim().match(REACTION_MESSAGE);
  const name = match?.[1];
  const messageId = match?.[2];
  if (name === undefined || messageId === undefined) return null;
  return { emoji: name === "thumbs up" ? "👍" : "👎", messageId };
}
