import { describe, expect, it } from "vite-plus/test";

import {
  modelOffersFastMode,
  sameBotModelSetting,
  selectBotModel,
  selectBotSpeed,
  withBotFastMode,
} from "./botModels.ts";

const grok = {
  slug: "grok-4.7",
  capabilities: {
    optionDescriptors: [{ id: "fastMode", type: "boolean" }],
  },
};
const opus = { slug: "claude-opus-5-5", capabilities: { optionDescriptors: [] } };

describe("bot model speed", () => {
  it("keeps grok-4.7 and stores fastMode instead of a second model id", () => {
    expect(modelOffersFastMode([grok, opus], "grok-4.7")).toBe(true);
    expect(modelOffersFastMode([grok, opus], "claude-opus-5-5")).toBe(false);

    const standard = { instanceId: "grok", model: "grok-4.7" };
    expect(selectBotSpeed(null, standard, false)).toBeNull();
    expect(selectBotSpeed(null, standard, true)).toEqual(withBotFastMode(standard, true));
    expect(selectBotModel(null, standard, { instanceId: "grok", model: "grok-4.7" }, true)).toEqual(
      { instanceId: "grok", model: "grok-4.7", options: [{ id: "fastMode", value: false }] },
    );
    expect(
      selectBotModel(
        withBotFastMode(standard, true),
        standard,
        { instanceId: "claude", model: "claude-opus-5-5" },
        false,
      ),
    ).toEqual({ instanceId: "claude", model: "claude-opus-5-5" });
    expect(
      sameBotModelSetting(withBotFastMode(standard, true), {
        instanceId: "grok",
        model: "grok-4.7",
      }),
    ).toBe(false);
    expect(
      sameBotModelSetting(withBotFastMode(standard, false), withBotFastMode(standard, false)),
    ).toBe(true);
  });
});
