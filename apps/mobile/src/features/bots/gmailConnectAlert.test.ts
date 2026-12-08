import { describe, expect, it } from "vite-plus/test";

import { gmailConnectFailureText } from "./gmailConnectAlert";

const OLD_SENTENCE = "This connection needs a Google app. The mailbox stays disconnected.";

describe("gmailConnectFailureText", () => {
  it("shows the server's error instead of the old sentence", () => {
    const missing =
      "Missing from the secret store: bot-gmail-oauth-client-secret. The mailbox stays disconnected.";
    expect(
      gmailConnectFailureText({ ok: false, connected: false, error: missing }, OLD_SENTENCE),
    ).toBe(missing);
    expect(gmailConnectFailureText(new Error("The environment is not connected."), "x")).toBe(
      "The environment is not connected.",
    );
  });

  it("falls back only when the failure carries no text", () => {
    expect(gmailConnectFailureText({ ok: false, error: " " }, "Gmail did not connect.")).toBe(
      "Gmail did not connect.",
    );
    expect(gmailConnectFailureText(undefined, "Gmail did not connect.")).toBe(
      "Gmail did not connect.",
    );
  });
});
