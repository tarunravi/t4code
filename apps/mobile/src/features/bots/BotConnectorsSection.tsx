import type { EnvironmentId } from "@t3tools/contracts";
import {
  EMAIL_PROVIDER_IDS,
  presentConnectors,
  type BotConnectorWrite,
  type EmailProviderId,
} from "@t3tools/bots/connectors";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Linking, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { botConnectorsAtom, startBotEmailConnect, writeBotConnector } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";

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
  const connectors = presentConnectors(query.data?.connectors ?? []);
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
      const opened = await Linking.openURL(result.value.authorizationUrl).then(
        () => true,
        () => false,
      );
      if (!opened) {
        Dialog.alert(
          provider === "gmail" ? gt`Gmail` : gt`Outlook`,
          gt`This connection needs a Google or Microsoft app. The mailbox stays disconnected.`,
        );
      }
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      provider === "gmail" ? gt`Gmail` : gt`Outlook`,
      provider === "gmail"
        ? gt`This connection needs a Google app. The mailbox stays disconnected.`
        : gt`This connection needs a Microsoft app. The mailbox stays disconnected.`,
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
      footer={gt`A switch records that this bot enabled it. Email stays disconnected until Gmail or Outlook connects.`}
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
          <SettingsSwitchRow
            key={connector.id}
            icon="link"
            label={connector.name}
            subtitle={builtinDescription(gt, connector.id) ?? connector.description}
            value={connector.connected}
            disabled={disabled}
            onValueChange={(connected) => void apply({ id: connector.id, connected })}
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
  const permission = (provider: EmailProviderId) =>
    provider === "gmail"
      ? gt`Let ${{ name: props.botName }} use Gmail`
      : gt`Let ${{ name: props.botName }} use Outlook`;
  const ask = gt`${{ name: props.botName }} always asks before making changes. Disconnect at any time.`;
  return (
    <View>
      {EMAIL_PROVIDER_IDS.map((provider) => (
        <View key={provider}>
          <ListActionRow
            label={provider === "gmail" ? gt`Gmail` : gt`Outlook`}
            description={permission(provider)}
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
