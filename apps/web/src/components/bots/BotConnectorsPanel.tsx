import {
  CUSTOM_CONNECTOR_TRANSPORTS,
  presentConnectors,
  type BotConnector,
  type BuiltinConnectorId,
  type CustomConnectorTransport,
} from "@t3tools/bots/connectors";
import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  BotIcon,
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloudIcon,
  CreditCardIcon,
  LoaderCircleIcon,
  MailIcon,
  NetworkIcon,
  PlugIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
  Trash2Icon,
  TrendingUpIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { EmailConnectCards } from "./EmailConnectCards.tsx";
import { closeBotInspector } from "./botChromeStore.ts";
import { connectBotConnector, disconnectBotConnector, loadBotConnectors } from "./botRegistry.ts";
import { askBotToSetUpConnector } from "./botSetupPrompt.ts";

type ConnectorPage =
  | { readonly kind: "list" }
  | { readonly kind: "builtin"; readonly id: BuiltinConnectorId }
  | { readonly kind: "add-custom" }
  | { readonly kind: "custom"; readonly id: string };

type CategoryFilter = "all" | "connected" | "email" | "finance" | "infra" | "custom";

const BUILTIN_CATEGORY: Record<
  BuiltinConnectorId,
  Exclude<CategoryFilter, "all" | "connected" | "custom">
> = {
  email: "email",
  stripe: "finance",
  revenuecat: "finance",
  tailscale: "infra",
  cloudflare: "infra",
};

/**
 * Grok Bot-style Connectors panel with live verified connection state, per-connector setup
 * forms, live credential verification, custom connectors (MCP / HTTP API / stdio), and
 * "Ask bot to help set up". No connector is ever connected by a fake switch.
 */
export function BotConnectorsPanel(props: {
  readonly handle: string;
  readonly botName: string;
  readonly threadId: string | null;
  readonly environmentId: EnvironmentId;
  readonly layout?: "panel" | "settings";
}) {
  const gt = useGT();
  const canWrite = useEnvironmentScope(usePrimaryEnvironmentId(), AuthSettingsWriteScope);
  const [connectors, setConnectors] = useState<readonly BotConnector[]>(() =>
    presentConnectors([]),
  );
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [page, setPage] = useState<ConnectorPage>({ kind: "list" });
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const isSettings = props.layout === "settings";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads live verified connector state from the server for the active bot
  useEffect(() => {
    let cancelled = false;
    void loadBotConnectors(props.handle, props.environmentId).then((list) => {
      if (cancelled) return;
      setLoading(false);
      if (list === null) {
        setLoadFailed(true);
        return;
      }
      setLoadFailed(false);
      setConnectors(list);
    });
    return () => {
      cancelled = true;
    };
  }, [props.environmentId, props.handle]);

  const connectedCount = connectors.filter((c) => c.connected).length;

  const askBot = (prompt: string) => {
    if (props.threadId === null) return;
    askBotToSetUpConnector(props.threadId, prompt);
    closeBotInspector();
  };

  if (page.kind === "list") {
    const query = search.trim().toLowerCase();
    const filtered = connectors.filter((connector) => {
      if (category === "connected" && !connector.connected) return false;
      if (category === "custom" && connector.kind !== "custom") return false;
      if (
        category !== "all" &&
        category !== "connected" &&
        category !== "custom" &&
        (connector.kind !== "builtin" ||
          BUILTIN_CATEGORY[connector.id as BuiltinConnectorId] !== category)
      ) {
        return false;
      }
      if (query.length === 0) return true;
      return `${connector.name} ${connector.description} ${connector.account ?? ""}`
        .toLowerCase()
        .includes(query);
    });

    const categories: ReadonlyArray<readonly [CategoryFilter, string]> = [
      ["all", gt`All`],
      ["connected", gt`Connected`],
      ["email", gt`Email`],
      ["finance", gt`Finance`],
      ["infra", gt`Infra`],
      ["custom", gt`Custom`],
    ];

    return (
      <div className="flex flex-col gap-3" data-bot-connectors>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground" data-connectors-count>
              {connectedCount === 1 ? gt`1 connected` : gt`${{ count: connectedCount }} connected`}
            </span>
            {loading ? (
              <LoaderCircleIcon
                aria-hidden
                className="size-3.5 animate-spin text-muted-foreground"
              />
            ) : null}
          </div>
          <Button
            type="button"
            size="xs-pill"
            variant="outline"
            disabled={!canWrite}
            onClick={() => setPage({ kind: "add-custom" })}
            data-add-connector-button
          >
            <PlusIcon aria-hidden className="size-3.5" />
            {gt`Add connector`}
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <SearchIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <Input
            size="sm"
            aria-label={gt`Search connectors`}
            placeholder={gt`Search apps and connectors`}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        </div>

        <div className="flex flex-wrap gap-1" role="tablist" aria-label={gt`Connector categories`}>
          {categories.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={category === id}
              className={cn(
                "rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                category === id
                  ? "bg-foreground text-background"
                  : "bg-muted/70 text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
              onClick={() => setCategory(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {loadFailed ? (
          <p role="alert" className="text-xs text-destructive">
            {gt`Could not load connector status from the server.`}
          </p>
        ) : null}

        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 px-4 py-6 text-center text-xs text-muted-foreground">
            {category === "connected"
              ? gt`No connectors are connected yet. Pick an app to set it up.`
              : gt`No matching connectors.`}
          </div>
        ) : (
          <div
            className={cn("grid gap-2", isSettings ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1")}
          >
            {filtered.map((connector) => (
              <button
                key={connector.id}
                type="button"
                data-connector-card={connector.id}
                data-connector-connected={connector.connected ? "true" : "false"}
                className="group flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background px-3 py-2.5 text-left transition-colors hover:border-border hover:bg-accent/50"
                onClick={() =>
                  setPage(
                    connector.kind === "builtin"
                      ? { kind: "builtin", id: connector.id as BuiltinConnectorId }
                      : { kind: "custom", id: connector.id },
                  )
                }
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <ConnectorIcon id={connector.id} kind={connector.kind} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{connector.name}</span>
                      {connector.connected ? (
                        <span
                          aria-label={gt`Connected`}
                          className="size-2 shrink-0 rounded-full bg-success"
                        />
                      ) : null}
                    </div>
                    <span className="block truncate text-xs text-muted-foreground">
                      {connector.connected && connector.account
                        ? connector.account
                        : connector.description ||
                          (connector.endpointUrl ?? connector.command ?? gt`Custom connector`)}
                    </span>
                  </div>
                </div>
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center gap-0.5 rounded-full px-2.5 py-1 text-xs font-medium",
                    connector.connected
                      ? "bg-success/12 text-success-foreground"
                      : "bg-muted text-foreground group-hover:bg-background",
                  )}
                >
                  {connector.connected ? gt`Connected` : gt`Connect`}
                  <ChevronRightIcon aria-hidden className="size-3 opacity-60" />
                </span>
              </button>
            ))}
          </div>
        )}

        <p className="flex items-center gap-1.5 px-0.5 text-2xs text-muted-foreground">
          <ShieldCheckIcon aria-hidden className="size-3.5 shrink-0" />
          {gt`Credentials are verified live and stored only in the secret store.`}
        </p>
      </div>
    );
  }

  if (page.kind === "add-custom") {
    return (
      <CustomConnectorForm
        handle={props.handle}
        botName={props.botName}
        threadId={props.threadId}
        environmentId={props.environmentId}
        canWrite={canWrite}
        onBack={() => setPage({ kind: "list" })}
        onSaved={(next) => {
          setConnectors(next);
          setPage({ kind: "list" });
        }}
        onAskBot={askBot}
      />
    );
  }

  if (page.kind === "custom") {
    const custom = connectors.find((c) => c.kind === "custom" && c.id === page.id);
    if (custom === undefined) {
      return (
        <div className="flex flex-col gap-3">
          <BackButton onClick={() => setPage({ kind: "list" })} />
          <p className="text-sm text-muted-foreground">{gt`This connector was removed.`}</p>
        </div>
      );
    }
    return (
      <CustomConnectorDetail
        connector={custom}
        handle={props.handle}
        botName={props.botName}
        threadId={props.threadId}
        environmentId={props.environmentId}
        canWrite={canWrite}
        onBack={() => setPage({ kind: "list" })}
        onUpdated={(next) => {
          setConnectors(next);
          setPage({ kind: "list" });
        }}
        onAskBot={askBot}
      />
    );
  }

  const active = connectors.find((c) => c.id === page.id);

  return (
    <div className="flex flex-col gap-3.5" data-bot-connector-setup={page.id}>
      <BackButton onClick={() => setPage({ kind: "list" })} />

      {page.id === "email" ? (
        <GmailSetupView
          connector={active}
          handle={props.handle}
          botName={props.botName}
          threadId={props.threadId}
          environmentId={props.environmentId}
          canWrite={canWrite}
          onUpdated={setConnectors}
          onAskBot={askBot}
        />
      ) : (
        <CredentialConnectorSetupView
          id={page.id}
          connector={active}
          handle={props.handle}
          botName={props.botName}
          threadId={props.threadId}
          environmentId={props.environmentId}
          canWrite={canWrite}
          onUpdated={setConnectors}
          onAskBot={askBot}
        />
      )}
    </div>
  );
}

function BackButton(props: { readonly onClick: () => void }) {
  return (
    <button
      type="button"
      className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
      onClick={props.onClick}
    >
      <ChevronLeftIcon aria-hidden className="size-4" />
      <T>Connectors</T>
    </button>
  );
}

function GmailSetupView(props: {
  readonly connector: BotConnector | undefined;
  readonly handle: string;
  readonly botName: string;
  readonly threadId: string | null;
  readonly environmentId: EnvironmentId;
  readonly canWrite: boolean;
  readonly onUpdated: (connectors: readonly BotConnector[]) => void;
  readonly onAskBot: (prompt: string) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2.5">
        <ConnectorIcon id="email" kind="builtin" />
        <div>
          <h2 className="text-sm font-semibold">{gt`Gmail`}</h2>
          <p className="text-xs text-muted-foreground">
            {gt`Google OAuth with automatic loopback port`}
          </p>
        </div>
      </div>

      <EmailConnectCards
        handle={props.handle}
        botName={props.botName}
        environmentId={props.environmentId}
        canWrite={props.canWrite}
        connected={props.connector?.connected === true}
        account={props.connector?.account ?? null}
        scopes={props.connector?.scopes ?? []}
        padded={false}
        onUpdated={props.onUpdated}
      />

      <div className="rounded-xl border border-border/60 bg-muted/30 p-3 text-xs">
        <p className="font-medium text-foreground">{gt`Bot capabilities`}</p>
        <ul className="mt-1.5 flex flex-col gap-1 text-muted-foreground">
          <li>• {gt`Read, list, and search your inbox (email_list, email_search, email_read)`}</li>
          <li>• {gt`Draft emails (email_send): human click on Send email always required`}</li>
        </ul>
      </div>

      <p className="text-xs text-muted-foreground">
        {gt`Uses a Google Desktop OAuth client (bot-gmail-oauth-client-id and bot-gmail-oauth-client-secret in the secret store) with an automatic free 127.0.0.1 callback port.`}
      </p>

      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!props.canWrite || props.threadId === null}
        onClick={() =>
          props.onAskBot(
            gt`Help me set up or troubleshoot the Gmail connector for you. Walk me through Google Auth Platform (Desktop OAuth client, Gmail API enabled, gmail.readonly and gmail.send scopes). Never ask me to paste client secrets or tokens in chat.`,
          )
        }
      >
        <BotIcon aria-hidden className="size-3.5" />
        {gt`Ask ${{ name: props.botName }} to help set up`}
      </Button>
    </div>
  );
}

function CredentialConnectorSetupView(props: {
  readonly id: Exclude<BuiltinConnectorId, "email">;
  readonly connector: BotConnector | undefined;
  readonly handle: string;
  readonly botName: string;
  readonly threadId: string | null;
  readonly environmentId: EnvironmentId;
  readonly canWrite: boolean;
  readonly onUpdated: (connectors: readonly BotConnector[]) => void;
  readonly onAskBot: (prompt: string) => void;
}) {
  const gt = useGT();
  const connected = props.connector?.connected === true;
  const account = props.connector?.account ?? null;
  const meta = connectorMeta(gt, props.id);

  // Per-connector form inputs (stored in memory only until submitted over authenticated HTTPS/local HTTP to ServerSecretStore).
  const [stripeKey, setStripeKey] = useState("");
  const [rcKey, setRcKey] = useState("");
  const [rcProjectId, setRcProjectId] = useState("");
  const [tsMode, setTsMode] = useState<"oauth" | "apiKey">("oauth");
  const [tsApiKey, setTsApiKey] = useState("");
  const [tsClientId, setTsClientId] = useState("");
  const [tsClientSecret, setTsClientSecret] = useState("");
  const [tsTailnet, setTsTailnet] = useState("-");
  const [cfToken, setCfToken] = useState("");
  const [cfAccountId, setCfAccountId] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!props.canWrite || submitting) return;
    setSubmitting(true);
    setError(null);
    setSuccessNote(null);

    let payload: Record<string, unknown>;
    switch (props.id) {
      case "stripe":
        payload = { apiKey: stripeKey };
        break;
      case "revenuecat":
        payload = { apiKey: rcKey, projectId: rcProjectId };
        break;
      case "tailscale":
        payload =
          tsMode === "apiKey"
            ? { apiKey: tsApiKey, tailnet: tsTailnet }
            : {
                oauthClientId: tsClientId,
                oauthClientSecret: tsClientSecret,
                tailnet: tsTailnet,
              };
        break;
      case "cloudflare":
        payload = { apiToken: cfToken, accountId: cfAccountId };
        break;
    }

    const result = await connectBotConnector(props.handle, props.id, payload, props.environmentId);
    setSubmitting(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    // Clear secret fields from React state immediately after verified persistence.
    setStripeKey("");
    setRcKey("");
    setTsApiKey("");
    setTsClientSecret("");
    setCfToken("");
    setSuccessNote(
      result.account
        ? gt`Verified and connected (${{ account: result.account }}).`
        : gt`Verified and connected.`,
    );
    props.onUpdated(result.connectors);
  };

  const disconnect = async () => {
    if (!props.canWrite || disconnecting) return;
    setDisconnecting(true);
    setError(null);
    setSuccessNote(null);
    const result = await disconnectBotConnector(props.handle, props.id, props.environmentId);
    setDisconnecting(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    props.onUpdated(result.connectors);
  };

  const canSubmit = (() => {
    if (!props.canWrite || submitting) return false;
    switch (props.id) {
      case "stripe":
        return stripeKey.trim().length > 0;
      case "revenuecat":
        return rcKey.trim().length > 0 && rcProjectId.trim().length > 0;
      case "tailscale":
        return tsMode === "apiKey"
          ? tsApiKey.trim().length > 0
          : tsClientId.trim().length > 0 && tsClientSecret.trim().length > 0;
      case "cloudflare":
        return cfToken.trim().length > 0;
    }
  })();

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <ConnectorIcon id={props.id} kind="builtin" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold">{meta.name}</h2>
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
            <p className="text-xs text-muted-foreground">
              {connected && account ? account : meta.summary}
            </p>
          </div>
        </div>
        {connected ? (
          <Button
            type="button"
            size="xs-pill"
            variant="destructive-outline"
            disabled={!props.canWrite || disconnecting}
            onClick={() => void disconnect()}
          >
            {gt`Disconnect`}
          </Button>
        ) : null}
      </div>

      <form
        className="flex flex-col gap-2.5 rounded-xl border border-border/70 bg-background p-3.5"
        onSubmit={(event) => void submit(event)}
      >
        <p className="text-xs font-medium text-foreground">
          {connected ? gt`Update credentials` : gt`Connect ${{ name: meta.name }}`}
        </p>

        {props.id === "stripe" ? (
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground">{gt`Stripe API key (restricted key recommended)`}</span>
            <Input
              size="sm"
              type="password"
              autoComplete="off"
              placeholder={gt`rk_live_... or sk_test_...`}
              value={stripeKey}
              disabled={!props.canWrite || submitting}
              onChange={(event) => setStripeKey(event.currentTarget.value)}
            />
          </label>
        ) : null}

        {props.id === "revenuecat" ? (
          <>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">{gt`RevenueCat v2 Secret API key`}</span>
              <Input
                size="sm"
                type="password"
                autoComplete="off"
                placeholder="sk_..."
                value={rcKey}
                disabled={!props.canWrite || submitting}
                onChange={(event) => setRcKey(event.currentTarget.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">{gt`Project ID`}</span>
              <Input
                size="sm"
                autoComplete="off"
                placeholder="proj1a2b3c4d"
                value={rcProjectId}
                disabled={!props.canWrite || submitting}
                onChange={(event) => setRcProjectId(event.currentTarget.value)}
              />
            </label>
          </>
        ) : null}

        {props.id === "tailscale" ? (
          <>
            <div className="flex gap-1 rounded-lg bg-muted/60 p-0.5 text-xs">
              <button
                type="button"
                className={cn(
                  "flex-1 rounded-md px-2 py-1 font-medium transition-colors",
                  tsMode === "oauth"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setTsMode("oauth")}
              >
                {gt`OAuth Client`}
              </button>
              <button
                type="button"
                className={cn(
                  "flex-1 rounded-md px-2 py-1 font-medium transition-colors",
                  tsMode === "apiKey"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setTsMode("apiKey")}
              >
                {gt`API Key`}
              </button>
            </div>
            {tsMode === "oauth" ? (
              <>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{gt`OAuth Client ID`}</span>
                  <Input
                    size="sm"
                    autoComplete="off"
                    placeholder="k..."
                    value={tsClientId}
                    disabled={!props.canWrite || submitting}
                    onChange={(event) => setTsClientId(event.currentTarget.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{gt`OAuth Client Secret`}</span>
                  <Input
                    size="sm"
                    type="password"
                    autoComplete="off"
                    placeholder="tskey-client-..."
                    value={tsClientSecret}
                    disabled={!props.canWrite || submitting}
                    onChange={(event) => setTsClientSecret(event.currentTarget.value)}
                  />
                </label>
              </>
            ) : (
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{gt`Tailscale API Access Token`}</span>
                <Input
                  size="sm"
                  type="password"
                  autoComplete="off"
                  placeholder="tskey-api-..."
                  value={tsApiKey}
                  disabled={!props.canWrite || submitting}
                  onChange={(event) => setTsApiKey(event.currentTarget.value)}
                />
              </label>
            )}
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">{gt`Tailnet (use "-" for default)`}</span>
              <Input
                size="sm"
                autoComplete="off"
                placeholder="-"
                value={tsTailnet}
                disabled={!props.canWrite || submitting}
                onChange={(event) => setTsTailnet(event.currentTarget.value)}
              />
            </label>
          </>
        ) : null}

        {props.id === "cloudflare" ? (
          <>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">{gt`Cloudflare User API Token`}</span>
              <Input
                size="sm"
                type="password"
                autoComplete="off"
                placeholder={gt`Paste scoped API token`}
                value={cfToken}
                disabled={!props.canWrite || submitting}
                onChange={(event) => setCfToken(event.currentTarget.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">{gt`Account ID (optional, needed for Workers)`}</span>
              <Input
                size="sm"
                autoComplete="off"
                placeholder={gt`Optional 32-char account id`}
                value={cfAccountId}
                disabled={!props.canWrite || submitting}
                onChange={(event) => setCfAccountId(event.currentTarget.value)}
              />
            </label>
          </>
        ) : null}

        {error !== null ? (
          <p role="alert" className="text-xs text-destructive" data-connector-error>
            {error}
          </p>
        ) : null}

        {successNote !== null ? (
          <p className="text-xs text-success-foreground" data-connector-success>
            {successNote}
          </p>
        ) : null}

        <Button type="submit" size="sm" disabled={!canSubmit}>
          {submitting ? (
            <>
              <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
              {gt`Verifying...`}
            </>
          ) : connected ? (
            gt`Verify & Update`
          ) : (
            gt`Verify & Connect`
          )}
        </Button>
      </form>

      <div className="rounded-xl border border-border/60 bg-muted/30 p-3 text-xs">
        <p className="font-medium text-foreground">{gt`Bot tools unlocked`}</p>
        <ul className="mt-1.5 flex flex-col gap-1 text-muted-foreground">
          {meta.tools.map((tool) => (
            <li key={tool}>• {tool}</li>
          ))}
        </ul>
      </div>

      <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">{gt`How to get credentials`}</p>
        <ol className="flex list-decimal flex-col gap-1 ps-4">
          {meta.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>

      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!props.canWrite || props.threadId === null}
        onClick={() =>
          props.onAskBot(
            gt`Help me set up the ${{ name: meta.name }} connector for you. Walk me through creating the credential in the ${{ name: meta.name }} dashboard so I can paste it into the Connectors setup form. Never ask me to paste the secret into this chat.`,
          )
        }
      >
        <BotIcon aria-hidden className="size-3.5" />
        {gt`Ask ${{ name: props.botName }} to help set up`}
      </Button>
    </div>
  );
}

function CustomConnectorForm(props: {
  readonly handle: string;
  readonly botName: string;
  readonly threadId: string | null;
  readonly environmentId: EnvironmentId;
  readonly canWrite: boolean;
  readonly onBack: () => void;
  readonly onSaved: (connectors: readonly BotConnector[]) => void;
  readonly onAskBot: (prompt: string) => void;
}) {
  const gt = useGT();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [transport, setTransport] = useState<CustomConnectorTransport>("mcp-http");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [command, setCommand] = useState("");
  const [headerName, setHeaderName] = useState("Authorization");
  const [secretValue, setSecretValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!props.canWrite || submitting) return;
    setSubmitting(true);
    setError(null);
    const result = await connectBotConnector(
      props.handle,
      "custom",
      {
        name,
        description,
        transport,
        ...(transport === "stdio" ? { command } : { endpointUrl }),
        ...(secretValue.trim().length > 0
          ? { headerName: headerName.trim() || "Authorization", secretValue }
          : {}),
      },
      props.environmentId,
    );
    setSubmitting(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSecretValue("");
    props.onSaved(result.connectors);
  };

  return (
    <div className="flex flex-col gap-3" data-custom-connector-form>
      <BackButton onClick={props.onBack} />
      <div className="flex items-center gap-2.5">
        <ConnectorIcon id="custom" kind="custom" />
        <div>
          <h2 className="text-sm font-semibold">{gt`Add custom connector`}</h2>
          <p className="text-xs text-muted-foreground">
            {gt`Connect an MCP server, HTTP API, or local stdio tool.`}
          </p>
        </div>
      </div>

      <form
        className="flex flex-col gap-2.5 rounded-xl border border-border/70 bg-background p-3.5"
        onSubmit={(event) => void submit(event)}
      >
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">{gt`Name`}</span>
          <Input
            size="sm"
            maxLength={40}
            placeholder={gt`e.g. Linear MCP, Internal API`}
            value={name}
            disabled={!props.canWrite || submitting}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">{gt`Description`}</span>
          <Input
            size="sm"
            maxLength={160}
            placeholder={gt`What this connector gives your bot`}
            value={description}
            disabled={!props.canWrite || submitting}
            onChange={(event) => setDescription(event.currentTarget.value)}
          />
        </label>

        <div className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">{gt`Transport`}</span>
          <div className="flex gap-1 rounded-lg bg-muted/60 p-0.5">
            {CUSTOM_CONNECTOR_TRANSPORTS.map((mode) => (
              <button
                key={mode}
                type="button"
                className={cn(
                  "flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors",
                  transport === mode
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setTransport(mode)}
              >
                {mode === "mcp-http"
                  ? gt`MCP HTTP`
                  : mode === "http-api"
                    ? gt`HTTP API`
                    : gt`Stdio`}
              </button>
            ))}
          </div>
        </div>

        {transport === "stdio" ? (
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground">{gt`Command`}</span>
            <Input
              size="sm"
              placeholder={gt`npx -y @modelcontextprotocol/server-...`}
              value={command}
              disabled={!props.canWrite || submitting}
              onChange={(event) => setCommand(event.currentTarget.value)}
            />
          </label>
        ) : (
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground">{gt`Endpoint URL`}</span>
            <Input
              size="sm"
              placeholder="https://api.example.com/mcp"
              value={endpointUrl}
              disabled={!props.canWrite || submitting}
              onChange={(event) => setEndpointUrl(event.currentTarget.value)}
            />
          </label>
        )}

        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground">{gt`Auth header (optional)`}</span>
            <Input
              size="sm"
              placeholder={gt`Authorization`}
              value={headerName}
              disabled={!props.canWrite || submitting}
              onChange={(event) => setHeaderName(event.currentTarget.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground">{gt`Secret token (optional)`}</span>
            <Input
              size="sm"
              type="password"
              autoComplete="off"
              placeholder={gt`Bearer ... or API key`}
              value={secretValue}
              disabled={!props.canWrite || submitting}
              onChange={(event) => setSecretValue(event.currentTarget.value)}
            />
          </label>
        </div>

        {error !== null ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          size="sm"
          disabled={
            !props.canWrite ||
            submitting ||
            name.trim() === "" ||
            (transport === "stdio" ? command.trim() === "" : endpointUrl.trim() === "")
          }
        >
          {submitting ? gt`Saving...` : gt`Save connector`}
        </Button>
      </form>

      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!props.canWrite || props.threadId === null}
        onClick={() =>
          props.onAskBot(
            gt`Help me set up a custom connector for you using t3_bot_add_connector. Ask me which app or MCP server I want to connect, configure its name, transport, and endpoint URL, and tell me what secret header to paste into the Connectors panel (never in chat).`,
          )
        }
      >
        <BotIcon aria-hidden className="size-3.5" />
        {gt`Ask ${{ name: props.botName }} to help set up`}
      </Button>
    </div>
  );
}

function CustomConnectorDetail(props: {
  readonly connector: BotConnector;
  readonly handle: string;
  readonly botName: string;
  readonly threadId: string | null;
  readonly environmentId: EnvironmentId;
  readonly canWrite: boolean;
  readonly onBack: () => void;
  readonly onUpdated: (connectors: readonly BotConnector[]) => void;
  readonly onAskBot: (prompt: string) => void;
}) {
  const gt = useGT();
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    if (!props.canWrite || removing) return;
    setRemoving(true);
    setError(null);
    const result = await disconnectBotConnector(
      props.handle,
      props.connector.id,
      props.environmentId,
    );
    setRemoving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    props.onUpdated(result.connectors);
  };

  return (
    <div className="flex flex-col gap-3" data-bot-connector-setup={props.connector.id}>
      <BackButton onClick={props.onBack} />
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <ConnectorIcon id={props.connector.id} kind="custom" />
          <div>
            <h2 className="text-sm font-semibold">{props.connector.name}</h2>
            <p className="text-xs text-muted-foreground">
              {props.connector.description || gt`Custom connector`}
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="xs-pill"
          variant="destructive-outline"
          disabled={!props.canWrite || removing}
          onClick={() => void remove()}
        >
          <Trash2Icon aria-hidden className="size-3" />
          {gt`Remove`}
        </Button>
      </div>

      <div className="flex flex-col gap-1.5 rounded-xl border border-border/70 bg-background p-3 text-xs">
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">{gt`Transport`}</span>
          <span className="font-mono">{props.connector.transport ?? "custom"}</span>
        </div>
        {props.connector.endpointUrl ? (
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">{gt`Endpoint`}</span>
            <span className="truncate font-mono">{props.connector.endpointUrl}</span>
          </div>
        ) : null}
        {props.connector.command ? (
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">{gt`Command`}</span>
            <span className="truncate font-mono">{props.connector.command}</span>
          </div>
        ) : null}
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">{gt`Secret`}</span>
          <span>
            {props.connector.hasSecret
              ? gt`Stored in secret store (${{ header: props.connector.headerName ?? "Authorization" }})`
              : gt`None configured`}
          </span>
        </div>
      </div>

      {error !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!props.canWrite || props.threadId === null}
        onClick={() =>
          props.onAskBot(
            gt`Help me verify or update the custom connector "${{ name: props.connector.name }}".`,
          )
        }
      >
        <BotIcon aria-hidden className="size-3.5" />
        {gt`Ask ${{ name: props.botName }} to help`}
      </Button>
    </div>
  );
}

function ConnectorIcon(props: { readonly id: string; readonly kind: "builtin" | "custom" }) {
  if (props.id === "email") {
    return (
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-error-surface text-error-foreground shadow-2xs">
        <MailIcon aria-hidden className="size-4" />
      </span>
    );
  }
  if (props.id === "stripe") {
    return (
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-info/14 text-info-foreground shadow-2xs">
        <CreditCardIcon aria-hidden className="size-4" />
      </span>
    );
  }
  if (props.id === "revenuecat") {
    return (
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-destructive/12 text-destructive-foreground shadow-2xs">
        <TrendingUpIcon aria-hidden className="size-4" />
      </span>
    );
  }
  if (props.id === "tailscale") {
    return (
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-foreground text-background shadow-2xs">
        <NetworkIcon aria-hidden className="size-4" />
      </span>
    );
  }
  if (props.id === "cloudflare") {
    return (
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-warning-surface text-warning-foreground shadow-2xs">
        <CloudIcon aria-hidden className="size-4" />
      </span>
    );
  }
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted text-muted-foreground">
      <PlugIcon aria-hidden className="size-4" />
    </span>
  );
}

function connectorMeta(
  gt: ReturnType<typeof useGT>,
  id: Exclude<BuiltinConnectorId, "email">,
): {
  readonly name: string;
  readonly summary: string;
  readonly tools: readonly string[];
  readonly steps: readonly string[];
} {
  switch (id) {
    case "stripe":
      return {
        name: gt`Stripe`,
        summary: gt`Verified live against Stripe API.`,
        tools: [
          gt`stripe_balance: read available and pending balance`,
          gt`stripe_customers: search and list customers`,
          gt`stripe_charges: inspect recent payments`,
          gt`stripe_refund: propose refund (human approval required)`,
        ],
        steps: [
          gt`Open Stripe Dashboard → Developers → API keys.`,
          gt`Create a Restricted Key (rk_live_ or rk_test_) with Read access for Balance, Customers, and Charges.`,
          gt`Paste it above and click Verify & Connect.`,
        ],
      };
    case "revenuecat":
      return {
        name: gt`RevenueCat`,
        summary: gt`Verified live against RevenueCat v2 API.`,
        tools: [
          gt`revenuecat_overview: MRR, active subscriptions, and revenue metrics`,
          gt`revenuecat_subscriber: inspect customer entitlements and status`,
        ],
        steps: [
          gt`Open RevenueCat → Project settings → API keys → New secret API key.`,
          gt`Select API Version V2 and copy both the Secret Key and your Project ID.`,
          gt`Paste them above and click Verify & Connect.`,
        ],
      };
    case "tailscale":
      return {
        name: gt`Tailscale`,
        summary: gt`Verified live against Tailscale API.`,
        tools: [gt`tailscale_devices: list tailnet devices, IPs, OS, and online status`],
        steps: [
          gt`Open Tailscale Admin Console → Settings → Trust credentials (OAuth) or Keys (API token).`,
          gt`Grant devices:core:read scope and generate the credential.`,
          gt`Paste it above (keep "-" for your default tailnet) and click Verify & Connect.`,
        ],
      };
    case "cloudflare":
      return {
        name: gt`Cloudflare`,
        summary: gt`Verified live via Cloudflare /user/tokens/verify.`,
        tools: [
          gt`cloudflare_zones: list DNS zones and statuses`,
          gt`cloudflare_dns_records: inspect DNS records in any zone`,
          gt`cloudflare_workers: list Workers scripts (with Account ID)`,
        ],
        steps: [
          gt`Open Cloudflare Dashboard → My Profile → API Tokens → Create Token.`,
          gt`Scope permissions to the zones and accounts this bot should inspect.`,
          gt`Paste the token above and click Verify & Connect.`,
        ],
      };
  }
}
