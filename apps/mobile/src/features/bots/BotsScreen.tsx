import { BOT_COLORS, BOT_SHAPES } from "@t3tools/bots/look";
import { useGT } from "gt-react-native";
import { Pressable, TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { BotMascot, type BotMascotLook } from "./BotMascot";
import { botUserBubble } from "./botChatBubbles";

export interface BotsScreenBot {
  readonly key: string;
  readonly name: string;
  readonly main: boolean;
  readonly working: boolean;
  readonly subtitle: string | null;
  readonly time: string | null;
  readonly indicator: "attention" | "unread" | null;
  readonly look: BotMascotLook;
}

export interface BotMachineChoice {
  readonly environmentId: string;
  readonly label: string;
}

/**
 * Where a new bot is created. One paired machine is used as-is. Several need
 * a question before the name. None means there is nowhere to put the bot.
 */
export function botCreateMachineStep<Choice extends BotMachineChoice>(
  environments: ReadonlyArray<Choice>,
):
  | { readonly kind: "unavailable" }
  | { readonly kind: "name"; readonly environmentId: Choice["environmentId"] }
  | { readonly kind: "ask"; readonly choices: ReadonlyArray<Choice> } {
  const first = environments[0];
  if (first === undefined) return { kind: "unavailable" };
  if (environments.length === 1) return { kind: "name", environmentId: first.environmentId };
  return { kind: "ask", choices: environments };
}

/** The bots list: an empty roster, or one row per bot. */
export function BotsScreen(props: {
  readonly bots: ReadonlyArray<BotsScreenBot>;
  readonly pendingKey: string | null;
  readonly onOpenBot: (key: string) => void;
  /** Set only when several paired machines need a choice before the name. */
  readonly machineChoices?: ReadonlyArray<BotMachineChoice>;
  readonly onChooseMachine?: (environmentId: string) => void;
  readonly onCancelMachine?: () => void;
  /** Name, look, and optional work directory for a bot being created. */
  readonly createForm?: {
    readonly name: string;
    readonly workDirectory: string;
    readonly shape: string;
    readonly color: string;
  } | null;
  readonly onChangeCreateName?: (name: string) => void;
  readonly onChangeCreateDirectory?: (workDirectory: string) => void;
  readonly onChangeCreateShape?: (shape: string) => void;
  readonly onChangeCreateColor?: (color: string) => void;
  readonly onSubmitCreate?: () => void;
  readonly onCancelCreate?: () => void;
}) {
  const gt = useGT();
  if (props.machineChoices !== undefined && props.machineChoices.length > 1) {
    return (
      <View className="gap-3 px-4 py-5 pb-24">
        <View className="gap-1 px-1">
          <AppText accessibilityRole="header" className="font-semibold" style={{ fontSize: 20 }}>
            {gt`Which machine should this bot live on?`}
          </AppText>
          <AppText className="text-foreground-muted" style={{ fontSize: 15 }}>
            {gt`Choose a paired machine to host this bot.`}
          </AppText>
        </View>
        <View className="overflow-hidden rounded-2xl border border-border bg-card">
          {props.machineChoices.map((choice, index) => (
            <Pressable
              key={choice.environmentId}
              accessibilityRole="button"
              accessibilityLabel={choice.label}
              className={`min-h-[54px] flex-row items-center justify-between px-4 py-3 active:bg-subtle ${
                index > 0 ? "border-t border-border" : ""
              }`}
              onPress={() => props.onChooseMachine?.(choice.environmentId)}
            >
              <AppText
                className="min-w-0 flex-1 font-medium text-foreground"
                numberOfLines={1}
                style={{ fontSize: 16 }}
              >
                {choice.label}
              </AppText>
              <AppText className="text-foreground-muted" style={{ fontSize: 16 }}>
                ›
              </AppText>
            </Pressable>
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Cancel`}
          className="min-h-[46px] items-center justify-center rounded-2xl px-4 active:bg-subtle"
          onPress={props.onCancelMachine}
        >
          <AppText className="font-medium text-foreground-muted" style={{ fontSize: 16 }}>
            {gt`Cancel`}
          </AppText>
        </Pressable>
      </View>
    );
  }
  if (props.createForm != null) {
    const name = props.createForm.name;
    const canCreate = name.trim().length > 0;
    const previewLook: BotMascotLook = {
      handle: name.trim() || "new-bot",
      shape: props.createForm.shape,
      color: props.createForm.color,
    };
    const primaryColors = botUserBubble(previewLook);
    return (
      <View className="gap-4 px-4 py-4 pb-24">
        <View className="items-center gap-2 py-2">
          <BotMascot bot={previewLook} size={76} />
          <AppText
            accessibilityRole="header"
            className="font-semibold text-foreground"
            style={{ fontSize: 20 }}
          >
            {name.trim().length > 0 ? name.trim() : gt`New bot`}
          </AppText>
        </View>
        <View className="gap-2.5">
          <TextInput
            accessibilityLabel={gt`Bot name`}
            autoCapitalize="words"
            className="min-h-[48px] rounded-2xl border border-border bg-card px-4 text-foreground"
            onChangeText={props.onChangeCreateName}
            placeholder={gt`Name your bot`}
            placeholderTextColor="#8E8E93"
            style={{ fontSize: 16 }}
            value={name}
          />
          <TextInput
            accessibilityLabel={gt`Work directory`}
            autoCapitalize="none"
            autoCorrect={false}
            className="min-h-[48px] rounded-2xl border border-border bg-card px-4 text-foreground"
            onChangeText={props.onChangeCreateDirectory}
            placeholder={gt`Work directory (optional)`}
            placeholderTextColor="#8E8E93"
            style={{ fontSize: 15 }}
            value={props.createForm.workDirectory}
          />
        </View>
        <View className="rounded-2xl border border-border bg-card p-4">
          <CreateLook
            color={props.createForm.color}
            onColor={props.onChangeCreateColor}
            onShape={props.onChangeCreateShape}
            shape={props.createForm.shape}
          />
        </View>
        <View className="gap-2 pt-1">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Create bot`}
            accessibilityState={{ disabled: !canCreate }}
            className="min-h-[50px] items-center justify-center rounded-full px-5"
            disabled={!canCreate}
            onPress={props.onSubmitCreate}
            style={{
              backgroundColor: primaryColors.fill,
              opacity: canCreate ? 1 : 0.45,
            }}
          >
            <AppText className="font-semibold" style={{ color: primaryColors.text, fontSize: 16 }}>
              {gt`Create bot`}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Cancel`}
            className="min-h-[46px] items-center justify-center rounded-full px-4 active:bg-subtle"
            onPress={props.onCancelCreate}
          >
            <AppText className="font-medium text-foreground-muted" style={{ fontSize: 16 }}>
              {gt`Cancel`}
            </AppText>
          </Pressable>
        </View>
      </View>
    );
  }
  if (props.bots.length === 0) {
    return (
      <View className="items-center gap-2 px-8 py-16">
        <AppText accessibilityRole="header" className="text-center font-semibold">
          {gt`No bots yet`}
        </AppText>
        <AppText className="text-center text-foreground-muted">
          {gt`Bots you add show up here.`}
        </AppText>
      </View>
    );
  }
  return (
    <View className="px-4 pt-1 pb-24">
      {props.bots.map((bot) => {
        const pending = props.pendingKey === bot.key;
        const preview = bot.subtitle ?? gt`No messages yet`;
        const status =
          bot.indicator === "attention"
            ? gt`Needs you`
            : bot.indicator === "unread"
              ? gt`Done`
              : bot.working
                ? gt({ context: "thread status" })`Working`
                : null;
        const label = [bot.main ? gt`${{ name: bot.name }}, main bot` : bot.name, bot.time, status]
          .filter(Boolean)
          .join(", ");
        return (
          <Pressable
            key={bot.key}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityValue={{ text: preview }}
            accessibilityState={{ busy: pending || bot.working }}
            className="-mx-2 min-h-[72px] flex-row items-center gap-3.5 rounded-2xl px-2 py-2.5 active:bg-subtle"
            disabled={pending}
            onPress={() => props.onOpenBot(bot.key)}
          >
            <BotMascot bot={bot.look} working={bot.working} size={48} />
            <View className="min-w-0 flex-1">
              <View className="flex-row items-center gap-2">
                <AppText
                  className="min-w-0 flex-1 font-semibold text-foreground"
                  numberOfLines={1}
                  style={{ fontSize: 17 }}
                >
                  {bot.name}
                </AppText>
                {bot.time === null ? null : (
                  <AppText className="text-foreground-muted" style={{ fontSize: 13 }}>
                    {bot.time}
                  </AppText>
                )}
              </View>
              <View className="mt-0.5 flex-row items-center gap-2">
                {status === null ? null : (
                  <AppText
                    className={
                      bot.indicator === "attention" ? "text-warning-foreground" : "text-primary"
                    }
                    style={{ fontSize: 15 }}
                  >
                    {status}
                  </AppText>
                )}
                <AppText
                  className="min-w-0 flex-1 text-foreground-muted"
                  numberOfLines={1}
                  style={{ fontSize: 15 }}
                >
                  {preview}
                </AppText>
                {pending ? (
                  <AppActivityIndicator colorClassName="accent-icon-muted" />
                ) : bot.indicator !== null ? (
                  <View
                    style={{
                      backgroundColor: bot.indicator === "attention" ? "#FF9F0A" : "#2A92FE",
                      borderRadius: 4.5,
                      height: 9,
                      width: 9,
                    }}
                  />
                ) : null}
              </View>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function CreateLook(props: {
  readonly shape: string;
  readonly color: string;
  readonly onShape?: (shape: string) => void;
  readonly onColor?: (color: string) => void;
}) {
  const gt = useGT();
  return (
    <View className="gap-3">
      <AppText className="font-medium text-foreground-muted" style={{ fontSize: 13 }}>
        {gt`Icon`}
      </AppText>
      <View className="flex-row flex-wrap gap-2">
        {BOT_SHAPES.map((shape) => {
          const selected = shape === props.shape;
          return (
            <Pressable
              key={shape}
              accessibilityLabel={gt`Shape ${{ shape }}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              className={`h-11 w-11 items-center justify-center rounded-xl border ${
                selected ? "border-foreground bg-subtle" : "border-transparent"
              }`}
              onPress={() => props.onShape?.(shape)}
            >
              <BotMascot bot={{ handle: shape, shape, color: props.color }} size={28} />
            </Pressable>
          );
        })}
      </View>
      <AppText className="font-medium text-foreground-muted" style={{ fontSize: 13 }}>
        {gt`Color`}
      </AppText>
      <View className="flex-row flex-wrap gap-2.5">
        {BOT_COLORS.map((color) => {
          const selected = color.id === props.color;
          return (
            <Pressable
              key={color.id}
              accessibilityLabel={gt`Color ${{ color: color.id }}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              className={`items-center justify-center rounded-full border-2 ${
                selected ? "border-foreground" : "border-transparent"
              }`}
              onPress={() => props.onColor?.(color.id)}
              style={{ height: 34, width: 34 }}
            >
              <View
                style={{
                  backgroundColor: color.fill,
                  borderColor: "rgba(128,128,128,0.28)",
                  borderRadius: 13,
                  borderWidth: 1,
                  height: 26,
                  width: 26,
                }}
              />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
