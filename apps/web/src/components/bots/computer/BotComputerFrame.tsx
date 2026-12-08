import { T, useGT } from "gt-react";
import { Minimize2Icon } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";

import { loadBotRegistry } from "../botRegistry.ts";
import { BotComputerPill } from "./BotComputerPill.tsx";
import {
  computerViewerSrc,
  handBackComputer,
  mintComputerViewer,
  readComputerStatus,
  takeComputerControl,
} from "./botComputerClient.ts";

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
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [phase, setPhase] = useState<FramePhase>("loading");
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
    void (async () => {
      const status = await readComputerStatus(props.handle);
      if (cancelled) return;
      if (!status.ok) return fail(status.error);
      if (status.value.controlState === "detached") {
        setPhase("asleep");
        return;
      }
      const mode = status.value.controlState === "human_control" ? "control" : "watch";
      const ticket = await mintComputerViewer(props.handle, mode);
      if (cancelled) return;
      if (!ticket.ok) return fail(ticket.error);
      const viewer = computerViewerSrc(ticket.value);
      if (viewer === null) return fail("address");
      setViewerKind("pending");
      setSrc(viewer);
      setPhase(mode);
    })();
    return () => {
      cancelled = true;
    };
  }, [props.handle]);

  const takeControl = () => {
    if (busy) return;
    setBusy(true);
    void (async () => {
      const taken = await takeComputerControl(props.handle, props.threadId);
      setBusy(false);
      if (!taken.ok) {
        setError(taken.error);
        setPhase("error");
        return;
      }
      const viewer = computerViewerSrc(taken.value.viewer);
      if (viewer === null) {
        setError("address");
        setPhase("error");
        return;
      }
      setViewerKind("pending");
      setSrc(viewer);
      setError(null);
      setPhase("control");
      void loadBotRegistry({ refresh: true });
    })();
  };

  const stop = () => {
    if (busy) return;
    setBusy(true);
    void (async () => {
      const handed = await handBackComputer(props.handle);
      if (!handed.ok) {
        setBusy(false);
        setError(handed.error);
        setPhase("error");
        return;
      }
      const ticket = await mintComputerViewer(props.handle, "watch");
      setBusy(false);
      if (!ticket.ok) {
        setError(ticket.error);
        setPhase("error");
        return;
      }
      const viewer = computerViewerSrc(ticket.value);
      if (viewer === null) {
        setError("address");
        setPhase("error");
        return;
      }
      setViewerKind("pending");
      setSrc(viewer);
      setError(null);
      setPhase("watch");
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
        {phase === "loading" || phase === "asleep" || phase === "error" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-white/70">
            {phase === "loading" ? <T>Starting desktop</T> : null}
            {phase === "asleep" ? <T>This computer is asleep.</T> : null}
            {phase === "error" ? (
              <p role="alert">
                {error === "address" || error === null ? (
                  <T>The computer viewer address was refused.</T>
                ) : (
                  error
                )}
              </p>
            ) : null}
          </div>
        ) : null}
        {phase === "watch" || phase === "control" ? (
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
