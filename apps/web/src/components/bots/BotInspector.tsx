import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ThreadId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import { workStepsFromItems } from "@t3tools/client-runtime/state/bot-chat";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Switch } from "~/components/ui/switch";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useQuietThreadProjection, useQuietThreadShells } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { BotAvatarEditor } from "./BotAvatarEditor.tsx";
import {
  groupHistoryRows,
  historyRowsForBot,
  historyRowsFromThreadItems,
  routinesForBot,
  type BotHistoryCandidate,
  type HistoryThreadItem,
} from "./botInspector.logic.ts";
import { BotConnectorsPanel } from "./BotConnectorsPanel.tsx";
import { useBotMachines, type BotCard } from "./botRegistry.ts";
import { computerAwake } from "./computer/botComputerClient.ts";

type InspectorTab = "activity" | "library" | "computer" | "connectors" | "history";

const TABS = [
  ["activity", "Activity"],
  ["library", "Library"],
  ["computer", "Computer"],
  ["connectors", "Connectors"],
  ["history", "History"],
] as const satisfies ReadonlyArray<readonly [InspectorTab, string]>;

/** The one right-hand panel: Activity, Library, Computer, and Connectors. */
export function BotInspector(props: {
  readonly bot: BotCard;
  readonly onClose: () => void;
  readonly onOpenComputer: () => void;
}) {
  const gt = useGT();
  const [tab, setTab] = useState<InspectorTab>("activity");
  const { bot } = props;
  return (
    <aside
      aria-label={gt`${{ name: bot.name }}`}
      data-bot-inspector
      className="flex h-full min-h-0 w-[325px] max-w-full shrink-0 flex-col overflow-x-hidden overflow-y-auto border-l border-border bg-background text-foreground"
    >
      <div className="flex items-center justify-end px-3 py-3">
        <button
          type="button"
          aria-label={gt`Close`}
          className="flex size-8 items-center justify-center rounded-full hover:bg-accent"
          onClick={props.onClose}
        >
          <XIcon aria-hidden className="size-4" />
        </button>
      </div>
      <div className="flex w-full min-w-0 flex-col items-center gap-3 px-4 pb-4">
        <BotAvatarEditor bot={bot} />
        <span className="text-lg font-medium">{bot.name}</span>
        <BotHomeLine bot={bot} />
        <div
          role="tablist"
          aria-label={gt`${{ name: bot.name }}`}
          className="flex w-full min-w-0 flex-wrap justify-center gap-1 text-sm"
        >
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`bot-inspector-${id}`}
              aria-controls={`bot-inspector-${id}-panel`}
              aria-selected={tab === id}
              className={cn(
                "rounded-full px-3 py-1",
                tab === id ? "bg-muted font-medium" : "text-muted-foreground hover:bg-accent",
              )}
              onClick={() => setTab(id)}
            >
              {label === "Activity" ? (
                <T>Activity</T>
              ) : label === "Library" ? (
                <T>Library</T>
              ) : label === "Computer" ? (
                <T>Computer</T>
              ) : label === "Connectors" ? (
                <T>Connectors</T>
              ) : (
                <T>History</T>
              )}
            </button>
          ))}
        </div>
      </div>
      <div
        role="tabpanel"
        id={`bot-inspector-${tab}-panel`}
        aria-labelledby={`bot-inspector-${tab}`}
        className="flex min-w-0 flex-col gap-4 px-4 pb-6"
      >
        {tab === "activity" ? <ActivityTab bot={bot} /> : null}
        {tab === "library" ? <LibraryTab /> : null}
        {tab === "computer" ? (
          <ComputerTab bot={bot} onOpenComputer={props.onOpenComputer} />
        ) : null}
        {tab === "connectors" ? <ConnectorsTab bot={bot} /> : null}
        {tab === "history" ? <HistoryTab bot={bot} /> : null}
      </div>
    </aside>
  );
}

function BotHomeLine(props: { readonly bot: BotCard }) {
  const gt = useGT();
  const { connected } = useBotMachines();
  const machine = connected.find(
    (choice) => choice.environmentId === props.bot.environmentId,
  )?.label;
  if (machine === undefined || machine === "") return null;
  return (
    <p className="text-xs text-muted-foreground" data-bot-home>
      {gt`Runs on ${{ machine }}`}
    </p>
  );
}

function ActivityTab(props: { readonly bot: BotCard }) {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const parent =
    props.bot.threadId === null
      ? null
      : scopeThreadRef(props.bot.environmentId, ThreadId.make(props.bot.threadId));
  const projection = useQuietThreadProjection(parent);
  const steps = workStepsFromItems(
    (projection?.projection.turnItems ?? []) as Parameters<typeof workStepsFromItems>[0],
  );
  return (
    <>
      <BotRoutines threadId={props.bot.threadId} />
      {steps.length === 0 ? (
        <p className="text-center text-sm text-muted-foreground" data-bot-activity-empty>
          <T>No work yet</T>
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0" data-bot-activity>
          {steps.map((step) => (
            <li
              key={step.id}
              className="flex items-center gap-2 px-2 py-1.5"
              data-bot-activity-step
            >
              {step.state === "running" ? (
                <LoaderCircleIcon aria-hidden className="size-3.5 shrink-0 animate-spin" />
              ) : step.state === "failed" ? (
                <XIcon aria-hidden className="size-3.5 shrink-0 text-destructive" />
              ) : (
                <CheckIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              )}
              <span className="min-w-0 flex-1 truncate text-sm">{step.action}</span>
              <time
                dateTime={step.at}
                className="shrink-0 text-xs text-muted-foreground tabular-nums"
              >
                {formatDayAwareTimestamp(step.at, timestampFormat)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function LibraryTab() {
  const gt = useGT();
  return (
    <>
      <input
        aria-label={gt`Search`}
        placeholder={gt`Search`}
        className="rounded-lg border border-border px-3 py-2 text-sm"
      />
      <p className="text-center text-sm text-muted-foreground">
        <T>Pages, files, and apps this Bot makes show up here</T>
      </p>
    </>
  );
}

function ComputerTab(props: { readonly bot: BotCard; readonly onOpenComputer: () => void }) {
  const awake = computerAwake(props.bot.computer);
  return (
    <button
      type="button"
      className="flex items-center gap-3 rounded-xl p-2 text-left hover:bg-accent"
      onClick={props.onOpenComputer}
    >
      <span aria-hidden className="flex h-12 w-16 items-center justify-center rounded-md bg-muted">
        <span className={cn("text-lg", awake ? "text-foreground" : "text-muted-foreground")}>
          {awake ? "◐" : "z"}
        </span>
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-medium">
          <T>Bot's computer</T>
        </span>
        <span className="text-xs text-muted-foreground" data-bot-computer-card>
          {awake ? <T>Awake</T> : <T>Asleep</T>}
        </span>
      </span>
    </button>
  );
}

function BotRoutines(props: { readonly threadId: string | null }) {
  const environmentId = usePrimaryEnvironmentId();
  if (environmentId === null || props.threadId === null) return null;
  return <BotRoutineList environmentId={environmentId} threadId={props.threadId} />;
}

function BotRoutineList(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} }),
    m,
  );
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "bot routine toggle",
  });
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const routines = routinesForBot(tasksQuery.data?.tasks ?? [], props.threadId);
  if (tasksQuery.error !== null || routines.length === 0) return null;

  const toggle = async (task: ScheduledTask, enabled: boolean) => {
    if (
      busyTaskId !== null ||
      !readEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusyTaskId(task.id);
    setError(null);
    const result = await setTaskEnabled({
      environmentId: props.environmentId,
      input: { id: task.id, enabled },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(gt`Could not update routine`);
    }
  };

  return (
    <section className="flex flex-col gap-2" data-bot-routines>
      <h2 className="text-xs font-medium text-muted-foreground">
        <T>Routines</T>
      </h2>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {routines.map((task) => (
          <li key={task.id} className="flex items-center gap-2 rounded-xl px-2 py-1.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{task.title}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {scheduleLabel(
                  task.schedule,
                  timestampFormat,
                  tasksQuery.data?.timeZone,
                  task.nextRunAt,
                  m,
                )}
              </span>
            </span>
            <Switch
              size="sm"
              checked={task.enabled}
              disabled={!canOperate || busyTaskId !== null}
              aria-label={gt`${{ title: task.title }} routine`}
              onCheckedChange={(enabled) => void toggle(task, enabled)}
            />
          </li>
        ))}
      </ul>
      {error !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function childPrompts(
  projection: ReturnType<typeof useQuietThreadProjection>,
): ReadonlyMap<string, string> {
  const prompts = new Map<string, string>();
  for (const item of projection?.projection.turnItems ?? []) {
    if (item.type !== "subagent") continue;
    const text = item.prompt.trim() || item.result?.trim() || "";
    if (text.length === 0) continue;
    if (item.childThreadId !== null) prompts.set(item.childThreadId, text);
    if (item.remoteChild !== undefined) prompts.set(item.remoteChild.threadId, text);
  }
  return prompts;
}

function historyCandidate(
  thread: EnvironmentThreadShell,
  prompts: ReadonlyMap<string, string>,
): BotHistoryCandidate {
  return {
    id: thread.id,
    environmentId: thread.environmentId,
    title: thread.title,
    description: thread.source.latestVisibleMessage?.text ?? prompts.get(thread.id) ?? "",
    at: thread.updatedAt,
    running: threadRuntimeIsActive(thread.runtime) || thread.remoteWorking === true,
    deleted: thread.deletedAt !== null,
    parentThreadId: thread.lineage.parentThreadId,
    relationship: thread.lineage.relationshipToParent,
    delegatedFrom:
      thread.delegatedFrom == null
        ? null
        : {
            environmentId: thread.delegatedFrom.environmentId,
            threadId: thread.delegatedFrom.threadId,
          },
  };
}

function historyThreadItem(item: {
  readonly id: string;
  readonly type: string;
  readonly status: string;
  readonly text?: string;
  readonly updatedAt?: DateTime.Utc;
}): HistoryThreadItem {
  return {
    id: item.id,
    type: item.type,
    status: item.status,
    text: item.type === "user_message" ? item.text : undefined,
    at:
      item.type === "user_message" && item.updatedAt !== undefined
        ? DateTime.formatIso(item.updatedAt)
        : null,
  };
}

/** Child threads of this bot, as a Grok-style activity list. A row opens that thread. */
function HistoryTab(props: { readonly bot: BotCard }) {
  const gt = useGT();
  const navigate = useNavigate();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const threads = useQuietThreadShells(false, true);
  const parent =
    props.bot.threadId === null
      ? null
      : scopeThreadRef(props.bot.environmentId, ThreadId.make(props.bot.threadId));
  const projection = useQuietThreadProjection(parent);
  const prompts = childPrompts(projection);
  const ownWork = historyRowsFromThreadItems(
    (projection?.projection.turnItems ?? []).map((item) => historyThreadItem(item)),
    props.bot.environmentId,
    props.bot.threadId ?? "",
  );
  // The day groups are fixed for this open inspector. A later midnight can wait for the next open.
  const [openedAtMs] = useState(() => Date.now());
  const groups = groupHistoryRows(
    [
      ...ownWork,
      ...historyRowsForBot(
        threads.map((thread) => historyCandidate(thread, prompts)),
        props.bot,
      ),
    ].sort((left, right) => Date.parse(right.at) - Date.parse(left.at)),
    openedAtMs,
  );
  if (groups.length === 0) {
    return (
      <p className="text-center text-sm text-muted-foreground" data-bot-history-empty>
        <T>No work yet</T>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4" data-bot-history>
      {groups.map((group) => (
        <section key={group.key} className="flex flex-col gap-1">
          <h2 className="text-xs font-medium text-muted-foreground">
            {group.day === "today" ? (
              <T>Today</T>
            ) : group.day === "yesterday" ? (
              <T>Yesterday</T>
            ) : (
              formatDayAwareTimestamp(group.rows[0]?.at ?? "", timestampFormat)
            )}
          </h2>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {group.rows.map((row) => {
              const title = row.title || gt`Subagent`;
              const description = row.description || (row.running ? gt`Working` : gt`Finished`);
              return (
                <li key={`${row.environmentId}:${row.id}`}>
                  <button
                    type="button"
                    data-bot-history-row={row.id}
                    data-history-state={row.running ? "running" : "done"}
                    className="flex w-full min-w-0 items-start gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-accent"
                    onClick={() => {
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: {
                          environmentId: EnvironmentId.make(row.environmentId),
                          threadId: ThreadId.make(row.openThreadId ?? row.id),
                        },
                      });
                    }}
                  >
                    {row.running ? (
                      <LoaderCircleIcon
                        aria-hidden
                        className="mt-0.5 size-3.5 shrink-0 animate-spin"
                      />
                    ) : (
                      <CheckIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {description}
                      </span>
                    </span>
                    <time
                      dateTime={row.at}
                      className="shrink-0 text-xs text-muted-foreground tabular-nums"
                    >
                      {formatDayAwareTimestamp(row.at, timestampFormat)}
                    </time>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ConnectorsTab(props: { readonly bot: BotCard }) {
  return (
    <BotConnectorsPanel
      handle={props.bot.handle}
      botName={props.bot.name}
      threadId={props.bot.threadId}
      environmentId={props.bot.environmentId}
    />
  );
}
