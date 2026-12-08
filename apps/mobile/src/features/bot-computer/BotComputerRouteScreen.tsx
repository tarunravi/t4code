import type { BotComputerViewerTicket } from "@t3tools/bots/computer";
import { RegistryContext } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { isAtomCommandInterrupted, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AuthPreviewOperateScope, EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clipboard from "expo-clipboard";
import { msg, useGT, useMessages } from "gt-react-native";
import { use, useEffect, useRef, useState } from "react";
import { View } from "react-native";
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
  mintBotComputerViewer,
  stopBotComputerControl,
  takeBotComputerControl,
  useBotComputerMediaAccess,
} from "../../state/botComputer";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotMascot } from "../bots/BotMascot";
import { botListAtom } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { computerPill, type ComputerOwnership } from "./computerPill";
import { BotComputerWebView, type BotComputerStreamRef } from "./BotComputerWebView";
import { botComputerSocketShim, botComputerViewerSource } from "./viewerRequest";

const COMPUTER_BACKGROUND = "#141414";

export type BotComputerParams = {
  readonly environmentId: string;
  readonly handle: string;
  readonly threadId?: string;
};

type ViewerPhase =
  | { readonly kind: "starting" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "watching" | "control"; readonly viewer: BotComputerViewerTicket };

function failureText(cause: Cause.Cause<unknown>) {
  const error = Cause.squash(cause);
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
  const access = useBotComputerMediaAccess(props.environmentId, String(attempt));
  const roster = useEnvironmentQuery(botListAtom(props.environmentId));
  const bot = roster.data?.bots.find((entry) => entry.handle === props.handle);
  const canOperate = useEnvironmentScope(props.environmentId, AuthPreviewOperateScope);
  const mint = useAtomCommand(mintBotComputerViewer, { reportFailure: false });
  const take = useAtomCommand(takeBotComputerControl, { reportFailure: false });
  const stop = useAtomCommand(stopBotComputerControl, { reportFailure: false });
  const [phase, setPhase] = useState<ViewerPhase>({ kind: "starting" });
  const [busy, setBusy] = useState(false);
  const registry = use(RegistryContext);
  const streamRef = useRef<BotComputerStreamRef>(null);
  const ownershipRef = useRef<ComputerOwnership>("watching");
  const ownership: ComputerOwnership = phase.kind === "control" ? "control" : "watching";
  const pill = computerPill(ownership, resolve);
  const credentialKey =
    access.pending || access.httpBaseUrl === null
      ? null
      : access.error !== null
        ? `error:${access.error}`
        : `${attempt}|${access.httpBaseUrl}|${access.documentTicket ?? ""}|${access.bearerToken ?? ""}`;

  const shown: ViewerPhase =
    access.error !== null && phase.kind === "starting"
      ? { kind: "error", message: access.error }
      : phase;

  // A watch ticket is minted when the screen opens and again after the media credential changes.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the viewer ticket from the environment when this screen's credential changes
  useEffect(() => {
    if (credentialKey === null || credentialKey.startsWith("error:")) return;
    let cancelled = false;
    void runAtomCommand(
      registry,
      mintBotComputerViewer,
      {
        environmentId: props.environmentId,
        input: { handle: props.handle, mode: "watch" },
      },
      { reportFailure: false },
    ).then((result) => {
      if (cancelled) return;
      if (result._tag === "Success") {
        ownershipRef.current = "watching";
        setPhase({ kind: "watching", viewer: result.value.viewer });
        return;
      }
      if (!isAtomCommandInterrupted(result)) {
        setPhase({
          kind: "error",
          message:
            failureText(result.cause) ??
            m(msg("The computer viewer could not start. Reconnect to try again.")),
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [credentialKey, props.environmentId, props.handle, registry]);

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
    access.refresh();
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
    const watched = await mint({
      environmentId: props.environmentId,
      input: { handle: props.handle, mode: "watch" },
    });
    setBusy(false);
    if (watched._tag === "Success") {
      ownershipRef.current = "watching";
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
  const paste = () => {
    void Clipboard.getStringAsync().then(
      (text) => {
        if (text.length > 0) streamRef.current?.paste(text);
      },
      () => Dialog.alert(gt`Could not read the clipboard`),
    );
  };

  const source =
    access.httpBaseUrl !== null && (shown.kind === "watching" || shown.kind === "control")
      ? botComputerViewerSource({
          httpBaseUrl: access.httpBaseUrl,
          url: shown.viewer.url,
          hash: shown.viewer.hash,
          bearerToken: access.bearerToken,
          documentTicket: access.documentTicket,
        })
      : null;
  const showPill = shown.kind === "watching" || shown.kind === "control";

  return (
    <View className="flex-1" style={{ backgroundColor: COMPUTER_BACKGROUND }}>
      {source === null ? (
        <View className="flex-1 items-center justify-center gap-4 px-6">
          {bot ? <BotMascot bot={bot} size={72} /> : null}
          {shown.kind === "error" ? null : <AppActivityIndicator colorClassName="accent-icon" />}
          <AppText
            accessibilityLiveRegion="polite"
            className="text-center"
            style={{ color: "#E4E4E7" }}
          >
            {shown.kind === "error" ? shown.message : gt`Starting desktop`}
          </AppText>
          {shown.kind === "error" ? (
            <Button label={gt`Reconnect`} tone="secondary" onPress={retry} />
          ) : null}
        </View>
      ) : (
        <BotComputerWebView
          key={source.uri}
          ref={streamRef}
          uri={source.uri}
          headers={source.headers}
          shareCookies={source.shareCookies}
          socketShim={
            access.socketTicket === null ? null : botComputerSocketShim(access.socketTicket)
          }
          onUnauthorized={onUnauthorized}
          onRetry={retry}
        />
      )}
      <View className="absolute end-4" style={{ top: insets.top + 8 }}>
        <ControlPill icon="xmark" accessibilityLabel={gt`Close computer`} onPress={props.onClose} />
      </View>
      {showPill ? (
        <View
          className="absolute inset-x-0 items-center px-4"
          style={{ bottom: Math.max(insets.bottom, 12) + 8 }}
        >
          <View className="flex-row items-center gap-2 rounded-full bg-white px-3 py-2">
            <SymbolView
              name={ownership === "control" ? "desktopcomputer" : "eye"}
              size={16}
              tintColor="#111111"
            />
            <AppText className="px-1" style={{ color: "#111111" }}>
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
