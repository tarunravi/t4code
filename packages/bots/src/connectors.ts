import * as Schema from "effect/Schema";

/** Built-in connectors offered in setup. None can be connected by a boolean switch. */
export const BUILTIN_CONNECTOR_IDS = [
  "email",
  "stripe",
  "revenuecat",
  "tailscale",
  "cloudflare",
] as const;
export type BuiltinConnectorId = (typeof BUILTIN_CONNECTOR_IDS)[number];

/** Gmail is the only email provider. A grant is stored in the secret store, never as a flag. */
export const EMAIL_PROVIDER_IDS = ["gmail"] as const;
export type EmailProviderId = (typeof EMAIL_PROVIDER_IDS)[number];

export const CUSTOM_CONNECTOR_TRANSPORTS = ["mcp-http", "http-api", "stdio"] as const;
export type CustomConnectorTransport = (typeof CUSTOM_CONNECTOR_TRANSPORTS)[number];

/** One tool a connector exposes. Titles are display data. This never carries a credential. */
export const ConnectorActionSummary = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  approval: Schema.Boolean,
});
export type ConnectorActionSummary = typeof ConnectorActionSummary.Type;

export const CONNECTOR_CATEGORIES = ["email", "finance", "infra", "custom"] as const;
export type ConnectorCategory = (typeof CONNECTOR_CATEGORIES)[number];

export type ConnectorSurface = "gmail" | "credential" | "custom" | "discovered";

/**
 * Secret store keys for Gmail OAuth. Nothing here is written to bots.sqlite.
 */
export const EMAIL_OAUTH_CLIENT_SECRETS = {
  gmail: {
    clientId: "bot-gmail-oauth-client-id",
    clientSecret: "bot-gmail-oauth-client-secret",
    redirectUri: "bot-gmail-oauth-redirect-uri",
    refreshToken: "bot-gmail-oauth-refresh-token",
    accountEmail: "bot-gmail-oauth-email",
    scopes: "bot-gmail-oauth-scopes",
  },
} as const;

/** Secret store keys for every built-in connector. Secrets never live in bots.sqlite. */
export const CONNECTOR_SECRETS = {
  email: EMAIL_OAUTH_CLIENT_SECRETS.gmail,
  stripe: {
    apiKey: "bot-stripe-restricted-key",
    accountLabel: "bot-stripe-account-label",
  },
  revenuecat: {
    apiKey: "bot-revenuecat-v2-secret-key",
    projectId: "bot-revenuecat-project-id",
    accountLabel: "bot-revenuecat-account-label",
  },
  tailscale: {
    apiKey: "bot-tailscale-api-key",
    oauthClientId: "bot-tailscale-oauth-client-id",
    oauthClientSecret: "bot-tailscale-oauth-client-secret",
    tailnet: "bot-tailscale-tailnet",
    accountLabel: "bot-tailscale-account-label",
  },
  cloudflare: {
    apiToken: "bot-cloudflare-api-token",
    accountId: "bot-cloudflare-account-id",
    accountLabel: "bot-cloudflare-account-label",
  },
} as const;

export function customConnectorSecretName(connectorId: string): string {
  return `bot-custom-connector-${connectorId}-secret`;
}

export const CONNECTOR_SWITCH_ERROR = {
  email: "Email is not connected by a switch. Connect Gmail.",
  stripe: "Stripe is not connected by a switch. Enter and verify a Stripe API key.",
  revenuecat: "RevenueCat is not connected by a switch. Enter and verify a v2 secret API key.",
  tailscale: "Tailscale is not connected by a switch. Enter and verify a Tailscale credential.",
  cloudflare: "Cloudflare is not connected by a switch. Enter and verify an API token.",
} as const;

export const EMAIL_SWITCH_ERROR = CONNECTOR_SWITCH_ERROR.email;

export const BUILTIN_BOT_CONNECTORS = [
  {
    id: "email",
    name: "Gmail",
    description: "Read, search, and draft emails (human-approved send).",
    category: "email",
    actions: [
      { id: "email_list", title: "List messages", approval: false },
      { id: "email_search", title: "Search messages", approval: false },
      { id: "email_read", title: "Read a message", approval: false },
      { id: "email_send", title: "Draft an email", approval: true },
    ],
  },
  {
    id: "stripe",
    name: "Stripe",
    description: "Payments, balances, customers, and charges.",
    category: "finance",
    actions: [
      { id: "stripe_balance", title: "Read balance", approval: false },
      { id: "stripe_customers", title: "List customers", approval: false },
      { id: "stripe_charges", title: "List charges", approval: false },
      { id: "stripe_refund", title: "Propose a refund", approval: true },
    ],
  },
  {
    id: "revenuecat",
    name: "RevenueCat",
    description: "Subscriptions, revenue metrics, and subscribers.",
    category: "finance",
    actions: [
      { id: "revenuecat_overview", title: "Read revenue metrics", approval: false },
      { id: "revenuecat_subscriber", title: "Read a subscriber", approval: false },
    ],
  },
  {
    id: "tailscale",
    name: "Tailscale",
    description: "Tailnet devices and private network status.",
    category: "infra",
    actions: [{ id: "tailscale_devices", title: "List tailnet devices", approval: false }],
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    description: "Zones, DNS records, and Workers.",
    category: "infra",
    actions: [
      { id: "cloudflare_zones", title: "List zones", approval: false },
      { id: "cloudflare_dns_records", title: "List DNS records", approval: false },
      { id: "cloudflare_workers", title: "List Workers", approval: false },
    ],
  },
] as const satisfies ReadonlyArray<{
  readonly id: BuiltinConnectorId;
  readonly name: string;
  readonly description: string;
  readonly category: ConnectorCategory;
  readonly actions: readonly ConnectorActionSummary[];
}>;

const BUILTIN_BY_ID = Object.fromEntries(
  BUILTIN_BOT_CONNECTORS.map((connector) => [connector.id, connector]),
) as Record<BuiltinConnectorId, (typeof BUILTIN_BOT_CONNECTORS)[number]>;

const BUILTIN_ID_SET = new Set<string>(BUILTIN_CONNECTOR_IDS);

export function isBuiltinConnectorId(value: string): value is BuiltinConnectorId {
  return BUILTIN_ID_SET.has(value);
}

/**
 * A connector row returned by the server. Never contains tokens or API keys.
 */
export const BotConnector = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  kind: Schema.Literals(["builtin", "custom"]),
  connected: Schema.Boolean,
  account: Schema.optional(Schema.NullOr(Schema.String)),
  scopes: Schema.optional(Schema.Array(Schema.String)),
  category: Schema.optional(Schema.String),
  actions: Schema.optional(Schema.Array(ConnectorActionSummary)),
  transport: Schema.optional(Schema.NullOr(Schema.Literals(CUSTOM_CONNECTOR_TRANSPORTS))),
  endpointUrl: Schema.optional(Schema.NullOr(Schema.String)),
  command: Schema.optional(Schema.NullOr(Schema.String)),
  headerName: Schema.optional(Schema.NullOr(Schema.String)),
  hasSecret: Schema.optional(Schema.Boolean),
});
export type BotConnector = typeof BotConnector.Type;

/** `POST /api/bots/:handle/connectors`: toggle a custom connector, or add one by name. */
export const BotConnectorWrite = Schema.Union([
  Schema.Struct({
    id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32)),
    connected: Schema.Boolean,
  }),
  Schema.Struct({
    name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
    description: Schema.optional(Schema.String.check(Schema.isMaxLength(160))),
    transport: Schema.optional(Schema.Literals(CUSTOM_CONNECTOR_TRANSPORTS)),
    endpointUrl: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
    command: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
    headerName: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
  }),
]);
export type BotConnectorWrite = typeof BotConnectorWrite.Type;

export interface BuiltinConnectorStatus {
  readonly connected: boolean;
  readonly account?: string | null;
  readonly scopes?: readonly string[];
}

export type BuiltinConnectorStatusMap = Partial<Record<BuiltinConnectorId, BuiltinConnectorStatus>>;

const MAX_CONNECTOR_NAME = 40;
const MAX_CONNECTOR_DESCRIPTION = 160;
const SECRET_KEY =
  /^(?:token|secret|password|passwd|api[-_]?key|access[-_]?token|refresh[-_]?token|credentials?|authorization)$/iu;

export function builtinConnectorRow(
  id: BuiltinConnectorId,
  connected: boolean,
  meta?: { readonly account?: string | null; readonly scopes?: readonly string[] },
): BotConnector {
  const builtin = BUILTIN_BY_ID[id];
  return {
    id: builtin.id,
    name: builtin.name,
    description: builtin.description,
    kind: "builtin",
    connected,
    category: builtin.category,
    actions: builtin.actions.map((action) => ({
      id: action.id,
      title: action.title,
      approval: action.approval,
    })),
    ...(meta?.account !== undefined ? { account: meta.account } : {}),
    ...(meta?.scopes !== undefined && meta.scopes.length > 0 ? { scopes: [...meta.scopes] } : {}),
  };
}

function copyActions(
  actions: readonly ConnectorActionSummary[] | undefined,
): readonly ConnectorActionSummary[] | undefined {
  if (actions === undefined) return undefined;
  return actions.map((action) => ({
    id: action.id,
    title: action.title,
    approval: action.approval === true,
  }));
}

/**
 * The five defaults, then custom rows. Built-in connectors NEVER become connected from a stored
 * boolean row: they are connected only when the server passes verified secret-store status.
 */
export function presentConnectors(
  rows: readonly BotConnector[],
  statusOrEmailConnected: boolean | BuiltinConnectorStatusMap = false,
): readonly BotConnector[] {
  const statusMap: BuiltinConnectorStatusMap =
    typeof statusOrEmailConnected === "boolean"
      ? { email: { connected: statusOrEmailConnected } }
      : statusOrEmailConnected;
  const builtins = BUILTIN_BOT_CONNECTORS.map((builtin) => {
    const status = statusMap[builtin.id];
    const connected = status?.connected === true;
    return builtinConnectorRow(
      builtin.id,
      connected,
      connected
        ? {
            ...(status?.account !== undefined ? { account: status.account } : {}),
            ...(status?.scopes !== undefined ? { scopes: status.scopes } : {}),
          }
        : undefined,
    );
  });
  const custom = rows
    .filter((row) => row.kind === "custom" && !isBuiltinConnectorId(row.id))
    .map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      kind: "custom" as const,
      connected: row.connected,
      ...(row.account !== undefined ? { account: row.account } : {}),
      ...(row.scopes !== undefined && row.scopes.length > 0 ? { scopes: [...row.scopes] } : {}),
      ...(row.category !== undefined && row.category.trim().length > 0
        ? { category: row.category }
        : {}),
      ...(row.actions !== undefined ? { actions: copyActions(row.actions) ?? [] } : {}),
      ...(row.transport !== undefined ? { transport: row.transport } : {}),
      ...(row.endpointUrl !== undefined ? { endpointUrl: row.endpointUrl } : {}),
      ...(row.command !== undefined ? { command: row.command } : {}),
      ...(row.headerName !== undefined ? { headerName: row.headerName } : {}),
      ...(row.hasSecret !== undefined ? { hasSecret: row.hasSecret } : {}),
    }))
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  // A stored boolean never connects an id this catalog does not verify.
  const discovered = rows
    .filter((row) => row.kind !== "custom" && !isBuiltinConnectorId(row.id))
    .map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      kind: row.kind,
      connected: false,
      ...(row.account !== undefined ? { account: row.account } : {}),
      ...(row.scopes !== undefined && row.scopes.length > 0 ? { scopes: [...row.scopes] } : {}),
      ...(row.category !== undefined && row.category.trim().length > 0
        ? { category: row.category }
        : {}),
      ...(row.actions !== undefined ? { actions: copyActions(row.actions) ?? [] } : {}),
    }))
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  return [...builtins, ...discovered, ...custom];
}

function presentedExtra(row: BotConnector): BotConnector {
  const actions = copyActions(row.actions);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    kind: row.kind,
    connected: row.connected,
    ...(row.account !== undefined ? { account: row.account } : {}),
    ...(row.scopes !== undefined && row.scopes.length > 0 ? { scopes: [...row.scopes] } : {}),
    ...(row.category !== undefined && row.category.trim().length > 0
      ? { category: row.category }
      : {}),
    ...(actions !== undefined ? { actions } : {}),
    ...(row.transport !== undefined ? { transport: row.transport } : {}),
    ...(row.endpointUrl !== undefined ? { endpointUrl: row.endpointUrl } : {}),
    ...(row.command !== undefined ? { command: row.command } : {}),
    ...(row.headerName !== undefined ? { headerName: row.headerName } : {}),
    ...(row.hasSecret !== undefined ? { hasSecret: row.hasSecret } : {}),
  };
}

/**
 * A list the server already presented keeps verified built-in state, and keeps any connector the
 * server added that this client does not have in its catalog. A stored boolean still cannot invent
 * a built-in connection: that path is `presentConnectors`, which drops unknown built-ins.
 */
export function presentServerConnectors(rows: readonly BotConnector[]): readonly BotConnector[] {
  const statusMap: Partial<Record<BuiltinConnectorId, BuiltinConnectorStatus>> = {};
  for (const row of rows) {
    if (row.kind === "builtin" && isBuiltinConnectorId(row.id)) {
      statusMap[row.id] = {
        connected: row.connected,
        ...(row.account !== undefined ? { account: row.account } : {}),
        ...(row.scopes !== undefined ? { scopes: row.scopes } : {}),
      };
    }
  }
  const presented = presentConnectors(rows, statusMap);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const seen = new Set(presented.map((row) => row.id));
  // Built-ins keep secret-store status. Any other row keeps the connected flag the server sent.
  const merged = presented.map((row) => {
    if (isBuiltinConnectorId(row.id)) return row;
    const source = byId.get(row.id);
    return source === undefined ? row : presentedExtra(source);
  });
  const extras = rows
    .filter((row) => !seen.has(row.id) && !isBuiltinConnectorId(row.id))
    .map(presentedExtra)
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  return [...merged, ...extras];
}

/** Gmail and credential setup stay on the known services. Anything else is display-only. */
export function connectorSurface(row: BotConnector): ConnectorSurface {
  if (row.kind === "custom") return "custom";
  if (!isBuiltinConnectorId(row.id)) return "discovered";
  return row.id === "email" ? "gmail" : "credential";
}

/** Actions for this row only. A missing list on a known service uses the catalog, never another id. */
export function connectorActionsFor(row: BotConnector): readonly ConnectorActionSummary[] {
  if (row.actions !== undefined) return row.actions;
  if (isBuiltinConnectorId(row.id)) {
    return BUILTIN_BY_ID[row.id].actions.map((action) => ({
      id: action.id,
      title: action.title,
      approval: action.approval,
    }));
  }
  return [];
}

export function connectorCategory(row: BotConnector): string {
  const named = row.category?.trim();
  if (named !== undefined && named.length > 0) return named;
  if (isBuiltinConnectorId(row.id)) return BUILTIN_BY_ID[row.id].category;
  return "custom";
}

/** Known groups, then any category the rows themselves name. */
export function connectorFilterIds(rows: readonly BotConnector[]): readonly string[] {
  const extras = new Set<string>();
  for (const row of rows) {
    const category = connectorCategory(row);
    if (!(CONNECTOR_CATEGORIES as readonly string[]).includes(category)) extras.add(category);
  }
  return [...CONNECTOR_CATEGORIES, ...[...extras].sort((left, right) => left.localeCompare(right))];
}

export function connectorMatchesQuery(row: BotConnector, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return true;
  const haystack = [
    row.name,
    row.description,
    row.account ?? "",
    row.id,
    ...connectorActionsFor(row).flatMap((action) => [action.id, action.title]),
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

export interface ConnectorBrowse {
  readonly connected: readonly BotConnector[];
  readonly available: readonly BotConnector[];
}

/** Connected accounts first, then connectors that still need setup. Search and category apply to both. */
export function browseConnectors(
  rows: readonly BotConnector[],
  query: string,
  category: string,
): ConnectorBrowse {
  const matched = rows.filter((row) => {
    if (category === "connected" && !row.connected) return false;
    if (category !== "all" && category !== "connected" && connectorCategory(row) !== category) {
      return false;
    }
    return connectorMatchesQuery(row, query);
  });
  return {
    connected: matched.filter((row) => row.connected),
    available: matched.filter((row) => !row.connected),
  };
}

export type ConnectorWriteResult =
  | { readonly ok: true; readonly row: BotConnector }
  | { readonly ok: false; readonly error: string };

function hasSecretKey(value: unknown, depth = 0): boolean {
  if (depth > 3 || typeof value !== "object" || value === null) return false;
  if (Array.isArray(value)) return value.some((item) => hasSecretKey(item, depth + 1));
  return Object.entries(value).some(
    ([key, child]) => SECRET_KEY.test(key) || hasSecretKey(child, depth + 1),
  );
}

function oneLine(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > max || /[\u0000-\u001f\u007f]/u.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function refuseBuiltinSwitch(
  id: BuiltinConnectorId,
  connected: boolean,
): ConnectorWriteResult | null {
  if (connected) return { ok: false, error: CONNECTOR_SWITCH_ERROR[id] };
  return null;
}

function builtinFromLabel(name: string) {
  const key = name.toLowerCase();
  if (key === "email" || key === "gmail") return BUILTIN_BY_ID.email;
  return (
    BUILTIN_BOT_CONNECTORS.find((entry) => entry.id === key || entry.name.toLowerCase() === key) ??
    null
  );
}

export function connectorIdForName(name: string, taken: ReadonlySet<string>): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 24)
    .replace(/-+$/u, "");
  let base = slug.length === 0 ? "custom" : slug;
  if (isBuiltinConnectorId(base) || base === "gmail") base = `custom-${base}`.slice(0, 32);
  if (!taken.has(base)) return base;
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const next = `${base}-${suffix}`.slice(0, 32);
    if (!taken.has(next)) return next;
  }
  return `${base}-x`.slice(0, 32);
}

function parseHttpUrl(value: unknown): string | null {
  const line = oneLine(value, 512);
  if (line === null) return null;
  try {
    const url = new URL(line);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Turns one settings or bot call into a connector row. Built-in connectors cannot be toggled
 * connected via a boolean switch. Secret fields are always refused and never copied onto a row.
 */
export function parseConnectorWrite(
  body: unknown,
  existing: readonly BotConnector[],
): ConnectorWriteResult {
  if (hasSecretKey(body)) return { ok: false, error: "Connectors do not store tokens." };
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Send a JSON object." };
  }
  const input = body as Record<string, unknown>;
  const unknown = Object.keys(input).filter(
    (key) =>
      ![
        "id",
        "name",
        "description",
        "connected",
        "transport",
        "endpointUrl",
        "command",
        "headerName",
      ].includes(key),
  );
  if (unknown.length > 0) return { ok: false, error: `Unknown field: ${unknown.join(", ")}.` };
  const hasId = "id" in input;
  const hasName = "name" in input;
  if (hasId && hasName) {
    return { ok: false, error: "Send a connector id or a new name, not both." };
  }
  if (!hasId && !hasName) return { ok: false, error: "Send a connector id or a name." };

  let connected = true;
  if ("connected" in input) {
    if (typeof input.connected !== "boolean") {
      return { ok: false, error: "connected is true or false." };
    }
    connected = input.connected;
  }

  if (hasId) {
    if ("description" in input) {
      return { ok: false, error: "Toggle a connector with id and connected." };
    }
    if (typeof input.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/u.test(input.id)) {
      return { ok: false, error: "Unknown connector." };
    }
    if (!("connected" in input)) return { ok: false, error: "connected is true or false." };
    if (isBuiltinConnectorId(input.id)) {
      const refused = refuseBuiltinSwitch(input.id, connected);
      if (refused !== null) return refused;
      return { ok: true, row: builtinConnectorRow(input.id, connected) };
    }
    const prior = existing.find((row) => row.id === input.id && row.kind === "custom");
    if (prior === undefined) return { ok: false, error: "Unknown connector." };
    return { ok: true, row: { ...prior, connected } };
  }

  const name = oneLine(input.name, MAX_CONNECTOR_NAME);
  if (name === null) {
    return { ok: false, error: `name is 1 to ${MAX_CONNECTOR_NAME} characters on one line.` };
  }
  const builtin = builtinFromLabel(name);
  if (builtin !== null) {
    const refused = refuseBuiltinSwitch(builtin.id, connected);
    if (refused !== null) return refused;
    return { ok: true, row: builtinConnectorRow(builtin.id, connected) };
  }

  let description: string | undefined;
  if ("description" in input) {
    if (typeof input.description !== "string") {
      return { ok: false, error: "description is one line of text." };
    }
    const trimmed = input.description.trim();
    if (trimmed.length > MAX_CONNECTOR_DESCRIPTION || /[\u0000-\u001f\u007f]/u.test(trimmed)) {
      return {
        ok: false,
        error: `description is at most ${MAX_CONNECTOR_DESCRIPTION} characters on one line.`,
      };
    }
    description = trimmed;
  }

  let transport: CustomConnectorTransport | undefined;
  if ("transport" in input && input.transport !== undefined) {
    if (
      typeof input.transport !== "string" ||
      !CUSTOM_CONNECTOR_TRANSPORTS.includes(input.transport as CustomConnectorTransport)
    ) {
      return { ok: false, error: "transport must be mcp-http, http-api, or stdio." };
    }
    transport = input.transport as CustomConnectorTransport;
  }

  let endpointUrl: string | undefined;
  if ("endpointUrl" in input && input.endpointUrl !== undefined && input.endpointUrl !== "") {
    const parsedUrl = parseHttpUrl(input.endpointUrl);
    if (parsedUrl === null) {
      return { ok: false, error: "endpointUrl must be an http:// or https:// URL." };
    }
    endpointUrl = parsedUrl;
  }

  let command: string | undefined;
  if ("command" in input && input.command !== undefined && input.command !== "") {
    const parsedCmd = oneLine(input.command, 512);
    if (parsedCmd === null) return { ok: false, error: "command must be one line." };
    command = parsedCmd;
  }

  let headerName: string | undefined;
  if ("headerName" in input && input.headerName !== undefined && input.headerName !== "") {
    const parsedHeader = oneLine(input.headerName, 64);
    if (parsedHeader === null || !/^[A-Za-z0-9-]+$/u.test(parsedHeader)) {
      return { ok: false, error: "headerName must be a valid HTTP header name." };
    }
    headerName = parsedHeader;
  }

  const prior = existing.find(
    (row) => row.kind === "custom" && row.name.trim().toLowerCase() === name.toLowerCase(),
  );
  if (prior !== undefined) {
    return {
      ok: true,
      row: {
        ...prior,
        description: description ?? prior.description,
        connected,
        ...(transport !== undefined ? { transport } : {}),
        ...(endpointUrl !== undefined ? { endpointUrl } : {}),
        ...(command !== undefined ? { command } : {}),
        ...(headerName !== undefined ? { headerName } : {}),
      },
    };
  }
  const taken = new Set(existing.map((row) => row.id));
  return {
    ok: true,
    row: {
      id: connectorIdForName(name, taken),
      name,
      description: description ?? "",
      kind: "custom",
      connected,
      ...(transport !== undefined ? { transport } : {}),
      ...(endpointUrl !== undefined ? { endpointUrl } : {}),
      ...(command !== undefined ? { command } : {}),
      ...(headerName !== undefined ? { headerName } : {}),
    },
  };
}

// ─── Credential connect input parsers (server-side validation before secret store) ──

export type StripeConnectInput = { readonly apiKey: string };
export type RevenueCatConnectInput = { readonly apiKey: string; readonly projectId: string };
export type TailscaleConnectInput =
  | { readonly mode: "apiKey"; readonly apiKey: string; readonly tailnet: string }
  | {
      readonly mode: "oauth";
      readonly clientId: string;
      readonly clientSecret: string;
      readonly tailnet: string;
    };
export type CloudflareConnectInput = {
  readonly apiToken: string;
  readonly accountId: string | null;
};
export type CustomConnectorConnectInput = {
  readonly name: string;
  readonly description: string;
  readonly transport: CustomConnectorTransport;
  readonly endpointUrl: string | null;
  readonly command: string | null;
  readonly headerName: string | null;
  readonly secretValue: string | null;
};

type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

function secretText(value: unknown, max = 512): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > max || /[\u0000-\u001f\u007f]/u.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function parseStripeConnectInput(body: unknown): ParseResult<StripeConnectInput> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Send a JSON object." };
  }
  const apiKey = secretText((body as Record<string, unknown>).apiKey, 256);
  if (apiKey === null || !/^(?:sk|rk)_(?:live|test)_[A-Za-z0-9]+$/u.test(apiKey)) {
    return {
      ok: false,
      error: "Enter a Stripe key starting with rk_live_, rk_test_, sk_live_, or sk_test_.",
    };
  }
  return { ok: true, value: { apiKey } };
}

export function parseRevenueCatConnectInput(body: unknown): ParseResult<RevenueCatConnectInput> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Send a JSON object." };
  }
  const input = body as Record<string, unknown>;
  const apiKey = secretText(input.apiKey, 256);
  if (apiKey === null || apiKey.length < 8) {
    return { ok: false, error: "Enter a RevenueCat v2 secret API key." };
  }
  const projectId = oneLine(input.projectId, 128);
  if (projectId === null || !/^[A-Za-z0-9_-]+$/u.test(projectId)) {
    return { ok: false, error: "Enter your RevenueCat Project ID (for example proj1a2b3c4d)." };
  }
  return { ok: true, value: { apiKey, projectId } };
}

export function parseTailscaleConnectInput(body: unknown): ParseResult<TailscaleConnectInput> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Send a JSON object." };
  }
  const input = body as Record<string, unknown>;
  const rawTailnet = input.tailnet;
  let tailnet = "-";
  if (typeof rawTailnet === "string" && rawTailnet.trim().length > 0) {
    const cleaned = oneLine(rawTailnet, 128);
    if (cleaned === null || /[/\\?&#\s]/u.test(cleaned)) {
      return {
        ok: false,
        error: "Tailnet must be a tailnet name or '-' for your default tailnet.",
      };
    }
    tailnet = cleaned;
  }
  const apiKey = secretText(input.apiKey, 256);
  const clientId = secretText(input.oauthClientId, 256);
  const clientSecret = secretText(input.oauthClientSecret, 256);
  if (apiKey !== null) {
    return { ok: true, value: { mode: "apiKey", apiKey, tailnet } };
  }
  if (clientId !== null && clientSecret !== null) {
    return { ok: true, value: { mode: "oauth", clientId, clientSecret, tailnet } };
  }
  return {
    ok: false,
    error: "Enter either a Tailscale API key or both an OAuth Client ID and Client Secret.",
  };
}

export function parseCloudflareConnectInput(body: unknown): ParseResult<CloudflareConnectInput> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Send a JSON object." };
  }
  const input = body as Record<string, unknown>;
  const apiToken = secretText(input.apiToken, 512);
  if (apiToken === null || apiToken.length < 16) {
    return { ok: false, error: "Enter a Cloudflare API token." };
  }
  let accountId: string | null = null;
  if (typeof input.accountId === "string" && input.accountId.trim().length > 0) {
    const cleaned = oneLine(input.accountId, 64);
    if (cleaned === null || !/^[A-Za-z0-9_-]+$/u.test(cleaned)) {
      return { ok: false, error: "Cloudflare Account ID must contain only letters and numbers." };
    }
    accountId = cleaned;
  }
  return { ok: true, value: { apiToken, accountId } };
}

export function parseCustomConnectorConnectInput(
  body: unknown,
): ParseResult<CustomConnectorConnectInput> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Send a JSON object." };
  }
  const input = body as Record<string, unknown>;
  const name = oneLine(input.name, MAX_CONNECTOR_NAME);
  if (name === null) {
    return { ok: false, error: `Name must be 1 to ${MAX_CONNECTOR_NAME} characters on one line.` };
  }
  if (builtinFromLabel(name) !== null) {
    return { ok: false, error: `${name} is a built-in connector. Set it up from its own card.` };
  }
  const description =
    typeof input.description === "string"
      ? input.description.trim().slice(0, MAX_CONNECTOR_DESCRIPTION)
      : "";
  const rawTransport = input.transport ?? "mcp-http";
  if (
    typeof rawTransport !== "string" ||
    !CUSTOM_CONNECTOR_TRANSPORTS.includes(rawTransport as CustomConnectorTransport)
  ) {
    return { ok: false, error: "Transport must be mcp-http, http-api, or stdio." };
  }
  const transport = rawTransport as CustomConnectorTransport;
  let endpointUrl: string | null = null;
  let command: string | null = null;
  if (transport === "stdio") {
    command = oneLine(input.command, 512);
    if (command === null) {
      return { ok: false, error: "Enter the command to launch this stdio connector." };
    }
  } else {
    endpointUrl = parseHttpUrl(input.endpointUrl);
    if (endpointUrl === null) {
      return { ok: false, error: "Enter a valid http:// or https:// endpoint URL." };
    }
  }
  let headerName: string | null = null;
  if (typeof input.headerName === "string" && input.headerName.trim().length > 0) {
    const parsedHeader = oneLine(input.headerName, 64);
    if (parsedHeader === null || !/^[A-Za-z0-9-]+$/u.test(parsedHeader)) {
      return {
        ok: false,
        error: "Auth header name must contain only letters, digits, and hyphens.",
      };
    }
    headerName = parsedHeader;
  }
  const secretValue =
    typeof input.secretValue === "string" && input.secretValue.trim().length > 0
      ? secretText(input.secretValue, 1024)
      : null;
  if (
    typeof input.secretValue === "string" &&
    input.secretValue.trim().length > 0 &&
    secretValue === null
  ) {
    return { ok: false, error: "Auth secret must be one line (up to 1024 characters)." };
  }
  return {
    ok: true,
    value: {
      name,
      description,
      transport,
      endpointUrl,
      command,
      headerName: secretValue !== null ? (headerName ?? "Authorization") : headerName,
      secretValue,
    },
  };
}

// ─── Gmail OAuth (RFC 8252 §7.3 dynamic loopback port) ───────────────────────

export const EmailConnectSuccess = Schema.Struct({
  ok: Schema.Literal(true),
  connected: Schema.Literal(false),
  authorizationUrl: Schema.String,
  loopbackMode: Schema.optional(Schema.Literals(["desktop", "server"])),
});
export type EmailConnectSuccess = typeof EmailConnectSuccess.Type;

export const EmailConnectFailure = Schema.Struct({
  ok: Schema.Literal(false),
  connected: Schema.Literal(false),
  error: Schema.String,
});
export type EmailConnectFailure = typeof EmailConnectFailure.Type;
export type EmailConnectResponse = EmailConnectSuccess | EmailConnectFailure;

/** The server exchanged Google's code and stored the refresh token. */
export const EmailConnectCompleted = Schema.Struct({
  ok: Schema.Literal(true),
  connected: Schema.Literal(true),
  email: Schema.optional(Schema.NullOr(Schema.String)),
  scopes: Schema.optional(Schema.Array(Schema.String)),
});
export type EmailConnectCompleted = typeof EmailConnectCompleted.Type;
export type EmailCallbackResponse = EmailConnectCompleted | EmailConnectFailure;

/** Values read from the secret store under `EMAIL_OAUTH_CLIENT_SECRETS`. */
export interface EmailOAuthSecrets {
  readonly clientId: string | null;
  readonly clientSecret: string | null;
  readonly redirectUri?: string | null;
}

export interface EmailOAuthClient {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
}

/** One sign-in's `state` and S256 challenge. The verifier never leaves the server. */
export interface EmailPkce {
  readonly state: string;
  readonly codeChallenge: string;
}

export const GMAIL_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
] as const;

const EMAIL_OAUTH = {
  gmail: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    scope: GMAIL_OAUTH_SCOPES.join(" "),
  },
} as const;

const DEFAULT_GMAIL_LOOPBACK_REDIRECT = "http://127.0.0.1";
const STAYS_DISCONNECTED = "The mailbox stays disconnected.";
const NOT_GOOGLE_CALLBACK = `This is not Google's answer to the Gmail sign-in. ${STAYS_DISCONNECTED}`;
export const EMAIL_SIGN_IN_EXPIRED = `This Gmail sign-in expired or was already used. Connect again. ${STAYS_DISCONNECTED}`;

const emailFailure = (error: string): EmailConnectFailure => ({
  ok: false,
  connected: false,
  error,
});

/** Google's OAuth error codes are short identifiers. Anything else is not echoed. */
function oauthErrorCode(value: unknown): string | null {
  return typeof value === "string" && /^[a-z0-9_.-]{1,64}$/iu.test(value) ? value : null;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost"]);

export function isLoopbackRedirectUri(redirectUri: string): boolean {
  try {
    const url = new URL(redirectUri);
    return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

export function emailProviderOf(
  body: unknown,
): { readonly ok: true; readonly provider: EmailProviderId } | EmailConnectFailure {
  if (hasSecretKey(body)) {
    return { ok: false, connected: false, error: "Connectors do not store tokens." };
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, connected: false, error: "Send a JSON object." };
  }
  const provider = (body as Record<string, unknown>).provider;
  if (provider !== "gmail") {
    return { ok: false, connected: false, error: "Unknown email provider." };
  }
  return { ok: true, provider };
}

/**
 * A Desktop app client redirects to loopback over http (RFC 8252 §7.3), so `redirectUri` is
 * optional and defaults to `http://127.0.0.1` (ephemeral port bound at connect time).
 * Errors name the secret, never its value.
 */
export function emailOAuthClient(
  provider: EmailProviderId,
  secrets: EmailOAuthSecrets,
): { readonly ok: true; readonly client: EmailOAuthClient } | EmailConnectFailure {
  const names = EMAIL_OAUTH_CLIENT_SECRETS[provider];
  const id = secrets.clientId?.trim() ?? "";
  const secret = secrets.clientSecret?.trim() ?? "";
  const rawRedirect = secrets.redirectUri?.trim() ?? "";
  const missing = [
    ...(id.length === 0 ? [names.clientId] : []),
    ...(secret.length === 0 ? [names.clientSecret] : []),
  ];
  if (missing.length > 0) {
    return emailFailure(
      `Missing from the secret store: ${missing.join(", ")}. ${STAYS_DISCONNECTED}`,
    );
  }
  if (id.length > 200 || /[\u0000-\u001f\u007f\s]/u.test(id)) {
    return emailFailure(`${names.clientId} is not an OAuth client id. ${STAYS_DISCONNECTED}`);
  }
  if (secret.length > 512 || /[\u0000-\u001f\u007f\s]/u.test(secret)) {
    return emailFailure(
      `${names.clientSecret} is not an OAuth client secret. ${STAYS_DISCONNECTED}`,
    );
  }
  const redirect = rawRedirect.length === 0 ? DEFAULT_GMAIL_LOOPBACK_REDIRECT : rawRedirect;
  let url: URL | null = null;
  try {
    url = new URL(redirect);
  } catch {}
  const allowed =
    url !== null &&
    url.username === "" &&
    url.password === "" &&
    (url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname)));
  if (!allowed || url === null) {
    return emailFailure(
      `${names.redirectUri} must be http://127.0.0.1 or an https address. ${STAYS_DISCONNECTED}`,
    );
  }
  return { ok: true, client: { clientId: id, clientSecret: secret, redirectUri: redirect } };
}

/**
 * Starts Gmail sign-in. Returning an authorization URL is not a completed grant, so `connected`
 * stays false. Offline access with forced consent ensures Google returns a refresh token.
 */
export function startEmailConnect(
  provider: EmailProviderId,
  client: EmailOAuthClient,
  pkce: EmailPkce,
  loopbackMode?: "desktop" | "server",
): EmailConnectSuccess {
  const known = EMAIL_OAUTH[provider];
  const url = new URL(known.authorize);
  url.searchParams.set("client_id", client.clientId);
  url.searchParams.set("redirect_uri", client.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", known.scope);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", pkce.state);
  url.searchParams.set("code_challenge", pkce.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return {
    ok: true,
    connected: false,
    authorizationUrl: url.toString(),
    ...(loopbackMode === undefined ? {} : { loopbackMode }),
  };
}

/** The redirect URL the browser landed on, with the `state` that finds its sign-in. */
export function readEmailCallback(
  value: unknown,
): { readonly ok: true; readonly url: URL; readonly state: string } | EmailConnectFailure {
  if (typeof value !== "string" || value.length > 16_384) return emailFailure(NOT_GOOGLE_CALLBACK);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return emailFailure(NOT_GOOGLE_CALLBACK);
  }
  const states = url.searchParams.getAll("state");
  if (states.length !== 1 || !states[0]) return emailFailure(NOT_GOOGLE_CALLBACK);
  return { ok: true, url, state: states[0] };
}

/**
 * Google's code from a callback to the redirect this sign-in sent, or why there is none.
 * For loopback redirects (`http://127.0.0.1`), RFC 8252 §7.3 allows any ephemeral port on the
 * same loopback host and pathname, and returns the exact `redirectUri` to send to Google's token
 * endpoint so authorization and token-exchange redirect URIs match byte-for-byte.
 */
export function emailCallbackCode(
  callback: URL,
  redirectUri: string,
):
  | { readonly ok: true; readonly code: string; readonly redirectUri: string }
  | EmailConnectFailure {
  const expected = new URL(redirectUri);
  const exactMatch = callback.origin === expected.origin && callback.pathname === expected.pathname;
  const loopbackDynamicPortMatch =
    expected.protocol === "http:" &&
    LOOPBACK_HOSTS.has(expected.hostname) &&
    callback.protocol === "http:" &&
    callback.hostname === expected.hostname &&
    callback.pathname === expected.pathname;
  if (callback.username || callback.password || (!exactMatch && !loopbackDynamicPortMatch)) {
    return emailFailure(NOT_GOOGLE_CALLBACK);
  }
  const errors = callback.searchParams.getAll("error");
  if (errors.length > 0) {
    const reason = oauthErrorCode(errors[0]) ?? "no reason given";
    return emailFailure(`Google did not grant access (${reason}). ${STAYS_DISCONNECTED}`);
  }
  const codes = callback.searchParams.getAll("code");
  if (codes.length !== 1 || !codes[0] || codes[0].length > 2048) {
    return emailFailure(`Google sent no code. ${STAYS_DISCONNECTED}`);
  }
  const effectiveRedirectUri = exactMatch ? redirectUri : `${callback.origin}${callback.pathname}`;
  return { ok: true, code: codes[0], redirectUri: effectiveRedirectUri };
}

/** The form for Google's token endpoint. It carries the client secret, so it is never logged. */
export function emailTokenRequest(
  provider: EmailProviderId,
  client: EmailOAuthClient,
  code: string,
  codeVerifier: string,
): { readonly url: string; readonly form: Readonly<Record<string, string>> } {
  return {
    url: EMAIL_OAUTH[provider].token,
    form: {
      grant_type: "authorization_code",
      code,
      code_verifier: codeVerifier,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: client.redirectUri,
    },
  };
}

/** The refresh token (plus optional access token & scopes) from Google's answer. Only Google's error code is ever repeated. */
export function readEmailTokenResponse(
  status: number,
  body: unknown,
):
  | {
      readonly ok: true;
      readonly refreshToken: string;
      readonly accessToken: string | null;
      readonly scopes: readonly string[];
    }
  | EmailConnectFailure {
  const record =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  if (status < 200 || status >= 300) {
    const reason = oauthErrorCode(record.error) ?? `HTTP ${status}`;
    return emailFailure(`Google refused the code (${reason}). ${STAYS_DISCONNECTED}`);
  }
  const token = record.refresh_token;
  if (typeof token !== "string" || token.length === 0 || token.length > 4096) {
    return emailFailure(`Google returned no refresh token. ${STAYS_DISCONNECTED}`);
  }
  const accessToken =
    typeof record.access_token === "string" && record.access_token.length > 0
      ? record.access_token
      : null;
  const scopes =
    typeof record.scope === "string"
      ? record.scope
          .split(/\s+/u)
          .map((item) => item.trim())
          .filter((item) => item.length > 0)
      : [...GMAIL_OAUTH_SCOPES];
  return { ok: true, refreshToken: token, accessToken, scopes };
}
