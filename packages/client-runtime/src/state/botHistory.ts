/** A thread the history list might show. A row is this child, not a made-up transcript. */
export interface BotHistoryCandidate {
  readonly id: string;
  readonly environmentId: string;
  readonly title: string;
  readonly description: string;
  readonly at: string;
  readonly running: boolean;
  readonly deleted: boolean;
  readonly parentThreadId: string | null;
  readonly relationship: "fork" | "subagent" | null;
  readonly delegatedFrom: {
    readonly environmentId: string;
    readonly threadId: string;
  } | null;
}

export interface BotHistoryRow {
  readonly id: string;
  readonly environmentId: string;
  readonly title: string;
  readonly description: string;
  readonly at: string;
  readonly running: boolean;
}

const HISTORY_LINE = 160;

/** One line, with markdown markers taken out, clipped so a row stays one line. */
export function historyLine(text: string): string {
  const line = text
    .replace(/[`*_#>~[\]]+/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return line.length > HISTORY_LINE ? `${line.slice(0, HISTORY_LINE - 1)}…` : line;
}

function isChildOf(
  thread: BotHistoryCandidate,
  bot: { readonly environmentId: string; readonly threadId: string },
): boolean {
  if (thread.deleted || thread.id === bot.threadId) return false;
  const local =
    thread.environmentId === bot.environmentId &&
    thread.parentThreadId === bot.threadId &&
    thread.relationship === "subagent";
  const remote =
    thread.delegatedFrom?.environmentId === bot.environmentId &&
    thread.delegatedFrom.threadId === bot.threadId;
  return local || remote;
}

/**
 * Child threads of the bot's thread, running and finished. The row id is the
 * child thread id. Newest first.
 */
export function historyRowsForBot(
  threads: readonly BotHistoryCandidate[],
  bot: { readonly environmentId: string; readonly threadId: string | null },
): readonly BotHistoryRow[] {
  if (bot.threadId === null) return [];
  const parent = { environmentId: bot.environmentId, threadId: bot.threadId };
  return threads
    .filter((thread) => isChildOf(thread, parent))
    .map((thread) => ({
      id: thread.id,
      environmentId: thread.environmentId,
      title: thread.title.trim(),
      description: historyLine(thread.description),
      at: thread.at,
      running: thread.running,
    }))
    .slice()
    .sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
}

export interface HistoryGroup {
  readonly key: string;
  readonly day: "today" | "yesterday" | "date";
  readonly rows: readonly BotHistoryRow[];
}

function localDayNumber(ms: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(ms);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  return read("year") * 10000 + read("month") * 100 + read("day");
}

/** Groups rows into Today, Yesterday, and one group per older day. Newest days first. */
export function groupHistoryRows(
  rows: readonly BotHistoryRow[],
  nowMs: number,
): readonly HistoryGroup[] {
  const today = localDayNumber(nowMs);
  const yesterday = localDayNumber(nowMs - 24 * 60 * 60 * 1000);
  const groups: Array<{ key: string; day: HistoryGroup["day"]; rows: BotHistoryRow[] }> = [];
  for (const row of rows) {
    const at = Date.parse(row.at);
    const dayNumber = Number.isNaN(at) ? today : localDayNumber(at);
    const day = dayNumber === today ? "today" : dayNumber === yesterday ? "yesterday" : "date";
    const key = day === "date" ? String(dayNumber) : day;
    const current = groups.find((group) => group.key === key);
    if (current === undefined) groups.push({ key, day, rows: [row] });
    else current.rows.push(row);
  }
  return groups;
}
