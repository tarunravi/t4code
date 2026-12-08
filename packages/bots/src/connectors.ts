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

/** Gmail is the mailbox this app can start. A grant is not a connector flag. */
export const EMAIL_PROVIDER_IDS = ["gmail"] as const;
export type EmailProviderId = (typeof EMAIL_PROVIDER_IDS)[number];

/**
 * OAuth client id and redirect for one provider. A later mailbox grant uses the secret store
 * under a different name. These names are not tokens, and nothing here is written to bots.sqlite.
 */
export const EMAIL_OAUTH_CLIENT_SECRETS = {
  gmail: {
    clientId: "bot-gmail-oauth-client-id",
    clientSecret: "bot-gmail-oauth-client-secret",
    redirectUri: "bot-gmail-oauth-redirect-uri",
    refreshToken: "bot-gmail-oauth-refresh-token",
  },
} as const;

export const CONNECTOR_SWITCH_ERROR = {
  email: "Email is not connected by a switch. Connect Gmail.",
  stripe: "Stripe is not connected by a switch. Create a restricted key in Stripe.",
  revenuecat: "RevenueCat is not connected by a switch. Create a v2 secret API key.",
  tailscale: "Tailscale is not connected by a switch. Create an OAuth client.",
  cloudflare: "Cloudflare is not connected by a switch. Create an API token.",
} as const;

export const EMAIL_SWITCH_ERROR = CONNECTOR_SWITCH_ERROR.email;

export const BUILTIN_BOT_CONNECTORS = [
  {
    id: "email",
    name: "Email",
    description: "Gmail. A switch does not open a mailbox.",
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
 * A stored email row only records that setup picked email, so Email is connected only when
 * the server passes `emailConnected` for a Gmail refresh token in its secret store.
 */
export function presentConnectors(
  rows: readonly BotConnector[],
  emailConnected = false,
): readonly BotConnector[] {
  const builtins = BUILTIN_BOT_CONNECTORS.map((builtin) =>
    builtinConnectorRow(builtin.id, builtin.id === "email" && emailConnected),
  );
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

/** A list the server already presented keeps the server's Email state. */
export function presentServerConnectors(rows: readonly BotConnector[]): readonly BotConnector[] {
  return presentConnectors(
    rows,
    rows.some((row) => row.kind === "builtin" && row.id === "email" && row.connected),
  );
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

/** The server exchanged Google's code and stored the refresh token. */
export const EmailConnectCompleted = Schema.Struct({
  ok: Schema.Literal(true),
  connected: Schema.Literal(true),
});
export type EmailConnectCompleted = typeof EmailConnectCompleted.Type;
export type EmailCallbackResponse = EmailConnectCompleted | EmailConnectFailure;

/** Values read from the secret store under `EMAIL_OAUTH_CLIENT_SECRETS`. */
export interface EmailOAuthSecrets {
  readonly clientId: string | null;
  readonly clientSecret: string | null;
  readonly redirectUri: string | null;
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

const EMAIL_OAUTH = {
  gmail: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    scope:
      "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send",
  },
} as const;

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
  if (provider === "outlook") {
    return { ok: false, connected: false, error: "Outlook is not a connector." };
  }
  if (provider !== "gmail") {
    return { ok: false, connected: false, error: "Unknown email provider." };
  }
  return { ok: true, provider };
}

/**
 * A Desktop app client redirects to loopback over http, so that is accepted next to https.
 * Errors name the secret, never its value.
 */
export function emailOAuthClient(
  provider: EmailProviderId,
  secrets: EmailOAuthSecrets,
): { readonly ok: true; readonly client: EmailOAuthClient } | EmailConnectFailure {
  const names = EMAIL_OAUTH_CLIENT_SECRETS[provider];
  const id = secrets.clientId?.trim() ?? "";
  const secret = secrets.clientSecret?.trim() ?? "";
  const redirect = secrets.redirectUri?.trim() ?? "";
  const missing = [
    ...(id.length === 0 ? [names.clientId] : []),
    ...(secret.length === 0 ? [names.clientSecret] : []),
    ...(redirect.length === 0 ? [names.redirectUri] : []),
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
 * Starts Gmail sign-in. A missing client is an error and `connected` stays false.
 * Returning an authorization URL is not a completed grant, so that stays false too.
 * Offline access with forced consent is what makes Google return a refresh token.
 */
export function startEmailConnect(
  provider: EmailProviderId,
  client: EmailOAuthClient,
  pkce: EmailPkce,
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
  return { ok: true, connected: false, authorizationUrl: url.toString() };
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

/** Google's code from a callback to the redirect this sign-in sent, or why there is none. */
export function emailCallbackCode(
  callback: URL,
  redirectUri: string,
): { readonly ok: true; readonly code: string } | EmailConnectFailure {
  const expected = new URL(redirectUri);
  if (
    callback.origin !== expected.origin ||
    callback.pathname !== expected.pathname ||
    callback.username ||
    callback.password
  ) {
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
  return { ok: true, code: codes[0] };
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

/** The refresh token from Google's answer. Only Google's error code is ever repeated. */
export function readEmailTokenResponse(
  status: number,
  body: unknown,
): { readonly ok: true; readonly refreshToken: string } | EmailConnectFailure {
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
  return { ok: true, refreshToken: token };
}
