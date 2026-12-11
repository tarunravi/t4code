import { describe, expect, it } from "vite-plus/test";

import {
  botComputerViewerSource,
  inlineBotComputerViewer,
  listBotComputerViewerAssets,
} from "./viewerRequest";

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

  it("does not put a DPoP media ticket on the document, because the WebView cannot prove it", () => {
    const source = botComputerViewerSource({
      ...ticket,
      bearerToken: null,
      documentTicket: "media-ticket",
    });
    expect(source.uri).not.toContain("wsTicket");
    expect(source.uri).not.toContain("media-ticket");
    expect(source.uri).toContain("#ticket=session-id&base=_root/");
    expect(source.headers).toBeUndefined();
    expect(source.shareCookies).toBe(false);
  });
});

describe("inlined computer viewer", () => {
  const documentUrl =
    "http://127.0.0.1:13773/api/bots/kai/computer/viewer/s/session-id/#ticket=session-id&base=_root/";
  const html = `<!doctype html><html><head><script>(function(){if(!location.hash.includes("ticket=")){}})();</script><link rel="stylesheet" crossorigin href="./index.css"><script type="module" crossorigin src="./viewer.js"></script></head><body style="margin:0;background:#141414"><div id="app"></div></body></html>`;

  it("lists the script and stylesheet the WebView would request without a credential", () => {
    expect(listBotComputerViewerAssets(html, documentUrl)).toEqual([
      {
        kind: "script",
        url: "http://127.0.0.1:13773/api/bots/kai/computer/viewer/s/session-id/viewer.js",
      },
      {
        kind: "style",
        url: "http://127.0.0.1:13773/api/bots/kai/computer/viewer/s/session-id/index.css",
      },
    ]);
  });

  it("inlines those assets so the phone does not stay on a black page", () => {
    const scriptUrl = "http://127.0.0.1:13773/api/bots/kai/computer/viewer/s/session-id/viewer.js";
    const styleUrl = "http://127.0.0.1:13773/api/bots/kai/computer/viewer/s/session-id/index.css";
    const inlined = inlineBotComputerViewer({
      html,
      documentUrl,
      assets: new Map([
        [scriptUrl, "const worker = new URL(import.meta.url);"],
        [styleUrl, "html{background:#141414}"],
      ]),
    });
    expect(inlined).not.toContain("src=");
    expect(inlined).not.toContain("crossorigin");
    expect(inlined).toContain(`const worker = new URL(${JSON.stringify(scriptUrl)});`);
    expect(inlined).toContain("<style>html{background:#141414}</style>");
    expect(inlined).toContain('location.hash.includes("ticket=")');
  });
});
