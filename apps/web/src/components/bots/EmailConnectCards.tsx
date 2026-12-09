import type { BotConnector, EmailProviderId } from "@t3tools/bots/connectors";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckCircle2Icon, ExternalLinkIcon, LoaderCircleIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  disconnectBotConnector,
  finishBotEmailConnect,
  loadBotConnectors,
  startBotEmailConnect,
} from "./botRegistry";

/** Electron prefixes a main-process rejection with the channel and the error's class. */
function desktopErrorText(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const text = error.message
    .replace(/^Error invoking remote method '[^']*': /u, "")
    .replace(/^\w*Error: /u, "")
    .trim();
  return text.length > 0 ? text : null;
}

function formatScopeLabel(gt: ReturnType<typeof useGT>, scope: string): string {
  if (scope.endsWith("/gmail.readonly")) return gt`Read mail`;
  if (scope.endsWith("/gmail.send")) return gt`Send mail (approval required)`;
  return scope;
}

/**
 * Gmail OAuth card. Desktop binds an OS-assigned free 127.0.0.1 port (RFC 8252 §7.3);
 * browser tabs fall back to a server-bound ephemeral loopback port with polling.
 */
export function EmailConnectCards(props: {
  readonly handle: string;
  readonly botName: string;
  readonly environmentId?: EnvironmentId;
  readonly canWrite: boolean;
  readonly connected?: boolean;
  readonly account?: string | null;
  readonly scopes?: readonly string[];
  readonly padded?: boolean;
  readonly onUpdated?: (connectors: readonly BotConnector[]) => void;
}) {
  const gt = useGT();
  const { handle, environmentId, onUpdated } = props;
  const [pending, setPending] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [connectedOverride, setConnectedOverride] = useState<boolean | null>(null);
  const [accountOverride, setAccountOverride] = useState<string | null | undefined>(undefined);
  const [scopesOverride, setScopesOverride] = useState<readonly string[] | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [awaitingBrowserUrl, setAwaitingBrowserUrl] = useState<string | null>(null);
  const [pastedCallback, setPastedCallback] = useState("");
  const listening = useRef<string | null>(null);
  const padded = props.padded !== false;

  const connected = connectedOverride ?? props.connected === true;
  const account = accountOverride !== undefined ? accountOverride : (props.account ?? null);
  const scopes = scopesOverride ?? props.scopes ?? [];

  // Poll while waiting for a browser-tab OAuth callback on the server's ephemeral loopback port.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls server connector status during browser-mode OAuth until completed or cancelled
  useEffect(() => {
    if (awaitingBrowserUrl === null) return;
    let stopped = false;
    const poll = () => {
      void loadBotConnectors(handle, environmentId).then((list) => {
        if (stopped || list === null) return;
        const email = list.find((c) => c.id === "email");
        if (email?.connected) {
          setConnectedOverride(true);
          setAccountOverride(email.account ?? null);
          setScopesOverride(email.scopes ?? []);
          setAwaitingBrowserUrl(null);
          setPending(false);
          setError(null);
          onUpdated?.(list);
        }
      });
    };
    const timer = setInterval(poll, 1500);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [awaitingBrowserUrl, environmentId, handle, onUpdated]);

  const refreshConnectors = async () => {
    const list = await loadBotConnectors(props.handle, props.environmentId);
    if (list !== null) props.onUpdated?.(list);
  };

  const connect = async (provider: EmailProviderId): Promise<string | null> => {
    const receive = window.desktopBridge?.receiveProviderAuthCallback;
    const loopbackMode = receive !== undefined ? "desktop" : "server";
    const started = await startBotEmailConnect(
      props.handle,
      provider,
      props.environmentId,
      loopbackMode,
    );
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

    if (receive === undefined) {
      // Regular browser tab: open Google consent in a new tab; server's ephemeral loopback listener
      // receives the callback and exchanges the code automatically.
      setAwaitingBrowserUrl(target.toString());
      window.open(target.toString(), "_blank", "noopener,noreferrer");
      return null;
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
    setConnectedOverride(true);
    setAccountOverride(finished.email ?? null);
    setScopesOverride(finished.scopes ?? []);
    await refreshConnectors();
    return null;
  };

  const start = (provider: EmailProviderId) => {
    if (pending) {
      if (listening.current !== null) {
        void window.desktopBridge?.cancelProviderAuthCallback(listening.current).catch(() => {});
      }
      setAwaitingBrowserUrl(null);
      setPending(false);
      return;
    }
    if (!props.canWrite) return;
    setPending(true);
    setError(null);
    void connect(provider).then((failure) => {
      if (window.desktopBridge?.receiveProviderAuthCallback !== undefined || failure !== null) {
        setPending(false);
      }
      setError(failure);
    });
  };

  const finishManualPaste = async () => {
    const value = pastedCallback.trim();
    if (!value) return;
    setError(null);
    const finished = await finishBotEmailConnect(props.handle, "gmail", value, props.environmentId);
    if (!finished.ok) {
      setError(finished.error);
      return;
    }
    setConnectedOverride(true);
    setAccountOverride(finished.email ?? null);
    setScopesOverride(finished.scopes ?? []);
    setAwaitingBrowserUrl(null);
    setPastedCallback("");
    setPending(false);
    await refreshConnectors();
  };

  const disconnect = async () => {
    if (!props.canWrite || disconnecting) return;
    setDisconnecting(true);
    setError(null);
    const result = await disconnectBotConnector(props.handle, "email", props.environmentId);
    setDisconnecting(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setConnectedOverride(false);
    setAccountOverride(null);
    setScopesOverride([]);
    props.onUpdated?.(result.connectors);
  };

  return (
    <div className={padded ? "flex flex-col gap-3 px-3 py-3 sm:px-4" : "flex flex-col gap-3"}>
      <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-background p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">{gt`Gmail`}</span>
              {connected ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 text-2xs font-medium text-success-foreground"
                  data-connector-status="connected"
                >
                  <CheckCircle2Icon aria-hidden className="size-3" />
                  {gt`Connected`}
                </span>
              ) : (
                <span
                  className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground"
                  data-connector-status="disconnected"
                >
                  {gt`Not connected`}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {connected
                ? account !== null
                  ? account
                  : gt`Connected. ${{ name: props.botName }} can read and draft Gmail.`
                : gt`Let ${{ name: props.botName }} read, search, and draft Gmail.`}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="sm-pill"
              variant={pending ? "outline" : connected ? "outline" : "default"}
              disabled={!props.canWrite || disconnecting}
              aria-label={
                pending
                  ? gt`Cancel Gmail sign-in`
                  : connected
                    ? gt`Reconnect Gmail`
                    : gt`Connect Gmail`
              }
              onClick={() => start("gmail")}
            >
              {pending ? (
                <>
                  <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
                  {gt`Cancel`}
                </>
              ) : connected ? (
                gt`Reconnect`
              ) : (
                gt`Connect`
              )}
            </Button>
            {connected ? (
              <Button
                type="button"
                size="sm-pill"
                variant="destructive-outline"
                disabled={!props.canWrite || pending || disconnecting}
                onClick={() => void disconnect()}
              >
                {gt`Disconnect`}
              </Button>
            ) : null}
          </div>
        </div>

        {connected && scopes.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 border-t border-border/50 pt-2.5">
            {scopes.map((scope) => (
              <span
                key={scope}
                className="rounded-md bg-muted/70 px-2 py-0.5 text-2xs text-muted-foreground"
              >
                {formatScopeLabel(gt, scope)}
              </span>
            ))}
          </div>
        ) : null}

        {awaitingBrowserUrl !== null ? (
          <div className="flex flex-col gap-2 border-t border-border/50 pt-2.5 text-xs">
            <p className="text-muted-foreground">
              {gt`Finish signing in with Google in the tab that opened. If it did not open, launch it below or paste the final http://127.0.0.1 redirect URL:`}
            </p>
            <div className="flex items-center gap-2">
              <a
                href={awaitingBrowserUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2"
              >
                <ExternalLinkIcon aria-hidden className="size-3" />
                {gt`Open Google sign-in`}
              </a>
            </div>
            <div className="flex gap-1.5">
              <Input
                size="sm"
                aria-label={gt`Paste Google redirect URL`}
                placeholder="http://127.0.0.1:.../..."
                value={pastedCallback}
                onChange={(event) => setPastedCallback(event.currentTarget.value)}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pastedCallback.trim() === ""}
                onClick={() => void finishManualPaste()}
              >
                {gt`Finish`}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
      <p className="px-1 text-xs text-muted-foreground">
        {gt`${{ name: props.botName }} can only save drafts. Every email requires your click on Send email in chat.`}
      </p>
      {error !== null ? (
        <p role="alert" className="text-sm text-destructive" data-gmail-connect-error>
          {error}
        </p>
      ) : null}
    </div>
  );
}
