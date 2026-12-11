import { parseSparkCollectorTarget } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState, useSyncExternalStore } from "react";

import { usePrimarySettings, useUpdatePrimarySettings } from "../../hooks/useSettings";
import { DraftInput } from "../ui/draft-input";
import { Switch } from "~/components/ui/switch";

import { SettingsRow, SettingsSection } from "./settingsLayout";
import { SparkFleetBody } from "./SparkFleetBody";
import {
  readLocalInferenceComposerEnabled,
  setLocalInferenceComposerEnabled,
  subscribeLocalInferenceComposer,
} from "./localInference";

/** Where SparkDash runs, and the switch that puts the fleet on the composer. */
export function LocalInferenceSection() {
  const gt = useGT();
  const enabled = useSyncExternalStore(
    subscribeLocalInferenceComposer,
    readLocalInferenceComposerEnabled,
    () => false,
  );
  const collector = usePrimarySettings((settings) => settings.sparkCollector);
  const updateSettings = useUpdatePrimarySettings();
  const [collectorError, setCollectorError] = useState<string | null>(null);
  return (
    <SettingsSection
      id="local-inference"
      title={gt`Local inference`}
      description={gt`Machines, models, and token totals collected by the Spark dashboard. This view does not send telemetry or look up cloud prices.`}
    >
      <SettingsRow
        title={gt`Show on the composer`}
        description={gt`Adds a Spark icon beside send. It opens this same list.`}
        control={
          <Switch
            size="sm"
            checked={enabled}
            aria-label={gt`Show Spark on the composer`}
            onCheckedChange={(checked) => setLocalInferenceComposerEnabled(Boolean(checked))}
          />
        }
      />
      <SettingsRow
        title={gt`Spark collector`}
        description={gt`The machine that runs the Spark dashboard, as user@host. Leave this empty until you set it. The dashboard stays on that machine's own 127.0.0.1 port 5555.`}
        control={
          <div className="flex w-full flex-col gap-1 sm:w-72">
            <DraftInput
              size="sm"
              value={collector}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              placeholder="user@host"
              aria-label={gt`Spark collector`}
              aria-invalid={collectorError !== null}
              onCommit={(next) => {
                const parsed = parseSparkCollectorTarget(next);
                if (!parsed.ok) {
                  setCollectorError(parsed.error);
                  return;
                }
                setCollectorError(null);
                if (parsed.target === collector) return;
                updateSettings({ sparkCollector: parsed.target, sparkCollectorPrompted: true });
              }}
            />
            {collectorError === null ? null : (
              <p className="text-xs text-destructive">{collectorError}</p>
            )}
          </div>
        }
      />
    </SettingsSection>
  );
}

/** The live Spark fleet, laid out as its own dashboard under the settings rows. */
export function SparkFleetSection() {
  const gt = useGT();
  return (
    <SettingsSection id="spark-fleet" title={gt`Fleet overview`} variant="plain">
      <SparkFleetBody />
    </SettingsSection>
  );
}
