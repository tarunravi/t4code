import type { BotComputerViewerTicket } from "@t3tools/bots/computer";
import { RegistryContext } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { isAtomCommandInterrupted, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AuthPreviewOperateScope, EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clipboard from "expo-clipboard";
import { msg, useGT, useMessages } from "gt-react-native";
import { use, useEffect, useRef, useState } from "react";
import { Pressable, StatusBar, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { ControlPill } from "../../components/ui/ControlPill";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { useHardwareBack } from "../../lib/backHandler";
import {
  attachBotComputer,
  mintBotComputerViewer,
  readBotComputerStatus,
  skipBotComputerHelp,
  stopBotComputerControl,
  takeBotComputerControl,
  useBotComputerMediaAccess,
} from "../../state/botComputer";
import { botListAtom } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotMascot } from "../bots/BotMascot";
import { BOT_HEADER_TRAILING_CLEARANCE } from "../bots/botChatBubbles";
import { BotComputerWebView, type BotComputerStreamRef } from "./BotComputerWebView";
import { computerPill, type ComputerOwnership } from "./computerPill";
import { botComputerViewerSource } from "./viewerRequest";

const COMPUTER_BACKGROUND = "#141414";
const STATUS_POLL_INTERVAL_MS = 3_000;

export type BotComputerParams = {
  readonly environmentId: string;
  readonly handle: string;
  readonly threadId?: string;
};

type ViewerPhase =
  | { readonly kind: "starting" | "waking" | "asleep" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "watching" | "control"; readonly viewer: BotComputerViewerTicket };

function failureText(cause: Cause.Cause<unknown>) {
  const error = Cause.squash(cause);
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = error.status;
    if (status === 404) return m(msg`This machine cannot open a computer yet.`);
    if (typeof status === "number") return m(msg`The computer could not be opened.`);
  }
  return error instanceof Error && error.message.trim().length > 0 ? error.message : undefined;
}

export function BotComputerRouteScreen({ route }: StaticScreenProps<BotComputerParams>) {
  const navigation = useNavigation();
  const { environmentId, handle } = route.params;
  const blank = environmentId.trim().length === 0 || handle.trim().length === 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pops a deep-linked computer with a blank environment or bot off the navigator
  useEffect(() => {
    if (blank) navigation.goBack();
  }, [blank, navigation]);
  if (blank) return null;
  return (
    <BotComputerScreen
      environmentId={EnvironmentId.make(environmentId)}
      handle={handle}
      threadId={route.params.threadId}
      onClose={() => navigation.goBack()}
    />
  );
}

function BotComputerScreen(props: {
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly threadId: string | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const insets = useSafeAreaInsets();
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<ViewerPhase>({ kind: "starting" });
  const viewer = phase.kind === "watching" || phase.kind === "control" ? phase.viewer : null;
  const access = useBotComputerMediaAccess(props.environmentId, viewer?.url ?? null);
  const { httpBaseUrl } = access;
  const connectionAttempt = httpBaseUrl === null ? null : `${httpBaseUrl}|${attempt}`;
  const roster = useEnvironmentQuery(botListAtom(props.environmentId));
  const bot = roster.data?.bots.find((entry) => entry.handle === props.handle);
  const canOperate = useEnvironmentScope(props.environmentId, AuthPreviewOperateScope);
  const mint = useAtomCommand(mintBotComputerViewer, { reportFailure: false });
  const take = useAtomCommand(takeBotComputerControl, { reportFailure: false });
  const stop = useAtomCommand(stopBotComputerControl, { reportFailure: false });
  const skipHelp = useAtomCommand(skipBotComputerHelp, { reportFailure: false });
  const [helpReason, setHelpReason] = useState<string | null>(null);
  const [helpUrl, setHelpUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const registry = use(RegistryContext);
  const streamRef = useRef<BotComputerStreamRef>(null);
  const ownershipRef = useRef<ComputerOwnership>("watching");
  const generationRef = useRef<number | null>(null);
  const ownership: ComputerOwnership = phase.kind === "control" ? "control" : "watching";
  const pill = computerPill(ownership, resolve);
  const shown: ViewerPhase =
    access.error === null ? phase : { kind: "error", message: access.error };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the computer when its environment connects or the user reconnects
  useEffect(() => {
    if (connectionAttempt === null) return;
    let cancelled = false;
    const fail = (message: string) => {
      if (cancelled) return;
      setPhase({ kind: "error", message });
    };
    void (async () => {
      const statusResult = await runAtomCommand(
        registry,
        readBotComputerStatus,
        { environmentId: props.environmentId, input: { handle: props.handle } },
        { reportFailure: false },
      );
      if (cancelled) return;
      let snapshot = statusResult._tag === "Success" ? statusResult.value.snapshot : null;
      if (statusResult._tag === "Failure") {
        if (isAtomCommandInterrupted(statusResult)) return;
        // Older servers may not expose GET /computer; fall through to direct watch mint.
        const err = Cause.squash(statusResult.cause);
        const status =
          typeof err === "object" && err !== null && "status" in err ? err.status : undefined;
        if (status !== 404) {
          fail(
            failureText(statusResult.cause) ??
              m(msg("The computer viewer could not start. Reconnect to try again.")),
          );
          return;
        }
      }
      if (snapshot !== null && snapshot.controlState === "detached") {
        if (!snapshot.adapterReady) {
          fail(snapshot.unavailableReason ?? m(msg("Cua is not available on this machine.")));
          return;
        }
        setPhase({ kind: "waking" });
        const attached = await runAtomCommand(
          registry,
          attachBotComputer,
          { environmentId: props.environmentId, input: { handle: props.handle } },
          { reportFailure: false },
        );
        if (cancelled) return;
        if (attached._tag === "Failure") {
          if (!isAtomCommandInterrupted(attached)) {
            fail(
              failureText(attached.cause) ??
                m(msg("The computer viewer could not start. Reconnect to try again.")),
            );
          }
          return;
        }
        snapshot = attached.value.snapshot;
      }
      if (snapshot !== null && snapshot.controlState === "detached") {
        setPhase({ kind: "asleep" });
        return;
      }
      if (
        snapshot !== null &&
        (snapshot.space?.powerState === "stopped" || snapshot.space?.powerState === "suspended")
      ) {
        setPhase({ kind: "waking" });
      }
      if (snapshot !== null) {
        const pending = snapshot.pendingTakeover;
        setHelpReason(
          snapshot.controlState === "awaiting_help" ||
            (snapshot.controlState === "human_control" && pending !== null)
            ? (pending?.reason ?? "")
            : null,
        );
        setHelpUrl(pending?.url ?? null);
      }
      if (snapshot?.controlState === "human_control") {
        const controlResult = await runAtomCommand(
          registry,
          mintBotComputerViewer,
          { environmentId: props.environmentId, input: { handle: props.handle, mode: "control" } },
          { reportFailure: false },
        );
        if (cancelled) return;
        if (controlResult._tag === "Success") {
          generationRef.current = snapshot.generation;
          ownershipRef.current = "control";
          setPhase({ kind: "control", viewer: controlResult.value.viewer });
          return;
        }
      }
      const watchResult = await runAtomCommand(
        registry,
        mintBotComputerViewer,
        { environmentId: props.environmentId, input: { handle: props.handle, mode: "watch" } },
        { reportFailure: false },
      );
      if (cancelled) return;
      if (watchResult._tag === "Success") {
        generationRef.current = snapshot?.generation ?? null;
        ownershipRef.current = "watching";
        setPhase({ kind: "watching", viewer: watchResult.value.viewer });
        return;
      }
      if (!isAtomCommandInterrupted(watchResult)) {
        fail(
          failureText(watchResult.cause) ??
            m(msg("The computer viewer could not start. Reconnect to try again.")),
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connectionAttempt, props.environmentId, props.handle, registry]);

  // Poll server computer status while watching so bot help requests and generation changes surface live.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls server status on a timer while watching
  useEffect(() => {
    if (phase.kind !== "watching" || busy || httpBaseUrl === null || access.error !== null) return;
    let cancelled = false;
    let polling = false;
    const poll = async () => {
      const statusResult = await runAtomCommand(
        registry,
        readBotComputerStatus,
        { environmentId: props.environmentId, input: { handle: props.handle } },
        { reportFailure: false },
      );
      if (cancelled || statusResult._tag !== "Success") return;
      const snapshot = statusResult.value.snapshot;
      if (snapshot.controlState === "detached") {
        setPhase({ kind: "asleep" });
        return;
      }
      const awaitingHelp = snapshot.controlState === "awaiting_help";
      setHelpReason(awaitingHelp ? (snapshot.pendingTakeover?.reason ?? "") : null);
      setHelpUrl(awaitingHelp ? (snapshot.pendingTakeover?.url ?? null) : null);
      if (generationRef.current !== null && snapshot.generation !== generationRef.current) {
        const refreshed = await runAtomCommand(
          registry,
          mintBotComputerViewer,
          { environmentId: props.environmentId, input: { handle: props.handle, mode: "watch" } },
          { reportFailure: false },
        );
        if (cancelled || refreshed._tag !== "Success") return;
        generationRef.current = snapshot.generation;
        ownershipRef.current = "watching";
        setPhase({ kind: "watching", viewer: refreshed.value.viewer });
      }
    };
    const timer = setInterval(() => {
      if (polling) return;
      polling = true;
      void poll().finally(() => {
        polling = false;
      });
    }, STATUS_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [access.error, busy, httpBaseUrl, phase.kind, props.environmentId, props.handle, registry]);

  // Leaving the screen while driving the desktop hands it back, or the bot stays locked out.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases computer control when this screen unmounts
  useEffect(() => {
    const environmentId = props.environmentId;
    const handle = props.handle;
    return () => {
      if (ownershipRef.current !== "control") return;
      void runAtomCommand(
        registry,
        stopBotComputerControl,
        { environmentId, input: { handle } },
        { reportFailure: false },
      );
    };
  }, [props.environmentId, props.handle, registry]);

  useHardwareBack(true, () => {
    props.onClose();
    return true;
  });

  const retry = () => {
    setPhase({ kind: "starting" });
    setHelpReason(null);
    setHelpUrl(null);
    setAttempt((current) => current + 1);
  };
  const onUnauthorized = () => {
    if (attempt >= 2) {
      setPhase({
        kind: "error",
        message: m(msg("This session can't open the computer. Reconnect to try again.")),
      });
      return;
    }
    retry();
  };
  const openFreshWatchViewer = async (nextGeneration?: number) => {
    const watched = await mint({
      environmentId: props.environmentId,
      input: { handle: props.handle, mode: "watch" },
    });
    setBusy(false);
    if (watched._tag === "Success") {
      if (nextGeneration !== undefined) generationRef.current = nextGeneration;
      ownershipRef.current = "watching";
      setHelpReason(null);
      setHelpUrl(null);
      setPhase({ kind: "watching", viewer: watched.value.viewer });
      return;
    }
    if (!isAtomCommandInterrupted(watched)) {
      setPhase({
        kind: "error",
        message:
          failureText(watched.cause) ??
          m(msg("The computer viewer could not start. Reconnect to try again.")),
      });
    }
  };
  const takeControl = async () => {
    if (busy || !canOperate) return;
    setBusy(true);
    const result = await take({
      environmentId: props.environmentId,
      input: {
        handle: props.handle,
        ...(props.threadId === undefined ? {} : { threadId: props.threadId }),
      },
    });
    setBusy(false);
    if (result._tag === "Success") {
      generationRef.current = result.value.snapshot.generation;
      const pending = result.value.snapshot.pendingTakeover;
      setHelpReason(pending === null ? null : pending.reason);
      setHelpUrl(pending?.url ?? null);
      ownershipRef.current = "control";
      setPhase({ kind: "control", viewer: result.value.viewer });
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Could not take control`, failureText(result.cause));
    }
  };
  const stopControl = async () => {
    if (busy) return;
    setBusy(true);
    const stopped = await stop({
      environmentId: props.environmentId,
      input: { handle: props.handle },
    });
    if (stopped._tag === "Failure") {
      setBusy(false);
      if (!isAtomCommandInterrupted(stopped)) {
        Dialog.alert(gt`Could not stop`, failureText(stopped.cause));
      }
      return;
    }
    await openFreshWatchViewer(stopped.value.snapshot.generation);
  };
  const resolveHelp = async (note?: string) => {
    if (busy) return;
    setBusy(true);
    const resolved = await skipHelp({
      environmentId: props.environmentId,
      input: { handle: props.handle, ...(note === undefined ? {} : { note }) },
    });
    if (resolved._tag === "Failure") {
      setBusy(false);
      if (!isAtomCommandInterrupted(resolved)) {
        Dialog.alert(gt`Could not update computer`, failureText(resolved.cause));
      }
      return;
    }
    await openFreshWatchViewer(resolved.value.snapshot.generation);
  };
  const paste = () => {
    void Clipboard.getStringAsync().then(
      (text) => {
        if (text.length > 0) streamRef.current?.paste(text);
      },
      () => Dialog.alert(gt`Could not read the clipboard`),
    );
  };

  const source =
    !access.pending &&
    httpBaseUrl !== null &&
    (shown.kind === "watching" || shown.kind === "control")
      ? botComputerViewerSource({
          httpBaseUrl,
          url: shown.viewer.url,
          hash: shown.viewer.hash,
          bearerToken: access.bearerToken,
          documentTicket: access.documentTicket,
        })
      : null;
  const activeStream = shown.kind === "watching" || shown.kind === "control";
  const awaitingHelpActions = shown.kind === "watching" && helpReason !== null;

  return (
    <View className="flex-1" style={{ backgroundColor: COMPUTER_BACKGROUND }}>
      <StatusBar barStyle="light-content" />
      {source === null ? (
        <View className="flex-1 items-center justify-center gap-4 px-6">
          {bot ? <BotMascot bot={bot} size={72} /> : null}
          {shown.kind === "error" || shown.kind === "asleep" ? null : (
            <AppActivityIndicator colorClassName="accent-icon" />
          )}
          <AppText
            accessibilityLiveRegion="polite"
            className="text-center"
            style={{ color: "#E4E4E7" }}
          >
            {shown.kind === "error"
              ? shown.message
              : shown.kind === "waking"
                ? gt`Waking computer`
                : shown.kind === "asleep"
                  ? gt`This computer is asleep.`
                  : gt`Starting desktop`}
          </AppText>
          {shown.kind === "error" ? (
            <Button label={gt`Reconnect`} tone="secondary" onPress={retry} />
          ) : null}
        </View>
      ) : (
        <View style={{ backgroundColor: COMPUTER_BACKGROUND, flex: 1, paddingTop: insets.top }}>
          <BotComputerWebView
            key={source.uri}
            ref={streamRef}
            uri={source.uri}
            headers={source.headers}
            shareCookies={source.shareCookies}
            onUnauthorized={onUnauthorized}
            onRetry={retry}
          />
        </View>
      )}
      {activeStream && helpReason !== null ? (
        <View
          pointerEvents="none"
          style={{
            backgroundColor: "rgba(0, 0, 0, 0.72)",
            left: 0,
            paddingBottom: 16,
            paddingHorizontal: 20,
            paddingRight: 68,
            paddingTop: insets.top + 12,
            position: "absolute",
            right: 0,
            top: 0,
          }}
        >
          <AppText style={{ color: "#FFFFFF", fontSize: 16, fontWeight: "600" }}>
            {shown.kind === "control" ? gt`You're in control` : gt`Action needed`}
          </AppText>
          <AppText style={{ color: "rgba(255,255,255,0.82)", fontSize: 14, marginTop: 2 }}>
            {helpReason === ""
              ? gt`This bot is waiting for you. Take over, then hand it back.`
              : helpReason}
          </AppText>
          {helpUrl !== null && helpUrl !== "" ? (
            <AppText
              numberOfLines={1}
              style={{ color: "rgba(255,255,255,0.6)", fontSize: 12, marginTop: 2 }}
            >
              {helpUrl}
            </AppText>
          ) : null}
        </View>
      ) : null}
      <View
        className="absolute"
        style={{ right: BOT_HEADER_TRAILING_CLEARANCE, top: insets.top + 8 }}
      >
        <ControlPill icon="xmark" accessibilityLabel={gt`Close computer`} onPress={props.onClose} />
      </View>
      {awaitingHelpActions ? (
        <View
          className="absolute inset-x-0 flex-row items-center justify-center gap-2 px-4"
          style={{ bottom: Math.max(insets.bottom, 12) + 8 }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Skip`}
            disabled={busy}
            onPress={() => void resolveHelp()}
            style={{
              backgroundColor: "rgba(255,255,255,0.92)",
              borderRadius: 999,
              opacity: busy ? 0.6 : 1,
              paddingHorizontal: 16,
              paddingVertical: 10,
            }}
          >
            <AppText style={{ color: "#111111", fontSize: 14, fontWeight: "600" }}>
              {gt`Skip`}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`I'm done`}
            disabled={busy}
            onPress={() => void resolveHelp("Done.")}
            style={{
              backgroundColor: "rgba(255,255,255,0.92)",
              borderRadius: 999,
              opacity: busy ? 0.6 : 1,
              paddingHorizontal: 16,
              paddingVertical: 10,
            }}
          >
            <AppText style={{ color: "#111111", fontSize: 14, fontWeight: "600" }}>
              {gt`I'm done`}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Take over`}
            disabled={busy || !canOperate}
            onPress={() => void takeControl()}
            style={{
              backgroundColor: "#111111",
              borderRadius: 999,
              opacity: busy || !canOperate ? 0.6 : 1,
              paddingHorizontal: 18,
              paddingVertical: 10,
            }}
          >
            <AppText style={{ color: "#FFFFFF", fontSize: 14, fontWeight: "600" }}>
              {gt`Take over`}
            </AppText>
          </Pressable>
        </View>
      ) : activeStream ? (
        <View
          className="absolute inset-x-0 items-center px-4"
          style={{ bottom: Math.max(insets.bottom, 12) + 8 }}
        >
          <View
            className="flex-row items-center gap-2 rounded-full bg-white px-3 py-2"
            style={{
              shadowColor: "#000000",
              shadowOffset: { width: 0, height: 4 },
              shadowOpacity: 0.25,
              shadowRadius: 12,
            }}
          >
            <SymbolView
              name={ownership === "control" ? "desktopcomputer" : "eye"}
              size={16}
              tintColor="#111111"
            />
            <AppText className="px-1" style={{ color: "#111111", fontWeight: "500" }}>
              {pill.status}
            </AppText>
            <ControlPill
              label={pill.action}
              variant={ownership === "control" ? "pill" : "primary"}
              disabled={busy || (ownership === "watching" && !canOperate)}
              onPress={() => void (ownership === "control" ? stopControl() : takeControl())}
            />
            {pill.paste ? (
              <ControlPill
                label={gt({ context: "verb, paste into the bot computer" })`Paste`}
                disabled={busy}
                onPress={paste}
              />
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}
