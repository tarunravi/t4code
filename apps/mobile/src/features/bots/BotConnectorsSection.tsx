import type { EnvironmentId } from "@t3tools/contracts";
import {
  presentServerConnectors,
  type BotConnectorWrite,
  type EmailProviderId,
} from "@t3tools/bots/connectors";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import { useGT } from "gt-react-native";
import { use, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { botConnectorsAtom, startBotEmailConnect, writeBotConnector } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { BotConnectorList, BotConnectorProfileContext } from "./botConnectorProfile";
import { gmailConnectFailureText } from "./gmailConnectAlert";

/** Rows for one bot. On the profile those rows sit under Configure bot; setup replaces the profile. */
export function BotConnectorsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly botName: string;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const profile = use(BotConnectorProfileContext);
  const query = useEnvironmentQuery(botConnectorsAtom(props.environmentId, props.handle));
  const save = useAtomCommand(writeBotConnector, { reportFailure: false });
  const connectMail = useAtomCommand(startBotEmailConnect, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const connectors = query.isSuccess ? presentServerConnectors(query.data?.connectors ?? []) : null;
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

  const list = (
    <BotConnectorList
      botName={props.botName}
      canWrite={props.canWrite}
      connectors={connectors}
      error={query.error}
      onAdd={addCustom}
      onConnectGmail={() => void connectProvider("gmail")}
      pending={pending}
    />
  );

  if (profile !== null) return list;

  return <SettingsSection>{list}</SettingsSection>;
}
