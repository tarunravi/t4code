import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { Minimize2Icon } from "lucide-react";
import { useEffect, useState } from "react";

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

type FramePhase = "loading" | "asleep" | "watch" | "control" | "error";
type ViewerKind = "pending" | "desktop" | "shell";

/**
 * A viewer URL that falls through to this app is the white page with the T3 logo.
 * A real desktop document does not carry the app root.
 */
function viewerDocumentIsAppShell(frame: HTMLIFrameElement): boolean {
  try {
    return frame.contentDocument?.querySelector("#root") != null;
  } catch {
    return false;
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
  const gt = useGT();
  const httpBaseUrl = useEnvironmentHttpBaseUrl(props.environmentId);
  const [phase, setPhase] = useState<FramePhase>("loading");
  const [helpReason, setHelpReason] = useState<string | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [viewerKind, setViewerKind] = useState<ViewerKind>("pending");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
        const attached = await attachComputer(props.environmentId, props.handle);
        if (cancelled) return;
        if (!attached.ok) return fail(attached.error);
        status = attached;
      }
      if (status.value.controlState === "detached") {
        setPhase("asleep");
        return;
      }
      setHelpReason(
        status.value.controlState === "awaiting_help"
          ? (status.value.pendingTakeover?.reason ?? "")
          : null,
      );
      const mode = status.value.controlState === "human_control" ? "control" : "watch";
      openViewer(await mintComputerViewer(props.environmentId, props.handle, mode), mode);
    })();
    return () => {
      cancelled = true;
    };
  }, [httpBaseUrl, props.environmentId, props.handle]);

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
      setViewerKind("pending");
      setSrc(viewer);
      setHelpReason(null);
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
      setViewerKind("pending");
      setSrc(viewer);
      setHelpReason(null);
      setError(null);
      setPhase("watch");
      void loadBotRegistry({ refresh: true });
    })();
  };

  const skip = () => {
    if (busy) return;
    setBusy(true);
    void (async () => {
      const skipped = await skipComputerHelp(props.environmentId, props.handle);
      setBusy(false);
      if (!skipped.ok) {
        setError(skipped.error);
        setPhase("error");
        return;
      }
      setHelpReason(null);
      setError(null);
      void loadBotRegistry({ refresh: true });
    })();
  };

  return (
    <div
      className="absolute inset-0 z-[80] flex flex-col text-white"
      style={{ backgroundColor: "#141414" }}
      data-bot-computer-frame
    >
      <div className="flex h-12 shrink-0 items-center justify-end px-3">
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
              setViewerKind(viewerDocumentIsAppShell(event.currentTarget) ? "shell" : "desktop");
            }}
          />
        ) : null}
        {phase === "loading" ||
        phase === "asleep" ||
        phase === "error" ||
        viewerKind === "shell" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-white/70">
            {phase === "loading" ? <T>Starting desktop</T> : null}
            {phase !== "error" && viewerKind === "shell" ? (
              <p role="alert">
                <T>The computer viewer did not load.</T>
              </p>
            ) : null}
            {phase === "asleep" ? <T>This computer is asleep.</T> : null}
            {phase === "error" ? (
              <p role="alert">
                {error === "offline" ? (
                  <T>That machine is not connected.</T>
                ) : error === "address" || error === null ? (
                  <T>The computer viewer address was refused.</T>
                ) : (
                  error
                )}
              </p>
            ) : null}
          </div>
        ) : null}
        {phase === "watch" && helpReason !== null ? (
          <div className="absolute inset-x-0 top-0 flex flex-col gap-1 bg-gradient-to-b from-black/70 to-transparent px-5 pt-4 pb-10">
            <p className="text-base font-medium text-white">
              <T>Action needed</T>
            </p>
            <p className="max-w-xl text-sm text-white/80">
              {helpReason === "" ? (
                <T>This bot is waiting for you. Take over, then hand it back.</T>
              ) : (
                helpReason
              )}
            </p>
          </div>
        ) : null}
        {phase === "watch" && helpReason !== null ? (
          <div className="absolute inset-x-0 bottom-6 flex justify-center gap-2">
            <button
              type="button"
              disabled={busy}
              className="rounded-full bg-white/90 px-4 py-2 text-sm font-medium text-black disabled:opacity-60"
              onClick={skip}
            >
              <T>Skip</T>
            </button>
            <button
              type="button"
              disabled={busy}
              className="rounded-full bg-white/90 px-4 py-2 text-sm font-medium text-black disabled:opacity-60"
              onClick={stop}
            >
              <T>I'm done</T>
            </button>
            <button
              type="button"
              disabled={busy}
              className="rounded-full bg-black px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
              onClick={takeControl}
            >
              <T>Take over</T>
            </button>
          </div>
        ) : null}
        {phase === "control" || (phase === "watch" && helpReason === null) ? (
          <div className="absolute inset-x-0 bottom-6 flex justify-center">
            <BotComputerPill
              controlling={phase === "control"}
              busy={busy}
              onTakeControl={takeControl}
              onStop={stop}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
