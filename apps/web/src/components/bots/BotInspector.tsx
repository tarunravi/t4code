import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  BUILTIN_BOT_CONNECTORS,
  type BotConnector,
  type BotConnectorWrite,
} from "@t3tools/bots/connectors";
import { T, useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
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
import { BotPreferredModelPicker } from "./BotPreferredModelPicker.tsx";
import { routinesForBot } from "./botInspector.logic.ts";
import { EmailConnectCards } from "./EmailConnectCards.tsx";
import {
  loadBotConnectors,
  useBotMachines,
  writeBotConnector,
  type BotCard,
} from "./botRegistry.ts";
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
    <>
      <BotConnectorSwitches
        handle={props.bot.handle}
        botName={props.bot.name}
        environmentId={props.bot.environmentId}
      />
      <BotPreferredModelPicker bot={props.bot} />
    </>
  );
}

function connectorLabel(connector: BotConnector): string {
  return BUILTIN_BOT_CONNECTORS.find((entry) => entry.id === connector.id)?.name ?? connector.name;
}

function BotConnectorSwitches(props: {
  readonly handle: string;
  readonly botName: string;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const canWrite = useEnvironmentScope(usePrimaryEnvironmentId(), AuthSettingsWriteScope);
  const [connectors, setConnectors] = useState<readonly BotConnector[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pending, setPending] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads this bot's connectors from the server
  useEffect(() => {
    let cancelled = false;
    void loadBotConnectors(props.handle, props.environmentId).then((next) => {
      if (cancelled) return;
      if (next === null) {
        setLoadFailed(true);
        return;
      }
      setLoadFailed(false);
      setConnectors(next);
    });
    return () => {
      cancelled = true;
    };
  }, [props.environmentId, props.handle]);

  const apply = async (write: BotConnectorWrite): Promise<boolean> => {
    if (!canWrite || pending) return false;
    setPending(true);
    setError(null);
    const result = await writeBotConnector(props.handle, write, props.environmentId);
    setPending(false);
    if ("error" in result) {
      setError(result.error);
      return false;
    }
    setConnectors(result.connectors);
    return true;
  };

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xs font-medium text-muted-foreground">
        <T>Connectors</T>
      </h2>
      {connectors === null && !loadFailed ? (
        <p className="text-sm text-muted-foreground">
          <T>Loading connectors</T>
        </p>
      ) : null}
      {(connectors ?? []).map((connector) => {
        if (connector.id === "email") {
          return (
            <EmailConnectCards
              key="email"
              handle={props.handle}
              botName={props.botName}
              environmentId={props.environmentId}
              canWrite={canWrite}
              padded={false}
            />
          );
        }
        const label = connectorLabel(connector);
        return (
          <div key={connector.id} className="flex items-center justify-between gap-3 py-1">
            <span className="min-w-0">
              <span className="block truncate text-sm">{label}</span>
              {connector.description === "" ? null : (
                <span className="block truncate text-xs text-muted-foreground">
                  {connector.description}
                </span>
              )}
            </span>
            <Switch
              size="sm"
              checked={connector.connected}
              disabled={!canWrite || pending}
              aria-label={gt`Connect ${{ name: label }}`}
              onCheckedChange={(connected) => void apply({ id: connector.id, connected })}
            />
          </div>
        );
      })}
      <form
        className="flex flex-col gap-2 pt-1"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = name.trim();
          if (trimmed.length === 0) return;
          void apply({ name: trimmed }).then((saved) => {
            if (saved) setName("");
          });
        }}
      >
        <Input
          size="sm"
          maxLength={40}
          aria-label={gt`Connector name`}
          placeholder={gt`Add a connector`}
          value={name}
          disabled={!canWrite || pending}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <Button type="submit" size="sm" disabled={!canWrite || pending || name.trim() === ""}>
          {gt`Add connector`}
        </Button>
      </form>
      {loadFailed ? (
        <p role="alert" className="text-sm text-destructive">
          {gt`Could not load connectors`}
        </p>
      ) : null}
      {error !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
