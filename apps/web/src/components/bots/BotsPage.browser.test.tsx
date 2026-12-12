import { loadBotClient } from "../../../test/botEnvironment";
import { createMemoryHistory } from "@tanstack/react-router";
import { presentConnectors } from "@t3tools/bots/connectors";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { fakeBot } from "../../../test/fakeBots";
import { installFakeEnvironment, threadWithHistory } from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

const { AppRoot, __setClientSettingsForTests, getRouter } = await loadBotClient();

function paintedBackground(className: string) {
  const probe = document.createElement("div");
  probe.className = className;
  document.body.append(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
}

function answerInspector(handle: string) {
  const installed = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (
      url.origin === window.location.origin &&
      url.pathname === `/api/bots/${handle}/connectors`
    ) {
      return Response.json({ connectors: presentConnectors([]) });
    }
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

it("opens a bot from /bots as a themed thread in the centered column", async () => {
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
  answerInspector("wren");
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1460, 960);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/bots?bot=wren"] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const chat = page.getByRole("region", { name: "Conversation with Wren" });
  await expect.element(chat).toBeVisible();
  await expect.element(chat.getByText("wren-chat: question 0")).toBeVisible();
  expect(page.getByRole("navigation", { name: "Bots" }).query()).toBeNull();
  const bots = page.getByRole("region", { name: "Bots" });
  const wrenRow = bots.getByRole("button", { name: "Chat with Wren" });
  const dotRow = bots.getByRole("button", { name: "Chat with Dot" });
  await expect.element(wrenRow).toHaveAttribute("aria-current", "page");
  await expect.element(dotRow).toBeVisible();
  expect(dotRow.element().textContent).toContain("Answer 0 for dot-chat.");
  const toggle = page.getByRole("button", { name: "Toggle main sidebar" });
  await expect.element(toggle).toBeVisible();
  const toggleBox = toggle.element().getBoundingClientRect();
  for (const row of [wrenRow, dotRow]) {
    const mascot = row.element().querySelector("[data-bot-mascot]")!;
    expect(mascot.querySelector("[data-bot-mascot-shape]")).not.toBeNull();
    const box = mascot.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(toggleBox.bottom);
    expect(box.width).toBeGreaterThan(0);
    expect(box.width).toBe(box.height);
  }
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
  // /bots opens the bot's thread. A thread uses the theme, not the unused messenger page's black pills.
  expect(getComputedStyle(userBubble).backgroundColor).toBe(paintedBackground("bg-primary"));
  expect(getComputedStyle(replyBubble).backgroundColor).toBe(paintedBackground("bg-message"));
  const transcript = chat.element().querySelector("[data-bot-chat-transcript]") as HTMLElement;
  const chatBox = chat.element().getBoundingClientRect();
  const transcriptBox = transcript.getBoundingClientRect();
  const insetStart = transcriptBox.left - chatBox.left;
  const insetEnd = chatBox.right - transcriptBox.right;
  expect(insetStart).toBeGreaterThan(24);
  expect(Math.abs(insetStart - insetEnd)).toBeLessThan(2);
  const composer = document.querySelector("[data-chat-composer-stack]")!.getBoundingClientRect();
  expect(Math.abs(composer.left - transcriptBox.left)).toBeLessThan(2);
  expect(Math.abs(composer.right - transcriptBox.right)).toBeLessThan(2);

  await expect.element(page.getByText("Message Wren")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start voice input" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Submit message" })).toBeDisabled();
  await expect.element(page.getByRole("button", { name: "Attach files" })).toBeVisible();

  await page.getByRole("button", { name: "Wren", exact: true }).click();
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
  expect(inspector.element().textContent).not.toContain("Character Mode");
  expect(inspector.element().textContent).not.toContain("Daily token cap");
  expect(inspector.element().textContent).not.toContain("Desktop pet");
  expect(inspector.element().textContent).not.toContain("Avatar model path");
  const editAvatar = inspector.getByRole("button", { name: "Edit avatar" });
  await editAvatar.click();
  await expect.element(inspector.getByRole("radiogroup", { name: "Shape" })).toBeVisible();
  await editAvatar.click();
  await inspector.getByRole("tab", { name: "Settings" }).click();
  const settings = inspector.getByRole("tabpanel", { name: "Settings" });
  await expect.element(settings.getByText("Model", { exact: true })).toBeVisible();
  await expect.element(settings.getByRole("button", { name: "Wren's model" })).toBeVisible();
  await inspector.getByRole("tab", { name: "Connectors" }).click();
  const connectors = inspector.getByRole("tabpanel", { name: "Connectors" });
  await connectors.getByRole("button", { name: "Stripe" }).click();
  await expect.element(connectors.getByText("Not connected")).toBeVisible();
  await connectors.getByRole("button", { name: "Connectors" }).click();
  await expect.element(connectors.getByRole("button", { name: "Gmail" })).toBeVisible();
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
