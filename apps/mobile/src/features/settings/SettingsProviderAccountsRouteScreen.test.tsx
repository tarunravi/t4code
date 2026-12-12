import { auth, host, providers } from "../../../test/providerAccountsHost";
import { RegistryContext } from "@effect/atom-react";
import {
  ProviderInstanceId,
  type ProviderAuthState,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { SettingsProviderAccountsRouteScreen } from "./SettingsProviderAccountsRouteScreen";

const secondName = "Lab team North America mobile development";
const devicePage = "https://auth.openai.com/codex/device";
const userCode = "FAKE-ONLY";
const device = { type: "deviceCode", id: "deviceCode", url: devicePage, userCode } as const;
const startLabel = `Sign in with device code · ${secondName}`;

function setup(driver = "codex", viewport = { width: 390, fontScale: 1.7 }, pinned = false) {
  host.viewport = viewport;
  host.pinned = pinned;
  vi.clearAllMocks();
  host.refreshProvider.mockReturnValue(Effect.void);
  host.start.mockReturnValue(Effect.void);
  host.cancel.mockReturnValue(Effect.void);
  host.update.mockReturnValue(Effect.void);
  const registry = AtomRegistry.make();
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (label: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (element) => element.ariaLabel === label || element.textContent === label,
    );
  const click = (label: string) => act(async () => button(label)!.click());
  const publish = (id: string, patch: Partial<ProviderAuthState> = {}) =>
    act(() => {
      registry.set(
        auth("remote/" + id),
        AsyncResult.success({
          instanceId: ProviderInstanceId.make(id),
          phase: "idle",
          expiresAt: null,
          flowId: null,
          authorizationUrl: null,
          message: null,
          credentialOwner: "provider",
          methods: [
            { id: "chatgpt", name: "ChatGPT account", description: null, type: "agent" },
            { id: "apiKey", name: "API key", description: null, type: "credentials" },
          ],
          ...patch,
        }),
      );
    });
  function show(signedIn = false) {
    const accounts = ["first", "second", "disabled"].map(
      (id, index) =>
        ({
          driver,
          instanceId: id,
          installed: true,
          enabled: index !== 2,
          displayName: index === 1 ? secondName : index === 0 && pinned ? secondName + " QA" : id,
          auth:
            index === 0 || (index === 1 && signedIn)
              ? { status: "authenticated", email: id + ".long.address@example.test" }
              : { status: "unauthenticated" },
          setup: { canAuthenticate: true },
          usageLimits:
            index === 0
              ? {
                  windows: [{ id: "session", label: "Session", kind: "session", usedPercent: 25 }],
                }
              : {
                  windows: [],
                  unavailable: { reason: "probeFailed", message: "stale CLI directions" },
                },
          models: [{ slug: "sample", name: "Sample" }],
        }) as unknown as ServerProvider,
    );
    act(() => registry.set(providers, new Map([["remote", accounts]])));
  }
  show();
  act(() =>
    root.render(
      <RegistryContext value={registry}>
        <SettingsProviderAccountsRouteScreen />
      </RegistryContext>,
    ),
  );
  const group = container.querySelector("button")!;
  act(() => group.click());
  publish("first");
  publish("second");
  const waiting = (patch: Partial<ProviderAuthState> = {}) =>
    publish("second", {
      phase: "waiting",
      flowId: "second-flow",
      interaction: device,
      authorizationUrl: devicePage,
      ...patch,
    });
  return {
    container,
    group,
    button,
    click,
    publish,
    waiting,
    show,
    [Symbol.dispose]() {
      act(() => root.unmount());
      registry.dispose();
    },
  };
}

it("renders the account count, sign-in buttons, usage and scoped controls with large type", async () => {
  using page = setup();
  expect(page.group.textContent).toContain("3 accounts · Pool accounts: Off");
  expect(page.container.textContent).toContain("Codex CLI take turns for new chats");
  expect(page.container.textContent).toContain("never switch accounts automatically");
  expect(page.button(startLabel)?.textContent).toBe("Sign in with device code");
  expect(page.container.textContent).toContain("Session · 75% left");
  expect(page.container.textContent).toContain("Turned off");
  expect(page.container.textContent).not.toContain("stale CLI");
  expect(page.container.textContent).not.toContain("@example.test");
  await page.click("first, Signed in");
  expect(page.container.textContent).toContain("first.long.address@example.test");
  await page.click("first, Signed in, first.long.address@example.test");
  expect(page.container.textContent).not.toContain("@example.test");
  await page.click(`Enable ${secondName}`);
  expect(host.update).toHaveBeenCalledWith({
    environmentId: "remote",
    input: {
      patch: {},
      providerInstanceMutation: {
        operation: "upsert",
        instanceId: "second",
        instance: { driver: "codex", enabled: false },
      },
    },
  });
  await page.click("Billing account for Sample · All accounts");
  await page.click(secondName);
  expect(host.update).toHaveBeenLastCalledWith({
    environmentId: "remote",
    input: { patch: { modelAccounts: { codex: { sample: "second" } } } },
  });
});

it.each([
  { width: 390, fontScale: 1.35 },
  { width: 320, fontScale: 1 },
])(
  "wraps similar account names in a private billing sheet at $width × $fontScale",
  async (size) => {
    using page = setup("codex", size, true);
    await page.click("Billing account for Sample · " + secondName);
    const sheet = page.container.querySelector('[role="dialog"]')!;
    const options = Array.from(sheet.querySelectorAll('[role="radio"]'));
    expect(options.map((option) => option.textContent)).toEqual([
      "All accounts",
      secondName + " QA",
      secondName,
    ]);
    expect(options.map((option) => option.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
      "true",
    ]);
    expect(sheet.querySelector("[data-lines]")).toBeNull();
    expect(sheet.innerHTML).not.toContain("@example.test");
    await page.click("All accounts");
    expect(page.container.querySelector('[role="dialog"]')).toBeNull();
    expect(host.update).toHaveBeenCalledExactlyOnceWith({
      environmentId: "remote",
      input: { patch: { modelAccounts: { codex: { sample: null } } } },
    });
  },
);

it("keeps the native billing menu at standard size", async () => {
  using page = setup("codex", { width: 390, fontScale: 1 });
  await page.click(secondName);
  expect(host.update).toHaveBeenCalledExactlyOnceWith({
    environmentId: "remote",
    input: { patch: { modelAccounts: { codex: { sample: "second" } } } },
  });
});

it.each(["cursor", "antigravity"])("describes optional account switching for %s", (driver) => {
  using page = setup(driver);
  expect(page.container.textContent).toContain("eligible accounts take turns for new chats");
  expect(page.container.textContent).toContain("A pooled chat can switch");
});

it("uses only the selected CLI instance and follows its device flow through resume and completion", async () => {
  using page = setup();
  await page.click(startLabel);
  expect(host.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: "remote",
    input: { instanceId: "second", methodId: "chatgpt", callbackMode: "client" },
  });
  page.waiting();
  expect(page.container.textContent).toContain(userCode);
  expect(host.copy).not.toHaveBeenCalled();
  await page.click("Copy code");
  expect(host.copy).toHaveBeenCalledExactlyOnceWith(userCode);
  expect(host.open).not.toHaveBeenCalled();
  await page.click("Open sign-in page");
  expect(host.open).toHaveBeenCalledExactlyOnceWith(devicePage);
  act(() => host.listeners.forEach((listener) => listener("active")));
  expect(host.refresh).toHaveBeenCalledExactlyOnceWith("remote/second");
  expect(host.start).toHaveBeenCalledTimes(1);
  page.publish("second", {
    phase: "verifying",
    flowId: "second-flow",
    message: "Checking sign-in.",
  });
  expect(page.container.textContent).not.toContain(userCode);
  expect(page.container.textContent).toContain("Checking sign-in.");
  page.publish("second", { phase: "succeeded", flowId: "second-flow" });
  expect(page.button(startLabel)).toBeUndefined();
  expect(host.refreshProvider).toHaveBeenCalledExactlyOnceWith({
    environmentId: "remote",
    input: { instanceId: "second" },
  });
  await act(async () => page.show(true));
  expect(page.button(startLabel)).toBeUndefined();
  expect(page.container.textContent).toContain(secondName + "Signed in");
  expect(host.listeners.size).toBe(0);
});

it("rejects unexpected links, cancels only this flow, hides expired codes and allows retry", async () => {
  using page = setup();
  page.waiting({
    interaction: { ...device, url: "https://auth.openai.com.example.test/codex/device" },
  });
  expect(page.button("Open sign-in page")).toBeUndefined();
  expect(page.container.textContent).not.toContain(userCode);
  await page.click(`Cancel ${secondName} sign-in`);
  expect(host.cancel).toHaveBeenCalledExactlyOnceWith({
    environmentId: "remote",
    input: { instanceId: "second", flowId: "second-flow" },
  });
  page.publish("second", { phase: "cancelled", message: "Sign-in cancelled." });
  expect(page.container.textContent).toContain("Sign-in cancelled.");
  await page.click(startLabel);
  page.waiting({ expiresAt: "2000-01-01T00:00:00Z" });
  expect(page.container.textContent).toContain("Sign-in expired.");
  expect(page.button("Copy code")).toBeUndefined();
  page.publish("second", { phase: "failed", message: "Device code login is disabled." });
  expect(page.container.textContent).toContain("Device code login is disabled.");
  host.start.mockReturnValueOnce(Effect.die(new Error("private transport detail")));
  await page.click(startLabel);
  expect(page.container.textContent).toContain("Could not update provider sign-in.");
  expect(page.container.textContent).not.toContain("private transport detail");
});

it("preserves managed browser methods without silently starting a different account", async () => {
  using page = setup();
  page.publish("second", {
    credentialOwner: "t3",
    methods: [
      { id: "chatgpt", type: "agent", name: "Sign in with ChatGPT", description: null },
      {
        id: "chatgpt-change-account",
        type: "agent",
        name: "Use a different account",
        description: null,
      },
    ],
  });
  expect(page.button(startLabel)).toBeUndefined();
  expect(page.button(`Sign in to ${secondName}`)?.textContent).toBe("Sign in");
  expect(page.container.textContent).toContain("separate Codex CLI account");
  await page.click("Sign in with ChatGPT");
  expect(host.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: "remote",
    input: { instanceId: "second", methodId: "chatgpt", callbackMode: "client" },
  });
  expect(host.update).not.toHaveBeenCalled();
  page.waiting({
    credentialOwner: "t3",
    interaction: {
      type: "browser",
      id: "browser",
      url: "https://auth.openai.com/oauth/authorize",
      requiresConsent: false,
      acceptsCallback: true,
    },
  });
  expect(page.button("Copy code")).toBeUndefined();
  await page.click("Open sign-in page");
  expect(host.open).toHaveBeenCalledExactlyOnceWith("https://auth.openai.com/oauth/authorize");
});
