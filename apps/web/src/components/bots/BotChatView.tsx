import {
  MessageId,
  type AssistantCitation,
  type OrchestrationV2ThreadShell,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronRightIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import {
  botComputerSteps,
  botComputerTool,
  type BotComputerTool,
} from "@t3tools/client-runtime/work-log/tool-presentation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";

import { observeResize } from "~/lib/observeResize";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { useQuietBotThreadShells, useThreadVisibleTurnItems } from "~/state/entities";
import { cn } from "~/lib/utils";
import type { PendingApproval } from "~/session-logic";

import ChatMarkdown from "../ChatMarkdown";
import { BotMessageStack } from "./botMessageMedia.tsx";
import { AssistantSelectionToolbar } from "../chat/AssistantSelectionToolbar";
import { PendingApprovalRow } from "../chat/TimelinePendingApprovalRow";
import { ActivityShimmerOverlay } from "../chat/TimelineRowParts";
import type { TimelineRowSharedState } from "../chat/timelineRowContext";
import { EmailActionCards } from "./EmailActionCards.tsx";
import { BotMascot } from "./BotMascot.tsx";
import { setBotSidePair, toggleBotInspector, useBotChrome } from "./botChromeStore.ts";
import { useBotPageChrome } from "./botPageChrome.tsx";
import {
  BotSideConversation,
  faceOf,
  InboundMessage,
  MessagedLine,
  type BotFace,
} from "./BotExchangeView.tsx";
import {
  botForExchange,
  buildBotChatEntries,
  helperNames,
  receivedSideMessages,
  sentSideConversation,
  type BotChatEntry,
  type BotChatHelper,
  type BotChatStepState,
  type BotChatTool,
  type SideMessage,
  workedSeconds,
} from "@t3tools/client-runtime/state/bot-chat";
import { activityOf } from "./botPose.ts";
import { botForThread, useBotRegistry, type BotCard } from "./botRegistry.ts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useBotView } from "./botViewStore.ts";
import { activityIsLive } from "@t3tools/bots/avatar";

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

function StepIcon(props: { readonly state: BotChatStepState }) {
  if (props.state === "running") {
    return <LoaderCircleIcon aria-hidden className="size-3.5 shrink-0 animate-spin text-info" />;
  }
  if (props.state === "failed") {
    return <XIcon aria-hidden className="size-3.5 shrink-0 text-destructive" />;
  }
  return <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />;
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
function stepLabel(tool: BotChatTool, gt: ReturnType<typeof useGT>): string {
  if (tool.phrase !== null) return tool.phrase;
  const action = tool.action.trim();
  const running = tool.state === "running";
  switch (tool.kind) {
    case "shell":
      if (action === "") return running ? gt`Running a command` : gt`Ran a command`;
      return running ? gt`Running ${{ command: action }}` : gt`Ran ${{ command: action }}`;
    case "edit":
      if (action === "") return running ? gt`Editing a file` : gt`Edited a file`;
      return running ? gt`Editing ${{ file: action }}` : gt`Edited ${{ file: action }}`;
    case "search":
      if (action === "") return running ? gt`Searching files` : gt`Searched files`;
      return running
        ? gt`Searching for ${{ query: action }}`
        : gt`Searched for ${{ query: action }}`;
    case "web":
      if (action === "") return running ? gt`Searching the web` : gt`Searched the web`;
      return running
        ? gt`Searching the web for ${{ query: action }}`
        : gt`Searched the web for ${{ query: action }}`;
    case "tool":
      if (action === "") return running ? gt`Working` : gt`Finished a step`;
      return running ? gt`Using ${{ name: action }}` : gt`Used ${{ name: action }}`;
  }
}

function QuietWorkLine(props: {
  readonly entry: Extract<BotChatEntry, { kind: "tools" }>;
  readonly bot: BotCard;
}) {
  const gt = useGT();
  const m = useMessages();
  // Computer steps already have their own lines. The rest stay as a list, including after they finish.
  const steps = props.entry.tools.filter((tool) => botComputerTool(tool.name) === null);
  if (steps.length === 0) return null;
  const running = steps.some((tool) => tool.state === "running");
  const seconds = workedSeconds(props.entry);
  const duration = seconds === null ? null : formatDuration(seconds * 1000, m);
  return (
    <div className="flex flex-col gap-1" data-bot-chat-tools>
      <ul className="flex flex-col gap-1" aria-label={gt`Steps`}>
        {steps.map((tool) =>
          tool.state === "running" ? (
            <li key={tool.id} className="flex items-center gap-2 px-1" data-bot-working-line>
              <BotMascot shape={props.bot.shape} color={props.bot.color} size={22} dancing />
              <p className="min-w-0 truncate text-sm text-muted-foreground">
                {stepLabel(tool, gt)}
              </p>
            </li>
          ) : (
            <li key={tool.id} className="flex items-center gap-2 px-1">
              <StepIcon state={tool.state} />
              <p className="min-w-0 truncate text-sm text-muted-foreground">
                {stepLabel(tool, gt)}
              </p>
            </li>
          ),
        )}
      </ul>
      {running ? null : (
        <p className="px-1 text-xs text-muted-foreground">
          {duration === null ? gt`Worked` : gt`Worked for ${{ duration }}`}
        </p>
      )}
    </div>
  );
}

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

function ToolsBlock(props: {
  readonly entry: Extract<BotChatEntry, { kind: "tools" }>;
  readonly bot: BotCard;
}) {
  return <QuietWorkLine entry={props.entry} bot={props.bot} />;
}

function HelpersBlock(props: {
  readonly helpers: readonly BotChatHelper[];
  readonly cwd: string | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const fallback = gt`Helper`;
  const names = helperNames(props.helpers, fallback);
  const lead = names.slice(0, -1).join(", ");
  const label =
    names.length === 1
      ? gt`Messages from ${{ name: names[0]! }}`
      : gt`Messages from ${{ names: lead }} and ${{ last: names.at(-1)! }}`;
  const running = props.helpers.some((helper) => helper.state === "running");
  return (
    <div className="flex flex-col items-start gap-2" data-bot-chat-helpers>
      <button
        type="button"
        aria-expanded={open}
        className="flex max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 text-xs text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
        onClick={() => setOpen(!open)}
      >
        {running ? <StepIcon state="running" /> : null}
        <span className="truncate">{label}</span>
        <ChevronRightIcon
          aria-hidden
          className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")}
        />
      </button>
      {open ? (
        <div className="flex w-full flex-col gap-2">
          {props.helpers.map((helper) => (
            <BotMessageStack
              key={helper.id}
              className="max-w-[85%]"
              text={helper.text ?? ""}
              bubbleClassName="w-fit max-w-full rounded-2xl rounded-bl-md bg-message px-3.5 py-2 text-sm text-message-foreground"
              textAttributes={{ "data-bot-chat-helper": "" }}
              renderText={(text) => (
                <>
                  <p className="flex items-center gap-1.5 pb-0.5 text-xs font-medium text-info">
                    <StepIcon state={helper.state} />
                    {helper.name ?? fallback}
                  </p>
                  {text.length === 0 ? null : <ChatMarkdown text={text} cwd={props.cwd} />}
                </>
              )}
              renderVideo={(markdown) => <ChatMarkdown text={markdown} cwd={props.cwd} />}
            />
          ))}
        </div>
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

function UserBubble(props: { readonly text: string }) {
  // The bots page is a messenger: the person's words are a black pill. A bot thread
  // opened anywhere else keeps the primary bubble.
  const onPage = useBotPageChrome() !== null;
  return (
    <Row side="end">
      <div
        className={cn(
          "max-w-[80%] min-w-0 px-3.5 py-2 text-sm break-words whitespace-pre-wrap",
          onPage
            ? "rounded-full bg-black px-4 text-white"
            : "rounded-2xl rounded-br-md bg-primary text-primary-foreground",
        )}
        data-bot-chat-user
      >
        {props.text}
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
      <BotMessageStack
        className="max-w-[85%]"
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
        renderVideo={markdown}
      />
    </Row>
  );
}

/** Which side conversation covers the chat: one this bot started, or one another bot started. */
type SideView =
  | { readonly kind: "sent"; readonly exchangeId: string }
  | { readonly kind: "received"; readonly senderBotId: string };

function EntryView(props: {
  readonly entry: BotChatEntry;
  readonly bot: BotCard;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef | null;
  readonly bots: readonly BotCard[];
  readonly senderOf: (threadId: string) => BotCard | null;
  readonly onOpenSide: (view: SideView) => void;
}) {
  const { entry } = props;
  switch (entry.kind) {
    case "user":
      return <UserBubble text={entry.text} />;
    case "inbound": {
      const sender = props.senderOf(entry.senderThreadId);
      // A thread that is no bot's, such as a helper's, keeps the plain bubble.
      if (sender === null) return <UserBubble text={entry.text} />;
      return (
        <InboundMessage
          sender={sender}
          text={entry.text}
          cwd={props.cwd}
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
        <BotReply
          text={entry.text}
          cwd={props.cwd}
          threadRef={props.threadRef}
          streaming={entry.streaming}
          itemId={entry.itemId}
        />
      );
    case "tools":
      return (
        <Row side="start">
          <ToolsBlock entry={entry} bot={props.bot} />
        </Row>
      );
    case "helpers":
      return <HelpersBlock helpers={entry.helpers} cwd={props.cwd} />;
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
    const botId = shells.find((shell) => shell.source.id === threadId)?.source.managedByBotId;
    return botId === undefined ? null : (bots.find((bot) => bot.id === botId) ?? null);
  };
}

/**
 * The side conversation's two bots and messages. Sent: every exchange with that
 * bot from this chat. Received: each message from that bot and this bot's reply.
 */
function sideConversation(input: {
  readonly view: SideView;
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
  } & Pick<
    TimelineRowSharedState,
    "respondingRequestIds" | "canOperateThread" | "onRespondToApproval"
  >,
) {
  const gt = useGT();
  const items = useThreadVisibleTurnItems(props.threadRef);
  const entries = buildBotChatEntries(items);
  const working = activityIsLive(activityOf(props.thread));
  const bots = useBotRegistry();
  const botShells = useQuietBotThreadShells();
  const senderOf = senderLookup(bots, botShells);
  const [sideView, setSideView] = useState<SideView | null>(null);
  const side =
    sideView === null
      ? null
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
          className="mx-auto flex w-full min-w-0 max-w-(--chat-content-max-width) flex-col gap-3 px-4 pt-4"
          style={{ paddingBottom: props.bottomInset + 16 }}
        >
          {entries.length === 0 ? (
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
            entries.map((entry) => (
              <EntryView
                key={entry.id}
                entry={entry}
                bot={props.bot}
                cwd={props.cwd}
                threadRef={props.threadRef}
                bots={bots}
                senderOf={senderOf}
                onOpenSide={setSideView}
              />
            ))
          )}
          <EmailActionCards
            environmentId={props.bot.environmentId}
            handle={props.bot.handle}
            threadId={props.thread.id}
            canSend={props.canOperateThread}
          />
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
