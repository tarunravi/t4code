import { EMAIL_PROVIDER_IDS, type EmailProviderId } from "@t3tools/bots/connectors";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { startBotEmailConnect } from "./botRegistry";

const PROVIDER_NAME = {
  gmail: "Gmail",
  outlook: "Outlook",
} as const;

/** Gmail and Outlook. Connect asks the server for an authorization URL and does not set a flag. */
export function EmailConnectCards(props: {
  readonly handle: string;
  readonly botName: string;
  readonly environmentId?: EnvironmentId;
  readonly canWrite: boolean;
  readonly padded?: boolean;
}) {
  const gt = useGT();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const padded = props.padded !== false;

  const connect = (provider: EmailProviderId) => {
    if (!props.canWrite || pending) return;
    setPending(true);
    setError(null);
    void startBotEmailConnect(props.handle, provider, props.environmentId).then((result) => {
      setPending(false);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      let target: URL;
      try {
        target = new URL(result.authorizationUrl);
      } catch {
        setError(
          gt`This connection needs a Google or Microsoft app. The mailbox stays disconnected.`,
        );
        return;
      }
      if (target.protocol !== "https:") {
        setError(
          gt`This connection needs a Google or Microsoft app. The mailbox stays disconnected.`,
        );
        return;
      }
      window.open(target.toString(), "_blank", "noopener,noreferrer");
    });
  };

  const permission = (provider: EmailProviderId) =>
    provider === "gmail"
      ? gt`Let ${{ name: props.botName }} use Gmail`
      : gt`Let ${{ name: props.botName }} use Outlook`;

  return (
    <div className={padded ? "flex flex-col gap-3 px-3 py-3 sm:px-4" : "flex flex-col gap-3"}>
      {EMAIL_PROVIDER_IDS.map((provider) => (
        <div key={provider}>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background px-3 py-3">
            <span className="min-w-0">
              <span className="block text-sm font-medium">{PROVIDER_NAME[provider]}</span>
              <span className="block text-sm text-muted-foreground">{permission(provider)}</span>
            </span>
            <Button
              type="button"
              size="sm-pill"
              disabled={!props.canWrite || pending}
              aria-label={provider === "gmail" ? gt`Connect Gmail` : gt`Connect Outlook`}
              onClick={() => connect(provider)}
            >
              {gt`Connect`}
            </Button>
          </div>
          <p className="px-1 pt-2 text-xs text-muted-foreground">
            {gt`${{ name: props.botName }} always asks before making changes. Disconnect at any time.`}
          </p>
        </div>
      ))}
      {error !== null ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
