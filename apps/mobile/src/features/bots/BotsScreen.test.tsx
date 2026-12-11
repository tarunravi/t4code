import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  View: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  TextInput: () => <input />,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    readonly children?: ReactNode;
    readonly onPress?: () => void;
    readonly accessibilityLabel?: string;
  }) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));

vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));

vi.mock("./BotMascot", () => ({
  BotMascot: () => <span data-mascot="" />,
}));

import { botCreateMachineStep, BotsScreen, type BotsScreenBot } from "./BotsScreen";

const kai: BotsScreenBot = {
  key: "kai",
  name: "Kai",
  main: true,
  working: false,
  subtitle: "Hello",
  time: "10:08 PM",
  indicator: "unread",
  look: { handle: "kai", shape: "hex", color: "teal" },
};

function renderBots(bots: ReadonlyArray<BotsScreenBot>) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<BotsScreen bots={bots} pendingKey={null} onOpenBot={() => undefined} />));
  return { container, root };
}

it("renders an empty bot list", () => {
  const { container, root } = renderBots([]);
  expect(container.textContent).toContain("No bots yet");
  expect(container.querySelector("[data-mascot]")).toBeNull();
  act(() => root.unmount());
});

it("uses the only paired machine and asks when there are several", () => {
  expect(botCreateMachineStep([])).toEqual({ kind: "unavailable" });
  expect(botCreateMachineStep([{ environmentId: "spark", label: "Spark" }])).toEqual({
    kind: "name",
    environmentId: "spark",
  });
  const choices = [
    { environmentId: "spark", label: "Spark" },
    { environmentId: "mac", label: "Mac" },
  ];
  expect(botCreateMachineStep(choices)).toEqual({ kind: "ask", choices });
});

it("asks which machine before a name when several are paired", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const chosen: string[] = [];
  act(() =>
    root.render(
      <BotsScreen
        bots={[]}
        pendingKey={null}
        machineChoices={[
          { environmentId: "spark", label: "Spark" },
          { environmentId: "mac", label: "Mac" },
        ]}
        onChooseMachine={(environmentId) => chosen.push(environmentId)}
        onOpenBot={() => undefined}
      />,
    ),
  );
  expect(container.textContent).toContain("Which machine should this bot live on?");
  expect(container.textContent).not.toContain("No bots yet");
  const spark = container.querySelector<HTMLButtonElement>('[aria-label="Spark"]');
  act(() => spark?.click());
  expect(chosen).toEqual(["spark"]);
  act(() => root.unmount());
});

it("asks for an icon and a color while naming a bot", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const shapes: string[] = [];
  act(() =>
    root.render(
      <BotsScreen
        bots={[]}
        createForm={{ name: "", workDirectory: "", shape: "pebble", color: "blue" }}
        onChangeCreateShape={(shape) => shapes.push(shape)}
        onOpenBot={() => undefined}
        pendingKey={null}
      />,
    ),
  );
  expect(container.textContent).toContain("New bot");
  expect(container.textContent).toContain("Icon");
  const hex = container.querySelector<HTMLButtonElement>('[aria-label="Shape hex"]');
  act(() => hex?.click());
  expect(shapes).toEqual(["hex"]);
  act(() => root.unmount());
});

it("renders one bot as a message row", () => {
  const { container, root } = renderBots([kai]);
  expect(container.textContent).toContain("Kai");
  expect(container.textContent).toContain("Hello");
  expect(container.textContent).toContain("10:08 PM");
  expect(container.querySelector("[aria-label='Kai, main bot, 10:08 PM, Done']")).not.toBeNull();
  expect(container.textContent).toContain("Done");
  expect(container.querySelector("[aria-label='Computer']")).toBeNull();
  expect(container.querySelector("[aria-label='Settings']")).toBeNull();
  expect(container.querySelectorAll("[data-mascot]")).toHaveLength(1);
  expect(container.textContent).not.toContain("No bots yet");
  act(() => root.unmount());
});
