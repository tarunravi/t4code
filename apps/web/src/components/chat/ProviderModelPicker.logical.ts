import { providerOffersModel } from "@t3tools/shared/accountPooling";
import { pooledModelChoice, type PooledModelDisabledReason } from "@t3tools/shared/usageLimits";

import {
  isProviderInstancePickerReady,
  type LogicalProviderInstanceEntry,
  type ProviderInstanceEntry,
} from "../../providerInstances";

export type { PooledModelDisabledReason };

export interface ModelAccountChoiceState {
  /** The logical provider, never one signed-in account. */
  readonly entry: ProviderInstanceEntry;
  readonly compatible: boolean;
  readonly selectable: boolean;
  readonly disabledReason: PooledModelDisabledReason | null;
}

/**
 * One composer row for a model. Accounts stay in the pool: a pinned or exhausted account is not
 * its own choice, and the row is disabled only when none of them can run the model.
 */
export function modelAccountChoices(
  logicalEntry: LogicalProviderInstanceEntry,
  model: string,
  offersModel: (entry: ProviderInstanceEntry, model: string) => boolean = (entry, model) =>
    providerOffersModel(entry.snapshot, model),
  nowMs: number = Date.now(),
): ReadonlyArray<ModelAccountChoiceState> {
  const byId = new Map(logicalEntry.accountEntries.map((entry) => [entry.instanceId, entry]));
  const choice = pooledModelChoice({
    driver: logicalEntry.driverKind,
    accounts: logicalEntry.accountEntries.map((entry) => entry.snapshot),
    model,
    nowMs,
    canRun: (account) => {
      const entry = byId.get(account.instanceId);
      return entry !== undefined && isProviderInstancePickerReady(entry);
    },
    offersModel: (account, offered) => {
      const entry = byId.get(account.instanceId);
      return entry !== undefined && offersModel(entry, offered);
    },
  });
  if (choice === null) return [];
  return [
    {
      entry: logicalEntry,
      compatible: true,
      selectable: choice.selectable,
      disabledReason: choice.disabledReason,
    },
  ];
}

/**
 * Initials drawn beside a model name. Accounts stay in the pool, so a row never shows one chip
 * per signed-in account.
 */
export function modelRowAccountChipLabels(
  _choices: ReadonlyArray<ModelAccountChoiceState>,
): readonly string[] {
  return [];
}
