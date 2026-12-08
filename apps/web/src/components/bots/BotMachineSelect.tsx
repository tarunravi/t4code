import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";

import { showMachineControl, type BotMachineChoice } from "./botMachines.ts";

/**
 * The machine a bot lives on. Hidden when this app is only connected to one
 * machine, because that machine is the only place a bot can go.
 */
export function BotMachineSelect(props: {
  readonly machines: readonly BotMachineChoice[];
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** The list can show every machine. Create has to name one. */
  readonly allowAll?: boolean;
  readonly className?: string;
}) {
  const gt = useGT();
  if (!showMachineControl(props.machines.length)) return null;
  return (
    <label className={cn("flex min-w-0 flex-col gap-1 text-xs", props.className)}>
      <span className="text-muted-foreground">{gt`Machine`}</span>
      <select
        aria-label={gt`Machine`}
        data-bot-machine=""
        className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground"
        value={props.value}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {props.allowAll ? <option value="">{gt`All machines`}</option> : null}
        {props.machines.map((machine) => (
          <option key={machine.environmentId} value={machine.environmentId}>
            {machine.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function machineLabel(
  machines: readonly BotMachineChoice[],
  environmentId: EnvironmentId,
): string | null {
  if (!showMachineControl(machines.length)) return null;
  return machines.find((machine) => machine.environmentId === environmentId)?.label ?? null;
}
