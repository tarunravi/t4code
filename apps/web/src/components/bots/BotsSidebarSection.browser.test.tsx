import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import * as primaryAuth from "~/environments/primary/auth";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { fakeBot } from "../../../test/fakeBots";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { PINNED_BOTS_KEY, botPinKey } from "./botSidebar.logic.ts";

vi.mock("~/environments/primary/auth", { spy: true });
vi.mock("~/components/ThreadRouteView", () => ({ ThreadRouteView: () => null }));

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

const withAssistantAt = (thread: FakeThread, iso: string): FakeThread => {
  const updatedAt = DateTime.makeUnsafe(iso);
  return {
    ...thread,
    items: thread.items.map((item) =>
      item.type === "assistant_message" ? { ...item, updatedAt } : item,
    ),
  };
};

const rowHandles = (root: ParentNode) =>
  [...root.querySelectorAll("[data-bot-row]")].map((row) => row.getAttribute("data-bot-row"));

const openContextMenu = (button: Element) => {
  button.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 48,
      clientY: 140,
    }),
  );
};

it("orders bots by newest response and keeps a pin above that", async () => {
  const alpha = threadWithHistory("alpha", 1);
  const lumi = withAssistantAt(
    { ...threadWithHistory("lumi-main", 1), managedByBotId: "bot-lumi" },
    "2026-12-01T10:00:00.000Z",
  );
  const kai = withAssistantAt(
    { ...threadWithHistory("bot-main:bot-kai", 1), managedByBotId: "bot-kai" },
    "2026-12-02T10:00:00.000Z",
  );
  using _environment = installFakeEnvironment([alpha, lumi, kai], {
    bots: [
      fakeBot({ id: "bot-lumi", name: "Lumi", threadId: lumi.id, main: true }),
      fakeBot({ id: "bot-kai", name: "Kai", threadId: kai.id, shape: "squircle", color: "orange" }),
    ],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  using _auth = vi
    .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
    .mockResolvedValue({ status: "authenticated" });
  localStorage.removeItem(PINNED_BOTS_KEY);
  localStorage.setItem(
    PINNED_BOTS_KEY,
    JSON.stringify([botPinKey({ environmentId: ENVIRONMENT_ID, id: "bot-lumi" })]),
  );
  try {
    await page.viewport(1400, 900);
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${alpha.id}`] }),
    );
    await router.load();
    await using screen = await render(<AppRoot router={router} />, { router: false });

    const bots = screen.getByRole("region", { name: "Bots" });
    await expect.element(bots.getByRole("button", { name: "Chat with Kai" })).toBeVisible();
    // Lumi answered first, and is the parent, but the stored pin keeps it above Kai.
    expect(rowHandles(bots.element())).toEqual(["lumi", "kai"]);
    const pinned = bots.element().querySelector("[data-bot-pinned]");
    expect(pinned?.getAttribute("data-bot-row")).toBe("lumi");
    expect(pinned?.querySelector("[data-bot-mascot]")?.getAttribute("width")).toBe("72");
    expect(pinned?.textContent).toContain("Lumi");
    expect(pinned?.textContent).not.toContain("Answer");
    const pinnedBox = pinned!.getBoundingClientRect();
    const avatarBox = pinned!.querySelector("[data-bot-mascot]")!.getBoundingClientRect();
    const nameBox = pinned!.querySelector("[data-bot-pinned-name]")!.getBoundingClientRect();
    const listBox = pinned!.parentElement!.getBoundingClientRect();
    expect(nameBox.top).toBeGreaterThanOrEqual(avatarBox.bottom);
    expect(pinnedBox.width).toBeGreaterThan(avatarBox.width + 32);
    expect(listBox.width - pinnedBox.width).toBeLessThan(16);
    expect(bots.element().textContent).toContain("Answer 0 for bot-main:bot-kai");

    await bots.getByRole("button", { name: "Chat with Lumi" }).click();
    await vi.waitFor(() => {
      expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${lumi.id}`);
    });
    const pinnedButton = bots.element().querySelector("[data-bot-pinned] button");
    expect(pinnedButton?.className ?? "").not.toContain("bg-sidebar-row");
    expect(pinnedButton?.className ?? "").toContain(
      "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
    );

    openContextMenu(bots.getByRole("button", { name: "Chat with Lumi" }).element());
    await expect.element(page.getByRole("menuitem", { name: "Unpin", exact: true })).toBeVisible();
    await expect.element(page.getByRole("menuitem")).toHaveLength(1);
    expect(page.getByRole("menuitem", { name: "Move to new section" }).query()).toBeNull();
    await page.getByRole("menuitem", { name: "Unpin", exact: true }).click();
    await vi.waitFor(() => {
      expect(rowHandles(bots.element())).toEqual(["kai", "lumi"]);
    });
    expect(bots.element().querySelector("[data-bot-pinned]")).toBeNull();
    expect(JSON.parse(localStorage.getItem(PINNED_BOTS_KEY) ?? "null")).toEqual([]);

    openContextMenu(bots.getByRole("button", { name: "Chat with Kai" }).element());
    await expect.element(page.getByRole("menuitem", { name: "Pin", exact: true })).toBeVisible();
    await expect.element(page.getByRole("menuitem")).toHaveLength(1);
    await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
    await vi.waitFor(() => {
      expect(bots.element().querySelector("[data-bot-pinned]")?.getAttribute("data-bot-row")).toBe(
        "kai",
      );
    });
    expect(rowHandles(bots.element())).toEqual(["kai", "lumi"]);
    expect(
      bots.element().querySelector("[data-bot-pinned] [data-bot-mascot]")?.getAttribute("width"),
    ).toBe("72");
    expect(
      bots
        .element()
        .querySelector("[data-bot-row]:not([data-bot-pinned]) [data-bot-mascot]")
        ?.getAttribute("width"),
    ).toBe("30");
    expect(bots.element().querySelector("[data-bot-pinned]")?.textContent).toContain("Kai");
    expect(JSON.parse(localStorage.getItem(PINNED_BOTS_KEY) ?? "null")).toEqual([
      botPinKey({ environmentId: ENVIRONMENT_ID, id: "bot-kai" }),
    ]);
  } finally {
    localStorage.removeItem(PINNED_BOTS_KEY);
  }
});
