import type { EmailProviderId } from "@t3tools/bots/connectors";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { Button } from "../ui/button";
import { finishBotEmailConnect, startBotEmailConnect } from "./botRegistry";

/** Electron prefixes a main-process rejection with the channel and the error's class. */
function desktopErrorText(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const text = error.message
    .replace(/^Error invoking remote method '[^']*': /u, "")
    .replace(/^\w*Error: /u, "")
    .trim();
  return text.length > 0 ? text : null;
}

/**
 * Gmail. Connect gets a PKCE consent URL from the bot's machine, the desktop app listens on
 * this computer's 127.0.0.1 for Google's redirect, and the bot's machine exchanges the code.
 */
export function EmailConnectCards(props: {
  readonly handle: string;
  readonly botName: string;
  readonly environmentId?: EnvironmentId;
  readonly canWrite: boolean;
  readonly connected?: boolean;
  readonly padded?: boolean;
}) {
  const gt = useGT();
  const [pending, setPending] = useState(false);
  const [connectedHere, setConnected] = useState(false);
  const connected = connectedHere || props.connected === true;
  const [error, setError] = useState<string | null>(null);
  const listening = useRef<string | null>(null);
  const padded = props.padded !== false;

  const connect = async (provider: EmailProviderId) => {
    const started = await startBotEmailConnect(props.handle, provider, props.environmentId);
    if (!started.ok) return started.error;
    let target: URL;
    try {
      target = new URL(started.authorizationUrl);
    } catch {
      return gt`The bot's machine sent an address that is not Google's. The mailbox stays disconnected.`;
    }
    if (target.protocol !== "https:") {
      return gt`The bot's machine sent an address that is not Google's. The mailbox stays disconnected.`;
    }
    // Google redirects this computer's browser, so only the desktop app here can receive it.
    const receive = window.desktopBridge?.receiveProviderAuthCallback;
    if (receive === undefined) {
      return gt`Connect Gmail from the T3 Code desktop app. Google answers on this computer's 127.0.0.1, which a browser tab cannot receive. The mailbox stays disconnected.`;
    }
    let callbackUrl: string;
    listening.current = target.toString();
    try {
      callbackUrl = await receive(target.toString());
    } catch (cause) {
      return (
        desktopErrorText(cause) ??
        gt`Google's answer did not reach this computer. The mailbox stays disconnected.`
      );
    } finally {
      listening.current = null;
    }
    const finished = await finishBotEmailConnect(
      props.handle,
      provider,
      callbackUrl,
      props.environmentId,
    );
    if (!finished.ok) return finished.error;
    setConnected(true);
    return null;
  };

  const start = (provider: EmailProviderId) => {
    if (pending) {
      if (listening.current !== null) {
        void window.desktopBridge?.cancelProviderAuthCallback(listening.current).catch(() => {});
      }
      return;
    }
    if (!props.canWrite) return;
    setPending(true);
    setError(null);
    void connect(provider).then((failure) => {
      setPending(false);
      setError(failure);
    });
  };

  return (
    <div className={padded ? "flex flex-col gap-3 px-3 py-3 sm:px-4" : "flex flex-col gap-3"}>
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background px-3 py-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium">{gt`Gmail`}</span>
          <span className="block text-sm text-muted-foreground">
            {connected
              ? gt`Connected. ${{ name: props.botName }} can read Gmail.`
              : gt`Let ${{ name: props.botName }} use Gmail`}
          </span>
        </span>
        <Button
          type="button"
          size="sm-pill"
          variant={pending ? "outline" : "default"}
          disabled={!props.canWrite}
          aria-label={
            pending
              ? gt`Cancel Gmail sign-in`
              : connected
                ? gt`Connect Gmail again`
                : gt`Connect Gmail`
          }
          onClick={() => start("gmail")}
        >
          {pending ? gt`Cancel` : connected ? gt`Reconnect` : gt`Connect`}
        </Button>
      </div>
      <p className="px-1 text-xs text-muted-foreground">
        {gt`${{ name: props.botName }} always asks before making changes. Disconnect at any time.`}
      </p>
      {error !== null ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
