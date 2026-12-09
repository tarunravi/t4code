import { useGT } from "gt-react";
import { useSyncExternalStore } from "react";

import { Switch } from "~/components/ui/switch";

import { SettingsRow, SettingsSection } from "./settingsLayout";
import { SparkFleetBody } from "./SparkFleetBody";
import {
  readLocalInferenceComposerEnabled,
  setLocalInferenceComposerEnabled,
  subscribeLocalInferenceComposer,
} from "./localInference";

/** SparkDash's fleet, and the switch that puts it on the composer. */
export function LocalInferenceSection() {
  const gt = useGT();
  const enabled = useSyncExternalStore(
    subscribeLocalInferenceComposer,
    readLocalInferenceComposerEnabled,
    () => false,
  );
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
      <SparkFleetBody />
    </SettingsSection>
  );
}
