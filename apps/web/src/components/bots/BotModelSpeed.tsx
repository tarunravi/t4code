import { useGT } from "gt-react";

import { cn } from "~/lib/utils";

import { FastBolt } from "../chat/EffortGlyph";

const SEGMENT =
  "flex h-6 cursor-pointer items-center justify-center gap-1 px-2 text-muted-foreground text-xs outline-none first:rounded-l-md last:rounded-r-md hover:text-foreground data-checked:bg-input/72 data-checked:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** Standard and Fast for a model that advertises `fastMode`. Fast is not its own model. */
export function BotModelSpeed(props: {
  readonly fast: boolean;
  readonly onChange: (fast: boolean) => void;
}) {
  const gt = useGT();
  return (
    <div
      role="radiogroup"
      aria-label={gt`Speed`}
      data-bot-model-speed
      className="flex w-fit rounded-lg bg-input/40 p-0.5"
    >
      {([false, true] as const).map((value) => {
        const checked = props.fast === value;
        return (
          <button
            key={String(value)}
            type="button"
            role="radio"
            aria-checked={checked}
            data-checked={checked || undefined}
            className={cn(SEGMENT)}
            onClick={() => props.onChange(value)}
          >
            {value ? <FastBolt ultra={false} /> : null}
            {value
              ? gt({ context: "response speed" })`Fast`
              : gt({ context: "response speed" })`Standard`}
          </button>
        );
      })}
    </div>
  );
}
