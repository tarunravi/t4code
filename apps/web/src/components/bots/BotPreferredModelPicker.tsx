import type { ProviderInstanceId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { ProviderModelPicker } from "../chat/ProviderModelPicker.tsx";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout.tsx";
import { BotModelSpeed } from "./BotModelSpeed.tsx";
import {
  botFastMode,
  fastModeOption,
  modelOffersFastMode,
  sameBotModel,
  sameBotModelSetting,
  selectBotModel,
  selectBotSpeed,
  useBotModelChoices,
  type BotModelRef,
} from "./botModels.ts";
import { saveBotSettings, type BotCard } from "./botRegistry.ts";

function modelKey(handle: string, ref: BotModelRef | null): string {
  if (ref === null) return handle;
  const fast = fastModeOption(ref);
  return `${handle}\0${ref.instanceId}\0${ref.model}\0${fast === undefined ? "" : String(fast)}`;
}

/** Preferred model for one bot. A change saves at once; empty means the bot default. */
export function BotPreferredModelPicker(props: { readonly bot: BotCard }) {
  const gt = useGT();
  const { bot } = props;
  const choices = useBotModelChoices();
  const serverPreferred = bot.preferredModel ?? null;
  const serverKey = modelKey(bot.handle, serverPreferred);
  const [preferred, setPreferred] = useState<BotModelRef | null>(serverPreferred);
  const [seenKey, setSeenKey] = useState(serverKey);
  const [error, setError] = useState<string | null>(null);
  if (seenKey !== serverKey) {
    setSeenKey(serverKey);
    setPreferred(serverPreferred);
  }

  const defaultModel = bot.defaultModel ?? (bot.preferredModel ? null : bot.effectiveModel) ?? null;
  const defaultLabel = defaultModel
    ? gt`Uses default (${{ model: choices.label(defaultModel) }})`
    : gt`Uses default`;
  const shownModel = preferred ?? defaultModel ?? choices.pickerStart;
  const offersFast =
    shownModel !== null &&
    modelOffersFastMode(choices.entryFor(shownModel)?.models ?? [], shownModel.model);
  const fallbackLabel =
    preferred !== null &&
    sameBotModel(preferred, bot.preferredModel ?? null) &&
    bot.effectiveModel !== undefined &&
    !sameBotModel(preferred, bot.effectiveModel)
      ? gt`Effective model: ${{ model: choices.label(bot.effectiveModel) }}`
      : null;

  const apply = (next: BotModelRef | null) => {
    setPreferred(next);
    if (sameBotModelSetting(next, bot.preferredModel ?? null)) return;
    setError(null);
    void saveBotSettings(bot.handle, { preferredModel: next }, bot.environmentId).then(setError);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{gt`Model`}</span>
      {shownModel === null ? (
        <span className="text-sm text-muted-foreground">{gt`No providers available`}</span>
      ) : (
        <ProviderModelPicker
          environmentId={choices.environmentId}
          activeInstanceId={shownModel.instanceId as ProviderInstanceId}
          model={shownModel.model}
          lockedProvider={null}
          instanceEntries={choices.entries}
          selectLogicalProvider
          modelOptionsByInstance={choices.optionsFor(shownModel)}
          popupAlign="start"
          triggerClassName={cn(
            SETTINGS_PICKER_TRIGGER_CLASSNAME,
            "h-7.5 w-full rounded-md px-2.5 text-start text-xs sm:max-w-none sm:text-xs",
          )}
          triggerSuffix={<ChevronDownIcon aria-hidden data-composer-control-chevron />}
          triggerAriaLabel={gt`${{ name: bot.name }}'s model`}
          {...(preferred === null ? { triggerLabel: defaultLabel } : {})}
          onInstanceModelChange={(instanceId, model) =>
            apply(
              selectBotModel(
                preferred,
                shownModel,
                { instanceId, model },
                modelOffersFastMode(choices.entryFor({ instanceId, model })?.models ?? [], model),
              ),
            )
          }
        />
      )}
      {shownModel === null || !offersFast ? null : (
        <BotModelSpeed
          fast={botFastMode(preferred ?? shownModel)}
          onChange={(fast) => apply(selectBotSpeed(preferred, shownModel, fast))}
        />
      )}
      {preferred === null ? null : (
        <Button
          type="button"
          variant="ghost"
          size="compact"
          className="self-end"
          onClick={() => apply(null)}
        >
          {gt`Use default`}
        </Button>
      )}
      {fallbackLabel === null ? null : (
        <p className="text-xs text-muted-foreground">{fallbackLabel}</p>
      )}
      {error !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
