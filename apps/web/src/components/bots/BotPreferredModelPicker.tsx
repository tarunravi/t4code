import type { ProviderInstanceId } from "@t3tools/contracts";
import { withImplicitFastModeDefault } from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { usePrimarySettings } from "~/hooks/useSettings";
import { getProviderModelCapabilities } from "~/providerModels";

import {
  ComposerEffortColumn,
  ComposerSpeedFooter,
  describeComposerEffort,
} from "../chat/ComposerModelEffort.tsx";
import { ProviderModelPicker } from "../chat/ProviderModelPicker.tsx";
import type { TraitsSelectionInput } from "../chat/TraitsPicker.tsx";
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

/** Preferred model for one bot, using the composer's picker so Fast is in the menu. */
export function BotPreferredModelPicker(props: { readonly bot: BotCard }) {
  const gt = useGT();
  const messages = useMessages();
  const effortDisplay = usePrimarySettings((settings) => settings.effortDisplay);
  const { bot } = props;
  const choices = useBotModelChoices();
  const serverPreferred = bot.preferredModel ?? null;
  const serverKey = modelKey(bot.handle, serverPreferred);
  const [preferred, setPreferred] = useState<BotModelRef | null>(serverPreferred);
  const [traitOptions, setTraitOptions] = useState(serverPreferred?.options);
  const [seenKey, setSeenKey] = useState(serverKey);
  const [error, setError] = useState<string | null>(null);
  if (seenKey !== serverKey) {
    setSeenKey(serverKey);
    setPreferred(serverPreferred);
    setTraitOptions(serverPreferred?.options);
  }

  const apply = (next: BotModelRef | null) => {
    setPreferred(next);
    if (sameBotModelSetting(next, bot.preferredModel ?? null)) return;
    setError(null);
    void saveBotSettings(bot.handle, { preferredModel: next }, bot.environmentId).then(setError);
  };

  const defaultModel = bot.defaultModel ?? (bot.preferredModel ? null : bot.effectiveModel) ?? null;
  const shownModel = preferred ?? defaultModel ?? choices.pickerStart;
  const entry = shownModel ? choices.entryFor(shownModel) : undefined;
  const provider = entry?.driverKind;
  const models = entry?.models ?? [];
  const modelOptions =
    shownModel && provider
      ? withImplicitFastModeDefault(
          getProviderModelCapabilities(models, shownModel.model, provider),
          traitOptions ?? shownModel.options,
        )
      : (traitOptions ?? shownModel?.options);
  const traits: TraitsSelectionInput | null =
    shownModel !== null && provider !== undefined
      ? {
          provider,
          instanceId: shownModel.instanceId as ProviderInstanceId,
          models,
          model: shownModel.model,
          modelOptions,
          onModelOptionsChange: (next) => {
            setTraitOptions(next);
            const fast = next?.find((option) => option.id === "fastMode");
            if (typeof fast?.value !== "boolean" || shownModel === null) return;
            if (fast.value === botFastMode(preferred ?? shownModel)) return;
            apply(selectBotSpeed(preferred, shownModel, fast.value));
          },
        }
      : null;
  const effort = describeComposerEffort(traits, effortDisplay, "sm", messages);
  const fallbackLabel =
    preferred !== null &&
    sameBotModel(preferred, bot.preferredModel ?? null) &&
    bot.effectiveModel !== undefined &&
    !sameBotModel(preferred, bot.effectiveModel)
      ? gt`Effective model: ${{ model: choices.label(bot.effectiveModel) }}`
      : null;

  const pickModel = (instanceId: string, model: string) => {
    if (shownModel === null) return;
    const next = selectBotModel(
      preferred,
      shownModel,
      { instanceId, model },
      modelOffersFastMode(choices.entryFor({ instanceId, model })?.models ?? [], model),
    );
    setTraitOptions(next.options);
    apply(next);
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
          isComposerOwned
          size="sm"
          modelOptionsByInstance={choices.optionsFor(shownModel)}
          popupAlign="start"
          triggerClassName="w-full max-w-none justify-start rounded-lg px-2 text-sm sm:max-w-none"
          triggerSuffix={effort.suffix}
          triggerDetail={effort.detail}
          triggerAriaLabel={gt`${{ name: bot.name }}'s model`}
          effortColumn={<ComposerEffortColumn traits={traits} />}
          footer={<ComposerSpeedFooter traits={traits} />}
          onInstanceModelChange={(instanceId, model) => pickModel(instanceId, model)}
        />
      )}
      {preferred === null ? (
        <p className="text-xs text-muted-foreground">{gt`Using the default model`}</p>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="compact"
          className="self-end"
          onClick={() => {
            setTraitOptions(undefined);
            apply(null);
          }}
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
