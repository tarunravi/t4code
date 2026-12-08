import { describe, expect, it } from "vite-plus/test";

import { botComputerSocketShim, botComputerViewerSource } from "./viewerRequest";

const ticket = {
  httpBaseUrl: "http://127.0.0.1:13773",
  url: "/api/bots/kai/computer/viewer/s/session-id/",
  hash: "ticket=session-id",
};

describe("bot computer viewer source", () => {
  it("loads the minted path and fragment when the environment accepts the WebView's own cookies", () => {
    const source = botComputerViewerSource({
      ...ticket,
      bearerToken: null,
      documentTicket: null,
    });
    expect(source.uri).toBe(
      "http://127.0.0.1:13773/api/bots/kai/computer/viewer/s/session-id/#ticket=session-id",
    );
    expect(source.headers).toBeUndefined();
    expect(source.shareCookies).toBe(true);
  });

  it("sends a bearer token on the document and keeps the media ticket off that URL", () => {
    const source = botComputerViewerSource({
      ...ticket,
      bearerToken: "paired-token",
      documentTicket: null,
    });
    expect(source.uri).not.toContain("wsTicket");
    expect(source.headers).toEqual({ Authorization: "Bearer paired-token" });
    expect(source.shareCookies).toBe(false);
  });

  it("puts a single-use media ticket on the document when there is no bearer header", () => {
    const source = botComputerViewerSource({
      ...ticket,
      bearerToken: null,
      documentTicket: "media-ticket",
    });
    expect(new URL(source.uri).searchParams.get("wsTicket")).toBe("media-ticket");
    expect(source.uri).toContain("#ticket=session-id");
    expect(source.shareCookies).toBe(false);
  });

  it("teaches the viewer page to spend the socket ticket on its own WebSocket", () => {
    expect(botComputerSocketShim("socket-ticket")).toContain("socket-ticket");
    expect(botComputerSocketShim("socket-ticket")).toContain("wsTicket");
  });
});
