import { type ProviderAuthState, type ServerProvider } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import type { ReactNode } from "react";
import { vi } from "vite-plus/test";

type Children = { children?: ReactNode };
type Target = { environmentId: string; input: { instanceId: string } };
type Button = Children & {
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked?: boolean };
  disabled?: boolean;
};

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false, IS_REACT_ACT_ENVIRONMENT: true }));
const { Container, Button, host } = vi.hoisted(() => ({
  Container: ({ children }: Children) => <div>{children}</div>,
  Button: (props: Button) => (
    <button
      aria-label={props.accessibilityLabel}
      aria-checked={props.accessibilityState?.checked}
      role={props.accessibilityRole}
      onClick={props.onPress}
      disabled={props.disabled}
    >
      {props.children}
    </button>
  ),
  host: {
    viewport: { width: 390, fontScale: 1.7 },
    pinned: false,
    start: vi.fn<(target: Target) => Effect.Effect<void, Error>>(),
    cancel: vi.fn<(target: Target) => Effect.Effect<void, Error>>(),
    update: vi.fn<(target: Target) => Effect.Effect<void, Error>>(),
    refresh: vi.fn(),
    refreshProvider: vi.fn<(target: Target) => Effect.Effect<void>>(),
    open: vi.fn(),
    copy: vi.fn(),
    listeners: new Set<(phase: string) => void>(),
  },
}));
export { host };

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: Container,
  ScrollView: Container,
  Text: ({ children, numberOfLines }: Children & { numberOfLines?: number }) => (
    <span data-lines={numberOfLines}>{children}</span>
  ),
  TextInput: () => <input />,
  Pressable: Button,
  Switch: (p: Button & { value: boolean; onValueChange: (value: boolean) => void }) => (
    <Button {...p} onPress={() => p.onValueChange(!p.value)} />
  ),
  ActivityIndicator: () => <progress />,
  useWindowDimensions: () => host.viewport,
  AppState: {
    addEventListener: (_: string, listener: (phase: string) => void) => {
      host.listeners.add(listener);
      return { remove: () => host.listeners.delete(listener) };
    },
  },
  Linking: { openURL: host.open },
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: host.copy }));
vi.mock("expo-haptics", () => ({ selectionAsync: () => Promise.resolve() }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({}) }));
vi.mock("../src/components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../src/components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../src/components/ui/RowPressable", () => ({ RowPressable: Button }));
vi.mock("../src/components/ui/Button", () => ({ Button }));
vi.mock("../src/components/ui/IconButton", () => ({ IconButton: Button }));
vi.mock("../src/components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({}),
}));
vi.mock("../src/components/ui/ScreenScrollView", () => ({ ScreenScrollView: Container }));
vi.mock("../src/components/ui/Sheet", () => ({
  Sheet: ({ children }: Children) => <div role="dialog">{children}</div>,
}));
vi.mock("../src/components/ui/SheetScrollView", () => ({ SheetScrollView: Container }));
vi.mock("../src/components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../src/components/ui/Menu", () => ({
  Menu: (
    p: Children & {
      actions: { id: string; title: string }[];
      onPressAction: (event: { nativeEvent: { event: string } }) => void;
    },
  ) => (
    <div>
      {p.children}
      {p.actions.map(({ id, title }) => (
        <button key={id} onClick={() => p.onPressAction({ nativeEvent: { event: id } })}>
          {title}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../src/features/settings/components/SettingsScreen", () => ({
  SettingsScreen: Container,
}));
vi.mock("../src/features/settings/components/SettingsSection", () => ({
  SettingsSection: Container,
}));
vi.mock("../src/features/settings/components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => null,
}));
vi.mock("../src/features/settings/settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: [
      {
        environmentId: "remote",
        label: "Lab",
        serverConfig: {
          settings: {
            providerInstances: { second: { driver: "codex" } },
            modelAccounts: host.pinned ? { codex: { sample: "second" } } : {},
          },
          environment: { capabilities: { modelAccounts: true, accountPools: true } },
        },
      },
    ],
  }),
}));
vi.mock("../src/state/session", () => ({ useEnvironmentsWithScope: () => new Set(["remote"]) }));

// Keep the route, translations, command hooks and per-instance registry subscriptions real.
export const providers = Atom.make(new Map<string, ServerProvider[]>());
export const auth = Atom.family((_id: string) =>
  Atom.make<AsyncResult.AsyncResult<ProviderAuthState>>(AsyncResult.initial()),
);
const subscription = Atom.family((id: string) =>
  Atom.readable(
    (get) => get(auth(id)),
    () => host.refresh(id),
  ),
);
const allowed = Atom.make(true);
vi.mock("../src/state/presentation", () => ({
  environmentPresentations: { providersByEnvironmentAtom: providers },
}));
vi.mock("../src/state/server", () => {
  const command = (run: (value: Target) => Effect.Effect<void, Error>) => ({
    label: "fixture",
    permissionAtom: () => allowed,
    run: (_: unknown, value: Target) => run(value),
  });
  return {
    serverEnvironment: {
      providerAuthState: ({ environmentId, input }: Target) =>
        subscription(environmentId + "/" + input.instanceId),
      refreshProviders: command(host.refreshProvider),
      startProviderAuth: command(host.start),
      cancelProviderAuth: command(host.cancel),
      updateSettings: command(host.update),
      respondProviderAuth: command(() => Effect.void),
      completeProviderAuth: command(() => Effect.void),
      logoutProviderAuth: command(() => Effect.void),
      removeProviderAuthMethod: command(() => Effect.void),
    },
  };
});
