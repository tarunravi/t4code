import { useAtomMount, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { botReactionMessage } from "@t3tools/client-runtime/state/bot-chat";
import {
  insertBotMarkers,
  projectBotDeliveries,
} from "@t3tools/client-runtime/state/bot-deliveries";
import { groupHistoryRows } from "@t3tools/client-runtime/state/bot-history";
import { indexBotActivity } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { subagentThreadTarget } from "@t3tools/client-runtime/state/thread-subagents";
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
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import { restoreAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useAppForeground } from "../../lib/appState";
import { prepareTurnAttachments } from "../../lib/attachmentUpload";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { uuidv4 } from "../../lib/uuid";
import { botDeliveries, botListAtom, createBotThread, updateBotLook } from "../../state/bots";
import { uploadComposerAttachmentShared } from "../../state/composer-attachment-uploads";
import { hasComposerDraftOperations } from "../../state/composerDraftOperations";
import { useProject, useQuietThreadShell, useQuietThreadShells } from "../../state/entities";
import { useLinkedThreadReach } from "../../state/linkedThread";
import { useEnvironmentQuery } from "../../state/query";
import {
  useRemoteEnvironmentRuntime,
  useSavedEnvironmentLabels,
} from "../../state/use-remote-environment-registry";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import {
  environmentThreadShells,
  threadEnvironment,
  threadFamilies,
  useEnvironmentThread,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import {
  getComposerDraftSnapshot,
  rememberComposerDraftSelection,
  removeComposerDraftAttachment,
  setComposerDraftText,
  useComposerDraft,
  useComposerDraftSelection,
} from "../../state/use-composer-drafts";
import { useThreadRequests } from "../../state/use-selected-thread-requests";
import { useThreadVisibleTurnItems, useThreadWorktreePath } from "../../state/use-thread-detail";
import { linkedThreadRouteParams } from "../threads/linkedThreadRoute";
import { PendingUserInputPanel } from "../threads/PendingUserInputCard";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { BotChatScreen } from "./BotChatScreen";
import { BotConnectorsSection } from "./BotConnectorsSection";
import { BotProfileSheet } from "./BotProfileSheet";
import { BotModelSettings } from "./BotSettingsRouteScreen";
import { BotSideConversationSheet } from "./BotSideConversationSheet";
import type { BotSideView } from "./botChatScope";
import { botComputerStatus, botRowIndicator } from "./botPresentation";
import { botSendFill, type BotChatBubble } from "./botChatBubbles";
import {
  botHelperHistory,
  botLiveStatus,
  botTimeline,
  type SentBotMessage,
} from "./botLiveActivity";
import { useBotEmailCards } from "./EmailActionCards";

const noFamily = Atom.make(null);

export type BotChatParams = {
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly threadId?: ThreadId;
};

export function BotChatRouteScreen({ route }: StaticScreenProps<BotChatParams>) {
  const { environmentId, handle, threadId } = route.params;
  return <BotChat key={JSON.stringify([environmentId, handle, threadId])} route={route} />;
}

function BotChat({ route }: StaticScreenProps<BotChatParams>) {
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
  const activity = indexBotActivity(threads);
  const items = useThreadVisibleTurnItems({ environmentId, threadId });
  const state = useEnvironmentThread(environmentId, threadId);
  const detail = Option.getOrNull(state.data);
  const connection = useRemoteEnvironmentRuntime(environmentId)?.connectionState;
  const foreground = useAppForeground();
  const createThread = useAtomCommand(createBotThread, { reportFailure: false });
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const saveLook = useAtomCommand(updateBotLook, { reportFailure: false });
  const refreshBots = useAtomRefresh(botListAtom(environmentId));
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  // The first send can create the thread. Keep its draft and voice owner stable across that change.
  const draftKey = `${environmentId}:bot-chat:${handle}`;
  const { text: draft, attachments } = useComposerDraft(draftKey);
  const selection = useComposerDraftSelection(draftKey, draft) ?? {
    start: draft.length,
    end: draft.length,
  };
  const setDraft = (text: string) => setComposerDraftText(draftKey, text);
  const setDraftSelection = (range: typeof selection) =>
    rememberComposerDraftSelection(draftKey, getComposerDraftSnapshot(draftKey).text, range);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const sendInFlight = useRef(false);
  const { onNativePasteImages, onPickDraftMedia } = useComposerAttachmentActions({
    draftKey,
    serverConfig: null,
    appendReference: false,
    locked: sending,
  });
  const [sent, setSent] = useState<{
    threadId: ThreadId;
    messages: readonly SentBotMessage[];
  } | null>(null);
  const [side, setSide] = useState<BotSideView | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  useAtomMount(
    profileOpen && threadId !== null
      ? threadFamilies.mountAtom(environmentId, threadId, "bot-history")
      : noFamily,
  );
  const hidingThreads = useAtomValue(environmentThreadShells.anyEnvironmentHidingAtom);
  const helpers = botHelperHistory(
    thread,
    threads,
    detail && { runs: detail.runs, subagents: detail.subagents },
    hidingThreads,
  );
  const reach = useLinkedThreadReach(environmentId, profileOpen ? (detail?.subagents ?? []) : []);
  const [lookDraft, setLookDraft] = useState<{
    readonly shape: string;
    readonly color: string;
  } | null>(null);
  const rosterBots = roster.data?.bots ?? [];
  const index = useEnvironmentQuery(botDeliveries(environmentId, handle, threadId));
  const projected = projectBotDeliveries(index.data?.exchanges ?? [], threadId, rosterBots);
  const chatItems = projected.markers.length > 0 ? items.filter(projected.keep) : items;
  const senderOf = (senderThreadId: string) =>
    rosterBots.find((entry) => entry.id !== bot?.id && entry.threadId === senderThreadId);
  const {
    bubbles: timeline,
    markAt,
    pending,
  } = botTimeline(
    chatItems,
    detail,
    sent?.threadId === threadId ? sent.messages : [],
    state.sequence,
    (senderThreadId) => senderOf(senderThreadId)?.name ?? null,
  );
  const bubbles = insertBotMarkers(
    timeline,
    markAt,
    projected.markers,
    ({ id, received, peer }): BotChatBubble =>
      received
        ? { id, side: "from", name: peer.name, text: "" }
        : { id, side: "messaged", name: peer.name },
  );
  const openExchange = (id: string) => {
    const marker = projected.markers.find((entry) => entry.id === id);
    if (marker) return setSide({ kind: "delivery", messageId: marker.messageId });
    const item = items.find((row) => row.item.id === id)?.item;
    if (item?.type === "user_message" && item.senderThreadId) {
      const sender = senderOf(item.senderThreadId);
      if (sender) setSide({ kind: "received", senderBotId: sender.id });
    } else setSide({ kind: "sent", exchangeId: id });
  };
  const email = useBotEmailCards({
    environmentId,
    handle,
    threadId,
    canSend: canOperate,
    bubbles,
    markAt,
  });
  const name = bot?.name ?? handle;
  const { working, label } = botLiveStatus(
    {
      shell,
      detail,
      items,
      status: state.status,
      syncError: Option.isSome(state.error),
      connection,
      helperWorking: helpers.some((row) => row.running),
      needsInput: pendingUserInput !== null || requests.activePendingApproval !== null,
      sending: sending || pending.length > 0,
    },
    m,
  );

  const showQuestionFailure = (result: AtomCommandResult<unknown, unknown> | undefined) => {
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(
        errorDisplayMessage(squashAtomCommandFailure(result), m) ??
          gt`The action could not be completed. Try again.`,
      );
    }
  };

  const send = async (action?: { text: string; quiet?: boolean }) => {
    if (sendInFlight.current) return;
    const snapshot = getComposerDraftSnapshot(draftKey);
    const images = action ? [] : snapshot.attachments;
    const raw = action?.text ?? snapshot.text;
    if (!raw.trim() && images.length === 0) return;
    if (!action && (voiceInput.blocksSubmission || hasComposerDraftOperations(draftKey))) return;
    if (images.length > 0 && connection !== "connected") {
      Dialog.alert(gt`That machine is not connected`);
      return;
    }
    const text = (action || replyTo === null ? raw : `Replying to: ${replyTo}\n\n${raw}`).trim();
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      Dialog.alert(gt`Could not send that message`);
      return;
    }
    sendInFlight.current = true;
    setSending(true);
    const submit = async () => {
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
      const prepared = await Effect.runPromise(
        prepareTurnAttachments({
          environmentId,
          attachments: images,
          supportsImageUploads: true,
          uploadAttachment: (image) => uploadComposerAttachmentShared(environmentId, image),
        }),
      );
      if (prepared.status !== "ready") return;
      const messageId = MessageId.make(uuidv4());
      const started = await startTurn({
        environmentId,
        input: {
          commandId: CommandId.make(uuidv4()),
          creationSource: "mobile",
          threadId: target,
          createdAt: new Date().toISOString(),
          message: {
            messageId,
            role: "user",
            text: restoreAttachmentOnlyBootstrapPrompt(text, images.length > 0),
            attachments: prepared.attachments,
          },
          runtimeMode: shell?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
          interactionMode: shell?.interactionMode ?? DEFAULT_PROVIDER_INTERACTION_MODE,
          ...(shell ? { modelSelection: shell.modelSelection } : {}),
          titleSeed: deriveThreadTitleSeed({ text, attachments: images }, m),
        },
      });
      if (started._tag === "Failure") {
        if (!isAtomCommandInterrupted(started)) Dialog.alert(gt`Could not send that message`);
        return;
      }
      if (!action) {
        const current = getComposerDraftSnapshot(draftKey);
        if (current.text === snapshot.text) {
          setDraft("");
          setDraftSelection({ start: 0, end: 0 });
        }
        for (const image of images) removeComposerDraftAttachment(draftKey, image.id);
        setReplyTo(null);
      }
      if (!action?.quiet && images.length === 0) {
        setSent({
          threadId: target,
          messages: [...pending, { messageId, text, sequence: started.value.sequence }],
        });
      }
    };
    await submit()
      .catch((error: unknown) => {
        Dialog.alert(
          gt`Could not send that message`,
          errorDisplayMessage(error, m) ?? gt`Try again.`,
        );
      })
      .finally(() => {
        sendInFlight.current = false;
        setSending(false);
      });
  };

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
  const history = groupHistoryRows(helpers, historyOpenedAtMs).map((group) => ({
    key: group.key,
    label:
      group.day === "today"
        ? gt`Today`
        : group.day === "yesterday"
          ? gt`Yesterday`
          : (group.rows[0]?.at.slice(0, 10) ?? ""),
    rows: group.rows,
  }));
  const voiceInput = useVoiceInputController({
    ownerKey: draftKey,
    label: name,
    readDraftMessage: () => getComposerDraftSnapshot(draftKey).text,
    selection,
    hidden: pendingUserInput !== null && pendingUserInput.responseCapability !== "not_resumable",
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
        bubbles={bubbles}
        draft={draft}
        faces={faces}
        look={look}
        name={name}
        onBack={() => navigation.goBack()}
        onChangeDraft={setDraft}
        attachments={attachments}
        onPasteImages={onNativePasteImages}
        onPickImages={() => onPickDraftMedia("library")}
        onRemoveImage={(id) => removeComposerDraftAttachment(draftKey, id)}
        onVoiceSettings={() => navigation.dispatch(StackActions.push("SettingsVoice"))}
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
        onOpenFrom={openExchange}
        onOpenMessaged={openExchange}
        environmentId={environmentId}
        onClearReply={() => setReplyTo(null)}
        onMessageAction={(action, bubble) => {
          if (action === "reply") {
            setReplyTo(bubble.text.replace(/\s+/gu, " ").trim().slice(0, 140));
            return;
          }
          if (action === "add") {
            const current = getComposerDraftSnapshot(draftKey).text;
            setDraft(current.trim() === "" ? bubble.text : `${current}\n\n${bubble.text}`);
            return;
          }
          if (action === "copy") {
            copyTextWithHaptic(bubble.text);
            return;
          }
          void send({
            text: botReactionMessage(action === "up" ? "👍" : "👎", bubble.id),
            quiet: true,
          });
        }}
        onOpenProfile={() => setProfileOpen(true)}
        onSend={() => void send()}
        replyTo={replyTo}
        threadId={threadId}
        workspaceRoot={worktreePath ?? shell?.worktreePath ?? project?.workspaceRoot ?? null}
        {...email}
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
        activity={foreground ? label : null}
        working={foreground && working}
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
          modelSetting={
            <BotModelSettings
              environmentId={environmentId}
              bot={bot}
              canWrite={canWrite}
              error={
                roster.error ??
                (!bot && !roster.isPending ? gt`This bot is no longer available.` : null)
              }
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
          onHistory={(row) => {
            setProfileOpen(false);
            const agent = detail?.subagents.find(
              (entry) =>
                entry.remoteChild?.environmentId === row.environmentId &&
                entry.remoteChild.threadId === row.id,
            );
            const target =
              agent &&
              subagentThreadTarget(agent, environmentId, reach.ownConnection, reach.isLinked);
            navigation.dispatch(
              target?.linked
                ? StackActions.push(
                    "LinkedThread",
                    linkedThreadRouteParams(target, target.linked, row.title),
                  )
                : StackActions.push("Thread", {
                    environmentId: row.environmentId,
                    threadId: row.id,
                  }),
            );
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
