import type { EnvironmentBotSummary } from "@t3tools/client-runtime/rpc";
import type { ServerConfig } from "@t3tools/contracts";
import { pickModelSelection } from "@t3tools/shared/model";

import {
  automaticRoutingModelOption,
  buildModelOptions,
  modelOptionForSelection,
  type ModelOption,
} from "../../lib/modelOptions";

export type BotModelTarget = "parent" | "bot";
export type BotModel = NonNullable<EnvironmentBotSummary["preferredModel"]>;

export function botModelSettings(
  config: ServerConfig,
  bot: EnvironmentBotSummary,
  target: BotModelTarget,
) {
  const defaults = config.settings.bots;
  const parent = defaults.parentModelSelection;
  const preferred = bot.preferredModel ?? null;
  const inherited = bot.defaultModel ?? (preferred === null ? bot.effectiveModel : null) ?? parent;
  const selected = target === "parent" ? parent : preferred;
  const options = buildModelOptions(config, selected ?? parent ?? inherited, undefined, null);
  const label = (model: BotModel) => modelOptionForSelection(options, model)?.label ?? model.model;

  function change(option: ModelOption | null) {
    const pick = option && automaticRoutingModelOption(option).selection;
    const next = pick && pickModelSelection(selected, pick.instanceId, pick.model);
    if (next === selected) return null;
    return target === "parent"
      ? { patch: { bots: { ...defaults, parentModelSelection: next } } }
      : { handle: bot.handle, preferredModel: next };
  }

  return { parent, preferred, inherited, selected, options, label, change };
}
