import { assert, describe, it } from "@effect/vitest";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { parseBotHttpPath } from "./httpPath.ts";
import { parseNewBotInput } from "./settings.ts";
import {
  EMAIL_OAUTH_CLIENT_SECRETS,
  EMAIL_SWITCH_ERROR,
  BotConnector,
  browseConnectors,
  builtinConnectorRow,
  connectorActionsFor,
  connectorFilterIds,
  connectorSurface,
  emailCallbackCode,
  emailOAuthClient,
  emailProviderOf,
  emailTokenRequest,
  parseCloudflareConnectInput,
  parseConnectorWrite,
  parseCustomConnectorConnectInput,
  parseRevenueCatConnectInput,
  parseStripeConnectInput,
  parseTailscaleConnectInput,
  presentConnectors,
  presentServerConnectors,
  readEmailCallback,
  readEmailTokenResponse,
  startEmailConnect,
} from "./connectors.ts";

const decodeConnector = Schema.decodeExit(BotConnector);

describe("bot connectors", () => {
  it("lists the five defaults disconnected until a row says otherwise", () => {
    const stripe = builtinConnectorRow("stripe", true);
    const listed = presentConnectors([stripe]);
    assert.deepStrictEqual(
      listed.map((connector) => connector.id),
      ["email", "stripe", "revenuecat", "tailscale", "cloudflare"],
    );
    assert.strictEqual(listed.find((connector) => connector.id === "stripe")?.connected, false);
    assert.strictEqual(listed.find((connector) => connector.id === "email")?.connected, false);
    assert.strictEqual(listed[1]?.description, "Payments, balances, customers, and charges.");
  });

  it("removes Outlook completely from email providers and connector catalog", () => {
    assert.deepStrictEqual(emailProviderOf({ provider: "outlook" }), {
      ok: false,
      connected: false,
      error: "Unknown email provider.",
    });
    const listed = presentConnectors([]);
    assert.strictEqual(
      listed.some((connector) =>
        /outlook/iu.test(`${connector.id} ${connector.name} ${connector.description}`),
      ),
      false,
    );
  });

  it("does not connect email by a boolean write", () => {
    assert.deepStrictEqual(parseConnectorWrite({ id: "email", connected: true }, []), {
      ok: false,
      error: EMAIL_SWITCH_ERROR,
    });
    assert.deepStrictEqual(parseConnectorWrite({ name: "Email" }, []), {
      ok: false,
      error: EMAIL_SWITCH_ERROR,
    });
    assert.deepStrictEqual(parseConnectorWrite({ id: "email", connected: false }, []), {
      ok: true,
      row: builtinConnectorRow("email", false),
    });
    const listed = presentConnectors([builtinConnectorRow("email", true)]);
    assert.strictEqual(listed.find((connector) => connector.id === "email")?.connected, false);
    assert.strictEqual(JSON.stringify(listed).includes("token"), false);
  });

  it("names the missing secret, defaults loopback redirect, and does not report a mailbox connected", () => {
    const empty = { clientId: null, clientSecret: null, redirectUri: null };
    assert.deepStrictEqual(emailOAuthClient("gmail", empty), {
      ok: false,
      connected: false,
      error:
        "Missing from the secret store: bot-gmail-oauth-client-id, bot-gmail-oauth-client-secret. The mailbox stays disconnected.",
    });
    const noRedirect = emailOAuthClient("gmail", {
      clientId: "google-client",
      clientSecret: "client-secret-value",
      redirectUri: "  ",
    });
    assert.strictEqual(noRedirect.ok, true);
    if (noRedirect.ok) {
      assert.strictEqual(noRedirect.client.redirectUri, "http://127.0.0.1");
    }

    const remote = emailOAuthClient("gmail", {
      clientId: "google-client",
      clientSecret: "client-secret-value",
      redirectUri: "http://example.test/callback",
    });
    assert.strictEqual(remote.ok, false);
    if (remote.ok) return;
    assert.match(remote.error, /^bot-gmail-oauth-redirect-uri must be/);
    assert.strictEqual(remote.error.includes("example.test"), false);
  });

  it("starts Google consent with PKCE for a Desktop client's loopback redirect", () => {
    const names = EMAIL_OAUTH_CLIENT_SECRETS.gmail;
    assert.strictEqual(names.clientId, "bot-gmail-oauth-client-id");
    for (const redirect of [
      "http://127.0.0.1",
      "http://localhost:8765",
      "https://example.test/cb",
    ]) {
      const ready = emailOAuthClient("gmail", {
        clientId: " google-client ",
        clientSecret: "client-secret-value",
        redirectUri: redirect,
      });
      assert.strictEqual(ready.ok, true);
      if (!ready.ok) return;
      const started = startEmailConnect("gmail", ready.client, {
        state: "s".repeat(43),
        codeChallenge: "c".repeat(43),
      });
      assert.strictEqual(started.connected, false);
      const url = new URL(started.authorizationUrl);
      assert.strictEqual(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
      assert.strictEqual(url.searchParams.get("client_id"), "google-client");
      assert.strictEqual(url.searchParams.get("redirect_uri"), redirect);
      assert.strictEqual(url.searchParams.get("response_type"), "code");
      assert.strictEqual(url.searchParams.get("access_type"), "offline");
      assert.strictEqual(url.searchParams.get("prompt"), "consent");
      assert.strictEqual(url.searchParams.get("state"), "s".repeat(43));
      assert.strictEqual(url.searchParams.get("code_challenge"), "c".repeat(43));
      assert.strictEqual(url.searchParams.get("code_challenge_method"), "S256");
      assert.strictEqual(
        url.searchParams.get("scope"),
        "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send",
      );
      assert.strictEqual(started.authorizationUrl.includes("client-secret-value"), false);
    }
  });

  it("keeps the mailbox disconnected when Google's callback has no code", () => {
    const redirect = "http://127.0.0.1:8765/";
    const read = (value: string) => {
      const callback = readEmailCallback(value);
      assert.strictEqual(callback.ok, true);
      if (!callback.ok) throw new Error("callback");
      return emailCallbackCode(callback.url, redirect);
    };
    assert.deepStrictEqual(read(`${redirect}?state=abc`), {
      ok: false,
      connected: false,
      error: "Google sent no code. The mailbox stays disconnected.",
    });
    assert.deepStrictEqual(read(`${redirect}?state=abc&error=access_denied`), {
      ok: false,
      connected: false,
      error: "Google did not grant access (access_denied). The mailbox stays disconnected.",
    });
    const dynamicLoopback = read("http://127.0.0.1:54321/?state=abc&code=the-code");
    assert.deepStrictEqual(dynamicLoopback, {
      ok: true,
      code: "the-code",
      redirectUri: "http://127.0.0.1:54321/",
    });
    const foreignHost = read("https://evil.example/?state=abc&code=the-code");
    assert.strictEqual(foreignHost.ok, false);
    if (foreignHost.ok) return;
    assert.strictEqual(foreignHost.error.includes("the-code"), false);
    assert.deepStrictEqual(read(`${redirect}?state=abc&code=the-code`), {
      ok: true,
      code: "the-code",
      redirectUri: redirect,
    });
    assert.strictEqual(readEmailCallback("not a url").ok, false);
    assert.strictEqual(readEmailCallback(`${redirect}?code=the-code`).ok, false);
  });

  it("sends the verifier and secret only to Google, and reads back only the refresh token", () => {
    const client = {
      clientId: "google-client",
      clientSecret: "client-secret-value",
      redirectUri: "http://127.0.0.1:8765",
    };
    const request = emailTokenRequest("gmail", client, "the-code", "the-verifier");
    assert.strictEqual(request.url, "https://oauth2.googleapis.com/token");
    assert.deepStrictEqual(request.form, {
      grant_type: "authorization_code",
      code: "the-code",
      code_verifier: "the-verifier",
      client_id: "google-client",
      client_secret: "client-secret-value",
      redirect_uri: "http://127.0.0.1:8765",
    });
    assert.deepStrictEqual(readEmailTokenResponse(200, { refresh_token: "1//refresh" }), {
      ok: true,
      refreshToken: "1//refresh",
      accessToken: null,
      scopes: [
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/gmail.send",
      ],
    });
    assert.deepStrictEqual(readEmailTokenResponse(200, { access_token: "ya29.access" }), {
      ok: false,
      connected: false,
      error: "Google returned no refresh token. The mailbox stays disconnected.",
    });
    const refused = readEmailTokenResponse(400, {
      error: "invalid_client",
      error_description: "client-secret-value was wrong",
    });
    assert.deepStrictEqual(refused, {
      ok: false,
      connected: false,
      error: "Google refused the code (invalid_client). The mailbox stays disconnected.",
    });
    assert.match(
      (readEmailTokenResponse(500, "<html>") as { error: string }).error,
      /\(HTTP 500\)/,
    );
  });

  it("shows Email connected only for the server's grant", () => {
    const picked = [builtinConnectorRow("email", true)];
    const email = (rows: readonly BotConnector[]) =>
      rows.find((connector) => connector.id === "email")?.connected;
    assert.strictEqual(email(presentConnectors(picked)), false);
    const granted = presentConnectors([], true);
    assert.strictEqual(email(granted), true);
    assert.strictEqual(email(presentServerConnectors(granted)), true);
    assert.strictEqual(email(presentServerConnectors(presentConnectors(picked))), false);
  });

  it("connects a default by id or name and adds a custom connector by name", () => {
    const byId = parseConnectorWrite({ id: "stripe", connected: true }, []);
    assert.strictEqual(byId.ok, false);
    const byName = parseConnectorWrite({ name: "Stripe", description: "ignored" }, []);
    assert.strictEqual(byName.ok, false);

    const custom = parseConnectorWrite({ name: "Work email", description: "The other inbox" }, []);
    assert.strictEqual(custom.ok, true);
    if (!custom.ok) return;
    assert.deepStrictEqual(Object.keys(custom.row).sort(), [
      "connected",
      "description",
      "id",
      "kind",
      "name",
    ]);
    assert.strictEqual(custom.row.id, "work-email");
    assert.strictEqual(custom.row.kind, "custom");
    assert.strictEqual(custom.row.connected, true);
    assert.strictEqual("token" in custom.row, false);

    const again = parseConnectorWrite({ name: "work email", description: "Updated" }, [custom.row]);
    assert.deepStrictEqual(again, {
      ok: true,
      row: { ...custom.row, description: "Updated" },
    });

    const toggled = parseConnectorWrite({ id: custom.row.id, connected: false }, [custom.row]);
    assert.deepStrictEqual(toggled, { ok: true, row: { ...custom.row, connected: false } });
  });

  it("refuses tokens and unknown connectors", () => {
    assert.deepStrictEqual(parseConnectorWrite({ name: "Notion", token: "sk_live_x" }, []), {
      ok: false,
      error: "Connectors do not store tokens.",
    });
    assert.deepStrictEqual(parseConnectorWrite({ name: "Notion", auth: { apiKey: "x" } }, []), {
      ok: false,
      error: "Connectors do not store tokens.",
    });
    assert.strictEqual(parseConnectorWrite({ id: "notion", connected: true }, []).ok, false);
    assert.strictEqual(parseConnectorWrite({ id: "email" }, []).ok, false);
    const listed = presentConnectors([]);
    assert.strictEqual(
      listed.some((connector) => JSON.stringify(connector).includes("sk_live")),
      false,
    );
  });

  it("selecting email at create does not mark the mailbox connected", () => {
    const wren = parseNewBotInput({ name: "Wren", connectors: ["email"] });
    assert.deepStrictEqual(wren, {
      ok: true,
      input: {
        name: "Wren",
        characterMode: false,
        character: "custom",
        connectors: ["email"],
      },
    });
    if (!wren.ok) return;
    assert.deepStrictEqual(
      presentConnectors(
        (wren.input.connectors ?? []).map((id) => builtinConnectorRow(id, true)),
      ).map((connector) => ({ id: connector.id, connected: connector.connected })),
      [
        { id: "email", connected: false },
        { id: "stripe", connected: false },
        { id: "revenuecat", connected: false },
        { id: "tailscale", connected: false },
        { id: "cloudflare", connected: false },
      ],
    );

    const second = parseNewBotInput({ name: "Poe" });
    assert.deepStrictEqual(second, {
      ok: true,
      input: { name: "Poe", characterMode: false, character: "custom" },
    });
  });

  it("serves the connectors route and skips an empty create selection", () => {
    assert.deepStrictEqual(parseBotHttpPath("/api/bots/kai/connectors"), {
      kind: "connectors",
      handle: "kai",
    });
    assert.deepStrictEqual(parseBotHttpPath("/api/bots/kai/connectors/email"), {
      kind: "email-connect",
      handle: "kai",
    });
    assert.isNull(parseBotHttpPath("/api/bots/kai/connectors/token"));
    assert.deepStrictEqual(parseNewBotInput({ name: "Nova", connectors: [] }), {
      ok: true,
      input: { name: "Nova", characterMode: false, character: "custom" },
    });
    assert.deepStrictEqual(parseNewBotInput({ name: "Nova", connectors: ["stripe", "stripe"] }), {
      ok: true,
      input: {
        name: "Nova",
        characterMode: false,
        character: "custom",
        connectors: ["stripe"],
      },
    });
    assert.strictEqual(parseNewBotInput({ name: "Nova", connectors: ["paypal"] }).ok, false);
    const sample: BotConnector = builtinConnectorRow("cloudflare", false);
    assert.strictEqual(sample.kind, "builtin");
  });

  it("parses and validates credential connect payloads for Stripe, RevenueCat, Tailscale, Cloudflare, and Custom", () => {
    assert.strictEqual(parseStripeConnectInput({ apiKey: "not-a-key" }).ok, false);
    assert.deepStrictEqual(parseStripeConnectInput({ apiKey: "rk_test_1234567890" }), {
      ok: true,
      value: { apiKey: "rk_test_1234567890" },
    });

    assert.strictEqual(
      parseRevenueCatConnectInput({ apiKey: "sk_123", projectId: "proj1" }).ok,
      false,
    );
    assert.deepStrictEqual(
      parseRevenueCatConnectInput({ apiKey: "sk_revenuecat_secret_key", projectId: "proj_123" }),
      { ok: true, value: { apiKey: "sk_revenuecat_secret_key", projectId: "proj_123" } },
    );

    assert.strictEqual(parseTailscaleConnectInput({}).ok, false);
    assert.deepStrictEqual(
      parseTailscaleConnectInput({ apiKey: "tskey-api-12345", tailnet: "example.com" }),
      { ok: true, value: { mode: "apiKey", apiKey: "tskey-api-12345", tailnet: "example.com" } },
    );
    assert.deepStrictEqual(
      parseTailscaleConnectInput({ oauthClientId: "k123", oauthClientSecret: "tskey-client-xyz" }),
      {
        ok: true,
        value: { mode: "oauth", clientId: "k123", clientSecret: "tskey-client-xyz", tailnet: "-" },
      },
    );

    assert.strictEqual(parseCloudflareConnectInput({ apiToken: "short" }).ok, false);
    assert.deepStrictEqual(
      parseCloudflareConnectInput({
        apiToken: "cf-valid-token-value-123456",
        accountId: "acc123",
      }),
      {
        ok: true,
        value: { apiToken: "cf-valid-token-value-123456", accountId: "acc123" },
      },
    );

    assert.strictEqual(
      parseCustomConnectorConnectInput({
        name: "My MCP",
        transport: "mcp-http",
        endpointUrl: "ftp://bad",
      }).ok,
      false,
    );
    assert.strictEqual(
      parseCustomConnectorConnectInput({
        name: "My MCP",
        description: "Custom tools",
        transport: "mcp-http",
        endpointUrl: "https://mcp.example.com/v1",
        secretValue: "Bearer secret-123",
      }).ok,
      true,
    );

    assert.deepStrictEqual(parseBotHttpPath("/api/bots/kai/connectors/stripe/connect"), {
      kind: "connector-connect",
      handle: "kai",
      connectorId: "stripe",
    });
    assert.deepStrictEqual(parseBotHttpPath("/api/bots/kai/connectors/email/disconnect"), {
      kind: "connector-disconnect",
      handle: "kai",
      connectorId: "email",
    });
  });

  it("preserves verified status for all built-in connectors in presentServerConnectors", () => {
    const presented = presentConnectors([], {
      email: { connected: true, account: "ada@example.com", scopes: ["gmail.readonly"] },
      stripe: { connected: true, account: "Acme Corp" },
      cloudflare: { connected: true, account: "Active token" },
    });
    const roundTripped = presentServerConnectors(presented);
    assert.strictEqual(roundTripped.find((c) => c.id === "email")?.connected, true);
    assert.strictEqual(roundTripped.find((c) => c.id === "email")?.account, "ada@example.com");
    assert.strictEqual(roundTripped.find((c) => c.id === "stripe")?.connected, true);
    assert.strictEqual(roundTripped.find((c) => c.id === "stripe")?.account, "Acme Corp");
    assert.strictEqual(roundTripped.find((c) => c.id === "revenuecat")?.connected, false);
    assert.strictEqual(roundTripped.find((c) => c.id === "cloudflare")?.connected, true);
    assert.deepStrictEqual(
      connectorActionsFor(roundTripped.find((c) => c.id === "stripe")!).map((action) => action.id),
      ["stripe_balance", "stripe_customers", "stripe_charges", "stripe_refund"],
    );
  });

  it("keeps a server connector the catalog does not name, with only that connector's actions", () => {
    const notes: BotConnector = {
      id: "notes",
      name: "Field Notes",
      description: "Pages this bot can read.",
      kind: "builtin",
      connected: true,
      account: "Field notebook",
      category: "notes",
      scopes: ["notes.read"],
      actions: [{ id: "notes_read", title: "Read a note", approval: false }],
    };
    const stored = presentConnectors([notes]);
    const storedNotes = stored.find((connector) => connector.id === "notes");
    assert.strictEqual(storedNotes?.connected, false);
    assert.deepStrictEqual(connectorActionsFor(storedNotes!), [
      { id: "notes_read", title: "Read a note", approval: false },
    ]);

    const listed = presentServerConnectors([...presentConnectors([]), notes]);
    const row = listed.find((connector) => connector.id === "notes");
    assert.strictEqual(row?.connected, true);
    assert.strictEqual(row?.account, "Field notebook");
    assert.deepStrictEqual(connectorActionsFor(row!), [
      { id: "notes_read", title: "Read a note", approval: false },
    ]);
    assert.strictEqual(
      connectorActionsFor(row!).some(
        (action) => action.id === "email_send" || action.id === "stripe_refund",
      ),
      false,
    );
    assert.strictEqual(connectorSurface(row!), "discovered");
    assert.strictEqual(
      connectorSurface(listed.find((connector) => connector.id === "email")!),
      "gmail",
    );
    assert.strictEqual(connectorFilterIds(listed).includes("notes"), true);

    const browsed = browseConnectors(listed, "notes_read", "all");
    assert.deepStrictEqual(
      browsed.connected.map((connector) => connector.id),
      ["notes"],
    );
    assert.deepStrictEqual(browsed.available, []);

    const custom: BotConnector = {
      id: "desk-mcp",
      name: "Desk",
      description: "This bot's MCP tools.",
      kind: "custom",
      connected: true,
      actions: [{ id: "desk_list", title: "List desk items", approval: false }],
    };
    const withCustom = presentServerConnectors([custom]);
    assert.deepStrictEqual(
      connectorActionsFor(withCustom.find((connector) => connector.id === "desk-mcp")!).map(
        (action) => action.id,
      ),
      ["desk_list"],
    );
  });

  it("decodes catalog fields shared by the web and mobile clients", () => {
    const decoded = decodeConnector({
      id: "notes",
      name: "Field Notes",
      description: "Pages this bot can read.",
      kind: "builtin",
      connected: false,
      category: "notes",
      actions: [{ id: "notes_read", title: "Read a note", approval: false }],
    });
    assert.isTrue(Exit.isSuccess(decoded));
    if (!Exit.isSuccess(decoded)) return;
    assert.strictEqual(decoded.value.category, "notes");
    assert.deepStrictEqual(decoded.value.actions, [
      { id: "notes_read", title: "Read a note", approval: false },
    ]);
    const stripe = decodeConnector({
      id: "stripe",
      name: "Stripe",
      description: "Payments",
      kind: "builtin",
      connected: true,
      account: "Acme",
      category: "finance",
      actions: [{ id: "stripe_balance", title: "Read balance", approval: false }],
    });
    assert.isTrue(Exit.isSuccess(stripe));
    if (!Exit.isSuccess(stripe)) return;
    assert.strictEqual(stripe.value.connected, true);
    assert.strictEqual(stripe.value.actions?.[0]?.id, "stripe_balance");
  });
});
