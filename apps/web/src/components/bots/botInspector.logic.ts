export {
  groupHistoryRows,
  historyLine,
  historyActivityRows,
  historyRowsForBot,
  historyRowsFromRunningRoutines,
  historyRowsFromSubagentItems,
  historyRowsFromThreadItems,
  historyTaskTitle,
  type BotHistoryCandidate,
  type BotHistoryRow,
  type HistoryGroup,
  type HistoryRoutine,
  type HistorySubagentItem,
  type HistoryThreadItem,
} from "@t3tools/client-runtime/state/bot-history";

/** Scheduled tasks already bound to this bot's thread. Other threads stay out. */
export function routinesForBot<T extends { readonly threadId: string | null }>(
  tasks: readonly T[],
  threadId: string | null,
): readonly T[] {
  if (threadId === null) return [];
  return tasks.filter((task) => task.threadId === threadId);
}

export type RoutineLiveState =
  | "paused"
  | "running"
  | "failed"
  | "succeeded"
  | "listening"
  | "scheduled";

/** Paused when the routine is off; otherwise the live run, webhook, or schedule state. */
export function routineLiveState(task: {
  readonly enabled: boolean;
  readonly lastRunStatus: "never" | "running" | "succeeded" | "failed";
  readonly schedule: { readonly type: string };
}): RoutineLiveState {
  if (!task.enabled) return "paused";
  if (task.lastRunStatus === "running") return "running";
  if (task.lastRunStatus === "failed") return "failed";
  if (task.schedule.type === "webhook") return "listening";
  if (task.lastRunStatus === "succeeded") return "succeeded";
  return "scheduled";
}
