import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronLeftIcon } from "lucide-react";
import { useState } from "react";

import { usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";

import { EmailConnectCards } from "./EmailConnectCards.tsx";
import { askBotToSetUpConnector } from "./botSetupPrompt.ts";
import { closeBotInspector } from "./botChromeStore.ts";

type ConnectorPage = "list" | "gmail" | "stripe" | "revenuecat" | "tailscale" | "cloudflare";

const CATALOG = ["gmail", "stripe", "revenuecat", "tailscale", "cloudflare"] as const;

/**
 * Connectors is a list you open. Each one has its own setup. A switch never
 * marks Stripe, RevenueCat, Tailscale, Cloudflare, or Gmail connected.
 */
export function BotConnectorsPanel(props: {
  readonly handle: string;
  readonly botName: string;
  readonly threadId: string | null;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const canWrite = useEnvironmentScope(usePrimaryEnvironmentId(), AuthSettingsWriteScope);
  const [page, setPage] = useState<ConnectorPage>("list");
  if (page === "list") {
    return (
      <div className="flex flex-col gap-2" data-bot-connectors>
        {CATALOG.map((id) => {
          const entry = catalogEntry(gt, id);
          return (
            <button
              key={id}
              type="button"
              className="flex items-center justify-between gap-3 rounded-xl border border-border/70 px-3 py-3 text-left hover:bg-accent"
              onClick={() => setPage(id)}
            >
              <span className="min-w-0">
                <span className="block text-sm font-medium">{entry.name}</span>
                <span className="block text-xs text-muted-foreground">{entry.line}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{gt`Set up`}</span>
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3" data-bot-connector-setup={page}>
      <button
        type="button"
        className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        onClick={() => setPage("list")}
      >
        <ChevronLeftIcon aria-hidden className="size-4" />
        <T>Connectors</T>
      </button>
      {page === "gmail" ? (
        <EmailConnectCards
          handle={props.handle}
          botName={props.botName}
          environmentId={props.environmentId}
          canWrite={canWrite}
          padded={false}
        />
      ) : (
        <SetupSteps
          id={page}
          botName={props.botName}
          threadId={props.threadId}
          canWrite={canWrite}
        />
      )}
    </div>
  );
}

function SetupSteps(props: {
  readonly id: Exclude<ConnectorPage, "list" | "gmail">;
  readonly botName: string;
  readonly threadId: string | null;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const copy = setupCopy(gt, props.id);
  const ask = () => {
    if (props.threadId === null) return;
    askBotToSetUpConnector(
      props.threadId,
      gt`Help me set up ${{ name: copy.name }} for you. Walk me through the dashboard. The secret belongs in the secret store as ${{ secret: copy.secret }}, never in this chat and never on the connector row. Stop when I have created it. Do not ask me to paste it here.`,
    );
    closeBotInspector();
  };
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium">{copy.name}</h2>
      <p className="text-sm text-muted-foreground">{copy.summary}</p>
      <ol className="flex list-decimal flex-col gap-2 ps-4 text-sm">
        {copy.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">
        {gt`Secret name: ${{ secret: copy.secret }}. A switch does not connect this.`}
      </p>
      <button
        type="button"
        className="rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
        disabled={!props.canWrite || props.threadId === null}
        onClick={ask}
      >
        {gt`Ask ${{ name: props.botName }} to set this up`}
      </button>
    </section>
  );
}

function catalogEntry(gt: ReturnType<typeof useGT>, id: (typeof CATALOG)[number]) {
  switch (id) {
    case "gmail":
      return { name: gt`Gmail`, line: gt`Mail, after Google says yes.` };
    case "stripe":
      return { name: gt`Stripe`, line: gt`Payments and customers.` };
    case "revenuecat":
      return { name: gt`RevenueCat`, line: gt`Subscriptions and entitlements.` };
    case "tailscale":
      return { name: gt`Tailscale`, line: gt`This bot on your private network.` };
    case "cloudflare":
      return { name: gt`Cloudflare`, line: gt`DNS, tunnels, and the edge.` };
  }
}

function setupCopy(gt: ReturnType<typeof useGT>, id: Exclude<ConnectorPage, "list" | "gmail">) {
  const store = gt`Put it in the secret store under the name below.`;
  switch (id) {
    case "stripe":
      return {
        name: gt`Stripe`,
        secret: "bot-stripe-restricted-key",
        summary: gt`A restricted key from the Stripe dashboard. Not a switch.`,
        steps: [
          gt`Open Stripe, then Developers, then API keys.`,
          gt`Create a restricted key that can read what this bot needs.`,
          store,
        ],
      };
    case "revenuecat":
      return {
        name: gt`RevenueCat`,
        secret: "bot-revenuecat-secret-key",
        summary: gt`A secret API key from the RevenueCat project. Not a switch.`,
        steps: [
          gt`Open the RevenueCat project, then API keys.`,
          gt`Create a secret key, not the public SDK key.`,
          store,
        ],
      };
    case "tailscale":
      return {
        name: gt`Tailscale`,
        secret: "bot-tailscale-auth-key",
        summary: gt`An auth key so this bot can join your tailnet. Not a switch.`,
        steps: [
          gt`Open Tailscale, then Settings, then Keys.`,
          gt`Create an auth key for this bot.`,
          store,
        ],
      };
    case "cloudflare":
      return {
        name: gt`Cloudflare`,
        secret: "bot-cloudflare-api-token",
        summary: gt`An API token with only the permissions this bot needs. Not a switch.`,
        steps: [
          gt`Open Cloudflare, then My Profile, then API Tokens.`,
          gt`Create a token for the zones or accounts this bot should touch.`,
          store,
        ],
      };
  }
}
