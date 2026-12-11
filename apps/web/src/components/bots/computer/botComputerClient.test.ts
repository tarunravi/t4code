import { EnvironmentId } from "@t3tools/contracts";
import { EnvironmentBotSummary } from "@t3tools/client-runtime/rpc";
import * as Schema from "effect/Schema";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { connectedBotHttp } from "../botRegistry.ts";
import {
  computerAwake,
  computerViewerSrc,
  handBackComputer,
  mintComputerViewer,
  readComputerStatus,
  skipComputerHelp,
  takeComputerControl,
} from "./botComputerClient.ts";

vi.mock("../botRegistry.ts", () => ({
  connectedBotHttp: vi.fn(),
}));

const http = vi.mocked(connectedBotHttp);
const environmentId = EnvironmentId.make("env-t1");

const snapshot = {
  botHandle: "wren",
  controlState: "ready",
  generation: 1,
  space: null,
  pendingTakeover: null,
  viewerActive: false,
  hostTarget: "local",
  adapterReady: true,
  unavailableReason: null,
};

const viewer = {
  viewerSessionId: "sid",
  url: "/api/bots/wren/computer/viewer/s/sid/",
  hash: "opaque",
  mode: "watch",
  expiresAtUnix: 1,
};

const decodeBotSummary = Schema.decodeSync(EnvironmentBotSummary);

describe("computer endpoints", () => {
  beforeEach(() => {
    http.mockReset();
  });

  it("decodes the computer summary onto a bot card", () => {
    const bot = decodeBotSummary({
      id: "bot-wren",
      handle: "wren",
      name: "Wren",
      main: true,
      threadId: null,
      computer: {
        controlState: "ready",
        spaceId: "local:desk",
        pendingTakeover: false,
        viewerActive: true,
      },
    });
    expect(bot.computer?.controlState).toBe("ready");
    expect(computerAwake(bot.computer)).toBe(true);
    expect(computerAwake({ controlState: "detached" })).toBe(false);
  });

  it("asks the bot's own machine, not whichever machine is primary", async () => {
    http.mockResolvedValueOnce({ ok: true, json: { snapshot }, error: null });
    await expect(readComputerStatus(environmentId, "wren")).resolves.toMatchObject({
      ok: true,
      value: { controlState: "ready" },
    });
    expect(http).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId,
        method: "GET",
        endpoint: { kind: "computer", handle: "wren", action: "status" },
      }),
    );

    http.mockResolvedValueOnce({
      ok: true,
      json: {
        snapshot: { ...snapshot, controlState: "human_control" },
        viewer: { ...viewer, mode: "control" },
      },
      error: null,
    });
    const taken = await takeComputerControl(environmentId, "wren", "thread-1");
    expect(taken.ok).toBe(true);
    expect(http).toHaveBeenLastCalledWith(
      expect.objectContaining({
        environmentId,
        method: "POST",
        endpoint: { kind: "computer", handle: "wren", action: "takeover" },
        body: { threadId: "thread-1" },
      }),
    );

    http.mockResolvedValueOnce({ ok: true, json: { snapshot }, error: null });
    await handBackComputer(environmentId, "wren");
    expect(http).toHaveBeenLastCalledWith(
      expect.objectContaining({
        endpoint: { kind: "computer", handle: "wren", action: "handback" },
      }),
    );

    http.mockResolvedValueOnce({ ok: true, json: { viewer }, error: null });
    const ticket = await mintComputerViewer(environmentId, "wren", "watch");
    expect(ticket.ok && computerViewerSrc(ticket.value, "https://t1.example/")).toBe(
      "https://t1.example/api/bots/wren/computer/viewer/s/sid/#opaque",
    );
  });

  it("waits out the server's 60 s viewer mint on takeover and viewer-ticket", async () => {
    http.mockResolvedValue({ ok: false, json: null, error: "502 Bad Gateway" });
    await takeComputerControl(environmentId, "grok", null);
    await mintComputerViewer(environmentId, "grok", "watch");
    await readComputerStatus(environmentId, "grok");
    const timeouts = http.mock.calls.map(([call]) => [call.endpoint, call.timeoutMs]);
    expect(timeouts).toEqual([
      [{ kind: "computer", handle: "grok", action: "takeover" }, 90_000],
      [{ kind: "computer", handle: "grok", action: "viewer-ticket" }, 90_000],
      [{ kind: "computer", handle: "grok", action: "status" }, 20_000],
    ]);
  });

  it("says when that machine's server has no computer route", async () => {
    http.mockResolvedValueOnce({ ok: false, json: null, error: "404 Not Found" });
    await expect(readComputerStatus(environmentId, "wren")).resolves.toEqual({
      ok: false,
      error: "This machine's T3 does not have the computer yet.",
    });
  });

  it("refuses a viewer address that is not the computer proxy", () => {
    expect(
      computerViewerSrc({ url: "https://cua.example/view", hash: "x" }, "https://t1.example"),
    ).toBeNull();
  });

  it("sends cancel-takeover with an optional resolution note on skipComputerHelp", async () => {
    http.mockResolvedValueOnce({ ok: true, json: { snapshot }, error: null });
    await skipComputerHelp(environmentId, "wren");
    expect(http).toHaveBeenLastCalledWith(
      expect.objectContaining({
        endpoint: { kind: "computer", handle: "wren", action: "cancel-takeover" },
        body: {},
      }),
    );

    http.mockResolvedValueOnce({ ok: true, json: { snapshot }, error: null });
    await skipComputerHelp(environmentId, "wren", "Done.");
    expect(http).toHaveBeenLastCalledWith(
      expect.objectContaining({
        endpoint: { kind: "computer", handle: "wren", action: "cancel-takeover" },
        body: { note: "Done." },
      }),
    );
  });
});
