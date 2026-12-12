import {
  CommandId,
  MessageId,
  type AssistantCitation,
  type ChatAttachment,
  type EnvironmentId,
  type OrchestrationMessageContext,
  type OrchestrationV2ThreadShell,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  botReactionFromMessage,
  botReactionMessage,
  type BotReactionEmoji,
} from "@t3tools/client-runtime/state/bot-chat";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import {
  botDeliveryConversation,
  createBotDeliveryQuery,
  insertBotMarkers,
  projectBotDeliveries,
} from "@t3tools/client-runtime/state/bot-deliveries";
import { connectionAtomRuntime } from "~/connection/runtime";
import { useEnvironmentQuery } from "~/state/query";
import { useGT } from "gt-react";
import {
  botComputerSteps,
  botComputerTool,
  type BotComputerTool,
} from "@t3tools/client-runtime/work-log/tool-presentation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { deriveThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";

import { useAssetUrls } from "~/assets/assetUrls";
import {
  assistantCitationNavigation,
  assistantCitationRoute,
} from "~/lib/assistantCitationNavigation";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { randomUUID } from "~/lib/utils";

import { Button } from "~/components/ui/button";

import { observeResize } from "~/lib/observeResize";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import {
  useQuietBotThreadShells,
  useQuietThreadShell,
  useQuietThreadProjection,
  useThreadVisibleTurnItems,
} from "~/state/entities";
import { cn } from "~/lib/utils";
import type { PendingApproval } from "~/session-logic";

import ChatMarkdown from "../ChatMarkdown";
import { BotMessageMenu } from "./BotMessageMenu.tsx";
import { BotMessageStack } from "./botMessageMedia.tsx";
import { presentBotUserMessage, type BotUserPart } from "./botUserMessage.ts";
import { AssistantSelectionToolbar } from "../chat/AssistantSelectionToolbar";
import { PendingApprovalRow } from "../chat/TimelinePendingApprovalRow";
import { ActivityShimmerOverlay } from "../chat/TimelineRowParts";
import type { TimelineRowSharedState } from "../chat/timelineRowContext";
import { EmailDraftCard, useEmailActions } from "./EmailActionCards.tsx";
import { BotMascot } from "./BotMascot.tsx";
import { setBotSidePair, toggleBotInspector, useBotChrome } from "./botChromeStore.ts";
import { useBotPageChrome } from "./botPageChrome.tsx";
import {
  BotSideConversation,
  faceOf,
  DeliveryLine,
  MessagedLine,
  type BotFace,
} from "./BotExchangeView.tsx";
import { placeEmailCards, type ConnectorActionView } from "@t3tools/bots/connectorActions";
import {
  botChatTranscriptMarks,
  botForExchange,
  buildBotChatEntries,
  pendingBotUserTexts,
  receivedSideMessages,
  sentSideConversation,
  type BotChatEntry,
  type BotChatTool,
  type SideMessage,
} from "@t3tools/client-runtime/state/bot-chat";
import { activityOf } from "./botPose.ts";
import { botForThread, useBotRegistry, type BotCard } from "./botRegistry.ts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useBotView } from "./botViewStore.ts";
import { activityIsLive } from "@t3tools/bots/avatar";

const botDeliveries = createBotDeliveryQuery(connectionAtomRuntime);

/** Closer than this to the end, a new message keeps the chat pinned to the bottom. */
const FOLLOW_SLACK_PX = 120;

/**
 * The bot whose chat view this thread shows, or null for a normal thread.
 * Voice mode shows the voice stage instead.
 */
export function useBotChat(thread: OrchestrationV2ThreadShell | null): BotCard | null {
  const bots = useBotRegistry();
  const { voiceMode } = useBotView();
  if (thread === null || voiceMode) return null;
  return botForThread(bots, thread);
}

function computerStepLabel(tool: BotComputerTool, gt: ReturnType<typeof useGT>): string {
  switch (tool) {
    case "status":
      return gt`Checking the computer`;
    case "spaces":
      return gt`Looking for a computer`;
    case "attach":
      return gt`Starting the computer`;
    case "screenshot":
      return gt`Taking a screenshot`;
    case "act":
      return gt`Working on the computer`;
    case "shell":
      return gt`Running a command`;
    case "request_takeover":
      return gt`Asking for help`;
  }
}

const headerPillClassName =
  "absolute top-1/2 left-1/2 z-10 w-fit max-w-[min(20rem,50%)] -translate-x-1/2 -translate-y-1/2 [-webkit-app-region:no-drag]";

/**
 * The chat header: the bot's mascot and name in a pill centred over the view.
 * The pill stays the name while the bot works; the mark carries the activity.
 * On the bots page it opens the right-hand inspector. It does not open settings.
 */
export function BotChatHeader(props: {
  readonly bot: BotCard;
  readonly thread: OrchestrationV2ThreadShell;
}) {
  const gt = useGT();
  const openDrawer = useBotPageChrome();
  const { bot } = props;
  const owner = `${bot.environmentId}:${bot.threadId ?? bot.id}`;
  const side = useBotChrome(owner).side;
  const working = activityIsLive(activityOf(props.thread));
  const openInspector = () => {
    openDrawer?.();
    toggleBotInspector(owner);
  };
  if (side !== null) {
    return (
      <div className={headerPillClassName} data-bot-chat-header>
        <span className="surface-glass flex max-w-full min-w-0 items-center gap-2 rounded-full border border-border/60 px-3 py-1 text-sm text-foreground shadow-sm dark:border-foreground/25 dark:ring-1 dark:ring-foreground/15">
          <BotMascot shape={side.first.shape} color={side.first.color} size={20} />
          <span className="truncate font-medium">{side.first.name}</span>
          <span aria-hidden className="text-muted-foreground">
            ↔
          </span>
          <BotMascot shape={side.second.shape} color={side.second.color} size={20} />
          <span className="truncate font-medium">{side.second.name}</span>
        </span>
      </div>
    );
  }
  return (
    <Button
      variant="glass-pill"
      size="sm-pill"
      className={headerPillClassName}
      aria-label={gt`${{ name: bot.name }}`}
      data-bot-chat-header
      onClick={openInspector}
    >
      <BotMascot shape={bot.shape} color={bot.color} size={22} dancing={working} />
      <span className="truncate text-sm font-medium text-foreground">{bot.name}</span>
    </Button>
  );
}

function ComputerSteps(props: {
  readonly items: ReadonlyArray<{ readonly item: Parameters<typeof botComputerSteps>[0][number] }>;
}) {
  const gt = useGT();
  const steps = botComputerSteps(props.items.map((row) => row.item));
  const running = [...steps].reverse().find((step) => step.running) ?? null;
  const shots = steps.filter((step) => step.imageUrl !== null);
  if (running === null && shots.length === 0) return null;
  return (
    <>
      {shots.map((step) => (
        <img
          key={step.id}
          data-bot-computer-shot
          alt={computerStepLabel(step.tool, gt)}
          src={step.imageUrl ?? undefined}
          className="max-w-sm rounded-2xl"
        />
      ))}
      {running === null ? null : (
        <ShimmerLine computer>{computerStepLabel(running.tool, gt)}</ShimmerLine>
      )}
    </>
  );
}

function stepLabel(tool: BotChatTool, gt: ReturnType<typeof useGT>): string {
  if (tool.phrase !== null) return tool.phrase;
  const action = tool.action.trim();
  switch (tool.kind) {
    case "shell":
      return action === "" ? gt`Running a command` : gt`Running ${{ command: action }}`;
    case "edit":
      return action === "" ? gt`Editing a file` : gt`Editing ${{ file: action }}`;
    case "search":
      return action === "" ? gt`Searching files` : gt`Searching for ${{ query: action }}`;
    case "web":
      return action === "" ? gt`Searching the web` : gt`Searching the web for ${{ query: action }}`;
    case "tool":
      return action === "" ? gt`Working` : gt`Using ${{ name: action }}`;
  }
}

/** A step that is still running. Finished commands stay out of the conversation. */
function LiveWorkLine(props: {
  readonly entry: Extract<BotChatEntry, { kind: "tools" }>;
  readonly bot: BotCard;
}) {
  const gt = useGT();
  const running = props.entry.tools.filter(
    (tool) => tool.state === "running" && botComputerTool(tool.name) === null,
  );
  if (running.length === 0) return null;
  return (
    <>
      {running.map((tool) => (
        <div key={tool.id} className="flex items-center gap-2 px-1" data-bot-working-line>
          <BotMascot shape={props.bot.shape} color={props.bot.color} size={22} dancing />
          <p className="min-w-0 truncate text-sm text-muted-foreground">{stepLabel(tool, gt)}</p>
        </div>
      ))}
    </>
  );
}

/** One short line whose letters catch a moving highlight, the way a live step does in the thread. */
function ShimmerLine(props: { readonly children: ReactNode; readonly computer?: boolean }) {
  return (
    <p
      ref={observeVisibleAnimation}
      data-bot-computer-step={props.computer ? "" : undefined}
      className="relative w-fit max-w-full overflow-hidden px-1 text-sm text-muted-foreground"
    >
      <span>{props.children}</span>
      <ActivityShimmerOverlay>{props.children}</ActivityShimmerOverlay>
    </p>
  );
}

/** One step, named by what it did. A sentence title is used as written. */
/**
 * A run of tool calls as one quiet status line that opens to the steps.
 * The bots page never opens it: the step list is the normal thread's work log.
 */
function entriesHaveRunningTool(entries: readonly BotChatEntry[]): boolean {
  return entries.some(
    (entry) => entry.kind === "tools" && entry.tools.some((tool) => tool.state === "running"),
  );
}

function HandlingLine(props: { readonly bot: BotCard }) {
  const gt = useGT();
  return (
    <div className="flex items-center gap-2 px-1" data-bot-working-line>
      <BotMascot shape={props.bot.shape} color={props.bot.color} size={22} dancing />
      <p className="text-sm text-muted-foreground">{gt`Handling it`}</p>
    </div>
  );
}

const OPTION_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function BotQuestionCard(props: {
  readonly prompt: ThreadPendingUserInput;
  readonly disabled: boolean;
  readonly onAnswer: (questionId: string, optionValue: string) => boolean;
  readonly onAdvance: () => void;
}) {
  const gt = useGT();
  const [index, setIndex] = useState(0);
  const question = props.prompt.questions[index] ?? props.prompt.questions[0];
  if (question === undefined) return null;
  const choose = (value: string) => {
    if (props.disabled) return;
    if (!props.onAnswer(question.id, value)) return;
    if (question.multiSelect) return;
    window.setTimeout(() => props.onAdvance(), 0);
    if (index + 1 < props.prompt.questions.length) setIndex(index + 1);
  };
  return (
    <div
      className="w-full max-w-md rounded-2xl border border-border bg-card px-4 py-3 shadow-sm"
      data-bot-question={props.prompt.requestId}
    >
      <p className="text-sm font-medium text-foreground">{question.question}</p>
      <div className="mt-3 flex flex-col gap-1" role="listbox" aria-label={question.question}>
        {question.options.map((option, optionIndex) => (
          <button
            key={option.value ?? option.label}
            type="button"
            role="option"
            disabled={props.disabled}
            className="flex items-center gap-3 rounded-xl px-2 py-2 text-left text-sm hover:bg-accent disabled:opacity-50"
            onClick={() => choose(option.value ?? option.label)}
          >
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">
              {OPTION_LETTERS[optionIndex] ?? optionIndex + 1}
            </span>
            <span className="min-w-0">
              <span className="block">{option.label}</span>
              {option.description === "" ? null : (
                <span className="block text-xs text-muted-foreground">{option.description}</span>
              )}
            </span>
          </button>
        ))}
      </div>
      {props.prompt.questions.length > 1 ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {gt`${{ current: index + 1 }} of ${{ total: props.prompt.questions.length }}`}
        </p>
      ) : null}
    </div>
  );
}

function Row(props: { readonly side: "start" | "end" | "center"; readonly children: ReactNode }) {
  return (
    <div
      className={cn(
        "flex w-full min-w-0",
        props.side === "end" && "justify-end",
        props.side === "center" && "justify-center",
      )}
    >
      {props.children}
    </div>
  );
}

function ReactionMark(props: { readonly emoji: BotReactionEmoji }) {
  return (
    <span
      data-bot-reaction
      className="absolute -top-2.5 -right-2.5 flex size-7 items-center justify-center rounded-full bg-popover text-base shadow-md"
    >
      {props.emoji}
    </span>
  );
}

/** The quoted words, linked to the message they came from. The citation URL stays off the text. */
function BotQuote(props: { readonly citation: AssistantCitation }) {
  const gt = useGT();
  const navigate = useNavigate();
  const sourceThread = useQuietThreadShell(
    scopeThreadRef(props.citation.environmentId, props.citation.threadId),
  );
  const route = assistantCitationRoute(props.citation, sourceThread);
  const label = props.citation.text.replace(/\s+/g, " ");
  return (
    <div
      data-bot-chat-quote
      className="w-fit max-w-[85%] rounded-3xl bg-bot-quote-surface px-4 py-3 text-left text-sm leading-relaxed text-bot-quote-foreground"
    >
      <Link
        {...route}
        data-markdown-copy={serializeAssistantCitation(props.citation)}
        className="block whitespace-pre-wrap text-inherit no-underline"
        aria-label={gt`Go to quoted response: ${{ label }}`}
        onClick={(event) => {
          if (
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          ) {
            return;
          }
          event.preventDefault();
          void navigate(assistantCitationNavigation(props.citation, sourceThread));
        }}
      >
        {props.citation.text}
      </Link>
    </div>
  );
}

/** Delivered or Seen, under a peach reply. Absent unless the message already has that state. */
function QuoteReplyReceipt(props: { readonly receipt: "delivered" | "seen" }) {
  const gt = useGT();
  return (
    <p
      data-bot-chat-receipt={props.receipt}
      className="mt-1 pe-2 text-xs text-bot-receipt-foreground"
    >
      {props.receipt === "seen" ? gt`Seen` : gt`Delivered`}
    </p>
  );
}

function BotUserImages(props: {
  readonly environmentId: EnvironmentId;
  readonly parts: ReadonlyArray<Extract<BotUserPart, { kind: "image" }>>;
}) {
  const resources = props.parts.flatMap((part) =>
    part.src !== null || part.attachmentId === null
      ? []
      : [
          {
            _tag: "attachment" as const,
            attachmentId: part.attachmentId,
          },
        ],
  );
  const urls = useAssetUrls(props.environmentId, resources);
  const srcByAttachment = new Map<string, string | null>();
  let urlIndex = 0;
  for (const part of props.parts) {
    if (part.src !== null || part.attachmentId === null) continue;
    srcByAttachment.set(part.attachmentId, urls[urlIndex] ?? null);
    urlIndex += 1;
  }
  if (props.parts.length === 0) return null;
  const seen = new Map<string, number>();
  return (
    <>
      {props.parts.map((part) => {
        const src =
          part.src ??
          (part.attachmentId === null ? null : (srcByAttachment.get(part.attachmentId) ?? null));
        const base = part.attachmentId ?? part.src ?? part.name;
        const count = seen.get(base) ?? 0;
        seen.set(base, count + 1);
        const key = count === 0 ? base : `${base}\n${count}`;
        return src === null ? (
          <p key={key} data-bot-chat-image={part.name} className="text-xs text-muted-foreground">
            {part.name}
          </p>
        ) : (
          <img
            key={key}
            data-bot-chat-image={part.name}
            alt={part.name}
            src={src}
            className="max-h-64 max-w-full rounded-2xl object-contain"
          />
        );
      })}
    </>
  );
}

function UserBubble(props: {
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly context?: OrchestrationMessageContext | undefined;
  readonly environmentId: EnvironmentId;
  readonly reaction?: BotReactionEmoji | undefined;
  readonly receipt?: "delivered" | "seen" | undefined;
}) {
  // The bots page is a messenger: a short line is a black pill. A reply to a
  // quote is two bubbles: the quoted words on the left, the person's words on the right.
  // A bot thread opened anywhere else keeps the primary bubble for an ordinary line.
  const onPage = useBotPageChrome() !== null;
  const parts = presentBotUserMessage({
    text: props.text,
    attachments: props.attachments,
    context: props.context,
  });
  const images = parts.filter((part) => part.kind === "image");
  const quotes = parts.filter((part) => part.kind === "quote");
  const texts = parts.filter((part) => part.kind === "text");
  // A short line can stay a pill. A longer line stays a rounded bubble.
  const shortText =
    texts.length > 0 && texts.every((part) => !part.text.includes("\n") && part.text.length <= 180);
  const wordKeys = new Map<string, number>();
  const keyed = (base: string) => {
    const count = wordKeys.get(base) ?? 0;
    wordKeys.set(base, count + 1);
    return count === 0 ? base : `${base}\n${count}`;
  };
  const reaction = props.reaction === undefined ? null : <ReactionMark emoji={props.reaction} />;
  if (quotes.length > 0) {
    const replyPieces = [
      ...quotes.flatMap((part) => {
        const comment = part.citation.comment?.trim() ?? "";
        return comment.length === 0
          ? []
          : [{ key: keyed(`comment\n${comment}`), text: comment, comment: true as const }];
      }),
      ...texts.map((part) => ({ key: keyed(part.text), text: part.text, comment: false as const })),
    ];
    const firstReply = replyPieces[0];
    const oneLine =
      firstReply !== undefined &&
      replyPieces.length === 1 &&
      !firstReply.text.includes("\n") &&
      firstReply.text.length <= 180;
    return (
      <>
        {images.length === 0 ? null : (
          <Row side="end">
            <div className="flex max-w-[80%] flex-col items-end gap-2">
              <BotUserImages environmentId={props.environmentId} parts={images} />
            </div>
          </Row>
        )}
        {quotes.map((part, index) => (
          <Row side="start" key={keyed(serializeAssistantCitation(part.citation))}>
            <div className="relative">
              <BotQuote citation={part.citation} />
              {replyPieces.length === 0 && index === quotes.length - 1 ? reaction : null}
            </div>
          </Row>
        ))}
        {replyPieces.length === 0 ? null : (
          <Row side="end">
            <div className="flex max-w-[80%] flex-col items-end">
              <div className="relative">
                <div
                  className={cn(
                    "min-w-0 bg-bot-quote-reply-surface px-4 py-2.5 text-sm break-words text-bot-quote-reply-foreground",
                    oneLine ? "rounded-full px-5" : "rounded-3xl",
                  )}
                  data-bot-chat-user
                  data-bot-chat-quote-reply=""
                >
                  <div className="flex flex-col gap-2">
                    {replyPieces.map((piece) => (
                      <p
                        key={piece.key}
                        className="whitespace-pre-wrap"
                        {...(piece.comment ? { "data-bot-chat-quote-comment": "" } : {})}
                      >
                        {piece.text}
                      </p>
                    ))}
                  </div>
                </div>
                {reaction}
              </div>
              {props.receipt === undefined ? null : <QuoteReplyReceipt receipt={props.receipt} />}
            </div>
          </Row>
        )}
      </>
    );
  }
  return (
    <Row side="end">
      <div className="relative flex max-w-[80%] flex-col items-end gap-2">
        <BotUserImages environmentId={props.environmentId} parts={images} />
        {texts.length === 0 ? null : (
          <div
            className={cn(
              "min-w-0 px-3.5 py-2 text-sm break-words",
              onPage && shortText
                ? "rounded-full bg-black px-4 text-white"
                : onPage
                  ? "max-w-full rounded-2xl bg-black px-4 py-2.5 text-white"
                  : "rounded-2xl rounded-br-md bg-primary text-primary-foreground",
            )}
            data-bot-chat-user
          >
            <div className="flex flex-col gap-2">
              {texts.map((part) => (
                <p key={keyed(part.text)} className="whitespace-pre-wrap">
                  {part.text}
                </p>
              ))}
            </div>
          </div>
        )}
        {reaction}
      </div>
    </Row>
  );
}

function BotReply(props: {
  readonly text: string;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef | null;
  readonly streaming: boolean;
  readonly itemId: string;
  readonly reaction?: BotReactionEmoji | undefined;
}) {
  const onPage = useBotPageChrome() !== null;
  const markdown = (text: string) => (
    <ChatMarkdown
      text={text}
      cwd={props.cwd}
      threadRef={props.threadRef ?? undefined}
      isStreaming={props.streaming}
      streamingId={props.itemId}
    />
  );
  return (
    <Row side="start">
      <div className="relative max-w-[85%]">
        <BotMessageStack
          className="max-w-full"
          text={props.text}
          bubbleClassName={cn(
            "max-w-full min-w-0 px-3.5 py-2 text-sm [&_pre]:max-w-full",
            onPage ? "rounded-3xl" : "rounded-2xl rounded-bl-md bg-message text-message-foreground",
          )}
          textAttributes={{
            "data-bot-chat-reply": "",
            ...(props.threadRef === null
              ? {}
              : {
                  "data-assistant-citation-source": MessageId.make(props.itemId),
                  "data-assistant-citation-environment": props.threadRef.environmentId,
                  "data-assistant-citation-thread": props.threadRef.threadId,
                }),
          }}
          renderText={markdown}
          renderMedia={markdown}
        />
        {props.reaction === undefined ? null : <ReactionMark emoji={props.reaction} />}
      </div>
    </Row>
  );
}

/** Which side conversation covers the chat: one this bot started, or one another bot started. */
type SideView =
  | { readonly kind: "delivery"; readonly messageId: string }
  | { readonly kind: "sent"; readonly exchangeId: string }
  | { readonly kind: "received"; readonly senderBotId: string };

function EntryView(props: {
  readonly entry: BotChatEntry;
  readonly bot: BotCard;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId;
  readonly bots: readonly BotCard[];
  readonly senderOf: (threadId: string) => BotCard | null;
  readonly onOpenSide: (view: SideView) => void;
  readonly reactionFor: (messageId: string) => BotReactionEmoji | undefined;
  readonly onReact: (messageId: string, emoji: BotReactionEmoji) => void;
}) {
  const { entry } = props;
  switch (entry.kind) {
    case "user":
      return (
        <BotMessageMenu
          text={entry.text}
          itemId={entry.id}
          threadRef={props.threadRef}
          onReact={(emoji) => props.onReact(entry.id, emoji)}
        >
          <UserBubble
            text={entry.text}
            attachments={entry.attachments}
            context={entry.context}
            environmentId={props.environmentId}
            reaction={props.reactionFor(entry.id)}
            receipt={entry.receipt}
          />
        </BotMessageMenu>
      );
    case "inbound": {
      const sender = props.senderOf(entry.senderThreadId);
      // A thread that is no bot's, such as a helper's, keeps the plain bubble.
      if (sender === null) {
        return (
          <BotMessageMenu
            text={entry.text}
            itemId={entry.id}
            threadRef={props.threadRef}
            onReact={(emoji) => props.onReact(entry.id, emoji)}
          >
            <UserBubble
              text={entry.text}
              environmentId={props.environmentId}
              reaction={props.reactionFor(entry.id)}
            />
          </BotMessageMenu>
        );
      }
      return (
        <DeliveryLine
          peer={sender}
          received
          onOpen={() => props.onOpenSide({ kind: "received", senderBotId: sender.id })}
        />
      );
    }
    case "messaged": {
      const target = faceOf(
        botForExchange(props.bots, entry.exchange),
        entry.exchange.targetName ?? entry.exchange.target,
      );
      return (
        <MessagedLine
          exchange={entry.exchange}
          target={target}
          onOpen={() => props.onOpenSide({ kind: "sent", exchangeId: entry.exchange.id })}
        />
      );
    }
    case "bot":
      return (
        <BotMessageMenu
          text={entry.text}
          itemId={entry.itemId}
          threadRef={props.threadRef}
          onReact={(emoji) => props.onReact(entry.itemId, emoji)}
        >
          <BotReply
            text={entry.text}
            cwd={props.cwd}
            threadRef={props.threadRef}
            streaming={entry.streaming}
            itemId={entry.itemId}
            reaction={props.reactionFor(entry.itemId)}
          />
        </BotMessageMenu>
      );
    case "tools":
      return (
        <Row side="start">
          <LiveWorkLine entry={entry} bot={props.bot} />
        </Row>
      );
    case "helpers":
      return null;
    case "notice":
      return (
        <Row side="center">
          <p
            className={cn(
              "max-w-[85%] text-center text-xs",
              entry.tone === "error" ? "text-destructive" : "text-muted-foreground",
            )}
            data-bot-chat-notice
          >
            {entry.text}
          </p>
        </Row>
      );
  }
}

/** The bot whose thread sent a message: its main thread, or any thread tagged with it. */
function senderLookup(
  bots: readonly BotCard[],
  shells: ReadonlyArray<Pick<EnvironmentThreadShell, "source">>,
) {
  return (threadId: string): BotCard | null => {
    const byMain = bots.find((bot) => bot.threadId === threadId);
    if (byMain !== undefined) return byMain;
    const botId = shells.find(
      ({ source }) =>
        source.id === threadId &&
        source.lineage.relationshipToParent === null &&
        !source.delegatedFrom,
    )?.source.managedByBotId;
    return botId === undefined ? null : (bots.find((bot) => bot.id === botId) ?? null);
  };
}

/**
 * The side conversation's two bots and messages. Sent: every exchange with that
 * bot from this chat. Received: each message from that bot and this bot's reply.
 */
function sideConversation(input: {
  readonly view: Exclude<SideView, { kind: "delivery" }>;
  readonly bot: BotCard;
  readonly bots: readonly BotCard[];
  readonly entries: readonly BotChatEntry[];
  readonly senderOf: (threadId: string) => BotCard | null;
  readonly working: boolean;
}): { first: BotFace; second: BotFace; messages: SideMessage[] } | null {
  const { view, entries } = input;
  if (view.kind === "sent") {
    const sent = sentSideConversation(entries, view.exchangeId);
    if (sent === null) return null;
    return {
      first: input.bot,
      second: faceOf(
        botForExchange(input.bots, sent.anchor),
        sent.anchor.targetName ?? sent.anchor.target,
      ),
      messages: sent.messages,
    };
  }
  const sender = input.bots.find((bot) => bot.id === view.senderBotId);
  if (sender === undefined) return null;
  const messages = receivedSideMessages(
    entries,
    (threadId) => input.senderOf(threadId)?.id === sender.id,
    input.working,
  );
  return { first: sender, second: input.bot, messages };
}

/** One key per copy, so two identical lines both stay mounted. */
function keyedPendingUserTexts(
  texts: readonly string[],
): Array<{ readonly key: string; readonly text: string }> {
  const seen = new Map<string, number>();
  return texts.map((text) => {
    const count = seen.get(text) ?? 0;
    seen.set(text, count + 1);
    const key = count === 0 ? text : `${text}\n${count}`;
    return { text, key: `pending-user:${key}` };
  });
}

/**
 * A bot's conversation as a messenger-style chat: the user's messages on the
 * right, the bot's replies on the left, tool calls folded into one-line results
 * and helpers credited inline. It reads the same thread data as the normal
 * timeline; only the presentation differs.
 */
export function BotChatTimeline(
  props: {
    readonly bot: BotCard;
    readonly thread: OrchestrationV2ThreadShell;
    readonly threadRef: ScopedThreadRef | null;
    readonly cwd: string | undefined;
    /** Space the composer overlay covers at the bottom. */
    readonly bottomInset: number;
    readonly pendingApprovals: ReadonlyArray<PendingApproval>;
    readonly heldApprovalRequestIds: ReadonlySet<string>;
    readonly pendingQuestion: ThreadPendingUserInput | null;
    readonly onAnswerQuestion: (questionId: string, optionValue: string) => boolean;
    readonly onAdvanceQuestion: () => void;
    readonly onCiteSelection?: (
      citation: AssistantCitation,
      sourceAnchor: AssistantCitationSourceAnchor,
    ) => boolean;
    /** Sends ChatView is still holding before the thread shows them. */
    readonly optimisticMessages: ReadonlyArray<{ readonly text: string }>;
  } & Pick<
    TimelineRowSharedState,
    "respondingRequestIds" | "canOperateThread" | "onRespondToApproval"
  >,
) {
  const gt = useGT();
  const items = useThreadVisibleTurnItems(props.threadRef);
  const projection = useQuietThreadProjection(props.threadRef)?.projection ?? null;
  const { environmentId, handle } = props.bot;
  const bots = useBotRegistry().filter((bot) => bot.environmentId === environmentId);
  const index = useEnvironmentQuery(botDeliveries(environmentId, handle, props.thread.id));
  const projected = projectBotDeliveries(index.data?.exchanges ?? [], props.thread.id, bots);
  const chatItems = projected.markers.length > 0 ? items.filter(projected.keep) : items;
  const entries = buildBotChatEntries(chatItems);
  // A send during a running turn is queued or still optimistic, and this
  // transcript only reads visible turn items. Keep the person's line until then.
  const queuedUserTexts =
    projection === null
      ? []
      : deriveThreadQueueWorkflowState(projection)
          .queuedRuns.filter((run) => !projected.incoming.has(run.messageId))
          .map((run) => run.text);
  const pendingUserTexts = pendingBotUserTexts(
    entries,
    [...queuedUserTexts, ...props.optimisticMessages.map((message) => message.text)].filter(
      // A reaction never becomes a user entry, so it would stay as its own bubble.
      (text) => botReactionFromMessage(text) === null,
    ),
  );
  const pendingBubbles = keyedPendingUserTexts(pendingUserTexts);
  const email = useEmailActions({
    environmentId: props.bot.environmentId,
    handle: props.bot.handle,
    threadId: props.thread.id,
  });
  const markAt = new Map(botChatTranscriptMarks(chatItems).map((mark) => [mark.id, mark.atMs]));
  const rows = entries.map((entry) => ({
    kind: "entry" as const,
    id: entry.id,
    atMs: markAt.get(entry.id) ?? 0,
    entry,
  }));
  const placed = placeEmailCards(
    [
      ...insertBotMarkers(rows, markAt, projected.markers, (marker) => ({
        kind: "delivery" as const,
        ...marker,
      })),
      ...pendingBubbles.map((bubble) => ({
        kind: "pending" as const,
        id: bubble.key,
        atMs: Number.MAX_SAFE_INTEGER,
        text: bubble.text,
      })),
    ],
    email.actions,
  );
  const composerDrafts = placed.flatMap((slot) =>
    slot.kind === "email" && slot.place === "composer" ? [slot.action] : [],
  );
  const transcript = placed.filter(
    (slot) => slot.kind === "message" || slot.place === "transcript",
  );
  const emailCard = (action: ConnectorActionView) => (
    <EmailDraftCard
      key={action.id}
      action={action}
      busy={email.busyId === action.id}
      canSend={props.canOperateThread}
      onDecline={() => void email.post("action-decline", action.id)}
      onSave={(draft) => email.save(action.id, draft)}
      onSend={() => void email.post("action-send", action.id)}
    />
  );
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [pendingReactions, setPendingReactions] = useState(
    () => new Map<string, BotReactionEmoji>(),
  );
  const reactions = new Map<string, BotReactionEmoji>();
  for (const { item } of items) {
    if (item.type !== "user_message") continue;
    const reaction = botReactionFromMessage(item.text);
    if (reaction !== null) reactions.set(reaction.messageId, reaction.emoji);
  }
  for (const [messageId, emoji] of pendingReactions) reactions.set(messageId, emoji);
  const reactTo = (messageId: string, emoji: BotReactionEmoji) => {
    const threadRef = props.threadRef;
    if (threadRef === null || reactions.get(messageId) === emoji) return;
    setPendingReactions((current) => new Map(current).set(messageId, emoji));
    void startTurn({
      environmentId: threadRef.environmentId,
      input: {
        commandId: CommandId.make(randomUUID()),
        threadId: threadRef.threadId,
        createdAt: new Date().toISOString(),
        message: {
          messageId: MessageId.make(randomUUID()),
          role: "user",
          text: botReactionMessage(emoji, messageId),
          attachments: [],
        },
        modelSelection: props.thread.modelSelection,
        runtimeMode: props.thread.runtimeMode,
        interactionMode: props.thread.interactionMode,
        titleSeed: emoji === "👍" ? "Thumbs up" : "Thumbs down",
      },
    }).then((result) => {
      if (result._tag !== "Failure") return;
      setPendingReactions((current) => {
        const next = new Map(current);
        if (next.get(messageId) === emoji) next.delete(messageId);
        return next;
      });
    });
  };
  const working = activityIsLive(activityOf(props.thread));
  const botShells = useQuietBotThreadShells();
  const senderOf = senderLookup(
    bots.filter((bot) => bot.id !== props.bot.id),
    botShells.filter((shell) => shell.environmentId === environmentId),
  );
  const [sideView, setSideView] = useState<SideView | null>(null);
  const detail = useEnvironmentQuery(
    sideView?.kind === "delivery"
      ? botDeliveries(environmentId, handle, props.thread.id, sideView.messageId)
      : null,
  );
  const side =
    sideView === null
      ? null
      : sideView.kind === "delivery"
        ? botDeliveryConversation(
            bots,
            detail.data?.exchanges[0] ??
              index.data?.exchanges.find((entry) => entry.messageId === sideView.messageId),
          )
        : sideConversation({ view: sideView, bot: props.bot, bots, entries, senderOf, working });
  const sideFirst = side?.first;
  const sideSecond = side?.second;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the two-bot header pill synced with the open side conversation without mutating external store during render
  useEffect(() => {
    setBotSidePair(
      sideFirst === undefined || sideSecond === undefined
        ? null
        : {
            first: { name: sideFirst.name, shape: sideFirst.shape, color: sideFirst.color },
            second: { name: sideSecond.name, shape: sideSecond.shape, color: sideSecond.color },
          },
    );
  }, [sideFirst, sideSecond]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the two-bot header when this chat unmounts
  useEffect(() => () => setBotSidePair(null), []);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const followRef = useRef(true);
  // New messages and streamed text grow the content; while the reader is at the
  // bottom, each growth keeps the newest line in view.
  const followContent = (content: HTMLDivElement | null) => {
    if (content === null) return;
    return observeResize(content, () => {
      const element = scrollRef.current;
      if (element !== null && followRef.current) element.scrollTop = element.scrollHeight;
    });
  };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {props.threadRef !== null && props.onCiteSelection ? (
        <AssistantSelectionToolbar
          viewport={viewport}
          threadRef={props.threadRef}
          onCite={props.onCiteSelection}
          citeLabel={gt`Add to chat`}
        />
      ) : null}
      <div
        ref={(node) => {
          scrollRef.current = node;
          setViewport((current) => (current === node ? current : node));
        }}
        role="region"
        className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto scrollbar-gutter-both"
        aria-label={gt`Conversation with ${{ name: props.bot.name }}`}
        data-bot-chat
        data-assistant-citation-viewport="true"
        onScroll={(event) => {
          const element = event.currentTarget;
          followRef.current =
            element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_SLACK_PX;
        }}
      >
        <div
          ref={followContent}
          data-bot-chat-transcript=""
          className="chat-content-lane flex min-w-0 flex-col gap-3 pt-4"
          style={{ paddingBottom: props.bottomInset + 16 }}
        >
          {transcript.length === 0 ? (
            <div className="flex flex-col items-center gap-2 pt-16 text-center">
              <BotMascot
                shape={props.bot.shape}
                color={props.bot.color}
                size={56}
                working={working}
              />
              <p className="text-sm text-muted-foreground">
                {gt`Say hi to ${{ name: props.bot.name }}.`}
              </p>
            </div>
          ) : (
            transcript.map((slot) => {
              if (slot.kind === "email") return emailCard(slot.action);
              if (slot.message.kind === "delivery") {
                const { id, messageId, peer, received } = slot.message;
                return (
                  <DeliveryLine
                    key={id}
                    peer={peer}
                    received={received}
                    onOpen={() => setSideView({ kind: "delivery", messageId })}
                  />
                );
              }
              if (slot.message.kind === "pending") {
                return (
                  <UserBubble
                    key={slot.message.id}
                    text={slot.message.text}
                    environmentId={props.threadRef?.environmentId ?? props.bot.environmentId}
                  />
                );
              }
              return (
                <EntryView
                  key={slot.message.entry.id}
                  entry={slot.message.entry}
                  bot={props.bot}
                  cwd={props.cwd}
                  threadRef={props.threadRef}
                  environmentId={props.threadRef?.environmentId ?? props.bot.environmentId}
                  bots={bots}
                  senderOf={senderOf}
                  onOpenSide={setSideView}
                  reactionFor={(messageId) => reactions.get(messageId)}
                  onReact={reactTo}
                />
              );
            })
          )}
          {composerDrafts.map(emailCard)}
          <ComputerSteps items={items} />
          {props.pendingQuestion === null ? null : (
            <BotQuestionCard
              key={props.pendingQuestion.requestId}
              prompt={props.pendingQuestion}
              disabled={!props.canOperateThread}
              onAnswer={props.onAnswerQuestion}
              onAdvance={props.onAdvanceQuestion}
            />
          )}
          {working && !entriesHaveRunningTool(entries) && props.pendingQuestion === null ? (
            <HandlingLine bot={props.bot} />
          ) : null}
          {props.pendingApprovals
            .filter((approval) => !props.heldApprovalRequestIds.has(approval.requestId))
            .map((approval) => (
              <PendingApprovalRow
                key={approval.requestId}
                approval={approval}
                respondingRequestIds={props.respondingRequestIds}
                canOperateThread={props.canOperateThread}
                onRespondToApproval={props.onRespondToApproval}
              />
            ))}
        </div>
      </div>
      {side === null ? null : (
        <BotSideConversation
          first={side.first}
          second={side.second}
          messages={side.messages}
          loading={detail.isPending}
          cwd={props.cwd}
          bottomInset={props.bottomInset}
          onClose={() => setSideView(null)}
        />
      )}
      {/* The composer floats over the chat; the fade keeps messages from showing around it. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-background from-60% to-transparent"
        style={{ height: props.bottomInset }}
      />
    </div>
  );
}
