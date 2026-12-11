import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { Minimize2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";

import { loadBotRegistry } from "../botRegistry.ts";
import { BotComputerPill } from "./BotComputerPill.tsx";
import {
  attachComputer,
  computerViewerSrc,
  handBackComputer,
  mintComputerViewer,
  readComputerStatus,
  skipComputerHelp,
  takeComputerControl,
  type ComputerResult,
} from "./botComputerClient.ts";
import type { BotComputerViewerTicket as BotComputerViewerTicketType } from "@t3tools/bots/computer";

type FramePhase = "loading" | "waking" | "asleep" | "watch" | "control" | "error";
type ViewerKind = "pending" | "desktop" | "shell" | "invalid";

const STATUS_POLL_INTERVAL_MS = 3_000;

/**
 * Inspect a same-origin iframe document to distinguish a real Cua viewer from
 * an app-shell fallthrough (`#root`) or a raw JSON/text error body. Cross-origin
 * iframes (e.g. Electron `t3code://app` framing a server) throw on access and
 * are treated as a loaded desktop.
 */
function classifyViewerDocument(frame: HTMLIFrameElement): Exclude<ViewerKind, "pending"> {
  try {
    const doc = frame.contentDocument;
    if (doc == null) return "desktop";
    if (doc.querySelector("#root") != null) return "shell";
    const contentType = (doc.contentType ?? "").toLowerCase();
    if (contentType.startsWith("application/json") || contentType.startsWith("text/plain")) {
      return "invalid";
    }
    return "desktop";
  } catch {
    return "desktop";
  }
}

function EmptyDesktop() {
  return (
    <div
      data-bot-computer-desktop
      className="absolute inset-0"
      style={{
        backgroundColor: "#141414",
        backgroundImage: "radial-gradient(130% 90% at 0% 100%, #3a3a3a 0%, rgba(20,20,20,0) 56%)",
      }}
    />
  );
}

/**
 * The bot's computer as a dark full-window frame: the ticketed viewer, and one
 * pill for watching or taking control.
 */
export function BotComputerFrame(props: {
  readonly handle: string;
  readonly threadId: string | null;
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const [reloadNonce, setReloadNonce] = useState(0);
  return (
    <BotComputerFrameSession
      key={`${props.environmentId}:${props.handle}:${reloadNonce}`}
      handle={props.handle}
      threadId={props.threadId}
      environmentId={props.environmentId}
      onClose={props.onClose}
      onRetry={() => setReloadNonce((current) => current + 1)}
    />
  );
}

function BotComputerFrameSession(props: {
  readonly handle: string;
  readonly threadId: string | null;
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const httpBaseUrl = useEnvironmentHttpBaseUrl(props.environmentId);
  const [phase, setPhase] = useState<FramePhase>("loading");
  const [helpReason, setHelpReason] = useState<string | null>(null);
  const [helpUrl, setHelpUrl] = useState<string | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [viewerKind, setViewerKind] = useState<ViewerKind>("pending");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const generationRef = useRef<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads this bot's computer viewer from the server
  useEffect(() => {
    let cancelled = false;
    const fail = (message: string) => {
      if (cancelled) return;
      setError(message);
      setPhase("error");
    };
    const openViewer = (
      ticket: ComputerResult<BotComputerViewerTicketType>,
      mode: "watch" | "control",
    ) => {
      if (cancelled) return;
      if (!ticket.ok) return fail(ticket.error);
      if (httpBaseUrl === null) return fail("offline");
      const viewer = computerViewerSrc(ticket.value, httpBaseUrl);
      if (viewer === null) return fail("address");
      setViewerKind("pending");
      setSrc(viewer);
      setPhase(mode);
    };
    void (async () => {
      if (httpBaseUrl === null) return fail("offline");
      let status = await readComputerStatus(props.environmentId, props.handle);
      if (cancelled) return;
      if (!status.ok) return fail(status.error);
      if (status.value.controlState === "detached") {
        if (!status.value.adapterReady) {
          return fail(status.value.unavailableReason ?? "unavailable");
        }
        setPhase("waking");
        const attached = await attachComputer(props.environmentId, props.handle);
        if (cancelled) return;
        if (!attached.ok) return fail(attached.error);
        status = attached;
      }
      if (status.value.controlState === "detached") {
        setPhase("asleep");
        return;
      }
      if (
        status.value.space?.powerState === "stopped" ||
        status.value.space?.powerState === "suspended"
      ) {
        setPhase("waking");
      }
      generationRef.current = status.value.generation;
      const pending = status.value.pendingTakeover;
      setHelpReason(
        status.value.controlState === "awaiting_help" ||
          (status.value.controlState === "human_control" && pending !== null)
          ? (pending?.reason ?? "")
          : null,
      );
      setHelpUrl(pending?.url ?? null);
      if (status.value.controlState === "human_control") {
        const controlTicket = await mintComputerViewer(
          props.environmentId,
          props.handle,
          "control",
        );
        if (cancelled) return;
        if (controlTicket.ok) {
          openViewer(controlTicket, "control");
          return;
        }
        // Another session may hold control; fall back to watch mode cleanly.
      }
      openViewer(await mintComputerViewer(props.environmentId, props.handle, "watch"), "watch");
    })();
    return () => {
      cancelled = true;
    };
  }, [httpBaseUrl, props.environmentId, props.handle]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls server computer status timer while watching to surface bot help requests
  useEffect(() => {
    if (phase !== "watch" || busy || httpBaseUrl === null) return;
    let cancelled = false;
    const poll = async () => {
      const status = await readComputerStatus(props.environmentId, props.handle);
      if (cancelled || !status.ok) return;
      if (status.value.controlState === "detached") {
        setPhase("asleep");
        return;
      }
      const nextReason =
        status.value.controlState === "awaiting_help"
          ? (status.value.pendingTakeover?.reason ?? "")
          : null;
      const nextUrl =
        status.value.controlState === "awaiting_help"
          ? (status.value.pendingTakeover?.url ?? null)
          : null;
      setHelpReason(nextReason);
      setHelpUrl(nextUrl);
      if (generationRef.current !== null && status.value.generation !== generationRef.current) {
        generationRef.current = status.value.generation;
        const ticket = await mintComputerViewer(props.environmentId, props.handle, "watch");
        if (cancelled || !ticket.ok) return;
        const viewer = computerViewerSrc(ticket.value, httpBaseUrl);
        if (viewer !== null) {
          setViewerKind("pending");
          setSrc(viewer);
        }
        void loadBotRegistry({ refresh: true });
      }
    };
    const timer = window.setInterval(() => void poll(), STATUS_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [busy, httpBaseUrl, phase, props.environmentId, props.handle]);

  const openFreshWatchViewer = async (nextGeneration: number) => {
    const ticket = await mintComputerViewer(props.environmentId, props.handle, "watch");
    setBusy(false);
    if (!ticket.ok) {
      setError(ticket.error);
      setPhase("error");
      return;
    }
    const viewer = httpBaseUrl === null ? null : computerViewerSrc(ticket.value, httpBaseUrl);
    if (viewer === null) {
      setError("address");
      setPhase("error");
      return;
    }
    generationRef.current = nextGeneration;
    setViewerKind("pending");
    setSrc(viewer);
    setHelpReason(null);
    setHelpUrl(null);
    setError(null);
    setPhase("watch");
    void loadBotRegistry({ refresh: true });
  };

  const takeControl = () => {
    if (busy) return;
    setBusy(true);
    void (async () => {
      const taken = await takeComputerControl(props.environmentId, props.handle, props.threadId);
      setBusy(false);
      if (!taken.ok) {
        setError(taken.error);
        setPhase("error");
        return;
      }
      const viewer =
        httpBaseUrl === null ? null : computerViewerSrc(taken.value.viewer, httpBaseUrl);
      if (viewer === null) {
        setError("address");
        setPhase("error");
        return;
      }
      generationRef.current = taken.value.snapshot.generation;
      const pending = taken.value.snapshot.pendingTakeover;
      setViewerKind("pending");
      setSrc(viewer);
      setHelpReason(pending === null ? null : pending.reason);
      setHelpUrl(pending?.url ?? null);
      setError(null);
      setPhase("control");
      void loadBotRegistry({ refresh: true });
    })();
  };

  const stop = () => {
    if (busy) return;
    setBusy(true);
    void (async () => {
      const handed = await handBackComputer(props.environmentId, props.handle);
      if (!handed.ok) {
        setBusy(false);
        setError(handed.error);
        setPhase("error");
        return;
      }
      await openFreshWatchViewer(handed.value.generation);
    })();
  };

  const resolveHelp = () => {
    if (busy) return;
    setBusy(true);
    void (async () => {
      const resolved = await skipComputerHelp(props.environmentId, props.handle, "Done.");
      if (!resolved.ok) {
        setBusy(false);
        setError(resolved.error);
        setPhase("error");
        return;
      }
      await openFreshWatchViewer(resolved.value.generation);
    })();
  };

  const skip = () => {
    if (busy) return;
    setBusy(true);
    void (async () => {
      const skipped = await skipComputerHelp(props.environmentId, props.handle);
      if (!skipped.ok) {
        setBusy(false);
        setError(skipped.error);
        setPhase("error");
        return;
      }
      await openFreshWatchViewer(skipped.value.generation);
    })();
  };

  const viewerFailed = viewerKind === "shell" || viewerKind === "invalid";

  return (
    <div
      className="absolute inset-0 z-[80] flex flex-col text-white"
      style={{ backgroundColor: "#141414" }}
      data-bot-computer-frame
      data-phase={phase}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 px-3">
        <div className="flex min-w-0 flex-1 justify-center">
          {phase === "watch" && helpReason !== null ? (
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                disabled={busy}
                className="rounded-full bg-white/90 px-4 py-1.5 text-sm font-medium text-black disabled:opacity-60"
                onClick={skip}
              >
                <T>Skip</T>
              </button>
              <button
                type="button"
                disabled={busy}
                className="rounded-full bg-white/90 px-4 py-1.5 text-sm font-medium text-black disabled:opacity-60"
                onClick={resolveHelp}
              >
                <T>I'm done</T>
              </button>
              <button
                type="button"
                disabled={busy}
                className="rounded-full bg-black px-4 py-1.5 text-sm font-medium text-white disabled:opacity-60"
                onClick={takeControl}
              >
                <T>Take over</T>
              </button>
            </div>
          ) : phase === "control" || (phase === "watch" && helpReason === null) ? (
            <BotComputerPill
              controlling={phase === "control"}
              busy={busy}
              onTakeControl={takeControl}
              onStop={stop}
            />
          ) : null}
        </div>
        <button
          type="button"
          aria-label={gt`Close computer`}
          className="flex size-8 items-center justify-center rounded-full text-white/70 hover:bg-white/10"
          onClick={props.onClose}
        >
          <Minimize2Icon aria-hidden className="size-4" />
        </button>
      </div>
      <div className="relative min-h-0 flex-1" style={{ backgroundColor: "#141414" }}>
        {viewerKind === "desktop" ? null : <EmptyDesktop />}
        {src !== null && phase !== "asleep" && phase !== "error" ? (
          <iframe
            title={gt`Bot's computer`}
            src={src}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-pointer-lock"
            className={cn(
              "absolute inset-0 h-full w-full border-0",
              viewerKind === "desktop" ? null : "invisible",
            )}
            onLoad={(event) => {
              setViewerKind(classifyViewerDocument(event.currentTarget));
            }}
          />
        ) : null}
        {phase === "loading" ||
        phase === "waking" ||
        phase === "asleep" ||
        phase === "error" ||
        viewerFailed ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-sm text-white/70">
            {phase === "loading" ? <T>Starting desktop</T> : null}
            {phase === "waking" ? <T>Waking computer</T> : null}
            {phase !== "error" && viewerFailed ? (
              <p role="alert">
                <T>The computer viewer did not load.</T>
              </p>
            ) : null}
            {phase === "asleep" ? <T>This computer is asleep.</T> : null}
            {phase === "error" ? (
              <p role="alert" className="max-w-md">
                {error === "offline" ? (
                  <T>That machine is not connected.</T>
                ) : error === "unavailable" ? (
                  <T>Cua is not available on this machine.</T>
                ) : error === "address" || error === null ? (
                  <T>The computer viewer address was refused.</T>
                ) : (
                  error
                )}
              </p>
            ) : null}
            {phase === "error" || viewerFailed ? (
              <button
                type="button"
                className="rounded-full bg-white/15 px-4 py-1.5 text-xs font-medium text-white hover:bg-white/25"
                onClick={props.onRetry}
              >
                <T>Try again</T>
              </button>
            ) : null}
          </div>
        ) : null}
        {(phase === "watch" || phase === "control") && helpReason !== null ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col gap-1 bg-gradient-to-b from-black/70 to-transparent px-5 pt-4 pb-10">
            <p className="text-base font-medium text-white">
              {phase === "control" ? <T>You're in control</T> : <T>Action needed</T>}
            </p>
            <p className="max-w-xl text-sm text-white/80">
              {helpReason === "" ? (
                <T>This bot is waiting for you. Take over, then hand it back.</T>
              ) : (
                helpReason
              )}
            </p>
            {helpUrl !== null && helpUrl !== "" ? (
              <p className="max-w-xl truncate text-xs text-white/60">{helpUrl}</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
