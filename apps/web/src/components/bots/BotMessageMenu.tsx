import { MessageId, TurnItemId, type ScopedThreadRef } from "@t3tools/contracts";
import { BOT_REACTIONS, type BotReactionEmoji } from "@t3tools/client-runtime/state/bot-chat";
import { useGT } from "gt-react";
import { useEffect, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useComposerDraftStore } from "~/composerDraftStore";
import { responseContextRecord } from "~/lib/composerContextRecords";

/**
 * Right-click a bot message: a thumbs up or thumbs down, or Reply. The emoji
 * stays on the message. Reply quotes it in the composer.
 */
export function BotMessageMenu(props: {
  readonly text: string;
  readonly itemId: string;
  readonly threadRef: ScopedThreadRef | null;
  readonly onReact?: (emoji: BotReactionEmoji) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const [point, setPoint] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const text = props.text.trim();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the menu is a window listener: close it on outside press, Escape, or scroll
  useEffect(() => {
    if (point === null) return;
    const close = () => setPoint(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
    };
  }, [point]);

  const reply = () => {
    const threadRef = props.threadRef;
    if (threadRef === null || text.length === 0) return;
    const clipped = text.slice(0, 8_000);
    useComposerDraftStore.getState().setReplyTo(
      threadRef,
      responseContextRecord({
        citation: {
          version: 1,
          environmentId: threadRef.environmentId,
          threadId: threadRef.threadId,
          messageId: MessageId.make(props.itemId),
          text: clipped,
          start: 0,
          end: clipped.length,
          prefix: "",
          suffix: "",
        },
        itemId: TurnItemId.make(props.itemId),
        subagents: [],
      }),
    );
    setPoint(null);
  };

  const onContextMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    setPoint({ x: event.clientX, y: event.clientY });
  };

  const left = point === null ? 0 : Math.max(8, Math.min(point.x, window.innerWidth - 220));
  const top = point === null ? 0 : Math.max(8, Math.min(point.y, window.innerHeight - 160));

  return (
    <div className="contents" onContextMenu={onContextMenu}>
      {props.children}
      {point === null
        ? null
        : createPortal(
            <div
              role="menu"
              data-bot-message-menu
              className="fixed z-50 w-44 overflow-hidden rounded-xl border border-border bg-popover text-sm text-popover-foreground shadow-lg"
              style={{ left, top }}
              onMouseDown={(event) => event.stopPropagation()}
            >
              {props.onReact === undefined ? null : (
                <div className="flex items-center justify-center gap-1 border-b border-border px-2 py-1.5">
                  {BOT_REACTIONS.map((reaction) => (
                    <button
                      key={reaction.emoji}
                      type="button"
                      aria-label={reaction.name === "thumbs up" ? gt`Thumbs up` : gt`Thumbs down`}
                      className="flex size-8 items-center justify-center rounded-full text-base hover:bg-muted"
                      onClick={() => {
                        props.onReact?.(reaction.emoji);
                        setPoint(null);
                      }}
                    >
                      {reaction.emoji}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                role="menuitem"
                className="flex w-full px-3 py-1.5 text-left hover:bg-muted disabled:opacity-40"
                disabled={props.threadRef === null || text.length === 0}
                onClick={reply}
              >
                {gt`Reply`}
              </button>
            </div>,
            document.body,
          )}
    </div>
  );
}
