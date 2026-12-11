import { T, useGT } from "gt-react";
import { EyeIcon, MousePointer2Icon } from "lucide-react";

/** Watching / Take control, or You're in control / Stop. */
export function BotComputerPill(props: {
  readonly controlling: boolean;
  readonly busy?: boolean;
  readonly onTakeControl: () => void;
  readonly onStop: () => void;
}) {
  const gt = useGT();
  const controlling = props.controlling;
  return (
    <div
      role="group"
      aria-label={gt`Computer control`}
      data-bot-computer-pill
      data-mode={controlling ? "control" : "watch"}
      className="pointer-events-auto flex items-center gap-3 rounded-full bg-background py-1.5 pr-1.5 pl-4 text-sm text-foreground shadow-lg"
    >
      {controlling ? (
        <MousePointer2Icon aria-hidden className="size-4" />
      ) : (
        <EyeIcon aria-hidden className="size-4" />
      )}
      <span>{controlling ? <T>You're in control</T> : <T>Watching</T>}</span>
      {controlling ? (
        <button
          type="button"
          disabled={props.busy}
          className="rounded-full bg-muted px-3 py-1.5 font-medium text-foreground disabled:opacity-60"
          onClick={props.onStop}
        >
          <T>I'm done</T>
        </button>
      ) : (
        <button
          type="button"
          disabled={props.busy}
          className="rounded-full bg-foreground px-3 py-1.5 font-medium text-background disabled:opacity-60"
          onClick={props.onTakeControl}
        >
          <T>Take control</T>
        </button>
      )}
    </div>
  );
}
