import { describe, expect, it } from "vite-plus/test";

import { botComputerViewerSource } from "./viewerRequest";

const ticket = {
  httpBaseUrl: "http://127.0.0.1:13773",
  url: "/api/bots/kai/computer/viewer/s/session-id/",
  hash: "ticket=session-id&base=_root/",
};

describe("bot computer viewer source", () => {
  it("loads the minted path and fragment directly with cookies enabled", () => {
    const source = botComputerViewerSource({
      ...ticket,
      bearerToken: null,
      documentTicket: null,
    });
    expect(source.uri).toBe(
      "http://127.0.0.1:13773/api/bots/kai/computer/viewer/s/session-id/#ticket=session-id&base=_root/",
    );
    expect(source.headers).toBeUndefined();
    expect(source.shareCookies).toBe(true);
  });

  it("sends a bearer header on the document and keeps cookies enabled for subrequests", () => {
    const source = botComputerViewerSource({
      ...ticket,
      bearerToken: "paired-token",
      documentTicket: "ignored-ticket",
    });
    expect(source.uri).toBe(
      "http://127.0.0.1:13773/api/bots/kai/computer/viewer/s/session-id/#ticket=session-id&base=_root/",
    );
    expect(source.uri).not.toContain("wsTicket");
    expect(source.headers).toEqual({ Authorization: "Bearer paired-token" });
    expect(source.shareCookies).toBe(true);
  });

  it("puts a single-use media ticket on the document when there is no bearer header", () => {
    const source = botComputerViewerSource({
      ...ticket,
      bearerToken: null,
      documentTicket: "media-ticket",
    });
    expect(new URL(source.uri).searchParams.get("wsTicket")).toBe("media-ticket");
    expect(source.uri).toContain("#ticket=session-id&base=_root/");
    expect(source.headers).toBeUndefined();
    expect(source.shareCookies).toBe(true);
  });
});
