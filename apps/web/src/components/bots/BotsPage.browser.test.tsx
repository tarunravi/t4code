import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { fakeBot } from "../../../test/fakeBots";
import {
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

function answerComputer(handle: string) {
  const installed = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin === window.location.origin && url.pathname === `/api/bots/${handle}/computer`) {
      return Response.json({
        snapshot: {
          botHandle: handle,
          controlState: "ready",
          generation: 1,
          space: null,
          pendingTakeover: null,
          viewerActive: false,
          hostTarget: "local",
          adapterReady: true,
          unavailableReason: null,
        },
      });
    }
    if (
      url.origin === window.location.origin &&
      url.pathname === `/api/bots/${handle}/computer/viewer-ticket`
    ) {
      return Response.json({
        viewer: {
          viewerSessionId: "sid",
          url: `/api/bots/${handle}/computer/viewer/s/sid/`,
          hash: "opaque",
          mode: "watch",
          expiresAtUnix: 1,
        },
      });
    }
    return installed(input, init);
  };
}

it("shows the bots page as a messenger, with the computer as a dark desktop", async () => {
  const wren = { ...threadWithHistory("wren-chat", 1), managedByBotId: "bot-wren" };
  const dot = { ...threadWithHistory("dot-chat", 1), managedByBotId: "bot-dot" };
  using _environment = installFakeEnvironment([wren, dot], {
    bots: [
      fakeBot({
        id: "bot-wren",
        name: "Wren",
        threadId: wren.id,
        main: true,
        shape: "blob",
        color: "black",
      }),
      fakeBot({
        id: "bot-dot",
        name: "Dot",
        threadId: dot.id,
        shape: "squircle",
        color: "blue",
      }),
    ],
  });
  answerComputer("wren");
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1184, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/bots?bot=wren"] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const toggle = page.getByRole("button", { name: "Toggle main sidebar" });
  if (toggle.query() !== null) await toggle.click();

  const chat = page.getByRole("region", { name: "Conversation with Wren" });
  await expect.element(chat).toBeVisible();
  await expect.element(chat.getByText("wren-chat: question 0")).toBeVisible();
  expect(page.getByRole("button", { name: "Character", exact: true }).query()).toBeNull();
  expect(page.getByRole("region", { name: "Wren's character" }).query()).toBeNull();

  const userBubble = chat
    .getByText("wren-chat: question 0")
    .element()
    .closest("[data-bot-chat-user]") as HTMLElement;
  const replyBubble = chat
    .getByText("Answer 0 for wren-chat.")
    .element()
    .closest("[data-bot-chat-reply]") as HTMLElement;
  expect(getComputedStyle(userBubble).backgroundColor).toBe("rgb(0, 0, 0)");
  expect(getComputedStyle(replyBubble).backgroundColor).toBe("rgb(242, 242, 242)");

  await expect.element(page.getByText("Message Wren")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Voice" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start voice input" })).toBeVisible();
  expect(page.getByRole("button", { name: "Submit message" }).query()).toBeNull();
  expect(page.getByRole("button", { name: "Attach files" }).query()).toBeNull();

  const rail = page.getByRole("navigation", { name: "Bots" });
  expect(rail.element().getBoundingClientRect().width).toBe(72);

  const marks = [...rail.element().querySelectorAll<HTMLElement>("[data-bot-rail-mark]")];
  expect(marks.map((mark) => mark.getAttribute("aria-label"))).toEqual(["Wren", "Dot"]);
  for (const mark of marks) {
    const box = mark.getBoundingClientRect();
    expect(box.width).toBe(box.height);
    expect(parseFloat(getComputedStyle(mark).borderTopLeftRadius)).toBeGreaterThanOrEqual(
      box.width / 2,
    );
    expect(mark.querySelector("circle[data-bot-mascot-shape]")).not.toBeNull();
  }
  const trigger = page.getByRole("button", { name: "Toggle main sidebar" }).element();
  const triggerBox = trigger.getBoundingClientRect();
  expect(parseFloat(getComputedStyle(trigger).borderTopLeftRadius)).toBeGreaterThanOrEqual(
    triggerBox.width / 2,
  );
  expect(marks[0]!.getBoundingClientRect().top).toBeGreaterThanOrEqual(triggerBox.bottom - 1);

  await rail.getByRole("button", { name: "Dot" }).hover();
  const card = [...document.querySelectorAll<HTMLElement>("[data-bot-rail-card]")].find(
    (node) => getComputedStyle(node).display !== "none",
  );
  expect(card?.textContent).toContain("Dot");
  expect(card?.textContent).toContain("Answer 0 for dot-chat.");
  expect(getComputedStyle(card!).backgroundColor).toBe("rgb(255, 255, 255)");

  (document.querySelector("[data-bot-chat-header]") as HTMLElement).click();
  const inspector = page.getByRole("complementary", { name: "Wren" });
  await expect.element(inspector).toBeVisible();
  await expect.element(chat).toBeVisible();
  expect(page.getByRole("button", { name: "All bot settings" }).query()).toBeNull();
  expect(document.querySelector("[data-bot-header-settings]")).toBeNull();
  expect(page.getByRole("button", { name: "Wren settings" }).query()).toBeNull();
  expect(inspector.getByRole("tab", { name: "Activity" }).query()).toBeNull();
  expect(inspector.getByRole("tab", { name: "Library" }).query()).toBeNull();
  await expect.element(inspector.getByRole("tab", { name: "General" })).toBeVisible();
  expect(inspector.getByRole("tab", { name: "Computer" }).query()).toBeNull();
  await expect.element(inspector.getByRole("tab", { name: "Connectors" })).toBeVisible();
  await expect.element(inspector.getByRole("heading", { name: "Routines" })).toBeVisible();
  await expect.element(inspector.getByText("No routines")).toBeVisible();
  await expect.element(inspector.getByRole("heading", { name: "Computer" })).toBeVisible();
  await expect.element(inspector.getByText("Asleep")).toBeVisible();
  await inspector.getByRole("tab", { name: "Connectors" }).click();
  await expect.element(inspector.getByText("Model")).toBeVisible();
  expect(inspector.element().textContent).not.toContain("Character Mode");
  expect(inspector.element().textContent).not.toContain("Daily token cap");
  expect(inspector.element().textContent).not.toContain("Desktop pet");
  expect(inspector.element().textContent).not.toContain("Avatar model path");
  await inspector.getByRole("button", { name: "Edit avatar" }).click();
  await expect.element(inspector.getByRole("radiogroup", { name: "Shape" })).toBeVisible();
  await inspector.getByRole("tab", { name: "General" }).click();
  await inspector.getByRole("button", { name: /Bot's computer/ }).click();

  await expect.element(page.getByText("Watching")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Take control" })).toBeVisible();
  const computer = document.querySelector("[data-bot-computer-frame]") as HTMLElement;
  expect(getComputedStyle(computer).backgroundColor).toBe("rgb(20, 20, 20)");
  expect(document.querySelector("[data-bot-computer-desktop]")).not.toBeNull();
  const iframe = computer.querySelector("iframe");
  expect(iframe === null || iframe.classList.contains("invisible")).toBe(true);
});
