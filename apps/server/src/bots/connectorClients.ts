import {
  CONNECTOR_SECRETS,
  customConnectorSecretName,
  type BuiltinConnectorId,
  type BuiltinConnectorStatusMap,
  type CloudflareConnectInput,
  type RevenueCatConnectInput,
  type StripeConnectInput,
  type TailscaleConnectInput,
} from "@t3tools/bots/connectors";
import { replyReferences, type StripeRefundDraft } from "@t3tools/bots/connectorActions";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
const STRIPE_API = "https://api.stripe.com/v1";
const REVENUECAT_API = "https://api.revenuecat.com/v2";
const TAILSCALE_API = "https://api.tailscale.com/api/v2";
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asString = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

export const readConnectorSecret = Effect.fn("connectorClients.readSecret")(function* (
  name: string,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const value = yield* secrets.get(name).pipe(Effect.orElseSucceed(() => Option.none()));
  return Option.isNone(value) || value.value.byteLength === 0 ? null : decoder.decode(value.value);
});

export const writeConnectorSecret = Effect.fn("connectorClients.writeSecret")(function* (
  name: string,
  value: string,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  return yield* secrets.set(name, encoder.encode(value)).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
});

export const removeConnectorSecret = Effect.fn("connectorClients.removeSecret")(function* (
  name: string,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  yield* secrets.remove(name).pipe(Effect.orElseSucceed(() => undefined));
});

const executeJson = Effect.fn("connectorClients.executeJson")(function* (
  request: HttpClientRequest.HttpClientRequest,
) {
  const http = yield* HttpClient.HttpClient;
  return yield* http.execute(request).pipe(
    Effect.flatMap((response) =>
      response.json.pipe(
        Effect.orElseSucceed(() => null),
        Effect.map((json) => ({ status: response.status, json })),
      ),
    ),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.timeoutOrElse({ duration: "15 seconds", orElse: () => Effect.succeed(null) }),
    Effect.orElseSucceed(() => null),
  );
});

/** Reads verified built-in connector status strictly from ServerSecretStore. */
export const readAllBuiltinConnectorStatus = Effect.fn("connectorClients.readAllStatus")(
  function* () {
    const emailRefresh = yield* readConnectorSecret(CONNECTOR_SECRETS.email.refreshToken);
    const emailAccount =
      emailRefresh !== null
        ? yield* readConnectorSecret(CONNECTOR_SECRETS.email.accountEmail)
        : null;
    const emailScopesRaw =
      emailRefresh !== null ? yield* readConnectorSecret(CONNECTOR_SECRETS.email.scopes) : null;
    const emailScopes =
      emailScopesRaw !== null
        ? emailScopesRaw
            .split(/\s+/u)
            .map((s) => s.trim())
            .filter((s) => s.length > 0)
        : undefined;

    const stripeKey = yield* readConnectorSecret(CONNECTOR_SECRETS.stripe.apiKey);
    const stripeAccount =
      stripeKey !== null ? yield* readConnectorSecret(CONNECTOR_SECRETS.stripe.accountLabel) : null;

    const rcKey = yield* readConnectorSecret(CONNECTOR_SECRETS.revenuecat.apiKey);
    const rcProject = yield* readConnectorSecret(CONNECTOR_SECRETS.revenuecat.projectId);
    const rcConnected = rcKey !== null && rcProject !== null;
    const rcAccount = rcConnected
      ? ((yield* readConnectorSecret(CONNECTOR_SECRETS.revenuecat.accountLabel)) ?? rcProject)
      : null;

    const tsApiKey = yield* readConnectorSecret(CONNECTOR_SECRETS.tailscale.apiKey);
    const tsOauthId = yield* readConnectorSecret(CONNECTOR_SECRETS.tailscale.oauthClientId);
    const tsOauthSecret = yield* readConnectorSecret(CONNECTOR_SECRETS.tailscale.oauthClientSecret);
    const tsConnected = tsApiKey !== null || (tsOauthId !== null && tsOauthSecret !== null);
    const tsAccount = tsConnected
      ? ((yield* readConnectorSecret(CONNECTOR_SECRETS.tailscale.accountLabel)) ??
        (yield* readConnectorSecret(CONNECTOR_SECRETS.tailscale.tailnet)))
      : null;

    const cfToken = yield* readConnectorSecret(CONNECTOR_SECRETS.cloudflare.apiToken);
    const cfAccount =
      cfToken !== null
        ? yield* readConnectorSecret(CONNECTOR_SECRETS.cloudflare.accountLabel)
        : null;

    const status: BuiltinConnectorStatusMap = {
      email: {
        connected: emailRefresh !== null,
        account: emailAccount,
        ...(emailScopes !== undefined ? { scopes: emailScopes } : {}),
      },
      stripe: {
        connected: stripeKey !== null,
        account: stripeAccount,
      },
      revenuecat: {
        connected: rcConnected,
        account: rcAccount,
      },
      tailscale: {
        connected: tsConnected,
        account: tsAccount,
      },
      cloudflare: {
        connected: cfToken !== null,
        account: cfAccount,
      },
    };
    return status;
  },
);

export const disconnectBuiltinConnector = Effect.fn("connectorClients.disconnectBuiltin")(
  function* (id: BuiltinConnectorId) {
    switch (id) {
      case "email":
        yield* removeConnectorSecret(CONNECTOR_SECRETS.email.refreshToken);
        yield* removeConnectorSecret(CONNECTOR_SECRETS.email.accountEmail);
        yield* removeConnectorSecret(CONNECTOR_SECRETS.email.scopes);
        break;
      case "stripe":
        yield* removeConnectorSecret(CONNECTOR_SECRETS.stripe.apiKey);
        yield* removeConnectorSecret(CONNECTOR_SECRETS.stripe.accountLabel);
        break;
      case "revenuecat":
        yield* removeConnectorSecret(CONNECTOR_SECRETS.revenuecat.apiKey);
        yield* removeConnectorSecret(CONNECTOR_SECRETS.revenuecat.projectId);
        yield* removeConnectorSecret(CONNECTOR_SECRETS.revenuecat.accountLabel);
        break;
      case "tailscale":
        yield* removeConnectorSecret(CONNECTOR_SECRETS.tailscale.apiKey);
        yield* removeConnectorSecret(CONNECTOR_SECRETS.tailscale.oauthClientId);
        yield* removeConnectorSecret(CONNECTOR_SECRETS.tailscale.oauthClientSecret);
        yield* removeConnectorSecret(CONNECTOR_SECRETS.tailscale.tailnet);
        yield* removeConnectorSecret(CONNECTOR_SECRETS.tailscale.accountLabel);
        break;
      case "cloudflare":
        yield* removeConnectorSecret(CONNECTOR_SECRETS.cloudflare.apiToken);
        yield* removeConnectorSecret(CONNECTOR_SECRETS.cloudflare.accountId);
        yield* removeConnectorSecret(CONNECTOR_SECRETS.cloudflare.accountLabel);
        break;
    }
  },
);

export const removeCustomConnectorSecret = Effect.fn("connectorClients.removeCustomSecret")(
  function* (connectorId: string) {
    yield* removeConnectorSecret(customConnectorSecretName(connectorId));
  },
);

// ─── Credential verifiers + secret persistence ───────────────────────────────

export type CredentialConnectResult =
  | { readonly ok: true; readonly account: string | null }
  | { readonly ok: false; readonly status: number; readonly error: string };

export const verifyAndConnectStripe = Effect.fn("connectorClients.verifyAndConnectStripe")(
  function* (
    input: StripeConnectInput,
  ): Effect.fn.Return<
    CredentialConnectResult,
    never,
    HttpClient.HttpClient | ServerSecretStore.ServerSecretStore
  > {
    const authHeader = { authorization: `Bearer ${input.apiKey}` };
    const accountRes = yield* executeJson(
      HttpClientRequest.get(`${STRIPE_API}/account`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders(authHeader),
      ),
    );
    if (accountRes === null) {
      return {
        ok: false,
        status: 502,
        error: "Could not reach Stripe to verify the key. Stripe stays disconnected.",
      };
    }
    let accountLabel: string | null = null;
    if (accountRes.status === 200) {
      const json = asRecord(accountRes.json);
      const profile = asRecord(json?.business_profile);
      accountLabel =
        asString(profile?.name) ??
        asString(json?.email) ??
        asString(json?.id) ??
        (input.apiKey.includes("_test_") ? "Test mode" : "Live mode");
    } else if (accountRes.status === 403) {
      // Restricted keys often lack account:read; try balance:read before rejecting.
      const balanceRes = yield* executeJson(
        HttpClientRequest.get(`${STRIPE_API}/balance`).pipe(
          HttpClientRequest.acceptJson,
          HttpClientRequest.setHeaders(authHeader),
        ),
      );
      if (balanceRes === null) {
        return {
          ok: false,
          status: 502,
          error: "Could not reach Stripe to verify the key. Stripe stays disconnected.",
        };
      }
      if (balanceRes.status === 200) {
        accountLabel = input.apiKey.includes("_test_")
          ? "Restricted key (Test)"
          : "Restricted key (Live)";
      } else {
        return {
          ok: false,
          status: 400,
          error:
            "Stripe rejected that key (ensure it is valid and grants at least Balance or Account read access). Stripe stays disconnected.",
        };
      }
    } else {
      return {
        ok: false,
        status: 400,
        error: "Stripe rejected that API key. Stripe stays disconnected.",
      };
    }
    const saved = yield* writeConnectorSecret(CONNECTOR_SECRETS.stripe.apiKey, input.apiKey);
    if (!saved) {
      return { ok: false, status: 500, error: "Could not save Stripe key in the secret store." };
    }
    if (accountLabel !== null) {
      yield* writeConnectorSecret(CONNECTOR_SECRETS.stripe.accountLabel, accountLabel);
    }
    return { ok: true, account: accountLabel };
  },
);

export const verifyAndConnectRevenueCat = Effect.fn("connectorClients.verifyAndConnectRevenueCat")(
  function* (
    input: RevenueCatConnectInput,
  ): Effect.fn.Return<
    CredentialConnectResult,
    never,
    HttpClient.HttpClient | ServerSecretStore.ServerSecretStore
  > {
    const res = yield* executeJson(
      HttpClientRequest.get(
        `${REVENUECAT_API}/projects/${encodeURIComponent(input.projectId)}/metrics/overview`,
      ).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${input.apiKey}` }),
      ),
    );
    if (res === null) {
      return {
        ok: false,
        status: 502,
        error: "Could not reach RevenueCat to verify credentials. RevenueCat stays disconnected.",
      };
    }
    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false,
        status: 400,
        error:
          "RevenueCat rejected the v2 secret key or project ID. RevenueCat stays disconnected.",
      };
    }
    const savedKey = yield* writeConnectorSecret(CONNECTOR_SECRETS.revenuecat.apiKey, input.apiKey);
    const savedProj = yield* writeConnectorSecret(
      CONNECTOR_SECRETS.revenuecat.projectId,
      input.projectId,
    );
    if (!savedKey || !savedProj) {
      return {
        ok: false,
        status: 500,
        error: "Could not save RevenueCat credentials in the secret store.",
      };
    }
    yield* writeConnectorSecret(CONNECTOR_SECRETS.revenuecat.accountLabel, input.projectId);
    return { ok: true, account: input.projectId };
  },
);

const exchangeTailscaleOAuthToken = Effect.fn("connectorClients.exchangeTailscaleOAuth")(function* (
  clientId: string,
  clientSecret: string,
) {
  const res = yield* executeJson(
    HttpClientRequest.post(`${TAILSCALE_API}/oauth/token`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyUrlParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "client_credentials",
      }),
    ),
  );
  if (res === null) return { ok: false as const, status: 502, token: null };
  const token = asString(asRecord(res.json)?.access_token);
  if (res.status < 200 || res.status >= 300 || token === null) {
    return { ok: false as const, status: 400, token: null };
  }
  return { ok: true as const, token };
});

export const verifyAndConnectTailscale = Effect.fn("connectorClients.verifyAndConnectTailscale")(
  function* (
    input: TailscaleConnectInput,
  ): Effect.fn.Return<
    CredentialConnectResult,
    never,
    HttpClient.HttpClient | ServerSecretStore.ServerSecretStore
  > {
    let bearerToken: string;
    if (input.mode === "oauth") {
      const exchanged = yield* exchangeTailscaleOAuthToken(input.clientId, input.clientSecret);
      if (!exchanged.ok) {
        return {
          ok: false,
          status: exchanged.status,
          error:
            exchanged.status === 502
              ? "Could not reach Tailscale to verify the OAuth client. Tailscale stays disconnected."
              : "Tailscale rejected the OAuth Client ID or Secret. Tailscale stays disconnected.",
        };
      }
      bearerToken = exchanged.token;
    } else {
      bearerToken = input.apiKey;
    }

    const devicesRes = yield* executeJson(
      HttpClientRequest.get(
        `${TAILSCALE_API}/tailnet/${encodeURIComponent(input.tailnet)}/devices`,
      ).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${bearerToken}` }),
      ),
    );
    if (devicesRes === null) {
      return {
        ok: false,
        status: 502,
        error: "Could not reach Tailscale API. Tailscale stays disconnected.",
      };
    }
    if (devicesRes.status < 200 || devicesRes.status >= 300) {
      return {
        ok: false,
        status: 400,
        error: "Tailscale rejected the credentials or tailnet name. Tailscale stays disconnected.",
      };
    }
    const devices = asRecord(devicesRes.json)?.devices;
    const count = Array.isArray(devices) ? devices.length : null;
    const tailnetLabel = input.tailnet === "-" ? "Default tailnet" : input.tailnet;
    const accountLabel = count !== null ? `${tailnetLabel} (${count} devices)` : tailnetLabel;

    if (input.mode === "oauth") {
      yield* removeConnectorSecret(CONNECTOR_SECRETS.tailscale.apiKey);
      const s1 = yield* writeConnectorSecret(
        CONNECTOR_SECRETS.tailscale.oauthClientId,
        input.clientId,
      );
      const s2 = yield* writeConnectorSecret(
        CONNECTOR_SECRETS.tailscale.oauthClientSecret,
        input.clientSecret,
      );
      if (!s1 || !s2) {
        return { ok: false, status: 500, error: "Could not save Tailscale credentials." };
      }
    } else {
      yield* removeConnectorSecret(CONNECTOR_SECRETS.tailscale.oauthClientId);
      yield* removeConnectorSecret(CONNECTOR_SECRETS.tailscale.oauthClientSecret);
      const s1 = yield* writeConnectorSecret(CONNECTOR_SECRETS.tailscale.apiKey, input.apiKey);
      if (!s1) {
        return { ok: false, status: 500, error: "Could not save Tailscale API key." };
      }
    }
    yield* writeConnectorSecret(CONNECTOR_SECRETS.tailscale.tailnet, input.tailnet);
    yield* writeConnectorSecret(CONNECTOR_SECRETS.tailscale.accountLabel, accountLabel);
    return { ok: true, account: accountLabel };
  },
);

export const verifyAndConnectCloudflare = Effect.fn("connectorClients.verifyAndConnectCloudflare")(
  function* (
    input: CloudflareConnectInput,
  ): Effect.fn.Return<
    CredentialConnectResult,
    never,
    HttpClient.HttpClient | ServerSecretStore.ServerSecretStore
  > {
    const res = yield* executeJson(
      HttpClientRequest.get(`${CLOUDFLARE_API}/user/tokens/verify`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${input.apiToken}` }),
      ),
    );
    if (res === null) {
      return {
        ok: false,
        status: 502,
        error: "Could not reach Cloudflare to verify the token. Cloudflare stays disconnected.",
      };
    }
    const body = asRecord(res.json);
    const result = asRecord(body?.result);
    if (res.status !== 200 || body?.success !== true || result?.status !== "active") {
      return {
        ok: false,
        status: 400,
        error: "Cloudflare rejected that API token. Cloudflare stays disconnected.",
      };
    }
    const accountLabel =
      input.accountId !== null ? `Account ${input.accountId}` : "Active API token";
    const saved = yield* writeConnectorSecret(
      CONNECTOR_SECRETS.cloudflare.apiToken,
      input.apiToken,
    );
    if (!saved) {
      return { ok: false, status: 500, error: "Could not save Cloudflare token." };
    }
    if (input.accountId !== null) {
      yield* writeConnectorSecret(CONNECTOR_SECRETS.cloudflare.accountId, input.accountId);
    } else {
      yield* removeConnectorSecret(CONNECTOR_SECRETS.cloudflare.accountId);
    }
    yield* writeConnectorSecret(CONNECTOR_SECRETS.cloudflare.accountLabel, accountLabel);
    return { ok: true, account: accountLabel };
  },
);

// ─── Real Bot Tool API Clients ───────────────────────────────────────────────

export const fetchGmailProfileEmail = Effect.fn("connectorClients.fetchGmailProfileEmail")(
  function* (accessToken: string) {
    const res = yield* executeJson(
      HttpClientRequest.get(`${GMAIL_API}/profile`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${accessToken}` }),
      ),
    );
    if (res === null || res.status !== 200) return null;
    return asString(asRecord(res.json)?.emailAddress);
  },
);

const gmailAccessToken = Effect.fn("connectorClients.gmailAccessToken")(function* () {
  const clientId = yield* readConnectorSecret(CONNECTOR_SECRETS.email.clientId);
  const clientSecret = yield* readConnectorSecret(CONNECTOR_SECRETS.email.clientSecret);
  const refreshToken = yield* readConnectorSecret(CONNECTOR_SECRETS.email.refreshToken);
  if (clientId === null || clientSecret === null || refreshToken === null) {
    return yield* Effect.fail(
      "Gmail is not connected. Connect Gmail in the Connectors panel first.",
    );
  }
  const tokenRes = yield* executeJson(
    HttpClientRequest.post(GOOGLE_TOKEN_URL).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyUrlParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    ),
  );
  const accessToken = asString(asRecord(tokenRes?.json)?.access_token);
  if (tokenRes === null || tokenRes.status !== 200 || accessToken === null) {
    return yield* Effect.fail("Gmail authorization expired. Reconnect Gmail in Connectors.");
  }
  return accessToken;
});

function headerMap(payload: Record<string, unknown> | null): Record<string, string> {
  const headers = payload?.headers;
  const out: Record<string, string> = {};
  if (!Array.isArray(headers)) return out;
  for (const entry of headers) {
    const rec = asRecord(entry);
    const name = asString(rec?.name)?.toLowerCase();
    const value = typeof rec?.value === "string" ? rec.value : null;
    if (name !== undefined && value !== null) out[name] = value;
  }
  return out;
}

function decodeBase64UrlText(data: string): string {
  const padded = data.replace(/-/gu, "+").replace(/_/gu, "/");
  return Buffer.from(padded, "base64").toString("utf8");
}

function extractMessageText(payload: Record<string, unknown> | null): string {
  if (payload === null) return "";
  const mimeType = asString(payload.mimeType) ?? "";
  const bodyData = asString(asRecord(payload.body)?.data);
  if (mimeType === "text/plain" && bodyData !== null) {
    return decodeBase64UrlText(bodyData);
  }
  const parts = payload.parts;
  if (Array.isArray(parts)) {
    for (const part of parts) {
      const rec = asRecord(part);
      if (asString(rec?.mimeType) === "text/plain") {
        const text = extractMessageText(rec);
        if (text.length > 0) return text;
      }
    }
    for (const part of parts) {
      const text = extractMessageText(asRecord(part));
      if (text.length > 0) return text;
    }
  }
  if (bodyData !== null) {
    const raw = decodeBase64UrlText(bodyData);
    return mimeType === "text/html"
      ? raw
          .replace(/<[^>]+>/gu, " ")
          .replace(/\s+/gu, " ")
          .trim()
      : raw;
  }
  return "";
}

export interface GmailMessageSummary {
  readonly id: string;
  readonly threadId: string;
  readonly from: string;
  readonly to: string;
  readonly subject: string;
  readonly date: string;
  readonly snippet: string;
  readonly labelIds: readonly string[];
}

export const listGmailMessages = Effect.fn("connectorClients.listGmailMessages")(function* (input: {
  readonly query?: string;
  readonly maxResults?: number;
  readonly labelIds?: readonly string[];
}) {
  const accessToken = yield* gmailAccessToken();
  const max = Math.min(Math.max(input.maxResults ?? 10, 1), 25);
  const url = new URL(`${GMAIL_API}/messages`);
  url.searchParams.set("maxResults", String(max));
  if (input.query !== undefined && input.query.trim().length > 0) {
    url.searchParams.set("q", input.query.trim());
  }
  for (const label of input.labelIds ?? []) {
    url.searchParams.append("labelIds", label);
  }
  const listed = yield* executeJson(
    HttpClientRequest.get(url.toString()).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeaders({ authorization: `Bearer ${accessToken}` }),
    ),
  );
  if (listed === null || listed.status < 200 || listed.status >= 300) {
    return yield* Effect.fail("Could not list Gmail messages.");
  }
  const rawMessages = asRecord(listed.json)?.messages;
  const ids = Array.isArray(rawMessages)
    ? rawMessages
        .map((item) => asString(asRecord(item)?.id))
        .filter((id): id is string => id !== null)
        .slice(0, max)
    : [];
  const messages: GmailMessageSummary[] = [];
  for (const id of ids) {
    const detail = yield* executeJson(
      HttpClientRequest.get(
        `${GMAIL_API}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`,
      ).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${accessToken}` }),
      ),
    );
    if (detail === null || detail.status !== 200) continue;
    const rec = asRecord(detail.json);
    const headers = headerMap(asRecord(rec?.payload));
    const labels = Array.isArray(rec?.labelIds)
      ? rec.labelIds.filter((l): l is string => typeof l === "string")
      : [];
    messages.push({
      id,
      threadId: asString(rec?.threadId) ?? "",
      from: headers.from ?? "",
      to: headers.to ?? "",
      subject: headers.subject ?? "(no subject)",
      date: headers.date ?? "",
      snippet: typeof rec?.snippet === "string" ? rec.snippet : "",
      labelIds: labels,
    });
  }
  return { messages };
});

export const readGmailMessage = Effect.fn("connectorClients.readGmailMessage")(function* (
  messageId: string,
) {
  const accessToken = yield* gmailAccessToken();
  const res = yield* executeJson(
    HttpClientRequest.get(
      `${GMAIL_API}/messages/${encodeURIComponent(messageId)}?format=full`,
    ).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeaders({ authorization: `Bearer ${accessToken}` }),
    ),
  );
  if (res === null || res.status < 200 || res.status >= 300) {
    return yield* Effect.fail("Could not read that Gmail message.");
  }
  const rec = asRecord(res.json);
  const payload = asRecord(rec?.payload);
  const headers = headerMap(payload);
  const body = extractMessageText(payload).slice(0, 20_000);
  const labelIds = Array.isArray(rec?.labelIds)
    ? rec.labelIds.filter((l): l is string => typeof l === "string")
    : [];
  return {
    id: asString(rec?.id) ?? messageId,
    threadId: asString(rec?.threadId) ?? "",
    from: headers.from ?? "",
    to: headers.to ?? "",
    cc: headers.cc ?? "",
    subject: headers.subject ?? "(no subject)",
    date: headers.date ?? "",
    snippet: typeof rec?.snippet === "string" ? rec.snippet : "",
    body,
    labelIds,
  };
});

const gmailGet = (accessToken: string, path: string) =>
  executeJson(
    HttpClientRequest.get(`${GMAIL_API}${path}`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeaders({ authorization: `Bearer ${accessToken}` }),
    ),
  );

const snippetOf = (value: unknown) =>
  typeof value === "string" ? value.replace(/\s+/gu, " ").trim().slice(0, 180) : "";

/**
 * The Gmail thread a reply joins: thread id, the headers Gmail needs, and a
 * short copy of the messages already in that thread.
 */
export const readGmailReplyContext = Effect.fn("connectorClients.readGmailReplyContext")(function* (
  messageId: string,
) {
  const accessToken = yield* gmailAccessToken();
  const message = yield* gmailGet(
    accessToken,
    `/messages/${encodeURIComponent(messageId)}?format=metadata&metadataHeaders=From&metadataHeaders=Date&metadataHeaders=Message-Id&metadataHeaders=References&metadataHeaders=In-Reply-To`,
  );
  if (message === null || message.status < 200 || message.status >= 300) {
    return yield* Effect.fail("Could not read that Gmail message.");
  }
  const rec = asRecord(message.json);
  const headers = headerMap(asRecord(rec?.payload));
  const threadId = asString(rec?.threadId);
  const messageHeader = asString(headers["message-id"]);
  if (threadId === null || messageHeader === null) {
    return yield* Effect.fail("That Gmail message has no thread to reply in.");
  }
  const references = replyReferences(
    headers.references ?? headers["in-reply-to"] ?? "",
    messageHeader,
  );
  const thread = yield* gmailGet(
    accessToken,
    `/threads/${encodeURIComponent(threadId)}?format=metadata&metadataHeaders=From&metadataHeaders=Date`,
  );
  const threadMessages = Array.isArray(asRecord(thread?.json)?.messages)
    ? (asRecord(thread?.json)?.messages as readonly unknown[])
    : [];
  const messages = threadMessages.flatMap((entry) => {
    const row = asRecord(entry);
    const rowHeaders = headerMap(asRecord(row?.payload));
    const from = asString(rowHeaders.from) ?? "";
    const date = asString(rowHeaders.date) ?? "";
    if (from === "" && date === "") return [];
    return [{ from, date, snippet: snippetOf(row?.snippet) }];
  });
  if (messages.length === 0) {
    messages.push({
      from: asString(headers.from) ?? "",
      date: asString(headers.date) ?? "",
      snippet: snippetOf(rec?.snippet),
    });
  }
  return {
    gmailThreadId: threadId,
    inReplyTo: messageHeader.replace(/[\r\n]+/gu, " ").trim(),
    references,
    messages: messages.slice(-12),
  };
});

// ─── Stripe API Client ───────────────────────────────────────────────────────

const stripeKey = Effect.fn("connectorClients.stripeKey")(function* () {
  const key = yield* readConnectorSecret(CONNECTOR_SECRETS.stripe.apiKey);
  if (key === null) {
    return yield* Effect.fail("Stripe is not connected. Add a Stripe API key in Connectors first.");
  }
  return key;
});

export const stripeGetBalance = Effect.fn("connectorClients.stripeGetBalance")(function* () {
  const key = yield* stripeKey();
  const res = yield* executeJson(
    HttpClientRequest.get(`${STRIPE_API}/balance`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeaders({ authorization: `Bearer ${key}` }),
    ),
  );
  if (res === null || res.status < 200 || res.status >= 300) {
    return yield* Effect.fail("Stripe did not return the balance. Check key permissions.");
  }
  return res.json;
});

export const stripeListCustomers = Effect.fn("connectorClients.stripeListCustomers")(
  function* (input: { readonly limit?: number; readonly email?: string }) {
    const key = yield* stripeKey();
    const url = new URL(`${STRIPE_API}/customers`);
    url.searchParams.set("limit", String(Math.min(Math.max(input.limit ?? 10, 1), 50)));
    if (input.email !== undefined && input.email.trim().length > 0) {
      url.searchParams.set("email", input.email.trim());
    }
    const res = yield* executeJson(
      HttpClientRequest.get(url.toString()).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${key}` }),
      ),
    );
    if (res === null || res.status < 200 || res.status >= 300) {
      return yield* Effect.fail("Stripe did not return customers. Check key permissions.");
    }
    return res.json;
  },
);

export const stripeListCharges = Effect.fn("connectorClients.stripeListCharges")(function* (input: {
  readonly limit?: number;
  readonly customer?: string;
}) {
  const key = yield* stripeKey();
  const url = new URL(`${STRIPE_API}/charges`);
  url.searchParams.set("limit", String(Math.min(Math.max(input.limit ?? 10, 1), 50)));
  if (input.customer !== undefined && input.customer.trim().length > 0) {
    url.searchParams.set("customer", input.customer.trim());
  }
  const res = yield* executeJson(
    HttpClientRequest.get(url.toString()).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeaders({ authorization: `Bearer ${key}` }),
    ),
  );
  if (res === null || res.status < 200 || res.status >= 300) {
    return yield* Effect.fail("Stripe did not return charges. Check key permissions.");
  }
  return res.json;
});

export const stripeExecuteRefund = Effect.fn("connectorClients.stripeExecuteRefund")(function* (
  draft: StripeRefundDraft,
) {
  const key = yield* stripeKey();
  const form: Record<string, string> = { charge: draft.chargeId };
  if (draft.amountCents !== null) form.amount = String(draft.amountCents);
  if (draft.reason !== null) form.reason = draft.reason;
  const res = yield* executeJson(
    HttpClientRequest.post(`${STRIPE_API}/refunds`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeaders({ authorization: `Bearer ${key}` }),
      HttpClientRequest.bodyUrlParams(form),
    ),
  );
  if (res === null || res.status < 200 || res.status >= 300) {
    return yield* Effect.fail("Stripe did not complete the refund.");
  }
  return res.json;
});

// ─── RevenueCat API Client ───────────────────────────────────────────────────

const revenueCatAuth = Effect.fn("connectorClients.revenueCatAuth")(function* () {
  const apiKey = yield* readConnectorSecret(CONNECTOR_SECRETS.revenuecat.apiKey);
  const projectId = yield* readConnectorSecret(CONNECTOR_SECRETS.revenuecat.projectId);
  if (apiKey === null || projectId === null) {
    return yield* Effect.fail("RevenueCat is not connected. Add credentials in Connectors first.");
  }
  return { apiKey, projectId };
});

export const revenueCatGetOverview = Effect.fn("connectorClients.revenueCatGetOverview")(
  function* () {
    const { apiKey, projectId } = yield* revenueCatAuth();
    const res = yield* executeJson(
      HttpClientRequest.get(
        `${REVENUECAT_API}/projects/${encodeURIComponent(projectId)}/metrics/overview`,
      ).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${apiKey}` }),
      ),
    );
    if (res === null || res.status < 200 || res.status >= 300) {
      return yield* Effect.fail("Could not fetch RevenueCat overview metrics.");
    }
    return res.json;
  },
);

export const revenueCatGetSubscriber = Effect.fn("connectorClients.revenueCatGetSubscriber")(
  function* (customerId: string) {
    const { apiKey, projectId } = yield* revenueCatAuth();
    const res = yield* executeJson(
      HttpClientRequest.get(
        `${REVENUECAT_API}/projects/${encodeURIComponent(projectId)}/customers/${encodeURIComponent(customerId)}`,
      ).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${apiKey}` }),
      ),
    );
    if (res === null || res.status < 200 || res.status >= 300) {
      return yield* Effect.fail("Could not fetch that RevenueCat subscriber.");
    }
    return res.json;
  },
);

// ─── Tailscale API Client ────────────────────────────────────────────────────

const tailscaleAuth = Effect.fn("connectorClients.tailscaleAuth")(function* () {
  const tailnet = (yield* readConnectorSecret(CONNECTOR_SECRETS.tailscale.tailnet)) ?? "-";
  const apiKey = yield* readConnectorSecret(CONNECTOR_SECRETS.tailscale.apiKey);
  if (apiKey !== null) return { token: apiKey, tailnet };
  const clientId = yield* readConnectorSecret(CONNECTOR_SECRETS.tailscale.oauthClientId);
  const clientSecret = yield* readConnectorSecret(CONNECTOR_SECRETS.tailscale.oauthClientSecret);
  if (clientId === null || clientSecret === null) {
    return yield* Effect.fail("Tailscale is not connected. Add credentials in Connectors first.");
  }
  const exchanged = yield* exchangeTailscaleOAuthToken(clientId, clientSecret);
  if (!exchanged.ok) {
    return yield* Effect.fail("Could not refresh Tailscale OAuth access token.");
  }
  return { token: exchanged.token, tailnet };
});

export const tailscaleListDevices = Effect.fn("connectorClients.tailscaleListDevices")(
  function* () {
    const { token, tailnet } = yield* tailscaleAuth();
    const res = yield* executeJson(
      HttpClientRequest.get(`${TAILSCALE_API}/tailnet/${encodeURIComponent(tailnet)}/devices`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${token}` }),
      ),
    );
    if (res === null || res.status < 200 || res.status >= 300) {
      return yield* Effect.fail("Could not fetch Tailscale devices.");
    }
    return res.json;
  },
);

// ─── Cloudflare API Client ───────────────────────────────────────────────────

const cloudflareAuth = Effect.fn("connectorClients.cloudflareAuth")(function* () {
  const apiToken = yield* readConnectorSecret(CONNECTOR_SECRETS.cloudflare.apiToken);
  if (apiToken === null) {
    return yield* Effect.fail("Cloudflare is not connected. Add an API token in Connectors first.");
  }
  const accountId = yield* readConnectorSecret(CONNECTOR_SECRETS.cloudflare.accountId);
  return { apiToken, accountId };
});

export const cloudflareListZones = Effect.fn("connectorClients.cloudflareListZones")(
  function* (input: { readonly name?: string }) {
    const { apiToken } = yield* cloudflareAuth();
    const url = new URL(`${CLOUDFLARE_API}/zones`);
    if (input.name !== undefined && input.name.trim().length > 0) {
      url.searchParams.set("name", input.name.trim());
    }
    const res = yield* executeJson(
      HttpClientRequest.get(url.toString()).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${apiToken}` }),
      ),
    );
    if (res === null || res.status < 200 || res.status >= 300) {
      return yield* Effect.fail("Could not fetch Cloudflare zones.");
    }
    return res.json;
  },
);

export const cloudflareListDnsRecords = Effect.fn("connectorClients.cloudflareListDnsRecords")(
  function* (input: { readonly zoneId: string; readonly name?: string; readonly type?: string }) {
    const { apiToken } = yield* cloudflareAuth();
    const url = new URL(`${CLOUDFLARE_API}/zones/${encodeURIComponent(input.zoneId)}/dns_records`);
    if (input.name !== undefined && input.name.trim().length > 0) {
      url.searchParams.set("name", input.name.trim());
    }
    if (input.type !== undefined && input.type.trim().length > 0) {
      url.searchParams.set("type", input.type.trim());
    }
    const res = yield* executeJson(
      HttpClientRequest.get(url.toString()).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${apiToken}` }),
      ),
    );
    if (res === null || res.status < 200 || res.status >= 300) {
      return yield* Effect.fail("Could not fetch Cloudflare DNS records.");
    }
    return res.json;
  },
);

export const cloudflareListWorkers = Effect.fn("connectorClients.cloudflareListWorkers")(
  function* () {
    const { apiToken, accountId } = yield* cloudflareAuth();
    if (accountId === null) {
      return yield* Effect.fail(
        "Cloudflare Account ID is required to list Workers. Add your Account ID in Connectors.",
      );
    }
    const res = yield* executeJson(
      HttpClientRequest.get(
        `${CLOUDFLARE_API}/accounts/${encodeURIComponent(accountId)}/workers/scripts`,
      ).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeaders({ authorization: `Bearer ${apiToken}` }),
      ),
    );
    if (res === null || res.status < 200 || res.status >= 300) {
      return yield* Effect.fail("Could not fetch Cloudflare Workers.");
    }
    return res.json;
  },
);
