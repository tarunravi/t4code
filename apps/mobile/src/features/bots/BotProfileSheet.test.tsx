import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  ScrollView: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    readonly children?: ReactNode;
    readonly onPress?: () => void;
    readonly accessibilityLabel?: string;
  }) => (
    <button aria-label={accessibilityLabel} onClick={onPress} type="button">
      {children}
    </button>
  ),
  View: ({ children, testID }: { readonly children?: ReactNode; readonly testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { readonly name: string }) => <i data-symbol={name} />,
}));

vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeAppearance: "light",
    themeVariables: {
      "--color-screen": "#fcfcfc",
      "--color-foreground": "#27272a",
      "--color-foreground-muted": "#6f6f79",
    },
  }),
}));

vi.mock("./BotMascot", () => ({
  BotMascot: () => <span data-mascot="" />,
}));

import { BotProfileSheet } from "./BotProfileSheet";

const look = { handle: "appy", shape: "pebble" as const, color: "blue" };

function renderProfile(overrides?: { readonly hasLibrary?: boolean }) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const onLibrary = vi.fn();
  const onComputer = vi.fn();
  const onShape = vi.fn();
  const onColor = vi.fn();
  act(() =>
    root.render(
      <BotProfileSheet
        computerStatus="Idle"
        connectors={<span>Email</span>}
        hasLibrary={overrides?.hasLibrary ?? false}
        history={[]}
        look={look}
        name="Appy"
        onClose={() => undefined}
        onColor={onColor}
        onComputer={onComputer}
        onHistory={() => undefined}
        onLibrary={onLibrary}
        onShape={onShape}
      />,
    ),
  );
  return { container, root, onLibrary, onComputer, onShape, onColor };
}

it("opens a profile with edit, library, computer status, and connectors", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { container, root, onComputer, onShape, onColor } = renderProfile();
  expect(container.querySelector("[data-testid='bot-profile']")).not.toBeNull();
  expect(container.textContent).toContain("Appy");
  expect(container.textContent).toContain("Edit");
  expect(container.textContent).toContain("Library");
  expect(container.textContent).toContain("Computer");
  expect(container.textContent).toContain("Idle");
  expect(container.textContent).toContain("Connectors");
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
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Connectors']")?.click();
  });
  expect(container.textContent).toContain("Email");
  act(() => root.unmount());
});

it("opens the thread files when the bot already has a chat", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { container, root, onLibrary } = renderProfile({ hasLibrary: true });
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Library']")?.click();
  });
  expect(onLibrary).toHaveBeenCalled();
  expect(container.textContent).not.toContain("Pages, files, and apps this Bot makes show up here");
  act(() => root.unmount());
});
