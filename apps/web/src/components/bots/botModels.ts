import { useAtomValue } from "@effect/atom-react";
import type { ModelSelection, ProviderInstanceId } from "@t3tools/contracts";

import { usePrimarySettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import {
  deriveLogicalProviderInstanceEntries,
  logicalInstanceIdInEntries,
  providerInstanceEntriesFor,
} from "~/providerInstances";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { primaryServerProvidersAtom } from "~/state/server";

import { getDisplayModelName } from "../chat/providerIconUtils";

export interface BotModelRef {
  readonly instanceId: string;
  readonly model: string;
  readonly options?: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }>;
}

/**
 * The provider instances and models a bot can run on: the primary server's,
 * since bots live there. `label` names a selection the way the model picker does.
 */
export function useBotModelChoices() {
  const environmentId = usePrimaryEnvironmentId();
  const settings = usePrimarySettings();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const logicalEntries = deriveLogicalProviderInstanceEntries(entries);
  const entryFor = (selection: BotModelRef) => {
    const instanceId = logicalInstanceIdInEntries(
      logicalEntries,
      selection.instanceId as ProviderInstanceId,
    );
    return logicalEntries.find((entry) => entry.instanceId === instanceId);
  };
  const optionsFor = (selection: BotModelRef | null) =>
    getCustomModelOptionsByInstance(
      settings,
      providers,
      (selection?.instanceId ?? null) as ProviderInstanceId | null,
      selection?.model ?? null,
    );
  const label = (selection: BotModelRef) => {
    const entry = entryFor(selection);
    const model = entry?.models.find(
      (candidate) =>
        candidate.slug === selection.model || candidate.aliases?.includes(selection.model),
    );
    return model ? getDisplayModelName(model) : selection.model;
  };
  const firstAvailable = logicalEntries.find(
    (entry) => entry.isAvailable && entry.models.length > 0,
  );
  const firstModel =
    firstAvailable?.models.find((model) => model.isDefault === true) ?? firstAvailable?.models[0];
  // Where an empty picker opens; a pick still has to be made.
  const pickerStart: ModelSelection | null =
    firstAvailable && firstModel
      ? { instanceId: firstAvailable.instanceId, model: firstModel.slug }
      : null;
  return { environmentId, settings, entries, optionsFor, label, pickerStart, entryFor };
}

export const sameBotModel = (left: BotModelRef | null, right: BotModelRef | null) =>
  left?.instanceId === right?.instanceId && left?.model === right?.model;

/** `undefined` when the model has no fastMode option; `false` is an explicit Standard. */
export function fastModeOption(ref: BotModelRef | null | undefined): boolean | undefined {
  const value = ref?.options?.find((option) => option.id === "fastMode")?.value;
  return typeof value === "boolean" ? value : undefined;
}

export function botFastMode(ref: BotModelRef | null | undefined): boolean {
  return fastModeOption(ref) === true;
}

export function sameBotModelSetting(left: BotModelRef | null, right: BotModelRef | null): boolean {
  return sameBotModel(left, right) && fastModeOption(left) === fastModeOption(right);
}

export function modelOffersFastMode(
  models: ReadonlyArray<{
    readonly slug: string;
    readonly aliases?: ReadonlyArray<string> | undefined;
    readonly capabilities?:
      | {
          readonly optionDescriptors?:
            | ReadonlyArray<{ readonly id: string; readonly type: string }>
            | undefined;
        }
      | null
      | undefined;
  }>,
  model: string,
): boolean {
  const match = models.find(
    (entry) => entry.slug === model || entry.aliases?.includes(model) === true,
  );
  return (
    match?.capabilities?.optionDescriptors?.some(
      (descriptor) => descriptor.id === "fastMode" && descriptor.type === "boolean",
    ) === true
  );
}

/** Fast is the same model id with `fastMode: true`. */
export function withBotFastMode(
  ref: Pick<BotModelRef, "instanceId" | "model">,
  fast: boolean,
): BotModelRef {
  return {
    instanceId: ref.instanceId,
    model: ref.model,
    options: [{ id: "fastMode", value: fast }],
  };
}

/**
 * Picking a model keeps the current speed when that model advertises fastMode.
 * A model without the switch stores only the id.
 */
export function selectBotModel(
  current: BotModelRef | null,
  shown: BotModelRef | null,
  next: Pick<BotModelRef, "instanceId" | "model">,
  offersFast: boolean,
): BotModelRef {
  if (!offersFast) return { instanceId: next.instanceId, model: next.model };
  return withBotFastMode(next, botFastMode(current ?? shown));
}

/**
 * Standard or Fast on the row. Choosing the speed the default already runs
 * leaves the bot on that default; any other speed pins this model.
 */
export function selectBotSpeed(
  current: BotModelRef | null,
  shown: BotModelRef,
  fast: boolean,
): BotModelRef | null {
  if (current === null && fast === botFastMode(shown)) return null;
  const base = current ?? shown;
  return withBotFastMode({ instanceId: base.instanceId, model: base.model }, fast);
}
