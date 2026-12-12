import { loadBotClient } from "../../../test/botEnvironment";
import { ENVIRONMENT_ID as ENV_ID, installFakeEnvironment } from "../../../test/fakeEnvironment";
import {
  GMAIL_OAUTH_SCOPES,
  parseCustomConnectorConnectInput,
  parseStripeConnectInput,
  presentConnectors,
  presentServerConnectors,
  type BotConnector,
} from "@t3tools/bots/connectors";
import { parseEmailDraft, type ConnectorActionView } from "@t3tools/bots/connectorActions";
import { parseBotHttpPath } from "@t3tools/bots/httpPath";
import type { ReactNode } from "react";
import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render as renderScreen } from "../../../test/render";
import { takeBotSetupPrompt } from "./botSetupPrompt";

await loadBotClient();
const [
  { BotConnectorsPanel },
  { EmailActionCards },
  { environmentSession, readPreparedConnection },
] = await Promise.all([
  import("./BotConnectorsPanel"),
  import("./EmailActionCards"),
  import("~/state/session"),
]);

async function render(children: ReactNode) {
  await expect.poll(() => readPreparedConnection(ENV_ID)?.environmentId).toBe(ENV_ID);
  return renderScreen(<AppAtomRegistryProvider>{children}</AppAtomRegistryProvider>);
}

const callbackUrl = "http://127.0.0.1:54321/?state=s&code=4/test-code";

// Exercise the real session scope, registry, URL builder and command transport.
// Everything below the HTTP boundary belongs to this one test.
function installConnectorEnvironment() {
  using stack = new DisposableStack();
  stack.use(installFakeEnvironment([]));
  stack.defer(appAtomRegistry.mount(environmentSession.preparedConnectionValueAtom(ENV_ID)));
  const state: {
    connectors: readonly BotConnector[];
    actions: ConnectorActionView[];
    sendClicks: number;
    updates: number;
  } = { connectors: presentConnectors([]), actions: [], sendClicks: 0, updates: 0 };
  const upstream = globalThis.fetch;
  const reject = (error: string) => Response.json({ ok: false, error }, { status: 400 });
  const scopes = [...GMAIL_OAUTH_SCOPES];
  const email = "ada@example.com";
  stack.use(
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const route = parseBotHttpPath(url.pathname);
      if (
        url.origin !== location.origin ||
        !route ||
        !("handle" in route) ||
        route.handle !== "wren"
      ) {
        return upstream(input, init);
      }
      if (request.method === "GET" && route.kind === "connectors") {
        return Response.json({ connectors: state.connectors });
      }
      if (request.method === "GET" && route.kind === "actions") {
        return Response.json({ actions: state.actions });
      }
      if (request.method !== "POST") return reject("Unexpected request method");
      switch (route.kind) {
        case "email-connect": {
          const body: unknown = await request.json();
          if (typeof body !== "object" || !body) return reject("Expected an email request");
          if (!("callbackUrl" in body))
            return Response.json({
              ok: true,
              connected: false,
              authorizationUrl:
                "https://accounts.google.com/o/oauth2/v2/auth?client_id=cid&redirect_uri=http%3A%2F%2F127.0.0.1&response_type=code&state=s".padEnd(
                  160,
                  "a",
                ),
              loopbackMode: "desktop",
            });
          if (body.callbackUrl !== callbackUrl) return reject("Unexpected callback URL");
          state.connectors = presentConnectors([], {
            email: { connected: true, account: email, scopes },
          });
          return Response.json({ ok: true, connected: true, email, scopes });
        }
        case "connector-connect": {
          const payload: unknown = await request.json();
          if (route.connectorId === "stripe") {
            const key = parseStripeConnectInput(payload);
            if (!key.ok || key.value.apiKey !== "rk_test_good123456") {
              return reject("Stripe rejected that API key. Stripe stays disconnected.");
            }
            state.connectors = presentConnectors(state.connectors, {
              stripe: { connected: true, account: "Acme Labs" },
            });
            return Response.json({ ok: true, account: "Acme Labs", connectors: state.connectors });
          }
          if (route.connectorId !== "custom") return reject("Unexpected connector");
          const parsed = parseCustomConnectorConnectInput(payload);
          if (!parsed.ok) return reject(parsed.error);
          const { secretValue, ...fields } = parsed.value;
          state.connectors = [
            ...state.connectors,
            {
              ...fields,
              id: "linear-mcp",
              kind: "custom",
              connected: true,
              hasSecret: Boolean(secretValue),
            },
          ];
          return Response.json({ ok: true, account: null, connectors: state.connectors });
        }
        case "connector-disconnect":
          state.connectors = state.connectors
            .filter((c) => !(c.kind === "custom" && c.id === route.connectorId))
            .map((c) =>
              c.id === route.connectorId
                ? { ...c, connected: false, account: null, scopes: [] }
                : c,
            );
          return Response.json({ ok: true, connectors: state.connectors });
        case "action-update": {
          const parsed = parseEmailDraft(await request.json());
          if (!parsed.ok) return reject(parsed.error);
          state.updates += 1;
          state.actions = state.actions.map((action) =>
            action.id === route.actionId
              ? { ...action, ...parsed.draft, reply: action.reply }
              : action,
          );
          return Response.json({ action: state.actions.find((a) => a.id === route.actionId) });
        }
        case "action-send":
          state.sendClicks += 1;
          state.actions = state.actions.map((a) =>
            a.id === route.actionId
              ? { ...a, status: "sent", from: email, sentAt: "2026-12-08T19:30:00Z" }
              : a,
          );
          return Response.json({ action: state.actions.find((a) => a.id === route.actionId) });
        case "action-decline":
          state.actions = state.actions.filter((a) => a.id !== route.actionId);
          return Response.json(null);
        default:
          return reject("Unexpected bot operation");
      }
    }),
  );
  const cleanup = stack.move();
  return { state, [Symbol.dispose]: () => cleanup.dispose() };
}

it("lists real connectors without Outlook or fake switches, verifies Stripe key, and drops bot setup prompt", async () => {
  using _fixture = installConnectorEnvironment();
  await using screen = await render(
    <div className="w-[340px] p-4">
      <BotConnectorsPanel
        handle="wren"
        botName="Wren"
        threadId="thread-wren"
        environmentId={ENV_ID}
      />
    </div>,
  );

  await expect.element(screen.getByText("Gmail")).toBeVisible();
  await expect.element(screen.getByText("Stripe")).toBeVisible();
  await expect.element(screen.getByText("RevenueCat")).toBeVisible();
  await expect.element(screen.getByText("Tailscale")).toBeVisible();
  await expect.element(screen.getByText("Cloudflare")).toBeVisible();
  // Outlook is completely gone, and there are zero fake switches.
  expect(screen.getByText("Outlook").query()).toBeNull();
  expect(screen.getByRole("switch").query()).toBeNull();

  // Open Stripe setup, test invalid key stays disconnected, then valid key connects.
  await screen.getByText("Stripe").click();
  await expect.element(screen.getByText("Not connected")).toBeVisible();
  const keyInput = screen.getByPlaceholder("rk_live_... or sk_test_...");
  await keyInput.fill("rk_test_bad999");
  await screen.getByRole("button", { name: "Verify & Connect" }).click();
  await expect
    .element(screen.getByText("Stripe rejected that API key. Stripe stays disconnected."))
    .toBeVisible();
  await expect.element(screen.getByText("Not connected")).toBeVisible();

  await keyInput.fill("rk_test_good123456");
  await screen.getByRole("button", { name: "Verify & Connect" }).click();
  await expect.element(screen.getByText("Connected", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Acme Labs")).toBeVisible();

  // Ask Wren to help set up drops the prompt for this thread.
  await screen.getByRole("button", { name: "Ask Wren to help set up" }).click();
  const prompt = takeBotSetupPrompt("thread-wren");
  expect(prompt).toContain("Stripe");
  expect(prompt).toContain("Never ask me to paste the secret");

  // Disconnect Stripe.
  await screen.getByRole("button", { name: "Disconnect" }).click();
  await expect.element(screen.getByText("Not connected")).toBeVisible();
});

it("adds a custom connector with secret stored separately and supports Gmail OAuth connect", async () => {
  using _fixture = installConnectorEnvironment();
  const originalBridge = Object.getOwnPropertyDescriptor(window, "desktopBridge");
  using _bridge = {
    [Symbol.dispose]() {
      if (originalBridge) Object.defineProperty(window, "desktopBridge", originalBridge);
      else Reflect.deleteProperty(window, "desktopBridge");
    },
  };
  Object.defineProperty(window, "desktopBridge", {
    configurable: true,
    value: {
      receiveProviderAuthCallback: async () => callbackUrl,
      cancelProviderAuthCallback: async () => {},
    },
  });

  await using screen = await render(
    <div className="w-[340px] p-4">
      <BotConnectorsPanel
        handle="wren"
        botName="Wren"
        threadId="thread-wren"
        environmentId={ENV_ID}
      />
    </div>,
  );

  // Add custom connector.
  await screen.getByRole("button", { name: "Add" }).click();
  await screen.getByPlaceholder("e.g. Linear MCP, Internal API").fill("Linear MCP");
  await screen.getByPlaceholder("https://api.example.com/mcp").fill("https://mcp.linear.app/sse");
  await screen.getByRole("button", { name: "Save connector" }).click();
  await expect.element(screen.getByText("Linear MCP")).toBeVisible();

  // Connect Gmail via desktopBridge ephemeral loopback flow.
  await screen.getByText("Gmail").click();
  await screen.getByRole("button", { name: "Connect Gmail" }).click();
  await expect.element(screen.getByText("ada@example.com")).toBeVisible();
  await expect.element(screen.getByText("Read mail")).toBeVisible();
  await expect.element(screen.getByText("Send mail (approval required)")).toBeVisible();
});

it("shows a server connector the screen does not name, with only that connector's tools", async () => {
  using fixture = installConnectorEnvironment();
  const { state } = fixture;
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
  state.connectors = presentServerConnectors([...presentConnectors([]), notes]);

  await using screen = await render(
    <div className="w-[340px] p-4">
      <BotConnectorsPanel
        handle="wren"
        botName="Wren"
        threadId="thread-wren"
        environmentId={ENV_ID}
      />
    </div>,
  );

  await expect.element(screen.getByText("Field Notes")).toBeVisible();
  await expect.element(screen.getByText("Gmail")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Search connectors" }).query()).toBeNull();
  expect(screen.getByText("Slack").query()).toBeNull();
  await screen.getByText("Field Notes").click();
  await expect.element(screen.getByText("Field Notes for Wren")).toBeVisible();
  await expect.element(screen.getByText("Uses your Field Notes connection")).toBeVisible();
  await expect.element(screen.getByText("Read a note")).toBeVisible();
  await expect.element(screen.getByText("notes_read")).toBeVisible();
  await expect.element(screen.getByText("notes.read")).toBeVisible();
  expect(screen.getByText("email_send").query()).toBeNull();
  expect(screen.getByText("stripe_refund").query()).toBeNull();
  expect(screen.getByRole("textbox").query()).toBeNull();
});

it("renders pending email draft with Send email button and turns into Sent receipt after click", async () => {
  using fixture = installConnectorEnvironment();
  const { state } = fixture;
  state.actions = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      status: "pending",
      connector: "email",
      action: "send",
      to: ["alex@example.com"],
      cc: ["manager@example.com"],
      subject: "Re: Status update",
      body: "Hello,\n\nFollowing up.",
      error: null,
      from: null,
      sentAt: null,
      createdAt: "2026-12-08T19:20:00Z",
      reply: null,
    },
  ];

  await using screen = await render(
    <div className="w-[480px] p-4">
      <EmailActionCards
        environmentId={ENV_ID}
        handle="wren"
        threadId="thread-wren"
        canSend={true}
      />
    </div>,
  );

  await expect
    .element(screen.getByRole("textbox", { name: "Subject" }))
    .toHaveValue("Re: Status update");
  await expect
    .element(screen.getByRole("textbox", { name: "Cc" }))
    .toHaveValue("manager@example.com");
  await expect.element(screen.getByRole("button", { name: "Send email" })).toBeVisible();
  await screen.getByRole("button", { name: "Send email" }).click();

  await expect.element(page.getByText(/^Sent · /u)).toBeVisible();
  await expect.element(page.getByText("From ada@example.com")).toBeVisible();
  expect(screen.getByRole("button", { name: "Send email" }).query()).toBeNull();
  expect(state.sendClicks).toBe(1);
});

it("edits a pending subject without sending", async () => {
  using fixture = installConnectorEnvironment();
  const { state } = fixture;
  state.actions = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      status: "pending",
      connector: "email",
      action: "send",
      to: ["alex@example.com"],
      cc: [],
      subject: "Re: Status update",
      body: "Hello.",
      error: null,
      from: null,
      sentAt: null,
      createdAt: "2026-12-08T19:20:00Z",
      reply: null,
    },
  ];

  await using screen = await render(
    <div className="w-[480px] p-4">
      <EmailActionCards
        environmentId={ENV_ID}
        handle="wren"
        threadId="thread-wren"
        canSend={true}
      />
    </div>,
  );

  const subject = screen.getByRole("textbox", { name: "Subject" });
  await subject.fill("Re: Status update, revised");
  subject.element().blur();
  await expect.poll(() => state.updates).toBe(1);
  expect(state.sendClicks).toBe(0);
  expect(state.actions[0]?.subject).toBe("Re: Status update, revised");
  await expect.element(screen.getByRole("button", { name: "Send email" })).toBeVisible();
});
