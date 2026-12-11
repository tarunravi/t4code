import type { EnvironmentId } from "@t3tools/contracts";
import {
  EMAIL_PROVIDER_IDS,
  presentServerConnectors,
  type BotConnectorWrite,
  type EmailProviderId,
} from "@t3tools/bots/connectors";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { botConnectorsAtom, startBotEmailConnect, writeBotConnector } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { gmailConnectFailureText } from "./gmailConnectAlert";

function builtinDescription(gt: ReturnType<typeof useGT>, id: string): string | null {
  switch (id) {
    case "stripe":
      return gt`Payments and customers.`;
    case "revenuecat":
      return gt`Subscriptions and entitlements.`;
    case "tailscale":
      return gt`This bot on your private network.`;
    case "cloudflare":
      return gt`DNS, tunnels, and the edge.`;
    default:
      return null;
  }
}

/** The same connector list as Settings → Bots on the desktop. */
export function BotConnectorsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly botName: string;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(botConnectorsAtom(props.environmentId, props.handle));
  const save = useAtomCommand(writeBotConnector, { reportFailure: false });
  const connectMail = useAtomCommand(startBotEmailConnect, { reportFailure: false });
  const [pending, setPending] = useState(false);
  // Built-ins stay on the list when the server has no connector route yet.
  const connectors = presentServerConnectors(query.data?.connectors ?? []);
  const disabled = !props.canWrite || pending;

  const apply = async (write: BotConnectorWrite) => {
    if (disabled) return;
    setPending(true);
    const result = await save({
      environmentId: props.environmentId,
      input: { handle: props.handle, write },
    });
    setPending(false);
    if (result._tag === "Success") {
      query.refresh();
      return;
    }
    if (!isAtomCommandInterrupted(result)) Dialog.alert(gt`Could not save the connector`);
  };

  const connectProvider = async (provider: EmailProviderId) => {
    if (disabled) return;
    setPending(true);
    const result = await connectMail({
      environmentId: props.environmentId,
      input: { handle: props.handle, provider },
    });
    setPending(false);
    if (result._tag === "Success") {
      // Google redirects to 127.0.0.1 on the device showing consent; nothing listens there here.
      Dialog.alert(
        gt`Gmail`,
        gt`Connect Gmail from the T3 Code desktop app. Google answers on that computer's 127.0.0.1, which this phone cannot receive. The mailbox stays disconnected.`,
      );
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      gt`Gmail`,
      gmailConnectFailureText(
        Cause.squash(result.cause),
        gt`Gmail did not connect. The mailbox stays disconnected.`,
      ),
    );
  };

  const addCustom = () => {
    Dialog.prompt({
      title: gt`Connector name`,
      message: gt`A short name. No token is stored.`,
      initialValue: "",
      confirmText: gt`Next`,
      onConfirm: (value) => {
        const name = value.trim();
        if (name.length === 0) return;
        Dialog.prompt({
          title: gt`Connector description`,
          message: gt`One line about ${{ name }}. Leave it blank to skip.`,
          initialValue: "",
          confirmText: gt`Add connector`,
          onConfirm: (description) => void apply({ name, description: description.trim() }),
        });
      },
    });
  };

  return (
    <SettingsSection
      title={gt`Connectors`}
      footer={gt`Open a connector to set it up. Nothing here connects with a switch.`}
    >
      {connectors.map((connector) =>
        connector.id === "email" ? (
          <EmailProviders
            key="email"
            botName={props.botName}
            disabled={disabled}
            onConnect={(provider) => void connectProvider(provider)}
          />
        ) : (
          <ListActionRow
            key={connector.id}
            icon="link"
            label={connector.name}
            description={builtinDescription(gt, connector.id) ?? connector.description}
            detail={gt`Set up`}
            disabled={disabled}
            onPress={() =>
              Dialog.alert(
                connector.name,
                gt`This stays disconnected until you finish its setup. Ask ${{ name: props.botName }} to walk you through it. A switch does not connect it.`,
              )
            }
          />
        ),
      )}
      <ListActionRow
        icon="plus"
        label={gt`Add connector`}
        disabled={disabled}
        loading={pending}
        onPress={addCustom}
      />
    </SettingsSection>
  );
}

function EmailProviders(props: {
  readonly botName: string;
  readonly disabled: boolean;
  readonly onConnect: (provider: EmailProviderId) => void;
}) {
  const gt = useGT();
  const permission = () => gt`Let ${{ name: props.botName }} use Gmail`;
  const ask = gt`${{ name: props.botName }} always asks before making changes. Disconnect at any time.`;
  return (
    <View>
      {EMAIL_PROVIDER_IDS.map((provider) => (
        <View key={provider}>
          <ListActionRow
            label={gt`Gmail`}
            description={permission()}
            detail={gt`Connect`}
            disabled={props.disabled}
            onPress={() => props.onConnect(provider)}
          />
        </View>
      ))}
      <AppText textRole="footnote" className="px-4 py-2 text-foreground-muted">
        {ask}
      </AppText>
    </View>
  );
}
