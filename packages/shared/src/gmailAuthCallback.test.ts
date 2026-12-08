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
  it("listens on 127.0.0.1 at the redirect's port and returns only this sign-in's answer", async () => {
    const port = await freePort();
    const redirect = `http://127.0.0.1:${port}`;
    const answer = `${redirect}/?state=${"s".repeat(43)}&code=4%2Ffake-code&scope=gmail.readonly`;
    const received = await receiveGmailAuthCallback(consent(redirect), async () => {
      const foreign = await fetch(`${redirect}/?state=foreign&code=x`);
      expect(foreign.status).toBe(400);
      const page = await fetch(answer);
      expect(page.headers.get("cache-control")).toBe("no-store");
      expect(await page.text()).not.toContain("fake-code");
      return true;
    });
    expect(received).toBe(answer);
  });

  it("names the port and the reason when it cannot listen", async ({ onTestFinished }) => {
    const port = await freePort();
    const busy = NodeHttp.createServer();
    await new Promise<void>((resolve) => busy.listen(port, "127.0.0.1", resolve));
    onTestFinished(() => new Promise<void>((resolve) => busy.close(() => resolve())));
    await expect(
      receiveGmailAuthCallback(consent(`http://127.0.0.1:${port}`), async () => true),
    ).rejects.toThrow(`Could not listen on 127.0.0.1:${port} on this computer (EADDRINUSE).`);
  });

  it("uses port 80 for a redirect without one, and refuses a redirect off this computer", () => {
    expect(gmailAuthorizationRequest(consent("http://127.0.0.1")).port).toBe(80);
    expect(() => gmailAuthorizationRequest(consent("https://example.test/cb"))).toThrow(
      /listens on http:\/\/127\.0\.0\.1/u,
    );
    const noPkce = new URL(consent("http://127.0.0.1:8765"));
    noPkce.searchParams.delete("code_challenge");
    expect(() => gmailAuthorizationRequest(noPkce.toString())).toThrow(/Invalid Gmail/u);
  });
});
