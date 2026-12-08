import { describe, expect, it } from "vite-plus/test";

import { gmailMime, parseEmailDraft } from "./connectorActions.ts";

const draft = {
  to: ["Vanessa.Ortiz@sedgwick.com"],
  subject: "Re: SEDGWICK AVIS BUDGET CLAIM # 4A2609Q0H59-0001",
  body: "Hi Vanessa,\n\nI'm following up.",
};

describe("connector action drafts", () => {
  it("keeps a normal email and drops nothing the user would send", () => {
    const parsed = parseEmailDraft(draft);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.draft.cc).toEqual([]);
    expect(gmailMime(parsed.draft)).toContain("To: Vanessa.Ortiz@sedgwick.com\r\n");
    expect(gmailMime(parsed.draft)).toContain("I'm following up.");
  });

  it("rejects a subject that could start a second header", () => {
    expect(parseEmailDraft({ ...draft, subject: "Hello\r\nBcc: other@example.com" }).ok).toBe(
      false,
    );
    expect(parseEmailDraft({ ...draft, to: ["not an email"] }).ok).toBe(false);
    expect(parseEmailDraft({ ...draft, body: "   " }).ok).toBe(false);
  });
});
