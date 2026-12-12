import { createContext, useContext, useImperativeHandle, useSyncExternalStore } from "react";
import type { ReactNode, Ref } from "react";
import type { PasteEventPayload } from "expo-paste-input";
import type { ConnectorActionView } from "@t3tools/bots/connectorActions";
import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import {
  RunId,
  type ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";
import type { VoiceInputSession } from "../src/features/voice-input/voiceInputSession";
import type { BotMascotLook } from "../src/features/bots/BotMascot";
import { resolveAppearance, resolveAppearancePreferences } from "../src/lib/appearancePreferences";

// DOM host shared by the chat and its email cards. Native events are driven by the test.
vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: false, IS_REACT_ACT_ENVIRONMENT: true });
});

const native = vi.hoisted(() => ({
  paste: vi.fn<(event: PasteEventPayload) => void>(),
  alert: vi.fn(),
  settings: vi.fn(),
  scrollToEnd: vi.fn(),
  resize: vi.fn<() => void>(),
  scroll: vi.fn<(offset: number) => void>(),
  reduceMotion: vi.fn<(enabled: boolean) => void>(),
}));
export { native };

type Children = { children?: ReactNode };
const Container = ({ children }: Children) => <div>{children}</div>;

vi.mock("react-native", () => ({
  AccessibilityInfo: {
    sendAccessibilityEvent: () => undefined,
    isReduceMotionEnabled: async () => false,
    addEventListener: (event: string, listener: (enabled: boolean) => void) => {
      if (event === "reduceMotionChanged") native.reduceMotion.mockImplementation(listener);
      return { remove: () => undefined };
    },
  },
  ActivityIndicator: ({ color }: { color?: string }) => <i data-spinner={color} />,
  Linking: { openSettings: native.settings },
  Modal: ({ visible, children }: Children & { visible: boolean }) =>
    visible ? <div role="dialog">{children}</div> : null,
  Platform: { OS: "ios" },
  Text: ({ children }: Children) => <span>{children}</span>,
  ScrollView: (
    props: Children & {
      ref: Ref<{ scrollToEnd: () => void }>;
      onContentSizeChange: () => void;
      onScroll: (event: {
        nativeEvent: {
          contentSize: { height: number };
          layoutMeasurement: { height: number };
          contentOffset: { y: number };
        };
      }) => void;
    },
  ) => {
    useImperativeHandle(props.ref, () => ({ scrollToEnd: native.scrollToEnd }));
    native.resize.mockImplementation(props.onContentSizeChange);
    native.scroll.mockImplementation((y) =>
      props.onScroll({
        nativeEvent: {
          contentSize: { height: 800 },
          layoutMeasurement: { height: 300 },
          contentOffset: { y },
        },
      }),
    );
    return <section>{props.children}</section>;
  },
  TextInput: (props: {
    placeholder?: string;
    accessibilityLabel?: string;
    value: string;
    onChangeText: (text: string) => void;
    onBlur?: () => void;
  }) => (
    <input
      aria-label={props.accessibilityLabel}
      placeholder={props.placeholder}
      value={props.value}
      onInput={(e) => props.onChangeText(e.currentTarget.value)}
      onBlur={props.onBlur}
      readOnly
    />
  ),
  Pressable: (
    props: Children & {
      onPress?: () => void;
      accessibilityLabel?: string;
      accessibilityValue?: { text?: string };
      disabled?: boolean;
    },
  ) => (
    <button
      aria-label={props.accessibilityLabel}
      aria-valuetext={props.accessibilityValue?.text}
      onClick={props.onPress}
      type="button"
      disabled={props.disabled}
    >
      {props.children}
    </button>
  ),
  View: ({
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    accessibilityValue,
    children,
    style,
    testID,
  }: Children & {
    accessibilityLabel?: string;
    accessibilityRole?: string;
    accessibilityState?: { busy?: boolean };
    accessibilityValue?: { now?: number };
    style?: { backgroundColor?: string } | readonly { backgroundColor?: string }[];
    testID?: string;
  }) => {
    const entries = Array.isArray(style) ? style : style === undefined ? [] : [style];
    const background = entries.find(
      (entry) => entry.backgroundColor !== undefined,
    )?.backgroundColor;
    return (
      <div
        role={accessibilityRole}
        aria-label={accessibilityLabel}
        aria-busy={accessibilityState?.busy}
        aria-valuenow={accessibilityValue?.now}
        data-bg={background}
        data-testid={testID}
      >
        {children}
      </div>
    );
  },
  StyleSheet: { absoluteFill: {}, absoluteFillObject: {}, hairlineWidth: 1 },
}));
vi.mock("react-native-keyboard-controller", () => ({ KeyboardAvoidingView: Container }));
vi.mock("react-native-gesture-handler", () => ({ GestureHandlerRootView: Container }));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: Container,
  SafeAreaView: Container,
  useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("../src/components/ui/AppText", () => ({
  AppText: (props: Children & { numberOfLines?: number; style?: { textAlign?: string } }) => (
    <span data-align={props.style?.textAlign} data-lines={props.numberOfLines}>
      {props.children}
    </span>
  ),
}));
vi.mock("../src/components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <i data-symbol={name} />,
}));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("react-native-svg", () => ({
  default: () => null,
  Defs: () => null,
  LinearGradient: () => null,
  Rect: () => null,
  Stop: () => null,
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: Container },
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
vi.mock("react-native-worklets", () => ({ scheduleOnRN: (fn: () => void) => fn() }));
const appearance = resolveAppearance(resolveAppearancePreferences(null));
vi.mock("../src/features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    appearance,
    themeAppearance: "light",
    themeVariables: {
      "--color-screen": "#fcfcfc",
      "--color-foreground": "#27272a",
      "--color-foreground-muted": "#6f6f79",
    },
  }),
}));
vi.mock("../src/features/bots/BotMascot", () => ({
  BotMascot: ({ bot, working }: { bot: BotMascotLook; working?: boolean }) => (
    <span data-mascot={bot.handle} data-bouncing={working === true} />
  ),
}));
vi.mock("../src/components/ComposerSurface", () => ({
  ComposerSurface: Container,
  COMPOSER_BOTTOM_GUTTER: 6,
}));
vi.mock("../src/features/bots/BotMarkdown", () => ({
  BotMarkdown: ({ text }: { text: string }) => <div data-markdown={text}>{text}</div>,
}));
vi.mock("../src/components/ui/SheetHeader", () => ({
  SheetCloseButton: ({ onClose }: { onClose: () => void }) => (
    <button onClick={onClose}>Close</button>
  ),
}));
vi.mock("../src/native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: ({ markdown }: { markdown: string }) => <span>{markdown}</span>,
}));
vi.mock("../src/features/files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({}),
}));
const face = (name: string) => ({ name, handle: name, shape: "hex", color: "gray" });
vi.mock("../src/features/bots/BotChatRows", () => ({
  CompactBubbleMenu: Container,
  UserBubbleMenu: Container,
  BotName: ({ bot }: { bot: { name: string } }) => <span>{bot.name}</span>,
  faceOf: (_bot: unknown, name: string) => face(name),
  exchangeFace: (_bots: unknown, exchange: { target: string }) => face(exchange.target),
}));
vi.mock("../src/state/entities", () => ({ useQuietThreadShells: () => [] }));
vi.mock("../src/state/use-thread-detail", () => ({
  useThreadVisibleTurnItems: ({
    threadId,
  }: {
    threadId: ThreadId;
  }): readonly OrchestrationV2ProjectedTurnItem[] => [
    {
      position: 0,
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: TurnItemId.make("exchange"),
      item: {
        id: TurnItemId.make("exchange"),
        threadId,
        runId: RunId.make("side-conversation"),
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 0,
        title: null,
        startedAt: null,
        completedAt: null,
        updatedAt: DateTime.makeUnsafe("2026-03-17T19:12:28.000Z"),
        type: "dynamic_tool",
        toolName: "message_bot",
        input: { bot: "Kai", message: "Ready for review?" },
        status: "running",
        output: null,
      },
    },
  ],
}));
vi.mock("expo-paste-input", () => ({
  TextInputWrapper: ({
    children,
    onPaste,
  }: Children & {
    onPaste: (event: PasteEventPayload) => void;
  }) => {
    native.paste.mockImplementation(onPaste);
    return <div>{children}</div>;
  },
}));
vi.mock("../src/components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
}));
vi.mock("../src/components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../src/components/ui/Dialog", () => ({ alert: native.alert }));
vi.mock("../src/features/threads/ThreadMarkdownImage", () => ({
  ThreadMarkdownImage: ({ resource }: { resource: { attachmentId: string } }) => (
    <span data-image={resource.attachmentId} />
  ),
}));

export const TestVoiceSession = createContext<VoiceInputSession | null>(null);
vi.mock("@react-navigation/native", () => ({ useFocusEffect: () => undefined }));
vi.mock("../src/features/voice-input/VoiceInputProvider", () => ({
  useGlobalVoiceInput: () => {
    const session = useContext(TestVoiceSession)!;
    const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
    return {
      ...snapshot,
      session,
      audioLevels: { value: [] },
      isAvailable: true,
      isBusy: voiceInputBlocksSubmission(snapshot.state),
      stop: () => session.controller.stop(),
      cancel: () => session.controller.cancel(),
    };
  },
}));

// Use the real registry, query and command hooks, with an in-memory mail server.
const lists = Atom.family((_key: string) =>
  Atom.make(AsyncResult.success({ actions: [] as readonly ConnectorActionView[] })),
);
export function emailList(environmentId: string, handle: string, threadId: string) {
  return lists(JSON.stringify([environmentId, handle, threadId]));
}
export const approveEmail = vi.fn<() => Effect.Effect<{ action: ConnectorActionView }, Error>>();
vi.mock("../src/state/bots", () => ({
  botConnectorActionsAtom: emailList,
  sendBotConnectorAction: { label: "approve", run: () => approveEmail() },
  declineBotConnectorAction: { label: "decline", run: () => Effect.void },
  updateBotConnectorAction: { label: "save", run: () => Effect.void },
}));
