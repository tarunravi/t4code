import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ThreadId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { Link, useNavigate } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, ClockIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { useQuietThreadProjection, useQuietThreadShells } from "~/state/entities";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Switch } from "~/components/ui/switch";

import { BotAvatarEditor } from "./BotAvatarEditor.tsx";
import {
  groupHistoryRows,
  historyActivityRows,
  historyRowsForBot,
  historyRowsFromRunningRoutines,
  historyRowsFromSubagentItems,
  routineLiveState,
  routinesForBot,
  type BotHistoryCandidate,
  type HistorySubagentItem,
  type RoutineLiveState,
} from "./botInspector.logic.ts";
import { BotConnectorsPanel } from "./BotConnectorsPanel.tsx";
import { BotPreferredModelPicker } from "./BotPreferredModelPicker.tsx";
import { useBotMachines, type BotCard } from "./botRegistry.ts";
import {
  computerAwake,
  computerViewerSrc,
  mintComputerViewer,
} from "./computer/botComputerClient.ts";

type InspectorTab = "computer" | "connectors" | "history" | "settings";

const TABS = [
  ["computer", "General"],
  ["connectors", "Connectors"],
  ["history", "History"],
  ["settings", "Settings"],
] as const satisfies ReadonlyArray<readonly [InspectorTab, string]>;

/** The one right-hand panel: General, Connectors, History, and this bot's model. */
export function BotInspector(props: {
  readonly bot: BotCard;
  readonly onClose: () => void;
  readonly onOpenComputer: () => void;
}) {
  const gt = useGT();
  const [tab, setTab] = useState<InspectorTab>("computer");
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
              {label === "General" ? (
                <T>General</T>
              ) : label === "Connectors" ? (
                <T>Connectors</T>
              ) : label === "History" ? (
                <T>History</T>
              ) : (
                <T>Settings</T>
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
        {tab === "computer" ? <GeneralTab bot={bot} onOpenComputer={props.onOpenComputer} /> : null}
        {tab === "connectors" ? <ConnectorsTab bot={bot} /> : null}
        {tab === "history" ? <HistoryTab bot={bot} /> : null}
        {tab === "settings" ? <SettingsTab bot={bot} /> : null}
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

function SettingsTab(props: { readonly bot: BotCard }) {
  return (
    <div className="flex flex-col gap-3">
      <BotPreferredModelPicker bot={props.bot} />
      <p className="text-xs text-muted-foreground">
        <T>Fallback and subagent models apply to every bot.</T>
      </p>
      <Link to="/settings/bots" search={{}} className="text-xs underline">
        <T>Bot defaults</T>
      </Link>
    </div>
  );
}

function RoutineStatus(props: { readonly state: RoutineLiveState }) {
  switch (props.state) {
    case "paused":
      return <T>Paused</T>;
    case "running":
      return <T context="scheduled task run status">Running</T>;
    case "failed":
      return <T>Failed</T>;
    case "succeeded":
      return <T>Succeeded</T>;
    case "listening":
      return <T>Listening</T>;
    case "scheduled":
      return <T>Scheduled</T>;
  }
}

function BotRoutines(props: { readonly bot: BotCard }) {
  const gt = useGT();
  const tasksQuery = useEnvironmentQuery(
    props.bot.threadId === null
      ? null
      : serverEnvironment.scheduledTasksLive({
          environmentId: props.bot.environmentId,
          input: {},
        }),
    useMessages(),
  );
  const canOperate = useAtomValue(
    serverEnvironment.setScheduledTaskEnabled.permissionAtom(props.bot.environmentId),
  );
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "bot routine toggle",
  });
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const routines = routinesForBot(tasksQuery.data?.tasks ?? [], props.bot.threadId);

  const toggle = async (task: ScheduledTask, enabled: boolean) => {
    if (
      busyTaskId !== null ||
      !readEnvironmentScope(props.bot.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusyTaskId(task.id);
    setError(null);
    const result = await setTaskEnabled({
      environmentId: props.bot.environmentId,
      input: { id: task.id, enabled },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(String(squashAtomCommandFailure(result)));
    }
  };

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm text-muted-foreground">
        <T>Routines</T>
      </h2>
      <div className="rounded-xl border border-border/60 bg-card">
        {tasksQuery.error !== null ? (
          <p role="alert" className="px-3 py-3 text-xs text-destructive">
            {tasksQuery.error}
          </p>
        ) : routines.length === 0 ? (
          <p className="px-3 py-3 text-sm text-muted-foreground">
            <T>No routines</T>
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col p-1">
            {routines.map((task) => (
              <li key={task.id} className="flex items-center gap-3 rounded-lg px-2 py-2">
                <ClockIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{task.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    <RoutineStatus state={routineLiveState(task)} />
                  </span>
                </span>
                <Switch
                  size="sm"
                  checked={task.enabled}
                  disabled={!canOperate || busyTaskId !== null}
                  aria-label={
                    task.enabled
                      ? gt`Pause ${{ title: task.title }}`
                      : gt`Resume ${{ title: task.title }}`
                  }
                  onCheckedChange={(enabled) => void toggle(task, enabled)}
                />
              </li>
            ))}
          </ul>
        )}
        {error === null ? null : (
          <p role="alert" className="px-3 pb-3 text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

/** Watch-only picture of a computer that is already awake. Does not create a Space. */
function ComputerThumbnail(props: { readonly bot: BotCard; readonly awake: boolean }) {
  const httpBaseUrl = useEnvironmentHttpBaseUrl(props.bot.environmentId);
  const [src, setSrc] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mints a watch viewer for the bot's existing computer while the card is shown
  useEffect(() => {
    if (!props.awake || httpBaseUrl === null) return;
    let cancelled = false;
    void mintComputerViewer(props.bot.environmentId, props.bot.handle, "watch").then((ticket) => {
      if (cancelled || !ticket.ok) return;
      const viewer = computerViewerSrc(ticket.value, httpBaseUrl);
      if (viewer !== null) setSrc(viewer);
    });
    return () => {
      cancelled = true;
    };
  }, [httpBaseUrl, props.awake, props.bot.environmentId, props.bot.handle]);

  if (props.awake && src !== null) {
    return (
      <iframe
        title=""
        src={src}
        tabIndex={-1}
        aria-hidden
        data-bot-computer-thumb
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-pointer-lock"
        className="pointer-events-none absolute top-0 left-0 h-[360px] w-[480px] origin-top-left scale-[0.133] border-0"
      />
    );
  }
  if (props.awake) {
    return <span aria-hidden className="size-full bg-muted" />;
  }
  return (
    <span aria-hidden className="text-lg text-muted-foreground">
      z
    </span>
  );
}

function GeneralTab(props: { readonly bot: BotCard; readonly onOpenComputer: () => void }) {
  const gt = useGT();
  const awake = computerAwake(props.bot.computer);
  const label = awake ? gt`Bot's computer, awake` : gt`Bot's computer, asleep`;
  return (
    <div className="flex flex-col gap-4">
      <BotRoutines bot={props.bot} />
      <section className="flex flex-col gap-2">
        <h2 className="text-sm text-muted-foreground">
          <T>Computer</T>
        </h2>
        <div className="relative flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card px-3 py-2.5">
          <button
            type="button"
            className="absolute inset-0 rounded-xl hover:bg-accent"
            aria-label={label}
            onClick={props.onOpenComputer}
          />
          <span className="pointer-events-none relative flex min-w-0 flex-col">
            <span className="text-sm font-medium">
              <T>Bot's computer</T>
            </span>
            <span className="text-xs text-muted-foreground" data-bot-computer-card>
              {awake ? <T>Awake</T> : <T>Asleep</T>}
            </span>
          </span>
          <span
            aria-hidden
            className="pointer-events-none relative flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted"
          >
            <ComputerThumbnail bot={props.bot} awake={awake} />
          </span>
        </div>
      </section>
    </div>
  );
}

function historyCandidate(thread: EnvironmentThreadShell): BotHistoryCandidate {
  return {
    id: thread.id,
    environmentId: thread.environmentId,
    title: thread.title,
    description: "",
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

function historySubagentItem(item: {
  readonly id: string;
  readonly type: string;
  readonly status: string;
  readonly prompt?: string | undefined;
  readonly updatedAt?: DateTime.Utc | undefined;
  readonly childThreadId?: string | null | undefined;
  readonly remoteChild?: { readonly threadId: string } | undefined;
}): HistorySubagentItem {
  return {
    id: item.id,
    type: item.type,
    status: item.status,
    ...(item.type === "subagent" && item.prompt !== undefined ? { prompt: item.prompt } : {}),
    at: item.updatedAt !== undefined ? DateTime.formatIso(item.updatedAt) : null,
    childThreadId:
      item.type === "subagent" ? (item.childThreadId ?? item.remoteChild?.threadId ?? null) : null,
  };
}

/** Subagent tasks and a routine that is running. A row opens that work. */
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
  const tasksQuery = useEnvironmentQuery(
    props.bot.threadId === null
      ? null
      : serverEnvironment.scheduledTasksLive({
          environmentId: props.bot.environmentId,
          input: {},
        }),
    useMessages(),
  );
  const children = historyRowsForBot(
    threads.map((thread) => historyCandidate(thread)),
    props.bot,
  );
  const taskRows = historyRowsFromSubagentItems(
    (projection?.projection.turnItems ?? []).map((item) => historySubagentItem(item)),
    props.bot.environmentId,
    props.bot.threadId ?? "",
    new Set(children.map((row) => row.id)),
  );
  const routineRows = historyRowsFromRunningRoutines(
    routinesForBot(tasksQuery.data?.tasks ?? [], props.bot.threadId).map((task) => ({
      id: task.id,
      title: task.title,
      enabled: task.enabled,
      lastRunStatus: task.lastRunStatus,
      lastRunAt: task.lastRunAt,
      updatedAt: task.updatedAt,
    })),
    props.bot.environmentId,
    props.bot.threadId ?? "",
  );
  // The day groups are fixed for this open inspector. A later midnight can wait for the next open.
  const [openedAtMs] = useState(() => Date.now());
  const groups = groupHistoryRows(
    historyActivityRows([...children, ...taskRows], routineRows),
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
