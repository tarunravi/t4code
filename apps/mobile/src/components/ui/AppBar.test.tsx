import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { hasAnyThreadSubagents } from "@t3tools/client-runtime/state/thread-subagents";
import { ThreadId } from "@t3tools/contracts";
import { act, createContext, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const header = vi.hoisted(() => ({
  options: {} as Record<string, unknown> & {
    unstable_headerRightItems?: () => NativeStackHeaderItem[];
  },
  width: 390,
  columnWidth: null as number | null,
  fontScale: 1,
}));

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => props.children,
  useWindowDimensions: () => ({ width: header.width, fontScale: header.fontScale }),
}));
vi.mock("@react-navigation/native", () => ({
  NavigationContext: createContext(undefined),
  NavigationRouteContext: createContext(undefined),
  useRoute: () => ({ name: "Thread" }),
  useNavigation: () => ({ canGoBack: () => true }),
}));
// Like React Navigation's setOptions, each write merges over the screen's earlier options.
vi.mock("../../native/StackHeader", () => ({
  NativeStackScreenOptions: (props: { readonly options: Record<string, unknown> }) => {
    header.options = { ...header.options, ...props.options };
    return null;
  },
  useScreenOptionsWriter: () => null,
}));
vi.mock("expo-glass-effect", () => ({ GlassContainer: () => null }));
vi.mock("./AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("./useControlTheme", () => ({ useControlTheme: () => ({ colors: {} }) }));
vi.mock("../../native/NativeWorkspaceColumns", () => ({
  useNativeWorkspaceColumnsSupported: () => false,
}));
vi.mock("../../native/native-layout-metrics", () => ({
  useDeviceType: () => "phone",
  useNativeColumnLayoutMetrics: () => header.columnWidth && { width: header.columnWidth },
}));
vi.mock("../../native/use-native-mail-search-toolbar", () => ({
  useNativeMailSearchToolbar: () => false,
}));
vi.mock("../../features/layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
  useWorkspacePaneState: () => ({ panes: { auxiliaryPaneVisible: false } }),
}));
vi.mock("../../features/layout/useSidebarToggle", () => ({ useSidebarToggle: () => null }));
vi.mock("../../features/layout/inspector-bar-store", () => ({
  InspectorCloseContext: createContext(null),
}));
vi.mock("../../features/layout/native-mail-search-toolbar", () => ({
  createNativeMailSearchToolbarItem: () => null,
  NATIVE_MAIL_SEARCH_TOOLBAR_SUPPORTED: false,
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));

vi.mock("../../state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make(null);
  return { serverEnvironment: { configValueAtom: () => config } };
});
vi.mock("../../state/shell", () => ({ shellEnvironment: { openInEditor: {} } }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => false }));
vi.mock("../../features/threads/ThreadGitControls", async () => ({
  useThreadGitMenuDefinition: () => ({ title: "Git controls", icon: "arrow.branch", items: [] }),
  threadTerminalMenu: (await import("../../features/terminal/terminalMenu"))
    .buildThreadTerminalMenu,
}));

import { ThreadHeader } from "../../features/threads/ThreadHeader";
import { makeRawThreadShell } from "../../test-fixtures";
import { AppBar, type AppBarAction } from "./AppBar";

let root: Root | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  header.options = {};
  header.width = 390;
  header.columnWidth = null;
  header.fontScale = 1;
});

it("turns swipe-back on again when a guarded form has nothing left to lose", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const appBarRoot = createRoot(document.createElement("div"));
  root = appBarRoot;
  const render = (guardBack: boolean) =>
    act(() =>
      appBarRoot.render(<AppBar title="Edit task" onBack={() => {}} guardBack={guardBack} />),
    );

  render(true);
  expect(header.options).toMatchObject({ gestureEnabled: false, headerBackVisible: false });

  render(false);
  expect(header.options).toMatchObject({ gestureEnabled: true, headerBackVisible: true });
});

it("keeps managed thread actions reachable as the native header resizes", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const appBarRoot = createRoot(document.createElement("div"));
  root = appBarRoot;
  const settings = vi.fn();
  const terminal = vi.fn();
  const botActions: AppBarAction[] = [
    { accessibilityLabel: "Orbit computer", icon: "desktopcomputer", onPress: vi.fn() },
    { accessibilityLabel: "Orbit settings", icon: "gearshape", onPress: settings },
  ];
  const render = (managed: boolean) => {
    act(() =>
      appBarRoot.render(
        <AppBar
          title={managed ? "Orbit" : "Ordinary QA"}
          subtitle={managed ? "Sim Lab" : "QA Project"}
          collapseSecondaryActions={managed}
          actions={[
            ...(managed ? botActions : []),
            { accessibilityLabel: "Open files", icon: "folder", disabled: true, onPress: vi.fn() },
          ]}
          menus={[
            { title: "Git controls", icon: "arrow.branch", items: [] },
            {
              title: "Terminal",
              icon: "terminal",
              items: [{ id: "new", title: "New", onPress: terminal }],
            },
          ]}
        />,
      ),
    );
    return header.options.unstable_headerRightItems?.() ?? [];
  };

  const items = render(true);
  expect(header.options).toMatchObject({
    title: "Orbit",
    unstable_headerSubtitle: "Sim Lab",
    headerBackVisible: true,
  });
  expect(items).toMatchObject([
    { type: "button", accessibilityLabel: "Orbit computer" },
    { type: "menu", accessibilityLabel: "More actions" },
  ]);
  const more = items[1];
  if (more?.type !== "menu") throw new Error("Expected the overflow menu");
  expect(more.menu.items).toMatchObject([
    { type: "action", label: "Orbit settings" },
    { type: "action", label: "Open files", disabled: true },
    { type: "submenu", label: "Git controls" },
    { type: "submenu", label: "Terminal" },
  ]);
  const [openSettings, , , terminals] = more.menu.items;
  if (openSettings?.type === "action") openSettings.onPress();
  const newTerminal = terminals?.type === "submenu" && terminals.items[0];
  if (newTerminal && newTerminal.type === "action") newTerminal.onPress();
  expect(settings).toHaveBeenCalledOnce();
  expect(terminal).toHaveBeenCalledOnce();

  expect(render(false)).toMatchObject([
    { accessibilityLabel: "Open files" },
    { accessibilityLabel: "Git controls" },
    { accessibilityLabel: "Terminal" },
  ]);
  expect(header.options.unstable_headerSubtitle).toBe("QA Project");
  header.width = 820;
  expect(render(true)).toHaveLength(5);
  header.columnWidth = 390;
  expect(render(true)).toHaveLength(2);
  header.fontScale = 2;
  const largeText = render(true);
  expect(largeText).toHaveLength(1);
  const menu = largeText[0];
  if (menu?.type !== "menu") throw new Error("Expected a single menu with large text");
  expect(menu.menu.items[0]).toMatchObject({ type: "action", label: "Orbit computer" });
});

it("keeps Agents beside the ordinary thread title while a helper runs and after it finishes", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const appBarRoot = createRoot(document.createElement("div"));
  root = appBarRoot;
  const parent = ThreadId.make("parent");
  const helper = makeRawThreadShell({
    title: "Review launch",
    lineage: { rootThreadId: parent, parentThreadId: parent, relationshipToParent: "subagent" },
  });
  const openAgents = vi.fn();
  const openFiles = vi.fn();
  const openTerminal = vi.fn();
  const render = (status: "running" | "completed" | null) => {
    const hasSubagents = hasAnyThreadSubagents({
      currentThreadId: parent,
      shells: status ? [{ ...helper, status }] : [],
      projection: null,
    });
    act(() =>
      appBarRoot.render(
        <ThreadHeader
          title="Ordinary QA"
          subtitle="QA Project · Sim Lab"
          inspectorMode={null}
          hasThreadCwd
          cwd="/qa"
          onOpenFilesInspector={openFiles}
          hasSubagents={hasSubagents}
          onOpenAgentsInspector={openAgents}
          gitControls={{
            environmentId: "local",
            threadId: parent,
            currentBranch: "main",
            gitStatus: null,
            gitOperationLabel: null,
            canOpenFiles: true,
            canOpenTerminal: true,
            canOperateTerminal: true,
            projectScripts: [],
            terminalSessions: [],
            onOpenTerminal: vi.fn(),
            onOpenNewTerminal: openTerminal,
            onRunProjectScript: vi.fn(),
            onPull: vi.fn(),
            onRunAction: vi.fn(),
          }}
        />,
      ),
    );
    expect(header.options).toMatchObject({
      title: "Ordinary QA",
      unstable_headerSubtitle: "QA Project · Sim Lab",
      headerBackVisible: true,
    });
    return header.options.unstable_headerRightItems?.() ?? [];
  };

  expect(render(null)).toMatchObject([
    { accessibilityLabel: "Open files" },
    { accessibilityLabel: "Git controls" },
    { accessibilityLabel: "Terminal" },
  ]);
  for (const status of ["running", "completed"] as const) {
    const items = render(status);
    expect(items).toMatchObject([
      { type: "button", accessibilityLabel: "Agents" },
      { type: "menu", accessibilityLabel: "More actions" },
    ]);
    const [agents, more] = items;
    if (agents?.type !== "button" || more?.type !== "menu") throw new Error("Missing controls");
    expect(more.menu.items).toMatchObject([
      { type: "action", label: "Open files", disabled: false },
      { type: "submenu", label: "Git controls" },
      { type: "submenu", label: "Terminal" },
    ]);
    agents.onPress();
    const [files, , terminal] = more.menu.items;
    if (files?.type === "action") files.onPress();
    const sessions = terminal?.type === "submenu" ? terminal.items[0] : null;
    const start = sessions?.type === "submenu" ? sessions.items[0] : null;
    if (start?.type === "action") start.onPress();
  }
  expect(openAgents).toHaveBeenCalledTimes(2);
  expect(openFiles).toHaveBeenCalledTimes(2);
  expect(openTerminal).toHaveBeenCalledTimes(2);
  header.fontScale = 2;
  const large = render("completed");
  expect(large).toHaveLength(1);
  const [menu] = large;
  if (menu?.type !== "menu") throw new Error("Missing large-text menu");
  const [agents] = menu.menu.items;
  expect(agents).toMatchObject({ type: "action", label: "Agents" });
  if (agents?.type === "action") agents.onPress();
  expect(openAgents).toHaveBeenCalledTimes(3);
  header.fontScale = 1;
  header.width = 820;
  expect(render("completed")).toMatchObject([
    { accessibilityLabel: "Agents" },
    { accessibilityLabel: "Open files" },
    { accessibilityLabel: "Git controls" },
    { accessibilityLabel: "Terminal" },
  ]);
});
