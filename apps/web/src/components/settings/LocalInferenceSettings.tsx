import { LocalInferenceSection, SparkFleetSection } from "./LocalInferenceSection";
import { SettingsPageContainer } from "./settingsLayout";

/** Settings → Local inference. The Spark fleet is not a bot setting. */
export function LocalInferenceSettings() {
  return (
    <SettingsPageContainer width="expanded">
      <LocalInferenceSection />
      <SparkFleetSection />
    </SettingsPageContainer>
  );
}
