// @effect-diagnostics nodeBuiltinImport:off globalFetch:off - Tests exercise the real loopback listener without a Google client.
import * as NodeHttp from "node:http";
import { describe, expect, it } from "vite-plus/test";

import { gmailAuthorizationRequest, receiveGmailAuthCallback } from "./gmailAuthCallback.ts";

async function freePort() {
  const server = NodeHttp.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("address");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

function consent(redirectUri: string, state = "s".repeat(43)) {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: "desktop-client.apps.googleusercontent.com",
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "https://www.googleapis.com/auth/gmail.readonly",
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: "c".repeat(43),
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

describe("Gmail loopback callback", () => {
  it("binds an OS-assigned ephemeral port on 127.0.0.1 and updates redirect_uri before opening the browser", async () => {
    const state = "s".repeat(43);
    let openedRedirect = "";
    const received = await receiveGmailAuthCallback(
      consent("http://127.0.0.1"),
      async (openedUrl) => {
        const parsed = new URL(openedUrl);
        openedRedirect = parsed.searchParams.get("redirect_uri") ?? "";
        expect(openedRedirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/u);
        const foreign = await fetch(`${openedRedirect}?state=foreign&code=x`);
        expect(foreign.status).toBe(400);
        const answer = `${openedRedirect}?state=${state}&code=4%2Ffake-code&scope=gmail.readonly`;
        const page = await fetch(answer);
        expect(page.headers.get("cache-control")).toBe("no-store");
        expect(await page.text()).not.toContain("fake-code");
        return true;
      },
    );
    expect(received).toBe(
      `${openedRedirect}?state=${state}&code=4%2Ffake-code&scope=gmail.readonly`,
    );
  });

  it("never collides when the configured loopback port is already occupied (EADDRINUSE eliminated)", async ({
    onTestFinished,
  }) => {
    const occupiedPort = await freePort();
    const busy = NodeHttp.createServer();
    await new Promise<void>((resolve) => busy.listen(occupiedPort, "127.0.0.1", resolve));
    onTestFinished(() => new Promise<void>((resolve) => busy.close(() => resolve())));
    const state = "b".repeat(43);
    let boundPort = 0;
    const received = await receiveGmailAuthCallback(
      consent(`http://127.0.0.1:${occupiedPort}`, state),
      async (openedUrl) => {
        const redirect = new URL(new URL(openedUrl).searchParams.get("redirect_uri") ?? "");
        boundPort = Number(redirect.port);
        expect(boundPort).toBeGreaterThan(0);
        expect(boundPort).not.toBe(occupiedPort);
        await fetch(`${redirect.origin}${redirect.pathname}?state=${state}&code=4%2Fok`);
        return true;
      },
    );
    expect(received).toBe(`http://127.0.0.1:${boundPort}/?state=${state}&code=4%2Fok`);
  });

  it("uses port 0 for any loopback redirect, and refuses a redirect off this computer", () => {
    expect(gmailAuthorizationRequest(consent("http://127.0.0.1")).port).toBe(0);
    expect(gmailAuthorizationRequest(consent("http://127.0.0.1:8765")).port).toBe(0);
    expect(() => gmailAuthorizationRequest(consent("https://example.test/cb"))).toThrow(
      /listens on http:\/\/127\.0\.0\.1/u,
    );
    const noPkce = new URL(consent("http://127.0.0.1:8765"));
    noPkce.searchParams.delete("code_challenge");
    expect(() => gmailAuthorizationRequest(noPkce.toString())).toThrow(/Invalid Gmail/u);
  });
});
