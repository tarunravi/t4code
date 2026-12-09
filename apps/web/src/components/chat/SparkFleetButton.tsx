import { useGT } from "gt-react";
import { useSyncExternalStore } from "react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import {
  readLocalInferenceComposerEnabled,
  subscribeLocalInferenceComposer,
} from "../settings/localInference";
import { SparkFleetBody } from "../settings/SparkFleetBody";

function SparkMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4">
      <path
        fill="currentColor"
        d="M12 2.2 13.7 10.3 21.8 12 13.7 13.7 12 21.8 10.3 13.7 2.2 12 10.3 10.3Z"
      />
    </svg>
  );
}

/** The composer shortcut to the Spark fleet. Hidden until Local inference turns it on. */
export function SparkFleetButton() {
  const gt = useGT();
  const enabled = useSyncExternalStore(
    subscribeLocalInferenceComposer,
    readLocalInferenceComposerEnabled,
    () => false,
  );
  if (!enabled) return null;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button type="button" size="icon-sm" variant="ghost" aria-label={gt`Spark machines`} />
        }
      >
        <SparkMark />
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-80">
        <p className="px-3 pt-3 text-sm font-medium">{gt`Sparks`}</p>
        <SparkFleetBody compact />
      </PopoverPopup>
    </Popover>
  );
}
