export type MobileStageLabel = "Dev" | "Nightly";

export function resolveHomeBrand(platform: string, appName: string | undefined) {
  return platform === "ios" && appName === "T4 Code" ? appName : "T3 Code";
}

export function resolveMobileStageLabel(appVariant: unknown): MobileStageLabel | null {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel names
  if (appVariant === "development") return "Dev";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel names
  if (appVariant === "preview") return "Nightly";
  return null;
}
