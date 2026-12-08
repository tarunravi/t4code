import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { Switch } from "~/components/ui/switch";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { BotAvatarEditor } from "./BotAvatarEditor.tsx";
import { routinesForBot } from "./botInspector.logic.ts";
import { BotConnectorsPanel } from "./BotConnectorsPanel.tsx";
import { useBotMachines, type BotCard } from "./botRegistry.ts";
import { setVoiceMode } from "./botViewStore.ts";
import { computerAwake } from "./computer/botComputerClient.ts";

type InspectorTab = "activity" | "library" | "computer" | "connectors";

const TABS = [
  ["activity", "Activity"],
  ["library", "Library"],
  ["computer", "Computer"],
  ["connectors", "Connectors"],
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
              ) : (
                <T>Connectors</T>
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
        {tab === "activity" ? <ActivityTab bot={bot} onClose={props.onClose} /> : null}
        {tab === "library" ? <LibraryTab /> : null}
        {tab === "computer" ? (
          <ComputerTab bot={bot} onOpenComputer={props.onOpenComputer} />
        ) : null}
        {tab === "connectors" ? <ConnectorsTab bot={bot} /> : null}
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

function ActivityTab(props: { readonly bot: BotCard; readonly onClose: () => void }) {
  const { bot } = props;
  return (
    <>
      <BotRoutines threadId={bot.threadId} />
      <section className="flex min-w-0 flex-col gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">
          <T>Voice chat</T>
        </h2>
        <button
          type="button"
          className="flex w-full min-w-0 items-center justify-between gap-3 rounded-xl px-2 py-2 text-left text-sm hover:bg-accent"
          onClick={() => {
            setVoiceMode(true);
            props.onClose();
          }}
        >
          <T>Voice</T>
          <span className="min-w-0 truncate text-muted-foreground">
            {bot.voice ?? <T>Default</T>}
          </span>
        </button>
      </section>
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
