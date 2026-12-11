import { describe, expect, it } from "vite-plus/test";

import {
  gmailMime,
  gmailSendRequestBody,
  parseEmailDraft,
  placeEmailCards,
  type ConnectorActionView,
} from "./connectorActions.ts";

const draft = {
  to: ["alex@example.com"],
  subject: "Re: Status update",
  body: "Hello,\n\nI'm following up.",
};

describe("connector action drafts", () => {
  it("keeps a normal email and drops nothing the user would send", () => {
    const parsed = parseEmailDraft(draft);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.draft.cc).toEqual([]);
    expect(gmailMime(parsed.draft)).toContain("To: alex@example.com\r\n");
    expect(gmailMime(parsed.draft)).toContain("I'm following up.");
  });

  it("rejects a subject that could start a second header", () => {
    expect(parseEmailDraft({ ...draft, subject: "Hello\r\nBcc: other@example.com" }).ok).toBe(
      false,
    );
    expect(parseEmailDraft({ ...draft, to: ["not an email"] }).ok).toBe(false);
    expect(parseEmailDraft({ ...draft, body: "   " }).ok).toBe(false);
  });

  it("puts In-Reply-To on a reply and names the Gmail thread in the send body", () => {
    const parsed = parseEmailDraft(draft);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const reply = {
      ...parsed.draft,
      reply: {
        gmailThreadId: "thread-19af",
        inReplyTo: "<reply@example.com>",
        references: "<reply@example.com>",
        messages: [
          {
            from: "pat@example.com",
            date: "Tue, 9 Dec 2026",
            snippet: "Earlier message",
          },
        ],
      },
    };
    const mime = gmailMime(reply);
    expect(mime).toContain("In-Reply-To: <reply@example.com>\r\n");
    expect(mime).toContain("References: <reply@example.com>\r\n");
    expect(gmailSendRequestBody(reply, "raw-bytes")).toEqual({
      raw: "raw-bytes",
      threadId: "thread-19af",
    });
    expect(gmailSendRequestBody(parsed.draft, "raw-bytes")).toEqual({ raw: "raw-bytes" });
    expect(gmailMime(parsed.draft)).not.toContain("In-Reply-To:");
  });
});

const email = (
  id: string,
  status: ConnectorActionView["status"],
  createdAt: string,
): ConnectorActionView => ({
  id,
  status,
  connector: "email",
  action: "send",
  to: ["pat@example.com"],
  cc: [],
  subject: "Re: Status update",
  body: "Thanks",
  error: null,
  from: status === "sent" ? "ada@example.com" : null,
  sentAt: status === "sent" ? createdAt : null,
  createdAt,
  reply: null,
});

describe("email card placement", () => {
  it("puts a sent card before a later message, keeps a pending card at the end, and drops a declined card", () => {
    const earlier = Date.parse("2026-12-10T00:00:01.000Z");
    const placed = placeEmailCards(
      [
        { id: "earlier", atMs: earlier },
        { id: "later", atMs: earlier + 2_000 },
      ],
      [
        email("sent", "sent", "2026-12-10T00:00:02.000Z"),
        email("pending", "pending", "2026-12-10T00:00:02.500Z"),
        email("declined", "declined", "2026-12-10T00:00:01.500Z"),
      ],
    );
    expect(
      placed.map((slot) =>
        slot.kind === "message"
          ? `message:${slot.message.id}`
          : `${slot.action.status}:${slot.place}`,
      ),
    ).toEqual(["message:earlier", "sent:transcript", "message:later", "pending:composer"]);
  });
});
