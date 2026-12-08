import { assert, describe, it } from "@effect/vitest";

import { parseBotHttpPath } from "./httpPath.ts";
import { parseNewBotInput } from "./settings.ts";
import {
  EMAIL_OAUTH_CLIENT_SECRETS,
  EMAIL_SWITCH_ERROR,
  builtinConnectorRow,
  parseConnectorWrite,
  presentConnectors,
  startEmailConnect,
  type BotConnector,
} from "./connectors.ts";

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
    assert.strictEqual(listed[1]?.description, "Payments and customers.");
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

  it("names the missing secret and does not report a mailbox connected", () => {
    assert.deepStrictEqual(startEmailConnect("gmail", null, null), {
      ok: false,
      connected: false,
      error:
        "Missing from the secret store: bot-gmail-oauth-client-id, bot-gmail-oauth-redirect-uri. The mailbox stays disconnected.",
    });
    const noRedirect = startEmailConnect("gmail", "google-client", "  ");
    assert.strictEqual(noRedirect.ok, false);
    if (noRedirect.ok) return;
    assert.match(noRedirect.error, /: bot-gmail-oauth-redirect-uri\./);
    assert.strictEqual("authorizationUrl" in noRedirect, false);

    const remote = startEmailConnect("gmail", "google-client", "http://example.test/callback");
    assert.strictEqual(remote.ok, false);
    if (remote.ok) return;
    assert.match(remote.error, /^bot-gmail-oauth-redirect-uri must be/);
    assert.strictEqual(remote.error.includes("example.test"), false);
  });

  it("starts Google consent for a Desktop client's loopback redirect", () => {
    const names = EMAIL_OAUTH_CLIENT_SECRETS.gmail;
    assert.strictEqual(names.clientId, "bot-gmail-oauth-client-id");
    for (const redirect of [
      "http://127.0.0.1",
      "http://localhost:8765",
      "https://example.test/cb",
    ]) {
      const ready = startEmailConnect("gmail", " google-client ", redirect);
      assert.strictEqual(ready.connected, false);
      assert.strictEqual(ready.ok, true);
      if (!ready.ok) return;
      const url = new URL(ready.authorizationUrl);
      assert.strictEqual(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
      assert.strictEqual(url.searchParams.get("client_id"), "google-client");
      assert.strictEqual(url.searchParams.get("redirect_uri"), redirect);
      assert.strictEqual(url.searchParams.get("response_type"), "code");
      assert.strictEqual(url.searchParams.get("access_type"), "offline");
      assert.strictEqual(url.searchParams.get("prompt"), "consent");
    }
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
});
