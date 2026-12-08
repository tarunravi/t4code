import { DEFAULT_BOT_MODEL_SETTINGS, type ProviderInstanceId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { ProviderModelPicker } from "../chat/ProviderModelPicker.tsx";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout.tsx";
import { BotModelSpeed } from "./BotModelSpeed.tsx";
import {
  botFastMode,
  modelOffersFastMode,
  sameBotModelSetting,
  selectBotModel,
  selectBotSpeed,
  useBotModelChoices,
  type BotModelRef,
} from "./botModels.ts";
import { saveBotSettings, type BotCard } from "./botRegistry.ts";

/**
 * Preferred model is stored on the bot. Fallback and the subagent allowlist
 * are the global Settings → Bots values; this page only shows them.
 */
export function BotPageSettings(props: { readonly bot: BotCard; readonly onClose: () => void }) {
  const gt = useGT();
  const { bot } = props;
  const choices = useBotModelChoices();
  const globals = choices.settings.bots ?? DEFAULT_BOT_MODEL_SETTINGS;
  const [preferred, setPreferred] = useState<BotModelRef | null>(bot.preferredModel ?? null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const shown = preferred ?? bot.defaultModel ?? bot.effectiveModel ?? choices.pickerStart;
  const offersFast =
    shown !== null && modelOffersFastMode(choices.entryFor(shown)?.models ?? [], shown.model);
  const fallbacks = globals.fallbackModelSelections;
  const allowed = globals.subagentModels;

  const save = async () => {
    if (sameBotModelSetting(preferred, bot.preferredModel ?? null)) {
      props.onClose();
      return;
    }
    setSaving(true);
    const failure = await saveBotSettings(
      bot.handle,
      { preferredModel: preferred },
      bot.environmentId,
    );
    setSaving(false);
    if (failure !== null) {
      setError(failure);
      return;
    }
    props.onClose();
  };

  return (
    <form
      className="mx-auto flex w-full max-w-lg flex-col gap-6 px-6 py-10"
      aria-label={gt`${{ name: bot.name }} settings`}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-medium">{bot.name}</h1>
        <Button type="button" variant="ghost" size="sm" onClick={props.onClose}>
          <T>Close</T>
        </Button>
      </div>
      <label className="flex flex-col gap-2 text-sm">
        <span className="font-medium">
          <T>Preferred model</T>
        </span>
        {shown === null ? (
          <span className="text-muted-foreground">
            <T>No providers available</T>
          </span>
        ) : (
          <ProviderModelPicker
            environmentId={choices.environmentId}
            activeInstanceId={shown.instanceId as ProviderInstanceId}
            model={shown.model}
            lockedProvider={null}
            instanceEntries={choices.entries}
            selectLogicalProvider
            modelOptionsByInstance={choices.optionsFor(shown)}
            popupAlign="start"
            triggerClassName={cn(SETTINGS_PICKER_TRIGGER_CLASSNAME, "w-full")}
            triggerSuffix={<ChevronDownIcon aria-hidden />}
            triggerAriaLabel={gt`${{ name: bot.name }}'s model`}
            onInstanceModelChange={(instanceId, model) =>
              setPreferred(
                selectBotModel(
                  preferred,
                  shown,
                  { instanceId, model },
                  modelOffersFastMode(choices.entryFor({ instanceId, model })?.models ?? [], model),
                ),
              )
            }
          />
        )}
        {shown === null || !offersFast ? null : (
          <BotModelSpeed
            fast={botFastMode(preferred ?? shown)}
            onChange={(fast) => setPreferred(selectBotSpeed(preferred, shown, fast))}
          />
        )}
        {preferred === null ? null : (
          <Button
            type="button"
            variant="ghost"
            size="compact"
            className="self-start"
            onClick={() => setPreferred(null)}
          >
            <T>Use the default model</T>
          </Button>
        )}
      </label>
      <section className="flex flex-col gap-1 text-sm">
        <h2 className="font-medium">
          <T>Fallback model</T>
        </h2>
        <p className="text-muted-foreground">
          {fallbacks.length === 0 ? (
            <T>No fallback model</T>
          ) : (
            fallbacks.map((entry) => choices.label(entry)).join(", ")
          )}
        </p>
      </section>
      <section className="flex flex-col gap-1 text-sm">
        <h2 className="font-medium">
          <T>Subagent models</T>
        </h2>
        <p className="text-muted-foreground">
          {allowed === null ? (
            <T>Any model</T>
          ) : allowed.length === 0 ? (
            <T>No models</T>
          ) : (
            allowed.map((entry) => choices.label(entry)).join(", ")
          )}
        </p>
        <p className="text-muted-foreground">
          <T>Fallback and subagent models apply to every bot.</T>
        </p>
      </section>
      <Link to="/settings/bots" search={{}} className="text-sm underline">
        <T>Change fallback and subagent models in Settings → Bots</T>
      </Link>
      {error === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={saving}>
        <T>Save</T>
      </Button>
    </form>
  );
}
