import type {
  AssistantCitation,
  ChatAttachment,
  ComposerContextRecord,
  OrchestrationMessageContext,
} from "@t3tools/contracts";
import { collectAssistantCitations } from "@t3tools/shared/assistantCitations";
import {
  collectComposerContextReferences,
  isAttachmentOnlyBootstrapPrompt,
} from "@t3tools/shared/composerContextReferences";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";

/** What a person sees of one piece of a message they sent. */
export type BotUserPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "quote"; readonly citation: AssistantCitation }
  | {
      readonly kind: "image";
      readonly name: string;
      /** Set when the bytes live on a chat attachment. */
      readonly attachmentId: string | null;
      /** Set when the image address is already a URL the browser can load. */
      readonly src: string | null;
    };

const MARKDOWN_IMAGE = /!\[([^\]\n]*)\]\(\s*(<[^>\r\n]+>|[^)\s]+)\s*\)/g;

function imageDestination(destination: string): string {
  const trimmed = destination.trim();
  return trimmed.startsWith("<") && trimmed.endsWith(">") ? trimmed.slice(1, -1).trim() : trimmed;
}

function normalizeQuote(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/^>\s?/, ""))
    .join("\n")
    .replace(/\s+/g, " ")
    .trim();
}

interface Span {
  readonly start: number;
  readonly end: number;
  readonly part: BotUserPart;
}

function recordsById(
  context: OrchestrationMessageContext | undefined,
): ReadonlyMap<string, ComposerContextRecord> {
  return new Map((context?.records ?? []).map((record) => [record.contextId, record]));
}

/**
 * The words and pictures a sent bot-chat message shows.
 * Citation and context links stay available on the parts, and their URLs are not text.
 */
export function presentBotUserMessage(input: {
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly context?: OrchestrationMessageContext | undefined;
}): readonly BotUserPart[] {
  const attachments = input.attachments ?? [];
  const records = recordsById(input.context);
  const spans: Span[] = [];

  for (const match of collectAssistantCitations(input.text)) {
    spans.push({
      start: match.start,
      end: match.end,
      part: { kind: "quote", citation: match.citation },
    });
  }

  for (const reference of collectComposerContextReferences(input.text)) {
    const record = records.get(reference.contextId);
    if (reference.kind === "response" && record?.kind === "response" && "citation" in record) {
      spans.push({
        start: reference.start,
        end: reference.end,
        part: { kind: "quote", citation: record.citation },
      });
      continue;
    }
    if (reference.kind === "image" || reference.image) {
      const named = attachments.find(
        (attachment) => attachment.type === "image" && attachment.name === reference.label,
      );
      const attachmentId =
        record?.kind === "image" && "attachmentId" in record
          ? record.attachmentId
          : (named?.id ?? null);
      spans.push({
        start: reference.start,
        end: reference.end,
        part: {
          kind: "image",
          name: reference.label || named?.name || "Image",
          attachmentId,
          src: null,
        },
      });
      continue;
    }
    spans.push({
      start: reference.start,
      end: reference.end,
      part: { kind: "text", text: reference.label },
    });
  }

  for (const match of input.text.matchAll(MARKDOWN_IMAGE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (spans.some((span) => start < span.end && end > span.start)) continue;
    const destination = imageDestination(match[2] ?? "");
    if (destination.startsWith("t3-context:") || destination.startsWith("t3-citation:")) continue;
    if (mediaKindFromPath(destination) !== "image") continue;
    spans.push({
      start,
      end,
      part: {
        kind: "image",
        name: match[1]?.trim() || "Image",
        attachmentId: null,
        src: destination,
      },
    });
  }

  spans.sort((left, right) => left.start - right.start || left.end - right.end);
  const taken: Span[] = [];
  for (const span of spans) {
    if (taken.some((other) => span.start < other.end && span.end > other.start)) continue;
    taken.push(span);
  }

  const parts: BotUserPart[] = [];
  let cursor = 0;
  const pushText = (value: string) => {
    const text = value.trim();
    if (text.length === 0 || isAttachmentOnlyBootstrapPrompt(text)) return;
    parts.push({ kind: "text", text });
  };
  for (const span of taken) {
    pushText(input.text.slice(cursor, span.start));
    parts.push(span.part);
    cursor = span.end;
  }
  pushText(input.text.slice(cursor));

  const quoted = new Set(
    parts.flatMap((part) => (part.kind === "quote" ? [normalizeQuote(part.citation.text)] : [])),
  );
  const visible = parts.filter(
    (part) => part.kind !== "text" || !quoted.has(normalizeQuote(part.text)),
  );

  const referenced = new Set(
    visible.flatMap((part) =>
      part.kind === "image" && part.attachmentId !== null ? [part.attachmentId] : [],
    ),
  );
  for (const attachment of attachments) {
    if (attachment.type !== "image" || referenced.has(attachment.id)) continue;
    visible.push({
      kind: "image",
      name: attachment.name,
      attachmentId: attachment.id,
      src: null,
    });
  }
  return visible;
}

function sameQuote(left: AssistantCitation, right: AssistantCitation): boolean {
  return (
    left.messageId === right.messageId && left.text === right.text && left.comment === right.comment
  );
}

/** Quotes the composer should show in full. A short chip already shows a one-line quote. */
export function composerQuoteCitations(input: {
  readonly prompt: string;
  readonly replyTo: { readonly citation: AssistantCitation } | null;
}): readonly AssistantCitation[] {
  const citations = collectAssistantCitations(input.prompt).map((match) => match.citation);
  const reply = input.replyTo?.citation;
  const promptHasReply =
    reply !== undefined &&
    (citations.some((citation) => sameQuote(citation, reply)) ||
      normalizeQuote(input.prompt).includes(normalizeQuote(reply.text)));
  const combined = reply !== undefined && !promptHasReply ? [reply, ...citations] : citations;
  const unique: AssistantCitation[] = [];
  for (const citation of combined) {
    if (unique.some((existing) => sameQuote(existing, citation))) continue;
    const comment = citation.comment?.trim() ?? "";
    if (citation.text.length > 64 || /[\r\n]/.test(citation.text) || comment.length > 0) {
      unique.push(citation);
    }
  }
  return unique;
}
