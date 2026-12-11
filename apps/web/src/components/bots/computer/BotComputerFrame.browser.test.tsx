import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../../test/render";
import { BotComputerFrame } from "./BotComputerFrame";
import * as client from "./botComputerClient";

vi.mock("~/state/environments", () => ({
  useEnvironmentHttpBaseUrl: () => "http://127.0.0.1:3773",
}));

vi.mock("../botRegistry.ts", () => ({
  loadBotRegistry: vi.fn(() => Promise.resolve()),
}));

vi.mock("./botComputerClient.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./botComputerClient.ts")>();
  return {
    ...actual,
    readComputerStatus: vi.fn(),
    attachComputer: vi.fn(),
    mintComputerViewer: vi.fn(),
    takeComputerControl: vi.fn(),
    handBackComputer: vi.fn(),
    skipComputerHelp: vi.fn(),
  };
});

const envId = EnvironmentId.make("env-test");

const baseSnapshot = {
  botHandle: "grok",
  controlState: "ready" as const,
  generation: 1,
  space: {
    id: "local:bot-grok-123" as never,
    name: "bot-grok-123",
    displayName: "bot-grok-123",
    powerState: "running" as const,
    host: "local",
    image: "ghcr.io/trycua/linux:24.04",
    labels: {},
  },
  pendingTakeover: null,
  viewerActive: false,
  hostTarget: "local",
  adapterReady: true,
  unavailableReason: null,
};

const makeTicket = (sid: string, mode: "watch" | "control") => ({
  viewerSessionId: sid,
  url: `/api/bots/grok/computer/viewer/s/${sid}/`,
  hash: `ticket=${sid}&base=_root/`,
  mode,
  expiresAtUnix: 1_800_000_600,
});

function withCleanMocks() {
  vi.clearAllMocks();
  return {
    [Symbol.dispose]() {
      vi.clearAllMocks();
    },
  };
}

it("handles awaiting_help → Take over → I'm done handback cleanly", async () => {
  using _mocks = withCleanMocks();
  vi.mocked(client.readComputerStatus).mockResolvedValue({
    ok: true,
    value: {
      ...baseSnapshot,
      controlState: "awaiting_help",
      generation: 2,
      pendingTakeover: {
        requestId: "req-1",
        kind: "login",
        reason: "Sign in to GitHub",
        url: "https://github.com/login",
        requestedAt: "2026-12-08T00:00:00Z",
      },
    },
  });
  vi.mocked(client.mintComputerViewer)
    .mockResolvedValueOnce({ ok: true, value: makeTicket("sid-watch-1", "watch") })
    .mockResolvedValueOnce({ ok: true, value: makeTicket("sid-watch-2", "watch") });
  vi.mocked(client.takeComputerControl).mockResolvedValue({
    ok: true,
    value: {
      snapshot: {
        ...baseSnapshot,
        controlState: "human_control",
        generation: 3,
        pendingTakeover: {
          requestId: "req-1",
          kind: "login",
          reason: "Sign in to GitHub",
          url: "https://github.com/login",
          requestedAt: "2026-12-08T00:00:00Z",
        },
      },
      viewer: makeTicket("sid-ctrl-1", "control"),
    },
  });
  vi.mocked(client.handBackComputer).mockResolvedValue({
    ok: true,
    value: { ...baseSnapshot, controlState: "ready", generation: 4 },
  });

  await using screen = await render(
    <BotComputerFrame handle="grok" threadId="thread-1" environmentId={envId} onClose={vi.fn()} />,
    { router: false },
  );

  await expect.element(screen.getByText("Action needed")).toBeVisible();
  await expect.element(screen.getByText("Sign in to GitHub")).toBeVisible();
  await expect.element(screen.getByText("https://github.com/login")).toBeVisible();

  await screen.getByRole("button", { name: "Take over" }).click();
  expect(client.takeComputerControl).toHaveBeenCalledWith(envId, "grok", "thread-1");
  await expect.element(screen.getByRole("group", { name: "Computer control" })).toBeVisible();
  await expect.element(screen.getByText("Sign in to GitHub")).toBeVisible();

  await screen.getByRole("button", { name: "I'm done" }).click();
  expect(client.handBackComputer).toHaveBeenCalledWith(envId, "grok");
  await expect.element(screen.getByText("Watching")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Take control" })).toBeVisible();
  expect(client.mintComputerViewer).toHaveBeenLastCalledWith(envId, "grok", "watch");
});

it("resolves awaiting_help via cancel-takeover note when clicking I'm done directly", async () => {
  using _mocks = withCleanMocks();
  vi.mocked(client.readComputerStatus).mockResolvedValue({
    ok: true,
    value: {
      ...baseSnapshot,
      controlState: "awaiting_help",
      generation: 2,
      pendingTakeover: {
        requestId: "req-2",
        kind: "2fa",
        reason: "Approve push notification",
        requestedAt: "2026-12-08T00:00:00Z",
      },
    },
  });
  vi.mocked(client.mintComputerViewer)
    .mockResolvedValueOnce({ ok: true, value: makeTicket("sid-watch-a", "watch") })
    .mockResolvedValueOnce({ ok: true, value: makeTicket("sid-watch-b", "watch") });
  vi.mocked(client.skipComputerHelp).mockResolvedValue({
    ok: true,
    value: { ...baseSnapshot, controlState: "ready", generation: 3 },
  });

  await using screen = await render(
    <BotComputerFrame handle="grok" threadId="thread-1" environmentId={envId} onClose={vi.fn()} />,
    { router: false },
  );

  await expect.element(screen.getByText("Approve push notification")).toBeVisible();
  await screen.getByRole("button", { name: "I'm done" }).click();

  // Must NOT call handBack (which fails in awaiting_help); must call cancel-takeover with a note.
  expect(client.handBackComputer).not.toHaveBeenCalled();
  expect(client.skipComputerHelp).toHaveBeenCalledWith(envId, "grok", "Done.");
  await expect.element(screen.getByText("Watching")).toBeVisible();
  expect(client.mintComputerViewer).toHaveBeenCalledTimes(2);
});

it("shows actionable error with retry when Cua is unavailable", async () => {
  using _mocks = withCleanMocks();
  vi.mocked(client.readComputerStatus).mockResolvedValue({
    ok: true,
    value: {
      ...baseSnapshot,
      controlState: "detached",
      space: null,
      adapterReady: false,
      unavailableReason: "The cua daemon is not reachable.",
    },
  });

  await using screen = await render(
    <BotComputerFrame handle="grok" threadId="thread-1" environmentId={envId} onClose={vi.fn()} />,
    { router: false },
  );

  await expect.element(screen.getByText("The cua daemon is not reachable.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(client.attachComputer).not.toHaveBeenCalled();
});
