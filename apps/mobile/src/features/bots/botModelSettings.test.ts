import {
  BotId,
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
  type ServerConfig,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { botModelSettings } from "./botModelSettings";

it("saves and resets the pooled parent separately from an individual bot override", () => {
  const override = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6" };
  const bot = {
    id: BotId.make("test-bot"),
    handle: "test-bot",
    name: "Test",
    threadId: null,
    main: true,
    preferredModel: override,
  };
  const defaults = {
    ...DEFAULT_SERVER_SETTINGS.bots,
    fallbackModelSelections: [override],
    subagentModels: [override],
    computer: { ...DEFAULT_SERVER_SETTINGS.bots.computer, enabled: false },
  };
  const config = {
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      bots: defaults,
      providerInstances: {
        cursor_one: { driver: "cursor", enabled: true },
        cursor_two: { driver: "cursor", enabled: true },
      },
    },
    providers: ["cursor_one", "cursor_two"].map((instanceId) => ({
      instanceId,
      driver: "cursor",
      enabled: true,
      installed: true,
      auth: { status: "authenticated" },
      models: [{ slug: "grok-4.7", name: "Grok 4.7", capabilities: null }],
    })),
  } as unknown as ServerConfig;
  const picker = botModelSettings(config, bot, "parent");
  expect(picker.selected).toBeNull();
  expect(picker.options).toHaveLength(1);
  const saved = picker.change(picker.options[0]!);
  const parent = { instanceId: ProviderInstanceId.make("cursor"), model: "grok-4.7" };
  expect(saved).toEqual({ patch: { bots: { ...defaults, parentModelSelection: parent } } });
  const reopened = { ...config, settings: { ...config.settings, ...saved?.patch } };
  const shared = botModelSettings(reopened, bot, "parent");
  expect(shared.selected).toEqual(parent);
  expect(shared.change(null)).toEqual({ patch: { bots: defaults } });
  const withSpeed = {
    ...defaults,
    parentModelSelection: { ...parent, options: [{ id: "fastMode", value: true }] },
  };
  const fast = botModelSettings(
    { ...config, settings: { ...config.settings, bots: withSpeed } },
    bot,
    "parent",
  );
  expect(fast.change(fast.options[0]!)).toBeNull();

  const own = botModelSettings(reopened, bot, "bot");
  expect(own.selected).toEqual(override);
  expect(own.change(own.options.find((option) => option.slug === parent.model)!)).toEqual({
    handle: bot.handle,
    preferredModel: parent,
  });
  const reset = own.change(null);
  expect(reset).toEqual({ handle: bot.handle, preferredModel: null });
  const following = botModelSettings(reopened, { ...bot, ...reset }, "bot");
  expect(following.selected).toBeNull();
  expect(following.inherited).toEqual(parent);
});
