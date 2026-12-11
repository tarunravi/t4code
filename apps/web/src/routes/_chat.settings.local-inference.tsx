import { createFileRoute } from "@tanstack/react-router";

import { LocalInferenceSettings } from "../components/settings/LocalInferenceSettings";

function SettingsLocalInferenceRoute() {
  return <LocalInferenceSettings />;
}

export const Route = createFileRoute("/_chat/settings/local-inference")({
  component: SettingsLocalInferenceRoute,
});
