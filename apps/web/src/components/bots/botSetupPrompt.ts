/** A setup request the connector page drops into the open bot chat. */
let pending: { readonly threadId: string; readonly text: string } | null = null;
const listeners = new Set<() => void>();

export function askBotToSetUpConnector(threadId: string, text: string) {
  pending = { threadId, text };
  for (const listener of listeners) listener();
}

export function takeBotSetupPrompt(threadId: string): string | null {
  if (pending === null || pending.threadId !== threadId) return null;
  const text = pending.text;
  pending = null;
  return text;
}

export function subscribeBotSetupPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
