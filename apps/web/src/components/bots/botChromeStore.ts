import { useSyncExternalStore } from "react";

/** Ephemeral chrome for a bot chat. Not saved. A new thread starts closed. */
interface BotChrome {
  readonly inspector: boolean;
  readonly computer: boolean;
  /** The chat the panel was opened on. Another chat does not inherit it. */
  readonly owner: string | null;
  readonly side: {
    readonly first: { readonly name: string; readonly shape: string; readonly color: string };
    readonly second: { readonly name: string; readonly shape: string; readonly color: string };
  } | null;
}

let chrome: BotChrome = { inspector: false, computer: false, owner: null, side: null };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function update(next: BotChrome) {
  chrome = next;
  emit();
}

export function toggleBotInspector(owner: string) {
  const openHere = chrome.inspector && chrome.owner === owner;
  update({ ...chrome, inspector: !openHere, owner });
}

export function closeBotInspector() {
  if (!chrome.inspector) return;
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

const closedChrome: BotChrome = { inspector: false, computer: false, owner: null, side: null };

export function useBotChrome(owner?: string | null): BotChrome {
  const snapshot = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => chrome,
    () => chrome,
  );
  if (owner === undefined) return snapshot;
  if (owner === null || snapshot.owner !== owner) {
    return snapshot.side === null ? closedChrome : { ...closedChrome, side: snapshot.side };
  }
  return snapshot;
}
