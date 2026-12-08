import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import {
  BUILTIN_BOT_CONNECTORS,
  presentConnectors,
  type BotConnector,
  type BotConnectorWrite,
} from "@t3tools/bots/connectors";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";

import { EmailConnectCards } from "../bots/EmailConnectCards";
import { loadBotConnectors, writeBotConnector } from "../bots/botRegistry";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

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

/** Settings → Bots → one bot: the default connectors and any this bot added. */
export function BotConnectorsSection({
  handle,
  botName,
  environmentId,
}: {
  readonly handle: string;
  readonly botName: string;
  readonly environmentId?: EnvironmentId;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const canWrite = useEnvironmentScope(usePrimaryEnvironmentId(), AuthSettingsWriteScope);
  const [connectors, setConnectors] = useState<readonly BotConnector[]>(() =>
    presentConnectors([]),
  );
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pending, setPending] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads this bot's connectors from the server
  useEffect(() => {
    let cancelled = false;
    void loadBotConnectors(handle, environmentId).then((next) => {
      if (cancelled) return;
      if (next === null) {
        setLoadFailed(true);
        return;
      }
      setConnectors(next);
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, handle]);

  const apply = async (write: BotConnectorWrite): Promise<boolean> => {
    if (!canWrite || pending) return false;
    setPending(true);
    setError(null);
    const result = await writeBotConnector(handle, write, environmentId);
    setPending(false);
    if ("error" in result) {
      setError(result.error);
      return false;
    }
    setConnectors(result.connectors);
    return true;
  };

  const addCustom = () => {
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    void apply({ name: trimmed, description: description.trim() }).then((saved) => {
      if (!saved) return;
      setName("");
      setDescription("");
    });
  };

  return (
    <SettingsSection
      {...setting("bot-connectors")}
      description={gt`A switch records that this bot enabled it. No token is saved.`}
    >
      {connectors.map((connector) => {
        if (connector.id === "email") {
          return (
            <EmailConnectCards
              key="email"
              handle={handle}
              botName={botName}
              environmentId={environmentId}
              canWrite={canWrite}
              connected={connector.connected}
            />
          );
        }
        const catalog = BUILTIN_BOT_CONNECTORS.find((entry) => entry.id === connector.id);
        const label = catalog?.name ?? connector.name;
        return (
          <SettingsRow
            key={connector.id}
            title={label}
            description={builtinDescription(gt, connector.id) ?? connector.description}
            control={
              <Switch
                checked={connector.connected}
                disabled={!canWrite || pending}
                aria-label={gt`Connect ${{ name: label }}`}
                onCheckedChange={(connected) => void apply({ id: connector.id, connected })}
              />
            }
          />
        );
      })}
      <SettingsRow
        title={gt`Custom connector`}
        description={gt`A name and a short description.`}
        control={
          <form
            className="flex w-full min-w-56 flex-col items-stretch gap-2 sm:max-w-sm sm:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              addCustom();
            }}
          >
            <Input
              size="sm"
              maxLength={40}
              aria-label={gt`Connector name`}
              placeholder={gt`Name`}
              value={name}
              disabled={!canWrite || pending}
              onChange={(event) => setName(event.currentTarget.value)}
            />
            <Input
              size="sm"
              maxLength={160}
              aria-label={gt`Connector description`}
              placeholder={gt`Short description`}
              value={description}
              disabled={!canWrite || pending}
              onChange={(event) => setDescription(event.currentTarget.value)}
            />
            <Button type="submit" size="sm" disabled={!canWrite || pending || name.trim() === ""}>
              {gt`Add connector`}
            </Button>
          </form>
        }
      />
      {loadFailed ? (
        <p role="alert" className="px-3 text-sm text-destructive sm:px-4">
          {gt`Could not load connectors`}
        </p>
      ) : null}
      {error !== null ? (
        <p role="alert" className="px-3 pb-2 text-sm text-destructive sm:px-4">
          {error}
        </p>
      ) : null}
    </SettingsSection>
  );
}
