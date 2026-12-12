import "../../../test/botChatHost";
import { presentServerConnectors, type BotConnector } from "@t3tools/bots/connectors";
import type { BotHistoryRow } from "@t3tools/client-runtime/state/bot-history";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { BotConnectorList } from "./botConnectorProfile";
import { BotProfileSheet } from "./BotProfileSheet";

const look = { handle: "appy", shape: "pebble" as const, color: "blue" };

function renderProfile(overrides?: { readonly hasLibrary?: boolean; readonly name?: string }) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const onLibrary = vi.fn();
  const onComputer = vi.fn();
  const onShape = vi.fn();
  const onColor = vi.fn();
  const onHistory = vi.fn();
  const render = (rows: readonly BotHistoryRow[] = []) =>
    act(() =>
      root.render(
        <BotProfileSheet
          computerStatus="Idle"
          connectors={<span>Email</span>}
          hasLibrary={overrides?.hasLibrary ?? false}
          history={rows.length ? [{ key: "today", label: "Today", rows }] : []}
          look={look}
          name={overrides?.name ?? "Appy"}
          onClose={() => undefined}
          onColor={onColor}
          onComputer={onComputer}
          onHistory={onHistory}
          onLibrary={onLibrary}
          onShape={onShape}
        />,
      ),
    );
  render();
  return { container, root, render, onHistory, onLibrary, onComputer, onShape, onColor };
}

it("opens a profile with edit, library, computer status, and connectors", () => {
  const { container, root, onComputer, onShape, onColor } = renderProfile();
  expect(container.querySelector("[data-testid='bot-profile']")).not.toBeNull();
  expect(container.textContent).toContain("Appy");
  const title = [...container.querySelectorAll("span")].find((node) => node.textContent === "Appy");
  expect(container.querySelector("[data-mascot]")?.nextElementSibling).toBe(title);
  expect(title?.getAttribute("data-align")).toBe("center");
  expect(title?.getAttribute("data-lines")).toBe("2");
  expect(container.textContent).toContain("Edit");
  expect(container.textContent).toContain("Library");
  expect(container.textContent).toContain("Computer");
  expect(container.textContent).toContain("Idle");
  expect(container.textContent).toContain("Configure bot");
  expect(container.textContent).toContain("Email");
  expect(container.querySelector("[aria-label='Connectors']")).toBeNull();
  expect(container.querySelector("[aria-label='Message a bot']")).toBeNull();
  expect(container.textContent).not.toContain("Message a bot");
  expect(container.textContent).not.toContain("Slack");
  expect(container.textContent).not.toContain("Routines");
  expect(container.textContent).not.toContain("Skills");
  expect(container.textContent).not.toContain("Notifications");
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Edit']")?.click();
  });
  expect(container.textContent).toContain("Shape");
  expect(container.textContent).toContain("Color");
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Shape hex']")?.click();
    container.querySelector<HTMLButtonElement>("[aria-label='Color blue']")?.click();
  });
  expect(onShape).toHaveBeenCalledWith("hex");
  expect(onColor).toHaveBeenCalledWith("blue");
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Computer, Idle']")?.click();
  });
  expect(onComputer).toHaveBeenCalled();
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Library']")?.click();
  });
  expect(container.textContent).toContain("Pages, files, and apps this Bot makes show up here");
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Back']")?.click();
  });
  expect(container.textContent).toContain("Email");
  expect(container.querySelector("[aria-label='Connectors']")).toBeNull();
  act(() => root.unmount());
});

it("announces a helper's changing status once and opens its own machine's thread", () => {
  const { container, root, render, onHistory } = renderProfile();
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const local = {
    id: "helper",
    environmentId: "local",
    title: "Review landing",
    running: true,
    at: "2026-12-11T19:15:00Z",
    description: "",
  };
  const remote = { ...local, environmentId: "remote", title: "Review checkout" };
  render([local, remote]);
  const button = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  act(() => button("History").click());
  const helper = button(local.title);
  expect(helper.getAttribute("aria-valuetext")).toBe("Working");
  expect(helper.textContent).toBe("Review landingWorking");
  render([{ ...local, running: false }, remote]);
  expect(button(local.title)).toBe(helper);
  expect(helper.getAttribute("aria-valuetext")).toBe("Finished");
  expect(helper.textContent).toBe("Review landingFinished");
  expect(button(remote.title).getAttribute("aria-valuetext")).toBe("Working");
  act(() => button(remote.title).click());
  expect(onHistory).toHaveBeenCalledExactlyOnceWith(remote);
});

it("keeps a model setting in Configure bot and has no message-a-bot action", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <BotProfileSheet
        computerStatus="Idle"
        connectors={<span>Gmail</span>}
        hasLibrary={false}
        history={[]}
        look={look}
        modelSetting={<span>Parent model</span>}
        name="Wren"
        onClose={() => undefined}
        onColor={() => undefined}
        onComputer={() => undefined}
        onHistory={() => undefined}
        onLibrary={() => undefined}
        onShape={() => undefined}
      />,
    ),
  );
  const configure = [...container.querySelectorAll("span")].find(
    (node) => node.textContent === "Configure bot",
  );
  const group = configure?.nextElementSibling;
  expect(group?.textContent).toContain("Gmail");
  expect(group?.textContent).toContain("Parent model");
  expect(container.textContent).not.toContain("Message a bot");
  expect(container.querySelector("[aria-label='Message a bot']")).toBeNull();
  act(() => root.unmount());
});

it("centers a long profile name under the avatar", () => {
  const longName = "North Side Apartment Search Assistant";
  const { container, root } = renderProfile({ name: longName });
  const title = [...container.querySelectorAll("span")].find(
    (node) => node.textContent === longName,
  );
  expect(container.querySelector("[data-mascot]")?.nextElementSibling).toBe(title);
  expect(title?.getAttribute("data-align")).toBe("center");
  expect(title?.getAttribute("data-lines")).toBe("2");
  expect(container.querySelector("[aria-label='Close']")).not.toBeNull();
  act(() => root.unmount());
});

it("opens the thread files when the bot already has a chat", () => {
  const { container, root, onLibrary } = renderProfile({ hasLibrary: true });
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Library']")?.click();
  });
  expect(onLibrary).toHaveBeenCalled();
  expect(container.textContent).not.toContain("Pages, files, and apps this Bot makes show up here");
  act(() => root.unmount());
});

it("opens a connected and a disconnected service from the profile and returns", () => {
  const connectors = presentServerConnectors([
    {
      id: "email",
      name: "Gmail",
      description: "Read and draft mail.",
      kind: "builtin",
      connected: true,
      account: "ada@example.com",
      category: "email",
      scopes: ["gmail.readonly"],
    },
    {
      id: "stripe",
      name: "Stripe",
      description: "Payments.",
      kind: "builtin",
      connected: false,
      category: "finance",
    },
  ] satisfies readonly BotConnector[]);
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <BotProfileSheet
        computerStatus="Idle"
        connectors={
          <BotConnectorList
            botName="Wren"
            canWrite
            connectors={connectors}
            error={null}
            onAdd={() => undefined}
            onConnectGmail={() => undefined}
            pending={false}
          />
        }
        hasLibrary={false}
        history={[]}
        look={look}
        name="Wren"
        onClose={() => undefined}
        onColor={() => undefined}
        onComputer={() => undefined}
        onHistory={() => undefined}
        onLibrary={() => undefined}
        onShape={() => undefined}
      />,
    ),
  );
  expect(container.textContent).toContain("Configure bot");
  expect(container.textContent).toContain("Gmail");
  expect(container.textContent).toContain("ada@example.com");
  expect(container.textContent).toContain("Stripe");
  expect(container.querySelector("[aria-label='Connectors']")).toBeNull();
  expect(container.querySelector("[aria-label='Message a bot']")).toBeNull();
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Stripe']")?.click();
  });
  expect(container.textContent).toContain("Connect Stripe for Wren");
  expect(container.textContent).toContain("Uses your Stripe connection");
  expect(container.textContent).toContain("Read balance");
  expect(container.textContent).toContain("stripe_balance");
  expect(container.textContent).not.toContain("email_send");
  expect(container.textContent).toContain("Finish setup on the computer");
  expect(container.querySelector("[aria-label='Connect Gmail']")).toBeNull();
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Back']")?.click();
  });
  expect(container.querySelector("[aria-label='Close']")).not.toBeNull();
  expect(container.textContent).toContain("ada@example.com");
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Gmail, ada@example.com']")?.click();
  });
  expect(container.textContent).toContain("Gmail for Wren");
  expect(container.textContent).toContain("Uses your Gmail connection");
  expect(container.textContent).toContain("Draft an email");
  expect(container.textContent).toContain("Asks you first");
  expect(container.textContent).not.toContain("stripe_refund");
  expect(container.textContent).toContain("Gmail is managed on the computer.");
  expect(container.querySelector("[aria-label='Connect Gmail']")).toBeNull();
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Back']")?.click();
  });
  expect(container.textContent).toContain("Stripe");
  act(() => root.unmount());
});
