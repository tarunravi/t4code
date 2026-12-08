import { useSyncExternalStore } from "react";

/** Ephemeral chrome for a bot chat. Not saved. A new thread starts closed. */
interface BotChrome {
  readonly inspector: boolean;
  readonly computer: boolean;
  readonly side: {
    readonly first: { readonly name: string; readonly shape: string; readonly color: string };
    readonly second: { readonly name: string; readonly shape: string; readonly color: string };
  } | null;
}

let chrome: BotChrome = { inspector: false, computer: false, side: null };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function update(next: BotChrome) {
  chrome = next;
  emit();
}

export function toggleBotInspector() {
  update({ ...chrome, inspector: !chrome.inspector });
}

export function closeBotInspector() {
  update({ ...chrome, inspector: false });
}

export function openBotComputer() {
  update({ ...chrome, computer: true });
}

export function closeBotComputer() {
  update({ ...chrome, computer: false });
}

function sameSide(left: BotChrome["side"], right: BotChrome["side"]) {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return (
    left.first.name === right.first.name &&
    left.first.color === right.first.color &&
    left.second.name === right.second.name &&
    left.second.color === right.second.color
  );
}

export function setBotSidePair(side: BotChrome["side"]) {
  if (sameSide(chrome.side, side)) return;
  update({ ...chrome, side });
}

export function useBotChrome(): BotChrome {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => chrome,
    () => chrome,
  );
}
