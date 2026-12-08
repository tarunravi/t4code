import { assert, describe, it } from "@effect/vitest";

import { parseBotHttpPath } from "./httpPath.ts";
import { parseNewBotInput } from "./settings.ts";
import {
  EMAIL_OAUTH_CLIENT_SECRETS,
  EMAIL_SWITCH_ERROR,
  builtinConnectorRow,
  emailOAuthClientFromPair,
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
    assert.strictEqual(listed.find((connector) => connector.id === "stripe")?.connected, true);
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

  it("does not report a mailbox connected when no OAuth client is configured", () => {
    const gmail = startEmailConnect("gmail", emailOAuthClientFromPair(null, null));
    assert.deepStrictEqual(gmail, {
      ok: false,
      connected: false,
      error: "This connection needs a Google app. The mailbox stays disconnected.",
    });
    const outlook = startEmailConnect(
      "outlook",
      emailOAuthClientFromPair("  ", "https://example.test/callback"),
    );
    assert.strictEqual(outlook.ok, false);
    assert.strictEqual(outlook.connected, false);
    if (outlook.ok) return;
    assert.match(outlook.error, /Microsoft app/);
    assert.strictEqual("authorizationUrl" in outlook, false);

    const names = EMAIL_OAUTH_CLIENT_SECRETS.gmail;
    const ready = startEmailConnect(
      "gmail",
      emailOAuthClientFromPair("google-client", "https://example.test/callback"),
    );
    assert.strictEqual(ready.connected, false);
    assert.strictEqual(ready.ok, true);
    if (!ready.ok) return;
    const url = new URL(ready.authorizationUrl);
    assert.strictEqual(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.strictEqual(url.searchParams.get("client_id"), "google-client");
    assert.strictEqual(url.searchParams.get("response_type"), "code");
    assert.strictEqual(names.clientId, "bot-gmail-oauth-client-id");
    assert.strictEqual(ready.authorizationUrl.includes("refresh"), false);
  });

  it("connects a default by id or name and adds a custom connector by name", () => {
    const byId = parseConnectorWrite({ id: "stripe", connected: true }, []);
    assert.deepStrictEqual(byId, { ok: true, row: builtinConnectorRow("stripe", true) });
    const byName = parseConnectorWrite({ name: "Stripe", description: "ignored" }, []);
    assert.deepStrictEqual(byName, { ok: true, row: builtinConnectorRow("stripe", true) });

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
