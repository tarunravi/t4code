import { presentConnectors, type BotConnector } from "@t3tools/bots/connectors";
import type { ConnectorActionView } from "@t3tools/bots/connectorActions";
import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { BotConnectorsPanel } from "./BotConnectorsPanel";
import { EmailActionCards } from "./EmailActionCards";
import { takeBotSetupPrompt } from "./botSetupPrompt";

const ENV_ID = EnvironmentId.make("env-test");

const state = vi.hoisted(() => ({
  connectors: [] as BotConnector[],
  actions: [] as ConnectorActionView[],
  sendClicks: 0,
}));

vi.mock("~/state/environments", () => ({
  usePrimaryEnvironmentId: () => ENV_ID,
}));

vi.mock("~/state/session", () => ({
  useEnvironmentScope: () => true,
}));

vi.mock("./botRegistry.ts", () => ({
  loadBotConnectors: vi.fn(async () => state.connectors),
  startBotEmailConnect: vi.fn(async () => ({
    ok: true as const,
    connected: false as const,
    authorizationUrl:
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=cid&redirect_uri=http%3A%2F%2F127.0.0.1&response_type=code&state=s".padEnd(
        160,
        "a",
      ),
    loopbackMode: "desktop" as const,
  })),
  finishBotEmailConnect: vi.fn(async () => {
    state.connectors = [
      ...presentConnectors([], {
        email: {
          connected: true,
          account: "tarunvravi@gmail.com",
          scopes: [
            "https://www.googleapis.com/auth/gmail.readonly",
            "https://www.googleapis.com/auth/gmail.send",
          ],
        },
      }),
    ];
    return {
      ok: true as const,
      connected: true as const,
      email: "tarunvravi@gmail.com",
      scopes: [
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/gmail.send",
      ],
    };
  }),
  connectBotConnector: vi.fn(
    async (_handle: string, connectorId: string, payload: Record<string, unknown>) => {
      if (connectorId === "stripe") {
        if (payload.apiKey !== "rk_test_good123456") {
          return {
            ok: false as const,
            error: "Stripe rejected that API key. Stripe stays disconnected.",
          };
        }
        state.connectors = [
          ...presentConnectors(state.connectors, {
            stripe: { connected: true, account: "Tarun Labs" },
          }),
        ];
        return { ok: true as const, account: "Tarun Labs", connectors: state.connectors };
      }
      if (connectorId === "custom") {
        const custom: BotConnector = {
          id: "linear-mcp",
          name: String(payload.name),
          description: String(payload.description ?? ""),
          kind: "custom",
          connected: true,
          transport: (payload.transport as BotConnector["transport"]) ?? "mcp-http",
          endpointUrl: String(payload.endpointUrl ?? ""),
          headerName: String(payload.headerName ?? "Authorization"),
          hasSecret: Boolean(payload.secretValue),
        };
        state.connectors = [...state.connectors, custom];
        return { ok: true as const, account: null, connectors: state.connectors };
      }
      return { ok: false as const, error: "Unexpected connector" };
    },
  ),
  disconnectBotConnector: vi.fn(async (_handle: string, connectorId: string) => {
    state.connectors = state.connectors
      .filter((c) => !(c.kind === "custom" && c.id === connectorId))
      .map((c) =>
        c.id === connectorId ? { ...c, connected: false, account: null, scopes: [] } : c,
      );
    return { ok: true as const, connectors: state.connectors };
  }),
  connectedBotHttp: vi.fn(
    async (call: { readonly endpoint: { readonly kind: string; readonly actionId?: string } }) => {
      if (call.endpoint.kind === "actions") {
        return { ok: true, json: { actions: state.actions }, error: null };
      }
      if (call.endpoint.kind === "action-send") {
        state.sendClicks += 1;
        state.actions = state.actions.map((a) =>
          a.id === call.endpoint.actionId
            ? {
                ...a,
                status: "sent",
                from: "tarunvravi@gmail.com",
                sentAt: "2026-12-08T19:30:00Z",
              }
            : a,
        );
        return { ok: true, json: { action: state.actions[0] }, error: null };
      }
      if (call.endpoint.kind === "action-decline") {
        state.actions = state.actions.filter((a) => a.id !== call.endpoint.actionId);
        return { ok: true, json: null, error: null };
      }
      return { ok: false, json: null, error: "not mocked" };
    },
  ),
}));

function resetTestState() {
  state.connectors = [...presentConnectors([])];
  state.actions = [];
  state.sendClicks = 0;
  delete (window as unknown as Record<string, unknown>).desktopBridge;
}

it("lists real connectors without Outlook or fake switches, verifies Stripe key, and drops bot setup prompt", async () => {
  resetTestState();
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

  await expect.element(screen.getByText("0 connected")).toBeVisible();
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
  await expect.element(screen.getByText("Tarun Labs")).toBeVisible();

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
  resetTestState();
  (window as unknown as Record<string, unknown>).desktopBridge = {
    receiveProviderAuthCallback: vi.fn(
      async () => "http://127.0.0.1:54321/?state=s&code=4/test-code",
    ),
    cancelProviderAuthCallback: vi.fn(async () => {}),
  };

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
  await screen.getByRole("button", { name: "Add connector" }).click();
  await screen.getByPlaceholder("e.g. Linear MCP, Internal API").fill("Linear MCP");
  await screen.getByPlaceholder("https://api.example.com/mcp").fill("https://mcp.linear.app/sse");
  await screen.getByRole("button", { name: "Save connector" }).click();
  await expect.element(screen.getByText("Linear MCP")).toBeVisible();

  // Connect Gmail via desktopBridge ephemeral loopback flow.
  await screen.getByText("Gmail").click();
  await screen.getByRole("button", { name: "Connect Gmail" }).click();
  await expect.element(screen.getByText("tarunvravi@gmail.com")).toBeVisible();
  await expect.element(screen.getByText("Read mail")).toBeVisible();
  await expect.element(screen.getByText("Send mail (approval required)")).toBeVisible();
});

it("renders pending email draft with Send email button and turns into Sent receipt after click", async () => {
  resetTestState();
  state.actions = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      status: "pending",
      connector: "email",
      action: "send",
      to: ["vanessa.ortiz@sedgwick.com"],
      cc: ["manager@example.com"],
      subject: "Re: Claim follow-up",
      body: "Hi Vanessa,\n\nFollowing up on the inspection.",
      error: null,
      from: null,
      sentAt: null,
      createdAt: "2026-12-08T19:20:00Z",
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

  await expect.element(page.getByText("Re: Claim follow-up")).toBeVisible();
  await expect.element(page.getByText("Cc manager@example.com")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Send email" })).toBeVisible();
  await screen.getByRole("button", { name: "Send email" }).click();

  await expect.element(page.getByText(/Mail Sent email/u)).toBeVisible();
  await expect.element(page.getByText("From tarunvravi@gmail.com")).toBeVisible();
  expect(screen.getByRole("button", { name: "Send email" }).query()).toBeNull();
  expect(state.sendClicks).toBe(1);
});
