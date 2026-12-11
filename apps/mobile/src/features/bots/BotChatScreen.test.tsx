import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  AccessibilityInfo: { sendAccessibilityEvent: () => undefined },
  ActivityIndicator: () => null,
  KeyboardAvoidingView: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  Linking: { openSettings: () => Promise.resolve() },
  Platform: { OS: "ios" },
  Text: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
  ScrollView: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  TextInput: ({
    placeholder,
    accessibilityLabel,
  }: {
    readonly placeholder?: string;
    readonly accessibilityLabel?: string;
  }) => <input aria-label={accessibilityLabel} placeholder={placeholder} />,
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
  View: ({
    children,
    style,
    testID,
  }: {
    readonly children?: ReactNode;
    readonly style?:
      | { readonly backgroundColor?: string }
      | readonly { readonly backgroundColor?: string }[];
    readonly testID?: string;
  }) => {
    const entries = Array.isArray(style) ? style : style === undefined ? [] : [style];
    const background = entries.find(
      (entry) => entry.backgroundColor !== undefined,
    )?.backgroundColor;
    return (
      <div data-bg={background} data-testid={testID}>
        {children}
      </div>
    );
  },
  StyleSheet: { absoluteFill: {}, absoluteFillObject: {} },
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

vi.mock("expo-blur", () => ({
  BlurView: () => null,
}));

vi.mock("react-native-svg", () => ({
  default: () => null,
  Defs: () => null,
  LinearGradient: () => null,
  Rect: () => null,
  Stop: () => null,
}));

vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  },
  Easing: {
    cubic: (value: number) => value,
    inOut: (easing: unknown) => easing,
    out: (easing: unknown) => easing,
    quad: (value: number) => value,
  },
  ReduceMotion: { System: "system" },
  useAnimatedStyle: (updater: () => unknown) => updater(),
  useDerivedValue: (updater: () => unknown) => ({ value: updater() }),
  useReducedMotion: () => false,
  withTiming: (value: unknown) => value,
}));

vi.mock("react-native-worklets", () => ({
  scheduleOnRN: (fn: () => void) => fn(),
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

vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: ({ markdown }: { readonly markdown: string }) => (
    <div data-markdown={markdown}>{markdown}</div>
  ),
}));

vi.mock("./BotMarkdown", () => ({
  BotMarkdown: ({ text }: { readonly text: string }) => <div data-markdown={text}>{text}</div>,
}));

vi.mock("./BotChatRows", () => ({
  CompactBubbleMenu: ({ children }: { readonly children: unknown }) => children,
}));

import { BotChatScreen } from "./BotChatScreen";
import { BOT_CHAT_BOT_BUBBLE_LIGHT, botUserBubble } from "./botChatBubbles";

const look = { handle: "wren", shape: "squircle" as const, color: "black" };

it.each([false, true])("renders a pending question with composer enabled = %s", (canCompose) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <BotChatScreen
        bubbles={[]}
        draft=""
        look={look}
        name="Wren"
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenMessaged={() => undefined}
        onOpenProfile={() => undefined}
        onSend={() => undefined}
        pendingUserInput={{ panel: <span>Which files should I use?</span>, canCompose }}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        working={false}
      />,
    ),
  );
  expect(container.textContent).toContain("Which files should I use?");
  expect(container.querySelector("input") !== null).toBe(canCompose);
  act(() => root.unmount());
});

it("renders a bot chat with a gray bubble, a centered name, and the capsule composer", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <BotChatScreen
        bubbles={[
          { id: "u1", side: "user", text: "Tidy my desktop" },
          { id: "w1", side: "worked", seconds: 4 },
          { id: "a1", side: "bot", text: "Hi Sam" },
        ]}
        draft=""
        look={look}
        name="Wren"
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenMessaged={() => undefined}
        onOpenProfile={() => undefined}
        onSend={() => undefined}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        unreadCount={2}
        working={false}
      />,
    ),
  );
  expect(container.querySelector("[data-testid='bot-chat']")?.getAttribute("data-bg")).toBe(
    "#fcfcfc",
  );
  expect(container.textContent).toContain("Tidy my desktop");
  expect(container.textContent).toContain("Hi Sam");
  expect(container.textContent).toContain("Worked for 4s");
  expect(container.textContent).toContain("Wren");
  expect(container.textContent).toContain("2");
  expect(container.textContent).not.toContain("project");
  expect(container.textContent).not.toContain("branch");
  expect(container.querySelector("[data-mascot]")).not.toBeNull();
  const backgrounds = [...container.querySelectorAll("[data-bg]")].map((node) =>
    node.getAttribute("data-bg"),
  );
  expect(backgrounds).toContain("#2A92FE");
  expect(backgrounds).toContain(BOT_CHAT_BOT_BUBBLE_LIGHT);
  const userBubble = [...container.querySelectorAll("[data-bg]")].find(
    (node) => node.textContent?.includes("Tidy my desktop") && !node.textContent.includes("Hi Sam"),
  );
  expect(userBubble?.getAttribute("data-bg")).toBe(botUserBubble(look).fill);
  expect(container.querySelector("[data-symbol='gearshape']")).toBeNull();
  expect(container.querySelector("[aria-label='More']")).toBeNull();
  const input = container.querySelector("input");
  expect(input?.getAttribute("placeholder")).toBe("Ask Wren");
  expect(container.querySelector("[data-symbol='plus']")).not.toBeNull();
  expect(container.querySelector("[data-symbol='mic']")).not.toBeNull();
  expect(container.querySelector("[data-symbol='arrow.up']")).not.toBeNull();
  expect(container.querySelector("[aria-label='Wren profile']")).not.toBeNull();
  expect(container.querySelector("[aria-label='Back']")).not.toBeNull();
  expect(container.querySelector("[data-symbol='waveform']")).toBeNull();
  expect(container.textContent).not.toContain("Share");
  expect(container.textContent).not.toContain("Thread");
  expect(container.querySelector("[data-symbol='terminal']")).toBeNull();
  expect(container.querySelector("[data-symbol='folder']")).toBeNull();
  expect(container.querySelector("[data-symbol='desktopcomputer']")).toBeNull();
  act(() => root.unmount());
});

it("greets a brand new bot with the mascot", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <BotChatScreen
        bubbles={[]}
        draft=""
        look={look}
        name="Wren"
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenMessaged={() => undefined}
        onOpenProfile={() => undefined}
        onSend={() => undefined}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        working={false}
      />,
    ),
  );
  expect(container.textContent).toContain("Say hi to Wren");
  expect(container.querySelectorAll("[data-mascot]").length).toBeGreaterThan(1);
  act(() => root.unmount());
});

it("paints the person's bubble in the bot colour and keeps the reply's markdown", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const openProfile = vi.fn();
  const blue = { handle: "appy", shape: "pebble" as const, color: "blue" };
  const reply = "**Ready**\n\n- stills\n- interiors";
  act(() =>
    root.render(
      <BotChatScreen
        bubbles={[
          { id: "u1", side: "user", text: "Send the stills" },
          { id: "a1", side: "bot", text: reply },
        ]}
        draft=""
        look={blue}
        name="Appy"
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenMessaged={() => undefined}
        onOpenProfile={openProfile}
        onSend={() => undefined}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        working={false}
      />,
    ),
  );
  const userBubble = [...container.querySelectorAll("[data-bg]")].find(
    (node) =>
      node.textContent?.includes("Send the stills") && !node.textContent.includes("**Ready**"),
  );
  expect(userBubble?.getAttribute("data-bg")).toBe("#2A92FE");
  expect(container.querySelector("[data-markdown]")?.getAttribute("data-markdown")).toBe(reply);
  expect(container.querySelector("input")?.getAttribute("placeholder")).toBe("Ask Appy");
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Appy profile']")?.click();
  });
  expect(openProfile).toHaveBeenCalled();
  act(() => root.unmount());
});

it("lists another bot in the chat and opens that bot's message line here", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const open = vi.fn();
  const from = vi.fn();
  const choose = vi.fn();
  act(() =>
    root.render(
      <BotChatScreen
        botChoices={[{ id: "desk", name: "Desk Helper" }]}
        bubbles={[{ id: "m1", side: "messaged", name: "Desk Helper" }]}
        draft=""
        look={look}
        name="Wren"
        onBack={() => undefined}
        onCancelBotChoice={() => undefined}
        onChangeDraft={() => undefined}
        onChooseBot={choose}
        onOpenMessaged={open}
        onOpenProfile={() => undefined}
        onSend={() => undefined}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        working={false}
      />,
    ),
  );
  expect(container.textContent).toContain("Desk Helper");
  expect(container.textContent).toContain("This stays in the chat.");
  expect(container.textContent).not.toContain("Thread");
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Desk Helper']")?.click();
  });
  expect(choose).toHaveBeenCalledWith("desk");
  act(() => root.unmount());

  const chat = document.createElement("div");
  const chatRoot = createRoot(chat);
  act(() =>
    chatRoot.render(
      <BotChatScreen
        bubbles={[
          { id: "m1", side: "messaged", name: "Desk Helper" },
          { id: "f1", side: "from", name: "Desk Helper", text: "Hello from the desk" },
        ]}
        draft=""
        look={look}
        name="Wren"
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenFrom={from}
        onOpenMessaged={open}
        onOpenProfile={() => undefined}
        onSend={() => undefined}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        working={false}
      />,
    ),
  );
  expect(chat.textContent).toContain("Message to");
  expect(chat.textContent).toContain("Message from");
  expect(chat.textContent).toContain("Hello from the desk");
  act(() => {
    chat.querySelector<HTMLButtonElement>("[aria-label='Message to Desk Helper']")?.click();
    chat.querySelector<HTMLButtonElement>("[aria-label='Message from Desk Helper']")?.click();
  });
  expect(open).toHaveBeenCalledWith("m1");
  expect(from).toHaveBeenCalledWith("Desk Helper");
  act(() => chatRoot.unmount());
});

it("starts dictation when the microphone is pressed, even if voice is unavailable", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const onStart = vi.fn();
  act(() =>
    root.render(
      <BotChatScreen
        bubbles={[]}
        draft=""
        look={look}
        name="Wren"
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenMessaged={() => undefined}
        onOpenProfile={() => undefined}
        onSend={() => undefined}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        voice={{
          state: { phase: "idle", error: null, errorAction: null },
          isAvailable: false,
          elapsedSeconds: 0,
          audioLevels: { value: [] } as never,
          selection: { start: 0, end: 0 },
          onStart,
          onStop: () => undefined,
          onCancel: () => undefined,
          onChangeSelection: () => undefined,
        }}
        working={false}
      />,
    ),
  );
  expect(container.querySelector("[data-symbol='mic']")).not.toBeNull();
  expect(container.querySelector("[data-symbol='waveform']")).toBeNull();
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Start dictation']")?.click();
  });
  expect(onStart).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});
