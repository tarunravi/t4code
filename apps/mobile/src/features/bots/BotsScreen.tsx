import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { BotMascot, type BotMascotLook } from "./BotMascot";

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
}) {
  const gt = useGT();
  if (props.machineChoices !== undefined && props.machineChoices.length > 1) {
    return (
      <View className="gap-2 px-3 py-4">
        <AppText accessibilityRole="header" className="px-2 font-semibold">
          {gt`Which machine should this bot live on?`}
        </AppText>
        {props.machineChoices.map((choice) => (
          <Pressable
            key={choice.environmentId}
            accessibilityRole="button"
            accessibilityLabel={choice.label}
            className="min-h-[44px] justify-center rounded-2xl px-4 py-3 active:bg-subtle"
            onPress={() => props.onChooseMachine?.(choice.environmentId)}
          >
            <AppText numberOfLines={1}>{choice.label}</AppText>
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Cancel`}
          className="min-h-[44px] justify-center px-4"
          onPress={props.onCancelMachine}
        >
          <AppText className="text-foreground-muted">{gt`Cancel`}</AppText>
        </Pressable>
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
    <View className="px-4 py-2">
      {props.bots.map((bot) => {
        const pending = props.pendingKey === bot.key;
        const preview = bot.subtitle ?? gt`No messages yet`;
        const status =
          bot.indicator === "attention"
            ? gt`Needs attention`
            : bot.indicator === "unread"
              ? gt`Unread`
              : null;
        const label = [bot.main ? gt`${{ name: bot.name }}, main bot` : bot.name, bot.time, status]
          .filter(Boolean)
          .join(", ");
        return (
          <Pressable
            key={bot.key}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ busy: pending }}
            className="min-h-[68px] flex-row items-center gap-3 py-2 active:bg-subtle"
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
                      borderRadius: 4,
                      height: 8,
                      width: 8,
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
