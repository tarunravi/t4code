import * as Schema from "effect/Schema";

/** Default connectors setup can offer. A switch records that the bot enabled it, except email. */
export const BUILTIN_CONNECTOR_IDS = [
  "email",
  "stripe",
  "revenuecat",
  "tailscale",
  "cloudflare",
] as const;
export type BuiltinConnectorId = (typeof BUILTIN_CONNECTOR_IDS)[number];

/** Gmail and Outlook are the only mailboxes this app can start. A grant is not a connector flag. */
export const EMAIL_PROVIDER_IDS = ["gmail", "outlook"] as const;
export type EmailProviderId = (typeof EMAIL_PROVIDER_IDS)[number];

/**
 * OAuth client id and redirect for one provider. A later mailbox grant uses the secret store
 * under a different name. These names are not tokens, and nothing here is written to bots.sqlite.
 */
export const EMAIL_OAUTH_CLIENT_SECRETS = {
  gmail: {
    clientId: "bot-gmail-oauth-client-id",
    redirectUri: "bot-gmail-oauth-redirect-uri",
  },
  outlook: {
    clientId: "bot-outlook-oauth-client-id",
    redirectUri: "bot-outlook-oauth-redirect-uri",
  },
} as const;

export const EMAIL_SWITCH_ERROR = "Email is not connected by a switch. Connect Gmail or Outlook.";

export const BUILTIN_BOT_CONNECTORS = [
  {
    id: "email",
    name: "Email",
    description: "Gmail or Outlook. A switch does not open a mailbox.",
  },
  {
    id: "stripe",
    name: "Stripe",
    description: "Payments and customers.",
  },
  {
    id: "revenuecat",
    name: "RevenueCat",
    description: "Subscriptions and entitlements.",
  },
  {
    id: "tailscale",
    name: "Tailscale",
    description: "This bot on your private network.",
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    description: "DNS, tunnels, and the edge.",
  },
] as const satisfies ReadonlyArray<{
  readonly id: BuiltinConnectorId;
  readonly name: string;
  readonly description: string;
}>;

const BUILTIN_BY_ID = Object.fromEntries(
  BUILTIN_BOT_CONNECTORS.map((connector) => [connector.id, connector]),
) as Record<BuiltinConnectorId, (typeof BUILTIN_BOT_CONNECTORS)[number]>;

const BUILTIN_ID_SET = new Set<string>(BUILTIN_CONNECTOR_IDS);

export function isBuiltinConnectorId(value: string): value is BuiltinConnectorId {
  return BUILTIN_ID_SET.has(value);
}

/**
 * A connector row. `description` is the one-line label for a custom connector
 * and the catalog line for a built-in. Tokens are not a field.
 */
export const BotConnector = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  kind: Schema.Literals(["builtin", "custom"]),
  connected: Schema.Boolean,
});
export type BotConnector = typeof BotConnector.Type;

/** `POST /api/bots/:handle/connectors`: toggle one row, or add a custom connector by name. */
export const BotConnectorWrite = Schema.Union([
  Schema.Struct({
    id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32)),
    connected: Schema.Boolean,
  }),
  Schema.Struct({
    name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
    description: Schema.optional(Schema.String.check(Schema.isMaxLength(160))),
  }),
]);
export type BotConnectorWrite = typeof BotConnectorWrite.Type;

const MAX_CONNECTOR_NAME = 40;
const MAX_CONNECTOR_DESCRIPTION = 160;
const SECRET_KEY =
  /^(?:token|secret|password|passwd|api[-_]?key|access[-_]?token|refresh[-_]?token|credentials?|authorization)$/iu;

export function builtinConnectorRow(id: BuiltinConnectorId, connected: boolean): BotConnector {
  const builtin = BUILTIN_BY_ID[id];
  return {
    id: builtin.id,
    name: builtin.name,
    description: builtin.description,
    kind: "builtin",
    connected,
  };
}

/**
 * The five defaults, then custom rows. A missing built-in is shown disconnected.
 * Email stays disconnected: a mailbox grant is not this boolean.
 */
export function presentConnectors(rows: readonly BotConnector[]): readonly BotConnector[] {
  const stored = new Map(rows.map((row) => [row.id, row]));
  const builtins = BUILTIN_BOT_CONNECTORS.map((builtin) => {
    const row = stored.get(builtin.id);
    const connected = builtin.id === "email" ? false : row?.kind === "builtin" && row.connected;
    return builtinConnectorRow(builtin.id, connected);
  });
  const custom = rows
    .filter((row) => row.kind === "custom" && !isBuiltinConnectorId(row.id))
    .map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      kind: "custom" as const,
      connected: row.connected,
    }))
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  return [...builtins, ...custom];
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

function refuseEmailSwitch(
  id: BuiltinConnectorId,
  connected: boolean,
): ConnectorWriteResult | null {
  if (id === "email" && connected) return { ok: false, error: EMAIL_SWITCH_ERROR };
  return null;
}

function builtinFromLabel(name: string) {
  const key = name.toLowerCase();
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
  if (isBuiltinConnectorId(base)) base = `custom-${base}`.slice(0, 32);
  if (!taken.has(base)) return base;
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const next = `${base}-${suffix}`.slice(0, 32);
    if (!taken.has(next)) return next;
  }
  return `${base}-x`.slice(0, 32);
}

/**
 * Turns one settings or bot call into a row. A built-in id or its name connects
 * that default. Any other name adds a custom connector. Secret fields are refused
 * and never copied onto the row.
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
    (key) => !["id", "name", "description", "connected"].includes(key),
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
      const refused = refuseEmailSwitch(input.id, connected);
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
    const refused = refuseEmailSwitch(builtin.id, connected);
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
    },
  };
}

export const EmailConnectSuccess = Schema.Struct({
  ok: Schema.Literal(true),
  connected: Schema.Literal(false),
  authorizationUrl: Schema.String,
});
export type EmailConnectSuccess = typeof EmailConnectSuccess.Type;

export const EmailConnectFailure = Schema.Struct({
  ok: Schema.Literal(false),
  connected: Schema.Literal(false),
  error: Schema.String,
});
export type EmailConnectFailure = typeof EmailConnectFailure.Type;
export type EmailConnectResponse = EmailConnectSuccess | EmailConnectFailure;

export interface EmailOAuthClient {
  readonly clientId: string;
  readonly redirectUri: string;
}

const EMAIL_AUTHORIZE = {
  gmail: {
    endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    scope: "https://www.googleapis.com/auth/gmail.readonly",
    missing: "This connection needs a Google app. The mailbox stays disconnected.",
  },
  outlook: {
    endpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    scope: "https://graph.microsoft.com/Mail.Read",
    missing: "This connection needs a Microsoft app. The mailbox stays disconnected.",
  },
} as const;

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
  if (provider !== "gmail" && provider !== "outlook") {
    return { ok: false, connected: false, error: "Unknown email provider." };
  }
  return { ok: true, provider };
}

/** A configured client is an id plus an https redirect. Anything else is not configured. */
export function emailOAuthClientFromPair(
  clientId: string | null,
  redirectUri: string | null,
): EmailOAuthClient | null {
  const id = clientId?.trim() ?? "";
  const redirect = redirectUri?.trim() ?? "";
  if (id.length === 0 || id.length > 200 || /[\u0000-\u001f\u007f\s]/u.test(id)) return null;
  let url: URL;
  try {
    url = new URL(redirect);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  return { clientId: id, redirectUri: url.toString() };
}

/**
 * Starts Gmail or Outlook sign-in. A missing client is an error and `connected` stays false.
 * Returning an authorization URL is not a completed grant, so that stays false too.
 */
export function startEmailConnect(
  provider: EmailProviderId,
  client: EmailOAuthClient | null,
): EmailConnectResponse {
  const known = EMAIL_AUTHORIZE[provider];
  const ready = emailOAuthClientFromPair(client?.clientId ?? null, client?.redirectUri ?? null);
  if (ready === null) return { ok: false, connected: false, error: known.missing };
  const url = new URL(known.endpoint);
  url.searchParams.set("client_id", ready.clientId);
  url.searchParams.set("redirect_uri", ready.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", known.scope);
  return { ok: true, connected: false, authorizationUrl: url.toString() };
}
