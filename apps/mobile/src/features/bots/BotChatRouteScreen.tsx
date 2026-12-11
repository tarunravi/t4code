import { useAtomRefresh } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { placeEmailCards, type ConnectorActionView } from "@t3tools/bots/connectorActions";
import {
  botActivity,
  botChatTranscriptMarks,
  botReactionMessage,
  buildBotChatEntries,
} from "@t3tools/client-runtime/state/bot-chat";
import {
  groupHistoryRows,
  historyActivityRows,
  historyRowsForBot,
} from "@t3tools/client-runtime/state/bot-history";
import { indexBotActivity, threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  MessageId,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useMemo, useRef, useState } from "react";
import { View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { uuidv4 } from "../../lib/uuid";
import { botListAtom, createBotThread, updateBotLook } from "../../state/bots";
import { useProject, useQuietThreadShell, useQuietThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useThreadRequests } from "../../state/use-selected-thread-requests";
import { useThreadVisibleTurnItems, useThreadWorktreePath } from "../../state/use-thread-detail";
import { PendingUserInputPanel } from "../threads/PendingUserInputCard";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { BotChatScreen } from "./BotChatScreen";
import { BotConnectorsSection } from "./BotConnectorsSection";
import { BotProfileSheet } from "./BotProfileSheet";
import { BotSideConversationSheet } from "./BotSideConversationSheet";
import type { BotSideView } from "./botChatScope";
import { botComputerStatus, botRowIndicator } from "./botPresentation";
import {
  bubblesFromEntries,
  botSendFill,
  botToBotRequest,
  pendingUserBubbles,
  withMessageReactions,
} from "./botChatBubbles";
import { EmailDraftList, useBotEmailActions } from "./EmailActionCards";

export type BotChatParams = {
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly threadId?: ThreadId;
};

export function BotChatRouteScreen({ route }: StaticScreenProps<BotChatParams>) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, handle } = route.params;
  const machine = useSavedEnvironmentLabels().get(environmentId);
  const roster = useEnvironmentQuery(botListAtom(environmentId));
  const bot = roster.data?.bots.find((entry) => entry.handle === handle);
  const [createdThreadId, setCreatedThreadId] = useState<ThreadId | null>(null);
  const threadId = route.params.threadId ?? bot?.threadId ?? createdThreadId;
  const thread = threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const shell = useQuietThreadShell(thread);
  const project = useProject(shell ? scopeProjectRef(environmentId, shell.projectId) : null);
  const worktreePath = useThreadWorktreePath(thread);
  const requests = useThreadRequests(thread);
  const pendingUserInput = requests.activePendingUserInput;
  const threads = useQuietThreadShells();
  const activity = useMemo(() => indexBotActivity(threads), [threads]);
  const items = useThreadVisibleTurnItems({ environmentId, threadId });
  const createThread = useAtomCommand(createBotThread, { reportFailure: false });
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const saveLook = useAtomCommand(updateBotLook, { reportFailure: false });
  const refreshBots = useAtomRefresh(botListAtom(environmentId));
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [draft, setDraft] = useState("");
  const draftRef = useRef(draft);
  // oxlint-disable-next-line react/refs -- dictation reads the live draft when transcription finishes, not the text from the tap
  draftRef.current = draft;
  const [draftSelection, setDraftSelection] = useState<{
    readonly start: number;
    readonly end: number;
  } | null>(null);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [pendingTexts, setPendingTexts] = useState<readonly string[]>([]);
  const [pickingBot, setPickingBot] = useState(false);
  const [side, setSide] = useState<BotSideView | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [lookDraft, setLookDraft] = useState<{
    readonly shape: string;
    readonly color: string;
  } | null>(null);
  const rosterBots = roster.data?.bots ?? [];
  const loaded = bubblesFromEntries(buildBotChatEntries(items), (senderThreadId) => {
    return rosterBots.find((entry) => entry.threadId === senderThreadId)?.name ?? null;
  });
  const pending = pendingUserBubbles(loaded, pendingTexts);
  const bubbles = withMessageReactions(
    [
      ...loaded,
      ...pending.map((text, index) => ({
        id: `pending:${index}:${text}`,
        side: "user" as const,
        text,
      })),
    ],
    items,
  );
  const email = useBotEmailActions({
    environmentId,
    handle,
    threadId: threadId ?? "",
  });
  const emailActions = threadId === null ? [] : email.actions;
  const markAt = new Map(botChatTranscriptMarks(items).map((mark) => [mark.id, mark.atMs]));
  const placedEmails = placeEmailCards(
    bubbles.map((bubble) => ({
      id: bubble.id,
      atMs: markAt.get(bubble.id) ?? Number.MAX_SAFE_INTEGER,
    })),
    emailActions,
  );
  const emailBefore = new Map<string, readonly ConnectorActionView[]>();
  let emailBuffered: ConnectorActionView[] = [];
  for (const slot of placedEmails) {
    if (slot.kind === "email" && slot.place === "transcript") {
      emailBuffered.push(slot.action);
      continue;
    }
    if (slot.kind === "message" && emailBuffered.length > 0) {
      emailBefore.set(slot.message.id, emailBuffered);
      emailBuffered = [];
    }
  }
  const emailAfter = emailBuffered;
  const emailComposer = placedEmails.flatMap((slot) =>
    slot.kind === "email" && slot.place === "composer" ? [slot.action] : [],
  );
  const emailList = (actions: readonly ConnectorActionView[]) =>
    actions.length === 0 ? null : (
      <EmailDraftList
        actions={actions}
        busyId={email.busyId}
        canSend={canOperate}
        onDecline={(actionId) => void email.post("decline", actionId)}
        onSave={email.save}
        onSend={(actionId) => void email.post("send", actionId)}
      />
    );
  const name = bot?.name ?? handle;
  const working =
    shell?.runtime?.status === "running" ||
    shell?.runtime?.status === "starting" ||
    shell?.runtime?.status === "preparing";
  const activityLine = useMemo(() => {
    const entries = buildBotChatEntries(items);
    const tools = [...entries].reverse().find((entry) => entry.kind === "tools");
    const running = tools?.tools.findLast((tool) => tool.state === "running");
    if (running === undefined) return null;
    const line = botActivity(running);
    switch (line.kind) {
      case "phrase":
        return line.text;
      case "shell":
        return line.command === null
          ? gt`Running a command`
          : gt`Running ${{ command: line.command }}`;
      case "edit":
        return line.file === null ? gt`Editing a file` : gt`Editing ${{ file: line.file }}`;
      case "search":
        return line.query === null
          ? gt`Searching files`
          : gt`Searching for ${{ query: line.query }}`;
      case "web":
        return line.query === null
          ? gt`Searching the web`
          : gt`Searching the web for ${{ query: line.query }}`;
      case "tool":
        return line.target === null ? line.name : `${line.name} ${line.target}`;
    }
  }, [gt, items]);
  const last = bubbles[bubbles.length - 1];

  const showQuestionFailure = (result: AtomCommandResult<unknown, unknown> | undefined) => {
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(
        errorDisplayMessage(squashAtomCommandFailure(result), m) ??
          gt`The action could not be completed. Try again.`,
      );
    }
  };

  const send = async (raw: string, quiet = false) => {
    const text = raw.trim();
    if (text.length === 0 || sending) return;
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      Dialog.alert(gt`Could not send that message`);
      return;
    }
    setSending(true);
    try {
      let target = threadId;
      if (target === null) {
        const created = await createThread({ environmentId, input: { handle } });
        if (created._tag === "Failure") {
          if (!isAtomCommandInterrupted(created)) {
            Dialog.alert(gt`Could not start a chat with ${{ name }}`);
          }
          return;
        }
        target = created.value.threadId;
        setCreatedThreadId(target);
        refreshBots();
      }
      const started = await startTurn({
        environmentId,
        input: {
          commandId: CommandId.make(uuidv4()),
          creationSource: "mobile",
          threadId: target,
          createdAt: new Date().toISOString(),
          message: {
            messageId: MessageId.make(uuidv4()),
            role: "user",
            text,
            attachments: [],
          },
          runtimeMode: shell?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
          interactionMode: shell?.interactionMode ?? DEFAULT_PROVIDER_INTERACTION_MODE,
          ...(shell ? { modelSelection: shell.modelSelection } : {}),
          titleSeed: text.replace(/\s+/gu, " ").slice(0, 80),
        },
      });
      if (started._tag === "Failure") {
        if (!isAtomCommandInterrupted(started)) Dialog.alert(gt`Could not send that message`);
        return;
      }
      if (quiet) return;
      setDraft("");
      setDraftSelection(null);
      setReplyTo(null);
      setPendingTexts((current) => [...current, text]);
    } finally {
      setSending(false);
    }
  };

  const others = rosterBots.filter((entry) => entry.handle !== handle);
  const unreadCount = rosterBots.filter((entry) => {
    if (entry.handle === handle || entry.threadId === null) return false;
    const thread = activity.thread(environmentId, entry.threadId);
    const working = activity.forBot(environmentId, entry.id, entry.threadId).working;
    return botRowIndicator(thread, working) !== null;
  }).length;
  const look = {
    handle: bot?.handle ?? handle,
    shape: lookDraft?.shape ?? bot?.shape ?? "pebble",
    color: lookDraft?.color ?? bot?.color ?? "gray",
  };
  const sendButton = botSendFill({ color: look.color, handle: look.handle });
  const faces = Object.fromEntries(
    rosterBots.map((entry) => [
      entry.name,
      { handle: entry.handle, shape: entry.shape, color: entry.color },
    ]),
  );
  const [historyOpenedAtMs] = useState(() => Date.now());
  const history = useMemo(() => {
    const parentThreadId = threadId ?? bot?.threadId ?? null;
    const rows = historyActivityRows(
      historyRowsForBot(
        threads.map((thread) => ({
          id: thread.id,
          environmentId: thread.environmentId,
          title: thread.title,
          description: "",
          at: thread.updatedAt,
          running: threadRuntimeIsActive(thread.runtime) || thread.remoteWorking === true,
          deleted: thread.deletedAt !== null,
          parentThreadId: thread.lineage?.parentThreadId ?? null,
          relationship: thread.lineage?.relationshipToParent ?? null,
          delegatedFrom:
            thread.delegatedFrom == null
              ? null
              : {
                  environmentId: thread.delegatedFrom.environmentId,
                  threadId: thread.delegatedFrom.threadId,
                },
        })),
        { environmentId, threadId: parentThreadId },
      ),
    );
    return groupHistoryRows(rows, historyOpenedAtMs).map((group) => ({
      key: group.key,
      label:
        group.day === "today"
          ? gt`Today`
          : group.day === "yesterday"
            ? gt`Yesterday`
            : (group.rows[0]?.at.slice(0, 10) ?? ""),
      rows: group.rows.map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description,
        running: row.running,
        openThreadId: row.openThreadId ?? row.id,
      })),
    }));
  }, [bot?.threadId, environmentId, gt, historyOpenedAtMs, threadId, threads]);
  const ownerKey = threadId ?? `bot-chat:${environmentId}:${handle}`;
  const selection = draftSelection
    ? {
        start: Math.min(draftSelection.start, draft.length),
        end: Math.min(draftSelection.end, draft.length),
      }
    : { start: draft.length, end: draft.length };
  const voiceInput = useVoiceInputController({
    ownerKey,
    label: name,
    readDraftMessage: () => draftRef.current,
    selection,
    hidden:
      pickingBot ||
      (pendingUserInput !== null && pendingUserInput.responseCapability !== "not_resumable"),
    onChangeDraftMessage: setDraft,
    onChangeSelection: setDraftSelection,
  });
  const computerLabel = (() => {
    switch (botComputerStatus(bot?.computer)) {
      case "needs-you":
        return gt`Needs you`;
      case "in-control":
        return gt`In control`;
      case "awake":
        return gt`Awake`;
      default:
        return gt`Idle`;
    }
  })();
  const applyLook = async (next: { readonly shape: string; readonly color: string }) => {
    setLookDraft(next);
    if (!canWrite) {
      setLookDraft(null);
      Dialog.alert(gt`Could not save the bot`);
      return;
    }
    const result = await saveLook({
      environmentId,
      input: { handle, shape: next.shape, color: next.color },
    });
    if (result._tag === "Success") {
      refreshBots();
      return;
    }
    setLookDraft(null);
    if (!isAtomCommandInterrupted(result)) Dialog.alert(gt`Could not save the bot`);
  };
  const messageBot = (id: string) => {
    const target = others.find((entry) => entry.id === id);
    setPickingBot(false);
    if (target === undefined) return;
    Dialog.prompt({
      title: gt`Message ${{ name: target.name }}`,
      message: gt`${{ name }} sends this and waits for the reply.`,
      initialValue: "",
      confirmText: gt`Send`,
      onConfirm: (value) => {
        const message = value.trim();
        if (message.length === 0) return;
        void send(botToBotRequest(target.name, message));
      },
    });
  };

  const openComputer = () =>
    navigation.dispatch(
      StackActions.push("BotComputer", {
        environmentId,
        handle,
        ...(threadId === null ? {} : { threadId }),
      }),
    );

  return (
    <View style={{ flex: 1 }}>
      <BotChatScreen
        botChoices={pickingBot ? others.map((entry) => ({ id: entry.id, name: entry.name })) : null}
        bubbles={bubbles}
        draft={draft}
        faces={faces}
        look={look}
        name={name}
        onBack={() => navigation.goBack()}
        onCancelBotChoice={() => setPickingBot(false)}
        onChangeDraft={setDraft}
        voice={{
          state: voiceInput.state,
          isAvailable: voiceInput.isAvailable,
          elapsedSeconds: voiceInput.elapsedSeconds,
          audioLevels: voiceInput.audioLevels,
          selection,
          onStart: voiceInput.start,
          onStop: voiceInput.stop,
          onCancel: voiceInput.cancel,
          onChangeSelection: setDraftSelection,
        }}
        onChooseBot={messageBot}
        onOpenFrom={(senderName) => {
          const sender = rosterBots.find((entry) => entry.name === senderName);
          if (sender === undefined) return;
          setSide({ kind: "received", senderBotId: sender.id });
        }}
        onOpenMessaged={(id) => setSide({ kind: "sent", exchangeId: id })}
        environmentId={environmentId}
        onClearReply={() => setReplyTo(null)}
        onMessageAction={(action, bubble) => {
          if (action === "reply") {
            setReplyTo(bubble.text.replace(/\s+/gu, " ").trim().slice(0, 140));
            return;
          }
          if (action === "add") {
            setDraft((current) =>
              current.trim() === "" ? bubble.text : `${current}\n\n${bubble.text}`,
            );
            return;
          }
          if (action === "copy") {
            copyTextWithHaptic(bubble.text);
            return;
          }
          void send(botReactionMessage(action === "up" ? "👍" : "👎", bubble.id), true);
        }}
        onOpenProfile={() => setProfileOpen(true)}
        onSend={() => void send(replyTo === null ? draft : `Replying to: ${replyTo}\n\n${draft}`)}
        replyTo={replyTo}
        threadId={threadId}
        workspaceRoot={worktreePath ?? shell?.worktreePath ?? project?.workspaceRoot ?? null}
        insertBefore={(bubbleId) => emailList(emailBefore.get(bubbleId) ?? [])}
        insertAfterBubbles={emailList(emailAfter)}
        footer={emailList(emailComposer)}
        pendingUserInput={
          thread && pendingUserInput
            ? {
                canCompose: pendingUserInput.responseCapability === "not_resumable",
                panel: (
                  <PendingUserInputPanel
                    key={scopedThreadKey(thread)}
                    environmentId={environmentId}
                    threadId={thread.threadId}
                    workspaceRoot={
                      worktreePath ?? shell?.worktreePath ?? project?.workspaceRoot ?? null
                    }
                    canOperateThread={canOperate}
                    pendingUserInput={pendingUserInput}
                    drafts={requests.activePendingUserInputDrafts}
                    answers={requests.activePendingUserInputAnswers}
                    respondingUserInputId={requests.respondingUserInputId}
                    onSelectOption={requests.onSelectUserInputOption}
                    onChangeCustomAnswer={requests.onChangeUserInputCustomAnswer}
                    onSubmit={() => requests.onSubmitUserInput().then(showQuestionFailure)}
                    onDismiss={() => requests.onDismissUserInput().then(showQuestionFailure)}
                  />
                ),
              }
            : undefined
        }
        sendFill={sendButton.fill}
        sendIcon={sendButton.icon}
        sending={sending}
        unreadCount={unreadCount}
        activity={activityLine}
        working={
          pendingUserInput === null &&
          working &&
          (last === undefined || last.side === "user" || last.side === "messaged")
        }
      />
      {profileOpen ? (
        <BotProfileSheet
          computerStatus={computerLabel}
          connectors={
            <BotConnectorsSection
              botName={name}
              canWrite={canWrite}
              environmentId={environmentId}
              handle={handle}
            />
          }
          hasLibrary={threadId !== null}
          history={history}
          look={look}
          machine={machine}
          name={name}
          onClose={() => setProfileOpen(false)}
          onColor={(color) => void applyLook({ shape: look.shape ?? "pebble", color })}
          onComputer={() => {
            setProfileOpen(false);
            openComputer();
          }}
          onHistory={(openThreadId) => {
            setProfileOpen(false);
            if (openThreadId === threadId) return;
            navigation.dispatch(
              StackActions.push("Thread", {
                environmentId: String(environmentId),
                threadId: openThreadId,
              }),
            );
          }}
          onMessageBot={() => {
            setProfileOpen(false);
            setPickingBot(true);
          }}
          onLibrary={() => {
            if (threadId === null) return;
            setProfileOpen(false);
            navigation.dispatch(
              StackActions.push("ThreadFiles", {
                environmentId: String(environmentId),
                threadId: String(threadId),
              }),
            );
          }}
          onShape={(shape) => void applyLook({ shape, color: look.color ?? "gray" })}
        />
      ) : null}
      {side !== null && threadId !== null ? (
        <BotSideConversationSheet
          bot={bot ?? null}
          bots={roster.data?.bots ?? []}
          environmentId={environmentId}
          onClose={() => setSide(null)}
          threadId={threadId}
          view={side}
          working={working}
        />
      ) : null}
    </View>
  );
}
