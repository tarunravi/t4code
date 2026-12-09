import { use, useMemo, useRef, useState } from "react";
import { RegistryContext } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import type { EnvironmentBotSummary } from "@t3tools/client-runtime/rpc";
import { indexBotActivity } from "@t3tools/client-runtime/state/models";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { botListAtom, createBot, createBotThread, useBotRoster } from "../../state/bots";
import { useQuietThreadShells } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { homeListFilterEnvironments } from "../home/home-list-filter-menu";
import { useMessageTimeFormatter } from "../threads/useMessageTimeFormatter";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { botCreateMachineStep, BotsScreen } from "./BotsScreen";
import { botRowIndicator, botRowTimestamp, botThreadPreview } from "./botPresentation";

type ScopedBot = EnvironmentBotSummary & { readonly environmentId: EnvironmentId };

export function BotsRouteScreen(props: { readonly workspace?: boolean }) {
  const gt = useGT();
  const navigation = useNavigation();
  const registry = use(RegistryContext);
  const environments = useWorkspaceEnvironments();
  const machines = homeListFilterEnvironments(environments);
  const threads = useQuietThreadShells();
  const activity = useMemo(() => indexBotActivity(threads), [threads]);
  const bots = useBotRoster(environments);
  const environmentById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [machineChoices, setMachineChoices] = useState<
    ReadonlyArray<{ readonly environmentId: string; readonly label: string }> | undefined
  >(undefined);
  const [createForm, setCreateForm] = useState<{
    readonly environmentId: EnvironmentId;
    readonly name: string;
    readonly workDirectory: string;
    readonly shape: string;
    readonly color: string;
  } | null>(null);
  const creating = useRef(false);
  const creatingBot = useRef(false);
  const createThread = useAtomCommand(createBotThread, { reportFailure: false });
  const create = useAtomCommand(createBot, { reportFailure: false });
  const formatTime = useMessageTimeFormatter();
  const rows = bots.map((bot) => {
    const primary =
      bot.threadId === null ? undefined : activity.thread(bot.environmentId, bot.threadId);
    const { working } = activity.forBot(bot.environmentId, bot.id, bot.threadId);
    const latest = primary?.source.latestVisibleMessage;
    const timestamp = botRowTimestamp(latest);
    return {
      key: JSON.stringify([bot.environmentId, bot.id]),
      name: bot.name,
      main: bot.main,
      working,
      subtitle: botThreadPreview(latest),
      time: timestamp === null ? null : formatTime(timestamp),
      indicator: botRowIndicator(primary),
      look: bot,
      bot,
    };
  });
  const byKey = new Map(rows.map((row) => [row.key, row.bot]));
  const openChat = (bot: ScopedBot, threadId?: NonNullable<ScopedBot["threadId"]>) =>
    navigation.dispatch(
      StackActions.push("BotChat", {
        environmentId: bot.environmentId,
        handle: bot.handle,
        ...(threadId === undefined ? {} : { threadId }),
      }),
    );

  const startChat = async (bot: ScopedBot) => {
    const connected = environmentById.get(bot.environmentId)?.connectionState === "connected";
    if (!connected || !readEnvironmentScope(bot.environmentId, AuthOrchestrationOperateScope)) {
      Dialog.alert(gt`Could not start a chat with ${{ name: bot.name }}`);
      return;
    }
    creating.current = true;
    setPendingKey(JSON.stringify([bot.environmentId, bot.id]));
    const result = await createThread({
      environmentId: bot.environmentId,
      input: { handle: bot.handle },
    }).finally(() => {
      creating.current = false;
      setPendingKey(null);
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        Dialog.alert(gt`Could not start a chat with ${{ name: bot.name }}`);
      }
      return;
    }
    registry.refresh(botListAtom(bot.environmentId));
    openChat(bot, result.value.threadId);
  };

  const openCreate = (environmentId: EnvironmentId) => {
    const machine = machines.find((entry) => entry.environmentId === environmentId);
    if (machine === undefined || machine.connectionState !== "connected") {
      Dialog.alert(gt`That machine is not connected`);
      return;
    }
    setCreateForm({ environmentId, name: "", workDirectory: "", shape: "pebble", color: "blue" });
  };

  const submitBot = async () => {
    if (createForm === null || creatingBot.current) return;
    const name = createForm.name.trim();
    const workDirectory = createForm.workDirectory.trim();
    if (name.length === 0) return;
    const { environmentId } = createForm;
    creatingBot.current = true;
    const result = await create({
      environmentId,
      input: {
        name,
        shape: createForm.shape,
        color: createForm.color,
        ...(workDirectory === "" ? {} : { workDirectory }),
      },
    }).finally(() => {
      creatingBot.current = false;
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = Cause.squash(result.cause);
        const detail =
          error instanceof Error && error.message.trim().length > 0 ? error.message : undefined;
        Dialog.alert(gt`Could not create the bot`, detail);
      }
      return;
    }
    const created = result.value.bot;
    setCreateForm(null);
    registry.refresh(botListAtom(environmentId));
    const thread = await createThread({
      environmentId,
      input: { handle: created.handle },
    });
    if (thread._tag === "Failure") {
      if (!isAtomCommandInterrupted(thread)) {
        Dialog.alert(gt`Could not start a chat with ${{ name: created.name }}`);
      }
      return;
    }
    navigation.dispatch(
      StackActions.push("BotChat", {
        environmentId,
        handle: created.handle,
        threadId: thread.value.threadId,
      }),
    );
  };

  const beginCreate = () => {
    const step = botCreateMachineStep(machines);
    if (step.kind === "unavailable") {
      Dialog.alert(gt`Pair a machine before creating a bot`);
      return;
    }
    if (step.kind === "name") {
      openCreate(step.environmentId);
      return;
    }
    setMachineChoices(step.choices);
  };

  const openBot = (key: string) => {
    const bot = byKey.get(key);
    if (!bot || creating.current) return;
    if (bot.threadId !== null) {
      openChat(bot, bot.threadId);
      return;
    }
    void startChat(bot);
  };

  return (
    <SettingsScreen
      actions={[
        {
          accessibilityLabel: gt`New bot`,
          icon: "plus",
          onPress: beginCreate,
        },
      ]}
      title={gt`Bots`}
      workspaceRoot={props.workspace}
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        className="flex-1"
      >
        <BotsScreen
          bots={rows}
          createForm={
            createForm === null
              ? null
              : {
                  name: createForm.name,
                  workDirectory: createForm.workDirectory,
                  shape: createForm.shape,
                  color: createForm.color,
                }
          }
          pendingKey={pendingKey}
          machineChoices={machineChoices}
          onCancelCreate={() => setCreateForm(null)}
          onCancelMachine={() => setMachineChoices(undefined)}
          onChangeCreateDirectory={(workDirectory) =>
            setCreateForm((current) => (current === null ? current : { ...current, workDirectory }))
          }
          onChangeCreateColor={(color) =>
            setCreateForm((current) => (current === null ? current : { ...current, color }))
          }
          onChangeCreateName={(name) =>
            setCreateForm((current) => (current === null ? current : { ...current, name }))
          }
          onChangeCreateShape={(shape) =>
            setCreateForm((current) => (current === null ? current : { ...current, shape }))
          }
          onChooseMachine={(environmentId) => {
            setMachineChoices(undefined);
            const machine = machines.find((entry) => entry.environmentId === environmentId);
            if (machine === undefined) return;
            openCreate(machine.environmentId);
          }}
          onOpenBot={openBot}
          onSubmitCreate={() => void submitBot()}
        />
      </ScreenScrollView>
    </SettingsScreen>
  );
}
