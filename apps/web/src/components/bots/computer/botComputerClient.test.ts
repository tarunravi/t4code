import { EnvironmentBotSummary } from "@t3tools/client-runtime/rpc";
import * as Schema from "effect/Schema";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { fetchPrimaryEnvironment } from "~/environments/primary/primaryFetch";

import {
  computerAwake,
  computerViewerSrc,
  handBackComputer,
  mintComputerViewer,
  readComputerStatus,
  takeComputerControl,
} from "./botComputerClient.ts";

vi.mock("~/environments/primary/primaryFetch", () => ({
  fetchPrimaryEnvironment: vi.fn(),
}));

vi.mock("~/environments/primary/target", () => ({
  resolvePrimaryEnvironmentHttpUrl: (pathname: string) => `http://env.test${pathname}`,
}));

const fetchMock = vi.mocked(fetchPrimaryEnvironment);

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

function json(body: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 409,
    statusText: ok ? "OK" : "Conflict",
    json: async () => body,
  } as Response;
}

const decodeBotSummary = Schema.decodeSync(EnvironmentBotSummary);

describe("computer endpoints", () => {
  beforeEach(() => {
    fetchMock.mockReset();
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

  it("reads status and posts takeover, handback, and a viewer ticket", async () => {
    fetchMock.mockResolvedValueOnce(json({ snapshot }));
    await expect(readComputerStatus("wren")).resolves.toMatchObject({
      ok: true,
      value: { controlState: "ready" },
    });
    expect(fetchMock).toHaveBeenCalledWith("http://env.test/api/bots/wren/computer", undefined);

    fetchMock.mockResolvedValueOnce(
      json({
        snapshot: { ...snapshot, controlState: "human_control" },
        viewer: { ...viewer, mode: "control" },
      }),
    );
    const taken = await takeComputerControl("wren", "thread-1");
    expect(taken.ok).toBe(true);
    expect(fetchMock).toHaveBeenLastCalledWith("http://env.test/api/bots/wren/computer/takeover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: "thread-1" }),
    });

    fetchMock.mockResolvedValueOnce(json({ snapshot }));
    await handBackComputer("wren");
    expect(fetchMock).toHaveBeenLastCalledWith("http://env.test/api/bots/wren/computer/handback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    fetchMock.mockResolvedValueOnce(json({ viewer }));
    const ticket = await mintComputerViewer("wren", "watch");
    expect(ticket.ok && computerViewerSrc(ticket.value)).toBe(
      "http://env.test/api/bots/wren/computer/viewer/s/sid/#opaque",
    );
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://env.test/api/bots/wren/computer/viewer-ticket",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "watch" }),
      },
    );
  });

  it("refuses a viewer address that is not the computer proxy", () => {
    expect(computerViewerSrc({ url: "https://cua.example/view", hash: "x" })).toBeNull();
  });
});
