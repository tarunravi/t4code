import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

const VIDEO_IMAGE =
  /!\[(?:\\.|[^\]\\])*\]\(\s*(<[^>\r\n]+>|[^)\s]+)(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))?\s*\)/g;

export type BotMessagePart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "image"; readonly text: string }
  | { readonly kind: "video"; readonly text: string };

function videoDestination(destination: string): string {
  const trimmed = destination.trim();
  return trimmed.startsWith("<") && trimmed.endsWith(">") ? trimmed.slice(1, -1).trim() : trimmed;
}

/** Pulls images and videos out of a bot message so each one is its own part, not inside the text. */
export function partitionBotMessageMedia(source: string): readonly BotMessagePart[] {
  const parts: BotMessagePart[] = [];
  let cursor = 0;
  for (const match of source.matchAll(VIDEO_IMAGE)) {
    const destination = match[1];
    const kind =
      destination === undefined ? null : mediaKindFromPath(videoDestination(destination));
    if (kind !== "image" && kind !== "video") continue;
    const start = match.index ?? 0;
    const before = source.slice(cursor, start).trim();
    if (before.length > 0) parts.push({ kind: "text", text: before });
    parts.push({ kind, text: match[0] });
    cursor = start + match[0].length;
  }
  if (parts.length === 0) return [{ kind: "text", text: source }];
  const after = source.slice(cursor).trim();
  if (after.length > 0) parts.push({ kind: "text", text: after });
  return parts;
}

export function BotMessageStack(props: {
  readonly text: string;
  readonly className?: string;
  readonly bubbleClassName: string;
  readonly textAttributes?: Record<string, string>;
  readonly renderText: (text: string) => ReactNode;
  readonly renderMedia: (markdown: string) => ReactNode;
}) {
  const parts = partitionBotMessageMedia(props.text);
  const hasMedia = parts.some((part) => part.kind !== "text");
  if (!hasMedia) {
    return (
      <div className={props.bubbleClassName} {...props.textAttributes}>
        {props.renderText(props.text)}
      </div>
    );
  }
  const seen = new Map<string, number>();
  const keyFor = (part: BotMessagePart) => {
    const base = `${part.kind}\n${part.text}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}\n${count}`;
  };
  return (
    <div className={cn("flex min-w-0 max-w-full flex-col items-start gap-2", props.className)}>
      {parts.map((part) =>
        part.kind === "text" ? (
          <div key={keyFor(part)} className={props.bubbleClassName} {...props.textAttributes}>
            {props.renderText(part.text)}
          </div>
        ) : (
          <div key={keyFor(part)} className="max-w-full" data-bot-chat-media={part.kind}>
            {props.renderMedia(part.text)}
          </div>
        ),
      )}
    </div>
  );
}
