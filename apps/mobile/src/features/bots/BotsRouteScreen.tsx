import { use, useMemo, useRef, useState } from "react";
import { RegistryContext } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { EnvironmentBotSummary } from "@t3tools/client-runtime/rpc";
import { indexBotActivity } from "@t3tools/client-runtime/state/models";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { botListAtom, createBot, createBotThread, useBotRoster } from "../../state/bots";
import { useQuietThreadShells } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { homeListFilterEnvironments } from "../home/home-list-filter-menu";
import { useMessageTimeFormatter } from "../threads/useMessageTimeFormatter";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { botCreateMachineStep, BotsScreen } from "./BotsScreen";
import { BOT_HEADER_TRAILING_CLEARANCE } from "./botChatBubbles";
import { botRowIndicator, botRowTimestamp, botThreadPreview } from "./botPresentation";

type ScopedBot = EnvironmentBotSummary & { readonly environmentId: EnvironmentId };

export function BotsRouteScreen(props: { readonly workspace?: boolean }) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const chrome = dark ? "#2C2C2E" : "#E4E4E7";
  const foreground = themeVariables["--color-foreground"];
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

  const submitBot = async (environmentId: EnvironmentId, name: string) => {
    if (creatingBot.current) return;
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    creatingBot.current = true;
    const result = await create({
      environmentId,
      input: { name: trimmed },
    }).finally(() => {
      creatingBot.current = false;
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) Dialog.alert(gt`Could not create the bot`);
      return;
    }
    registry.refresh(botListAtom(environmentId));
  };

  const askName = (environmentId: EnvironmentId) => {
    const machine = machines.find((entry) => entry.environmentId === environmentId);
    if (machine === undefined || machine.connectionState !== "connected") {
      Dialog.alert(gt`That machine is not connected`);
      return;
    }
    Dialog.prompt({
      title: gt`Name your bot`,
      initialValue: "",
      confirmText: gt`Create`,
      onConfirm: (value) => {
        const trimmed = value.trim();
        if (trimmed.length === 0) return;
        void submitBot(environmentId, trimmed);
      },
    });
  };

  const beginCreate = () => {
    const step = botCreateMachineStep(machines);
    if (step.kind === "unavailable") {
      Dialog.alert(gt`Pair a machine before creating a bot`);
      return;
    }
    if (step.kind === "name") {
      askName(step.environmentId);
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
    <View style={{ flex: 1 }}>
      <SettingsScreen title={gt`Bots`} workspaceRoot={props.workspace}>
        <ScreenScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1">
          <BotsScreen
            bots={rows}
            pendingKey={pendingKey}
            machineChoices={machineChoices}
            onChooseMachine={(environmentId) => {
              setMachineChoices(undefined);
              const machine = machines.find((entry) => entry.environmentId === environmentId);
              if (machine === undefined) return;
              askName(machine.environmentId);
            }}
            onCancelMachine={() => setMachineChoices(undefined)}
            onOpenBot={openBot}
          />
        </ScreenScrollView>
      </SettingsScreen>
      <Pressable
        accessibilityLabel={gt`New bot`}
        accessibilityRole="button"
        hitSlop={8}
        onPress={beginCreate}
        style={{
          alignItems: "center",
          backgroundColor: chrome,
          borderRadius: 18,
          height: 36,
          justifyContent: "center",
          position: "absolute",
          right: BOT_HEADER_TRAILING_CLEARANCE,
          // The screen's top inset includes the navigation bar, so step back into it.
          top: insets.top - 40,
          width: 36,
        }}
      >
        <SymbolView name="plus" size={18} tintColor={foreground} type="monochrome" />
      </Pressable>
    </View>
  );
}
