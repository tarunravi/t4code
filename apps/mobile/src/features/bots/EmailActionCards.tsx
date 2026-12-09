import type { ConnectorActionView } from "@t3tools/bots/connectorActions";
import type { EnvironmentId } from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import {
  botConnectorActionsAtom,
  declineBotConnectorAction,
  sendBotConnectorAction,
} from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

/**
 * Drafts the bot saved, and a receipt after the person sends one.
 * Send email is the only control that delivers the message.
 */
export function EmailActionCards(props: {
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly threadId: string;
  readonly canSend: boolean;
}) {
  const query = useEnvironmentQuery(
    botConnectorActionsAtom(props.environmentId, props.handle, props.threadId),
  );
  const send = useAtomCommand(sendBotConnectorAction, { reportFailure: false });
  const decline = useAtomCommand(declineBotConnectorAction, { reportFailure: false });
  const [busyId, setBusyId] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drafts land on the server while this chat is open, and the timer stops when it closes
  useEffect(() => {
    const timer = setInterval(() => query.refresh(), 3000);
    return () => clearInterval(timer);
  }, [query]);

  const post = async (kind: "send" | "decline", actionId: string) => {
    setBusyId(actionId);
    const result = await (kind === "send" ? send : decline)({
      environmentId: props.environmentId,
      input: { handle: props.handle, actionId },
    });
    setBusyId(null);
    if (result._tag === "Failure" && isAtomCommandInterrupted(result)) return;
    query.refresh();
  };

  const actions = (query.data?.actions ?? []).filter((action) => action.status !== "declined");
  if (actions.length === 0) return null;
  return (
    <View style={{ gap: 12 }}>
      {actions.map((action) => (
        <EmailDraftCard
          key={action.id}
          action={action}
          busy={busyId === action.id}
          canSend={props.canSend}
          onDecline={() => void post("decline", action.id)}
          onSend={() => void post("send", action.id)}
        />
      ))}
    </View>
  );
}

export function EmailDraftCard(props: {
  readonly action: ConnectorActionView;
  readonly busy: boolean;
  readonly canSend: boolean;
  readonly onSend: () => void;
  readonly onDecline: () => void;
}) {
  const gt = useGT();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const surface = dark ? "#1C1C1E" : "#FFFFFF";
  const border = dark ? "#2C2C2E" : "#E4E4E7";
  const primaryBg = dark ? "#FFFFFF" : "#1C1C1E";
  const primaryText = dark ? "#111111" : "#FFFFFF";
  const secondaryBg = dark ? "#2C2C2E" : "#F2F2F7";
  const sent = props.action.status === "sent";
  const to = props.action.to.join(", ");
  const title = sent ? gt`Sent email · ${{ to }}` : gt`Draft · ${{ to }}`;
  return (
    <View
      accessibilityLabel={title}
      style={{
        backgroundColor: surface,
        borderColor: border,
        borderRadius: 20,
        borderWidth: 1,
        gap: 10,
        padding: 16,
      }}
    >
      <View style={{ alignItems: "center", flexDirection: "row", gap: 8 }}>
        <SymbolView
          name={sent ? "checkmark.circle.fill" : "envelope.badge"}
          size={16}
          tintColor={sent ? "#34C759" : muted}
          type="monochrome"
        />
        <AppText
          numberOfLines={1}
          style={{ color: muted, flex: 1, fontSize: 13, fontWeight: "500" }}
        >
          {title}
        </AppText>
        {sent ? (
          <View
            style={{
              backgroundColor: dark ? "rgba(52,199,89,0.18)" : "rgba(52,199,89,0.14)",
              borderRadius: 999,
              paddingHorizontal: 8,
              paddingVertical: 2,
            }}
          >
            <AppText style={{ color: "#34C759", fontSize: 12, fontWeight: "600" }}>
              {gt`Sent`}
            </AppText>
          </View>
        ) : null}
      </View>
      <View style={{ gap: 4 }}>
        <AppText style={{ color: foreground, fontSize: 17, fontWeight: "600" }}>
          {props.action.subject}
        </AppText>
        <AppText style={{ color: muted, fontSize: 14 }}>
          {gt`From`} · {props.action.from ?? gt`the connected Gmail`}
        </AppText>
        <AppText style={{ color: muted, fontSize: 14 }}>
          {gt`To`} · {to}
        </AppText>
        {props.action.cc.length > 0 ? (
          <AppText style={{ color: muted, fontSize: 14 }}>
            {gt`Cc`} · {props.action.cc.join(", ")}
          </AppText>
        ) : null}
      </View>
      <View style={{ backgroundColor: border, height: StyleSheet.hairlineWidth }} />
      <AppText style={{ color: foreground, fontSize: 16, lineHeight: 22 }}>
        {props.action.body}
      </AppText>
      {props.action.error === null ? null : (
        <AppText style={{ color: "#FF3E51", fontSize: 14 }}>{props.action.error}</AppText>
      )}
      {sent ? null : (
        <View style={{ flexDirection: "row", gap: 10, marginTop: 4 }}>
          <Pressable
            accessibilityLabel={gt`Send email`}
            accessibilityRole="button"
            accessibilityState={{ disabled: !props.canSend || props.busy }}
            disabled={!props.canSend || props.busy || props.action.status === "sending"}
            onPress={props.onSend}
            style={{
              backgroundColor: primaryBg,
              borderRadius: 999,
              opacity: !props.canSend || props.busy ? 0.45 : 1,
              paddingHorizontal: 16,
              paddingVertical: 9,
            }}
          >
            <AppText style={{ color: primaryText, fontSize: 15, fontWeight: "600" }}>
              {gt`Send email`}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityLabel={gt`Don't send`}
            accessibilityRole="button"
            accessibilityState={{ disabled: props.busy }}
            disabled={props.busy}
            onPress={props.onDecline}
            style={{
              backgroundColor: secondaryBg,
              borderRadius: 999,
              justifyContent: "center",
              paddingHorizontal: 16,
              paddingVertical: 9,
            }}
          >
            <AppText style={{ color: foreground, fontSize: 15, fontWeight: "500" }}>
              {gt`Don't send`}
            </AppText>
          </Pressable>
        </View>
      )}
    </View>
  );
}
