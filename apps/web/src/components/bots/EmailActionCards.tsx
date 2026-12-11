import type { ConnectorActionView } from "@t3tools/bots/connectorActions";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg, useGT } from "gt-react";
import { MailIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { m } from "~/i18n/messages";

import { connectedBotHttp } from "./botRegistry.ts";

const addressList = (value: string) =>
  value
    .split(/[;,]/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

const draftSignature = (action: ConnectorActionView) =>
  `${action.status}|${action.to.join("\n")}|${action.cc.join("\n")}|${action.subject}|${action.body}`;

/**
 * Drafts the bot saved, and receipts for the ones the user sent.
 * The Send button is the only client call that delivers an email.
 */
export function useEmailActions(props: {
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly threadId: string;
}) {
  const [actions, setActions] = useState<readonly ConnectorActionView[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const reload = () =>
    connectedBotHttp({
      environmentId: props.environmentId,
      method: "GET",
      endpoint: { kind: "actions", handle: props.handle, threadId: props.threadId },
    }).then((result) => {
      const listed = (result.json as { readonly actions?: ConnectorActionView[] } | null)?.actions;
      if (result.ok && Array.isArray(listed)) setActions(listed);
      return result.ok;
    });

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
    return connectedBotHttp({
      environmentId: props.environmentId,
      method: "POST",
      endpoint: { kind, handle: props.handle, actionId },
    }).finally(() => {
      setBusyId(null);
      void reload();
    });
  };

  const save = (
    actionId: string,
    draft: {
      readonly to: readonly string[];
      readonly cc: readonly string[];
      readonly subject: string;
      readonly body: string;
    },
  ) =>
    connectedBotHttp({
      environmentId: props.environmentId,
      method: "POST",
      endpoint: { kind: "action-update", handle: props.handle, actionId },
      body: draft,
    }).then((result) => {
      void reload();
      return result.ok ? null : (result.error ?? m(msg("That draft could not be saved.")));
    });

  return { actions, busyId, post, save };
}

export function EmailDraftCard(props: {
  readonly action: ConnectorActionView;
  readonly busy: boolean;
  readonly canSend: boolean;
  readonly onSend: () => void;
  readonly onDecline: () => void;
  readonly onSave: (draft: {
    readonly to: readonly string[];
    readonly cc: readonly string[];
    readonly subject: string;
    readonly body: string;
  }) => Promise<string | null>;
}) {
  const gt = useGT();
  const action = props.action;
  const sent = action.status === "sent";
  const editable = action.status === "pending";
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
  // Older servers omit reply. `undefined !== null`, so the card must not read it.
  const replyMessages = action.reply?.messages ?? [];

  const save = async () => {
    if (!editable || !dirty) return null;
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

  return (
    <article
      className="overflow-hidden rounded-2xl border border-border bg-card text-card-foreground"
      data-email-action={action.status}
    >
      <header className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-sm text-muted-foreground">
        <MailIcon className="size-4 shrink-0" />
        <span className="truncate">
          {sent ? gt`Sent · ${{ to: toText }}` : gt`Mail Draft · ${{ to: toText }}`}
        </span>
      </header>
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        {replyMessages.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-xl bg-muted/50 px-3 py-2" data-email-thread>
            {replyMessages.map((message) => (
              <p
                key={`${message.from}\u0000${message.date}\u0000${message.snippet}`}
                className="text-muted-foreground"
              >
                <span className="font-medium text-foreground">{message.from}</span>
                {message.date === "" ? null : ` · ${message.date}`}
                {message.snippet === "" ? null : <span className="block">{message.snippet}</span>}
              </p>
            ))}
          </div>
        ) : null}
        {editable ? (
          <input
            aria-label={gt`Subject`}
            className="w-full bg-transparent font-semibold outline-none"
            value={subject}
            onBlur={() => void save()}
            onChange={(event) => {
              setSubject(event.target.value);
              setDirty(true);
            }}
          />
        ) : (
          <h3 className="font-semibold">{action.subject}</h3>
        )}
        <p className="text-muted-foreground">
          {gt`From`} {action.from ?? gt`the connected Gmail`}
        </p>
        {editable ? (
          <label className="flex flex-col gap-1 text-muted-foreground">
            {gt`To`}
            <input
              aria-label={gt`To`}
              className="w-full bg-transparent text-foreground outline-none"
              value={to}
              onBlur={() => void save()}
              onChange={(event) => {
                setTo(event.target.value);
                setDirty(true);
              }}
            />
          </label>
        ) : (
          <p className="text-muted-foreground">
            {gt`To`} {toText}
          </p>
        )}
        {editable || action.cc.length > 0 ? (
          editable ? (
            <label className="flex flex-col gap-1 text-muted-foreground">
              {gt`Cc`}
              <input
                aria-label={gt`Cc`}
                className="w-full bg-transparent text-foreground outline-none"
                value={cc}
                onBlur={() => void save()}
                onChange={(event) => {
                  setCc(event.target.value);
                  setDirty(true);
                }}
              />
            </label>
          ) : (
            <p className="text-muted-foreground">
              {gt`Cc`} {action.cc.join(", ")}
            </p>
          )
        ) : null}
        {editable ? (
          <textarea
            aria-label={gt`Body`}
            className="min-h-24 w-full resize-y bg-transparent whitespace-pre-wrap outline-none"
            rows={6}
            value={body}
            onBlur={() => void save()}
            onChange={(event) => {
              setBody(event.target.value);
              setDirty(true);
            }}
          />
        ) : (
          <p className="whitespace-pre-wrap">{action.body}</p>
        )}
        {action.error === null ? null : (
          <p className="text-destructive" data-email-action-error>
            {action.error}
          </p>
        )}
        {saveError === null ? null : (
          <p className="text-destructive" data-email-action-error>
            {saveError}
          </p>
        )}
        {sent ? null : (
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!props.canSend || props.busy || action.status === "sending"}
              onClick={() =>
                void save().then((error) => {
                  if (error === null) props.onSend();
                })
              }
            >
              {gt`Send email`}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={props.busy}
              onClick={props.onDecline}
            >
              {gt`Don't send`}
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}

export function EmailActionCards(props: {
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly threadId: string;
  readonly canSend: boolean;
}) {
  const loaded = useEmailActions(props);
  if (loaded.actions.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      {loaded.actions.map((action) => (
        <EmailDraftCard
          key={action.id}
          action={action}
          busy={loaded.busyId === action.id}
          canSend={props.canSend}
          onDecline={() => loaded.post("action-decline", action.id)}
          onSave={(draft) => loaded.save(action.id, draft)}
          onSend={() => loaded.post("action-send", action.id)}
        />
      ))}
    </div>
  );
}
