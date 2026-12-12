import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentBotSummary } from "@t3tools/client-runtime/rpc";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { useSearchToolbarInset } from "../../components/ui/useBarInset";
import { modelOptionForSelection, type ModelOption } from "../../lib/modelOptions";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { archiveBot, botListAtom, updateBotModel } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { environmentConnectedAtom } from "../../state/use-remote-environment-registry";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { BotConnectorsSection } from "./BotConnectorsSection";
import { BotMascot } from "./BotMascot";
import { botModelSettings, type BotModel, type BotModelTarget } from "./botModelSettings";

export type BotSettingsParams = {
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly chooseModel?: BotModelTarget;
};

export function BotSettingsRouteScreen({ route }: StaticScreenProps<BotSettingsParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, handle, chooseModel } = route.params;
  const roster = useEnvironmentQuery(botListAtom(environmentId));
  const bot = roster.data?.bots.find((entry) => entry.handle === handle);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const archive = useAtomCommand(archiveBot, { reportFailure: false });
  const [pending, setPending] = useState(false);

  if (!bot) {
    return (
      <SettingsScreen title={gt`Bot settings`}>
        <AppText className="px-5 py-4 text-foreground-muted">
          {roster.error ?? (roster.isPending ? gt`Loading…` : gt`This bot is no longer available.`)}
        </AppText>
      </SettingsScreen>
    );
  }

  const modelSettings = (
    <BotModelSettings
      environmentId={environmentId}
      bot={bot}
      canWrite={canWrite}
      error={roster.error}
      disabled={pending}
      chooseModel={chooseModel}
    />
  );
  if (chooseModel) return modelSettings;

  const deleteBot = async () => {
    if (!canWrite || pending) return;
    setPending(true);
    const result = await archive({ environmentId, input: { handle } });
    setPending(false);
    if (result._tag === "Success") {
      roster.refresh();
      if (navigation.isFocused()) navigation.goBack();
    } else if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Could not delete bot`);
    }
  };

  return (
    <SettingsScreen title={gt`Bot settings`}>
      <ScreenScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1">
        <View className="gap-6 px-4 py-4">
          <View
            accessible
            accessibilityRole="header"
            accessibilityLabel={bot.main ? gt`${{ name: bot.name }}, main bot` : bot.name}
            className="flex-row items-center gap-3 px-2"
          >
            <BotMascot bot={bot} />
            <AppText className="min-w-0 shrink font-semibold" textRole="title">
              {bot.name}
            </AppText>
            {bot.main ? (
              <SymbolView name="star.fill" size={13} tintColorClassName="accent-icon-muted" />
            ) : null}
          </View>
          <SettingsSection>{modelSettings}</SettingsSection>
          <BotConnectorsSection
            environmentId={environmentId}
            handle={handle}
            botName={bot.name}
            canWrite={canWrite}
          />
          <SettingsSection>
            <ListActionRow
              label={gt`Delete bot`}
              icon="trash"
              tone="danger"
              disabled={!canWrite}
              loading={pending}
              onPress={() =>
                Dialog.confirm({
                  title: gt`Delete ${{ name: bot.name }}?`,
                  message: gt`This removes the bot from your list. Its chats and memory are kept.`,
                  confirmText: gt`Delete bot`,
                  destructive: true,
                  onConfirm: () => void deleteBot(),
                })
              }
            />
          </SettingsSection>
        </View>
      </ScreenScrollView>
    </SettingsScreen>
  );
}

export function BotModelSettings(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: EnvironmentBotSummary | undefined;
  readonly canWrite: boolean;
  readonly error: string | null;
  readonly disabled?: boolean;
  readonly chooseModel?: BotModelTarget | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, bot, chooseModel } = props;
  const projection = useEnvironmentQuery(
    serverEnvironment.configProjection({ environmentId, input: {} }),
  );
  const connected = useAtomValue(environmentConnectedAtom(environmentId));
  const canUpdate = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const saveSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const saveModel = useAtomCommand(updateBotModel, { reportFailure: false });
  const refreshBots = useAtomRefresh(botListAtom(environmentId));
  const saving = useRef(false);
  const [pending, setPending] = useState(false);
  const config = projection.data?.config;
  const status =
    props.error ??
    projection.error ??
    (!connected
      ? gt`That machine is not connected`
      : !bot || projection.data?.source !== "live"
        ? gt`Loading…`
        : !props.canWrite
          ? gt`This environment connection is read-only.`
          : null);
  const disabled = props.disabled || pending || status !== null;
  const isParent = chooseModel === "parent";
  const parentTitle = gt`Parent model`;
  const botTitle = gt`This bot’s model`;
  const threadDefault = gt`Same as new threads`;

  if (!config || !bot) {
    const message = <AppText className="px-4 py-3 text-foreground-muted">{status}</AppText>;
    return chooseModel ? (
      <SettingsScreen title={isParent ? parentTitle : botTitle}>{message}</SettingsScreen>
    ) : (
      message
    );
  }
  const { parent, preferred, inherited, selected, options, label, change } = botModelSettings(
    config,
    bot,
    chooseModel ?? "bot",
  );

  if (chooseModel) {
    const locked = disabled || (isParent && !canUpdate);
    const updateModel = async (option: ModelOption | null) => {
      if (locked || saving.current) return;
      const input = change(option);
      if (input === null) {
        navigation.goBack();
        return;
      }
      saving.current = true;
      setPending(true);
      const result = input.patch
        ? await saveSettings({ environmentId, input })
        : await saveModel({ environmentId, input });
      saving.current = false;
      setPending(false);
      if (result._tag === "Success") {
        if (!isParent) refreshBots();
        if (navigation.isFocused()) navigation.goBack();
      } else if (navigation.isFocused()) {
        Dialog.alert(isParent ? gt`Could not save settings` : gt`Could not save the bot model`);
      }
    };
    return (
      <BotModelPicker
        title={isParent ? parentTitle : botTitle}
        description={
          pending
            ? gt`Saving…`
            : (status ??
              (isParent
                ? gt`Bots on this machine use this model unless they have their own.`
                : bot.name))
        }
        options={options}
        defaultLabel={isParent ? threadDefault : gt`Use parent model`}
        selected={selected}
        disabled={locked}
        onSelect={(option) => void updateModel(option)}
      />
    );
  }

  const open = (target: BotModelTarget) => {
    if (disabled || (target === "parent" && !canUpdate)) return;
    navigation.dispatch(
      StackActions.push("BotSettings", {
        environmentId,
        handle: bot.handle,
        chooseModel: target,
      } satisfies BotSettingsParams),
    );
  };
  const effective = bot.effectiveModel;
  const modelValue =
    preferred === null
      ? inherited
        ? gt`Uses parent model (${{ model: label(inherited) }})`
        : gt`Uses parent model`
      : effective !== undefined && label(preferred) !== label(effective)
        ? gt`Preferred model: ${{ preferred: label(preferred) }}. Effective model: ${{ effective: label(effective) }}.`
        : label(preferred);
  return (
    <>
      <SettingsRow
        icon="brain"
        label={parentTitle}
        value={parent ? label(parent) : threadDefault}
        valuePosition="below"
        disabled={disabled || !canUpdate}
        onPress={() => open("parent")}
      />
      <SettingsRow
        icon="robot"
        label={botTitle}
        value={modelValue}
        valuePosition="below"
        disabled={disabled}
        onPress={() => open("bot")}
      />
      {status ? <AppText className="px-4 pb-3 text-foreground-muted">{status}</AppText> : null}
    </>
  );
}

function BotModelPicker(props: {
  readonly title: string;
  readonly description: string;
  readonly options: readonly ModelOption[];
  readonly defaultLabel: string;
  readonly selected: BotModel | null;
  readonly disabled: boolean;
  readonly onSelect: (option: ModelOption | null) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const search = {
    value: query,
    onChangeText: setQuery,
    placeholder: gt`Find a model`,
    clearAccessibilityLabel: gt`Clear model search`,
    mode: "inline" as const,
    compactToolbar: true,
  };
  const searchInset = useSearchToolbarInset(search);
  const needle = query.trim().toLocaleLowerCase();
  const models = props.options.filter(
    (option) =>
      !option.isUnavailable &&
      `${option.label} ${option.selection.model} ${option.providerLabel}`
        .toLocaleLowerCase()
        .includes(needle),
  );

  return (
    <SettingsScreen title={props.title} search={search}>
      <LegendList
        renderScrollComponent={NativeScrollView}
        data={models}
        keyExtractor={(option) => option.key}
        estimatedItemSize={56}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 16,
          paddingBottom: searchInset + 16,
        }}
        ListHeaderComponent={
          <View className="mb-4 gap-3">
            <AppText className="px-2 text-foreground-muted">{props.description}</AppText>
            {needle === "" ? (
              <SelectionRow
                title={props.defaultLabel}
                selected={props.selected === null}
                disabled={props.disabled}
                isFirst
                isLast
                onPress={() => props.onSelect(null)}
              />
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <AppText className="p-4 text-center text-foreground-muted">
            {gt`No matching models`}
          </AppText>
        }
        renderItem={({ item, index }) => (
          <SelectionRow
            title={item.label}
            subtitle={item.providerLabel}
            selected={modelOptionForSelection([item], props.selected) !== undefined}
            disabled={props.disabled || item.providerUpdateRequired !== undefined}
            isFirst={index === 0}
            isLast={index === models.length - 1}
            onPress={() => props.onSelect(item)}
          />
        )}
      />
    </SettingsScreen>
  );
}
