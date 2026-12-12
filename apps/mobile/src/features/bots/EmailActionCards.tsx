import { useAtom } from "@effect/atom-react";
import { placeEmailCards, type ConnectorActionView } from "@t3tools/bots/connectorActions";
import type { EnvironmentId } from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { Atom } from "effect/reactivity";
import { msg, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { m } from "../../i18n/messages";
import {
  botConnectorActionsAtom,
  declineBotConnectorAction,
  sendBotConnectorAction,
  updateBotConnectorAction,
} from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const addressList = (value: string) =>
  value
    .split(/[;,]/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

const draftSignature = (action: ConnectorActionView) =>
  `${action.status}|${action.to.join("\n")}|${action.cc.join("\n")}|${action.subject}|${action.body}`;

export interface EmailDraftFields {
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly subject: string;
  readonly body: string;
}

// A cached or in-flight list can predate an approval. Keep only confirmed decisions
// for the lifetime of the chat's query cache. A successful decline returns no body.
const emailDecisions = Atom.family((_chat: string) =>
  Atom.make<ReadonlyMap<string, ConnectorActionView | null>>(new Map()).pipe(
    Atom.setIdleTTL(5 * 60_000),
  ),
);

/**
 * Drafts saved for this chat. Send email is the only control that delivers one.
 */
export function useBotEmailCards(props: {
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly threadId: string | null;
  readonly canSend: boolean;
  readonly bubbles: readonly { readonly id: string }[];
  readonly markAt: ReadonlyMap<string, number>;
}) {
  const query = useEnvironmentQuery(
    props.threadId
      ? botConnectorActionsAtom(props.environmentId, props.handle, props.threadId)
      : null,
  );
  const chat = JSON.stringify([props.environmentId, props.handle, props.threadId]);
  const [decisions, record] = useAtom(emailDecisions(chat));
  const send = useAtomCommand(sendBotConnectorAction, { reportFailure: false });
  const decline = useAtomCommand(declineBotConnectorAction, { reportFailure: false });
  const update = useAtomCommand(updateBotConnectorAction, { reportFailure: false });
  const [busyId, setBusyId] = useState<string | null>(null);
  const post = async (kind: "send" | "decline", actionId: string) => {
    setBusyId(actionId);
    const result = await (kind === "send" ? send : decline)({
      environmentId: props.environmentId,
      input: { handle: props.handle, actionId },
    });
    if (result._tag === "Success") {
      const receipt = result.value?.action;
      if (kind === "decline" || (receipt?.status === "sent" && receipt.id === actionId)) {
        record((current) => new Map(current).set(actionId, receipt ?? null));
      }
    }
    setBusyId(null);
    if (result._tag === "Failure" && isAtomCommandInterrupted(result)) return;
    query.refresh();
  };

  const save = async (actionId: string, draft: EmailDraftFields) => {
    const result = await update({
      environmentId: props.environmentId,
      input: { handle: props.handle, actionId, ...draft },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) query.refresh();
      return m(msg("That draft could not be saved."));
    }
    query.refresh();
    return null;
  };

  const actions = new Map(decisions);
  for (const action of query.data?.actions ?? []) {
    const known = actions.get(action.id);
    if (known === null || known?.status === "sent" || known?.status === "declined") continue;
    actions.set(action.id, action);
  }
  const placed = placeEmailCards(
    props.bubbles.map(({ id }) => ({
      id,
      atMs: props.markAt.get(id) ?? Number.MAX_SAFE_INTEGER,
    })),
    [...actions.values()].filter((action) => action !== null),
  );
  const before = new Map<string, ConnectorActionView[]>();
  let receipts: ConnectorActionView[] = [];
  const drafts: ConnectorActionView[] = [];
  for (const slot of placed) {
    if (slot.kind === "email") {
      if (slot.place === "composer") drafts.push(slot.action);
      else receipts.push(slot.action);
    } else if (receipts.length > 0) {
      before.set(slot.message.id, receipts);
      receipts = [];
    }
  }
  const list = (actions: readonly ConnectorActionView[], slot: string) =>
    actions.length === 0 ? null : (
      <EmailDraftList
        key={`${chat}:${slot}`}
        actions={actions}
        busyId={busyId}
        canSend={props.canSend}
        onDecline={(id) => void post("decline", id)}
        onSave={save}
        onSend={(id) => void post("send", id)}
      />
    );
  return {
    insertBefore: (id: string) => list(before.get(id) ?? [], id),
    insertAfterBubbles: list(receipts, "receipts"),
    footer: list(drafts, "drafts"),
  };
}

export function EmailDraftList(props: {
  readonly actions: readonly ConnectorActionView[];
  readonly busyId: string | null;
  readonly canSend: boolean;
  readonly onSend: (actionId: string) => void;
  readonly onDecline: (actionId: string) => void;
  readonly onSave: (actionId: string, draft: EmailDraftFields) => Promise<string | null>;
}) {
  if (props.actions.length === 0) return null;
  return (
    <View style={{ gap: 12 }}>
      {props.actions.map((action) => (
        <EmailDraftCard
          key={action.id}
          action={action}
          busy={props.busyId === action.id}
          canSend={props.canSend}
          onDecline={() => props.onDecline(action.id)}
          onSave={(draft) => props.onSave(action.id, draft)}
          onSend={() => props.onSend(action.id)}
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
  readonly onSave?: (draft: EmailDraftFields) => Promise<string | null>;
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
  const action = props.action;
  const sent = action.status === "sent";
  const editable = action.status === "pending" && props.onSave !== undefined;
  const signature = draftSignature(action);
  const [source, setSource] = useState(signature);
  const [to, setTo] = useState(action.to.join(", "));
  const [cc, setCc] = useState(action.cc.join(", "));
  const [subject, setSubject] = useState(action.subject);
  const [body, setBody] = useState(action.body);
  const [dirty, setDirty] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  if (!dirty && source !== signature) {
    setSource(signature);
    setTo(action.to.join(", "));
    setCc(action.cc.join(", "));
    setSubject(action.subject);
    setBody(action.body);
  }
  const toText = action.to.join(", ");
  const title = sent
    ? gt`Sent · ${{ to: toText }}`
    : action.status === "sending"
      ? gt`Sending…`
      : gt`Draft · ${{ to: toText }}`;
  // Older servers omit reply. `undefined !== null`, so the card must not read it.
  const replyMessages = action.reply?.messages ?? [];

  const save = async () => {
    if (!editable || !dirty || props.onSave === undefined) return null;
    const error = await props.onSave({
      to: addressList(to),
      cc: addressList(cc),
      subject: subject.trim(),
      body: body.trim(),
    });
    if (error === null) {
      setDirty(false);
      setSaveError(null);
    } else {
      setSaveError(error);
    }
    return error;
  };

  const fieldStyle = {
    color: foreground,
    fontSize: 16,
    paddingVertical: 2,
  } as const;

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
      {replyMessages.length > 0 ? (
        <View style={{ gap: 6 }}>
          {replyMessages.map((message) => (
            <View key={`${message.from}\u0000${message.date}\u0000${message.snippet}`}>
              <AppText style={{ color: muted, fontSize: 13 }}>
                {message.from}
                {message.date === "" ? "" : ` · ${message.date}`}
              </AppText>
              {message.snippet === "" ? null : (
                <AppText style={{ color: foreground, fontSize: 14 }}>{message.snippet}</AppText>
              )}
            </View>
          ))}
        </View>
      ) : null}
      <View style={{ gap: 4 }}>
        {editable ? (
          <TextInput
            accessibilityLabel={gt`Subject`}
            onBlur={() => void save()}
            onChangeText={(value) => {
              setSubject(value);
              setDirty(true);
            }}
            style={{ ...fieldStyle, fontSize: 17, fontWeight: "600" }}
            value={subject}
          />
        ) : (
          <AppText style={{ color: foreground, fontSize: 17, fontWeight: "600" }}>
            {action.subject}
          </AppText>
        )}
        <AppText style={{ color: muted, fontSize: 14 }}>
          {gt`From`} · {action.from ?? gt`the connected Gmail`}
        </AppText>
        {editable ? (
          <TextInput
            accessibilityLabel={gt`To`}
            onBlur={() => void save()}
            onChangeText={(value) => {
              setTo(value);
              setDirty(true);
            }}
            style={{ ...fieldStyle, color: muted, fontSize: 14 }}
            value={to}
          />
        ) : (
          <AppText style={{ color: muted, fontSize: 14 }}>
            {gt`To`} · {toText}
          </AppText>
        )}
        {editable ? (
          <TextInput
            accessibilityLabel={gt`Cc`}
            onBlur={() => void save()}
            onChangeText={(value) => {
              setCc(value);
              setDirty(true);
            }}
            style={{ ...fieldStyle, color: muted, fontSize: 14 }}
            value={cc}
          />
        ) : action.cc.length > 0 ? (
          <AppText style={{ color: muted, fontSize: 14 }}>
            {gt`Cc`} · {action.cc.join(", ")}
          </AppText>
        ) : null}
      </View>
      <View style={{ backgroundColor: border, height: StyleSheet.hairlineWidth }} />
      {editable ? (
        <TextInput
          accessibilityLabel={gt`Body`}
          multiline
          onBlur={() => void save()}
          onChangeText={(value) => {
            setBody(value);
            setDirty(true);
          }}
          style={{ ...fieldStyle, lineHeight: 22 }}
          value={body}
        />
      ) : (
        <AppText style={{ color: foreground, fontSize: 16, lineHeight: 22 }}>{action.body}</AppText>
      )}
      {action.error === null ? null : (
        <AppText style={{ color: "#FF3E51", fontSize: 14 }}>{action.error}</AppText>
      )}
      {sent || saveError === null ? null : (
        <AppText style={{ color: "#FF3E51", fontSize: 14 }}>{saveError}</AppText>
      )}
      {action.status === "pending" ? (
        <View style={{ flexDirection: "row", gap: 10, marginTop: 4 }}>
          <Pressable
            accessibilityLabel={gt`Send email`}
            accessibilityRole="button"
            accessibilityState={{ disabled: !props.canSend || props.busy }}
            disabled={!props.canSend || props.busy}
            onPress={() =>
              void save().then((error) => {
                if (error === null) props.onSend();
              })
            }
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
      ) : null}
    </View>
  );
}
