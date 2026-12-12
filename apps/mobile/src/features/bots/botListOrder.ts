import {
  indexBotActivity,
  isBotHelperThread,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { botListActivity } from "./botLiveActivity";

export interface ListBot {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly threadId: ThreadId | null;
}

type ShellAtom = Atom.Atom<EnvironmentThreadShell | null>;

const replyTimeAtom = Atom.family((shell: ShellAtom) =>
  Atom.make((get): number => {
    const thread = get(shell);
    if (!thread || thread.archivedAt || thread.deletedAt || isBotHelperThread(thread)) return 0;
    const { latestBotReplyAt, latestVisibleMessage } = thread.source;
    if (latestBotReplyAt !== undefined) {
      return latestBotReplyAt === null ? 0 : DateTime.toEpochMillis(latestBotReplyAt);
    }
    // Older servers only send one preview. A later request can cover a reply we already saw.
    if (latestVisibleMessage === null) return 0;
    if (latestVisibleMessage.role === "assistant" && latestVisibleMessage.text.trim()) {
      return DateTime.toEpochMillis(latestVisibleMessage.updatedAt);
    }
    return Option.getOrElse(get.self<number>(), () => 0);
  }),
);

export function botListRowsAtom<T extends ListBot>(
  bots: readonly T[],
  environments: ReadonlyMap<EnvironmentId, { readonly connectionState: string }>,
  shells: {
    readonly quietThreadShellsAtom: Atom.Atom<readonly EnvironmentThreadShell[]>;
    readonly threadShellAtom: (ref: ScopedThreadRef) => ShellAtom;
  },
) {
  const indexAtom = Atom.map(shells.quietThreadShellsAtom, indexBotActivity);
  return Atom.make((get) => {
    const index = get(indexAtom);
    const rows = bots.map((bot) => {
      const { environmentId, threadId } = bot;
      const connected = environments.get(environmentId)?.connectionState === "connected";
      const primary = threadId ? get(shells.threadShellAtom({ environmentId, threadId })) : null;
      const { threads, ...activity } = botListActivity(
        index,
        bot,
        connected,
        primary?.source.latestVisibleMessage,
      );
      let repliedAt = 0;
      for (const thread of threads) {
        const shell = shells.threadShellAtom({ environmentId, threadId: thread.id });
        repliedAt = Math.max(repliedAt, get(replyTimeAtom(shell)));
      }
      return { bot, activity, connected, repliedAt, pinned: primary?.pinnedAt != null };
    });
    return rows.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.repliedAt !== b.repliedAt) return b.repliedAt - a.repliedAt;
      if (a.bot.environmentId !== b.bot.environmentId) {
        return a.bot.environmentId < b.bot.environmentId ? -1 : 1;
      }
      return a.bot.id === b.bot.id ? 0 : a.bot.id < b.bot.id ? -1 : 1;
    });
  });
}
