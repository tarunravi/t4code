import {
  EnvironmentId,
  MessageId,
  ThreadId,
  TurnItemId,
  type AssistantCitation,
  type ChatAttachment,
} from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import { composerQuoteCitations, presentBotUserMessage } from "./botUserMessage";

const citation: AssistantCitation = {
  version: 1,
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-1"),
  messageId: MessageId.make("msg-1"),
  text: "Inside sam\n\nPath\nSize",
  comment: "can u just delete all these",
  start: 0,
  end: 22,
  prefix: "",
  suffix: "",
};

const image: ChatAttachment = {
  type: "image",
  id: "img1",
  name: "photo.png",
  mimeType: "image/png",
  sizeBytes: 4,
};

describe("presentBotUserMessage", () => {
  it("shows a reply citation as the quoted words and keeps the comment", () => {
    const parts = presentBotUserMessage({
      text: `${serializeAssistantCitation(citation)} please`,
    });
    expect(parts).toEqual([
      { kind: "quote", citation },
      { kind: "text", text: "please" },
    ]);
    expect(JSON.stringify(parts)).not.toContain("t3-citation:");
  });

  it("shows a reply reference from its saved citation, not the context URL", () => {
    const contextId = toKindScopedComposerContextId("response", "msg-1");
    const source = formatComposerContextReference({
      kind: "response",
      contextId,
      label: "Inside sam",
    });
    const parts = presentBotUserMessage({
      text: `${source}\n\n> Inside sam\n> \n> Path\n> Size`,
      context: {
        version: 1,
        records: [
          {
            version: 1,
            kind: "response",
            contextId,
            label: "Inside sam",
            citation,
            itemId: TurnItemId.make("item-1"),
          },
        ],
      },
    });
    expect(parts).toEqual([{ kind: "quote", citation }]);
    expect(JSON.stringify(parts)).not.toContain("t3-context:");
  });

  it("shows an attached image instead of its context link or the empty-caption prompt", () => {
    const contextId = toKindScopedComposerContextId("image", "img1");
    const parts = presentBotUserMessage({
      text: `${formatComposerContextReference({
        kind: "image",
        contextId,
        label: "photo.png",
      })}\n\n${ATTACHMENT_ONLY_BOOTSTRAP_PROMPT}`,
      attachments: [image],
      context: {
        version: 1,
        records: [
          {
            version: 1,
            kind: "image",
            contextId,
            label: "photo.png",
            attachmentId: "img1",
            name: "photo.png",
            mimeType: "image/png",
            sizeBytes: 4,
          },
        ],
      },
    });
    expect(parts).toEqual([{ kind: "image", name: "photo.png", attachmentId: "img1", src: null }]);
    expect(JSON.stringify(parts)).not.toContain("t3-context:");
  });

  it("shows a picture link the message wrote out, and an attachment the text never named", () => {
    const parts = presentBotUserMessage({
      text: "See ![Rowan](https://example.com/rowan.png)",
      attachments: [image],
    });
    expect(parts).toEqual([
      { kind: "text", text: "See" },
      {
        kind: "image",
        name: "Rowan",
        attachmentId: null,
        src: "https://example.com/rowan.png",
      },
      { kind: "image", name: "photo.png", attachmentId: "img1", src: null },
    ]);
  });
});

describe("composerQuoteCitations", () => {
  it("shows a long or commented quote in the composer, and a short one stays a chip", () => {
    const short: AssistantCitation = { ...citation, text: "Short quote", comment: undefined };
    expect(
      composerQuoteCitations({
        prompt: serializeAssistantCitation(citation),
        replyTo: { citation: short },
      }),
    ).toEqual([citation]);
    expect(
      composerQuoteCitations({
        prompt: "hello",
        replyTo: { citation: short },
      }),
    ).toEqual([]);
  });
});
