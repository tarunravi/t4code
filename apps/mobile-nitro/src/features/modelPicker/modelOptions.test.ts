import { DEFAULT_SERVER_SETTINGS, ProviderInstanceId, type ServerConfig } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { buildModelOptions, findModelOption, isModelSelectionUnavailable } from "./modelOptions.ts";

it("opens a cached member on the logical model even when the default is disabled", () => {
  const config = {
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        codex: { driver: "codex", enabled: false },
        work: { driver: "codex", enabled: true },
      },
    },
    providers: ["codex", "work"].map((instanceId) => ({
      instanceId,
      driver: "codex",
      enabled: instanceId === "work",
      installed: true,
      auth: { status: "authenticated" },
      models: instanceId === "work" ? [{ slug: "second", name: "Second", capabilities: null }] : [],
    })),
  } as unknown as ServerConfig;
  const cached = { instanceId: ProviderInstanceId.make("work"), model: "second" };
  const rows = buildModelOptions(config, cached, null);
  const selection = { ...cached, instanceId: ProviderInstanceId.make("codex") };
  expect(rows).toHaveLength(1);
  expect(findModelOption(config, rows, cached)?.selection).toEqual(selection);
  expect(isModelSelectionUnavailable(config, selection, null)).toBe(false);
  expect(isModelSelectionUnavailable(config, { ...selection, model: "gone" }, null)).toBe(true);
});
