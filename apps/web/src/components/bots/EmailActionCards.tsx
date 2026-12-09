import type { ConnectorActionView } from "@t3tools/bots/connectorActions";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MailIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";

import { connectedBotHttp } from "./botRegistry.ts";

/**
 * Drafts the bot saved, and receipts for the ones the user sent.
 * The Send button is the only client call that delivers an email.
 */
export function EmailActionCards(props: {
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly threadId: string;
  readonly canSend: boolean;
}) {
  const gt = useGT();
  const [actions, setActions] = useState<readonly ConnectorActionView[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the timer keeps these cards in step with drafts stored on the server, and it stops when the chat unmounts
  useEffect(() => {
    let stopped = false;
    const load = () => {
      void connectedBotHttp({
        environmentId: props.environmentId,
        method: "GET",
        endpoint: { kind: "actions", handle: props.handle, threadId: props.threadId },
      }).then((result) => {
        if (stopped || !result.ok) return;
        const listed = (result.json as { readonly actions?: ConnectorActionView[] } | null)
          ?.actions;
        if (Array.isArray(listed)) setActions(listed);
      });
    };
    load();
    const timer = setInterval(load, 3000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [props.environmentId, props.handle, props.threadId]);

  const post = (kind: "action-send" | "action-decline", actionId: string) => {
    setBusyId(actionId);
    void connectedBotHttp({
      environmentId: props.environmentId,
      method: "POST",
      endpoint: { kind, handle: props.handle, actionId },
    }).finally(() => {
      setBusyId(null);
      void connectedBotHttp({
        environmentId: props.environmentId,
        method: "GET",
        endpoint: { kind: "actions", handle: props.handle, threadId: props.threadId },
      }).then((result) => {
        const listed = (result.json as { readonly actions?: ConnectorActionView[] } | null)
          ?.actions;
        if (result.ok && Array.isArray(listed)) setActions(listed);
      });
    });
  };

  if (actions.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      {actions.map((action) => {
        const sent = action.status === "sent";
        const to = action.to.join(", ");
        return (
          <article
            key={action.id}
            className="overflow-hidden rounded-2xl border border-border bg-card text-card-foreground"
            data-email-action={action.status}
          >
            <header className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-sm text-muted-foreground">
              <MailIcon className="size-4 shrink-0" />
              <span className="truncate">
                {sent ? gt`Mail Sent email · ${{ to }}` : gt`Mail Draft · ${{ to }}`}
              </span>
            </header>
            <div className="flex flex-col gap-3 px-4 py-3 text-sm">
              <h3 className="font-semibold">{action.subject}</h3>
              <p className="text-muted-foreground">
                {gt`From`} {action.from ?? gt`the connected Gmail`}
              </p>
              <p className="text-muted-foreground">
                {gt`To`} {to}
              </p>
              {action.cc.length > 0 ? (
                <p className="text-muted-foreground">
                  {gt`Cc`} {action.cc.join(", ")}
                </p>
              ) : null}
              <p className="whitespace-pre-wrap">{action.body}</p>
              {action.error === null ? null : (
                <p className="text-destructive" data-email-action-error>
                  {action.error}
                </p>
              )}
              {sent ? null : (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={!props.canSend || busyId === action.id || action.status === "sending"}
                    onClick={() => post("action-send", action.id)}
                  >
                    {gt`Send email`}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busyId === action.id}
                    onClick={() => post("action-decline", action.id)}
                  >
                    {gt`Don't send`}
                  </Button>
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
