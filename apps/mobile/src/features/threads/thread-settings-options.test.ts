import {
  getPromptControlledTraits,
  getTraitSelectChange,
} from "@t3tools/client-runtime/model-traits";
import {
  ProviderInstanceId,
  type ManagedPolicySummary,
  type ProviderOptionDescriptor,
  type RuntimeMode,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
  withImplicitFastModeSelection,
} from "../../lib/providerOptions";
import {
  RUNTIME_MODE_CHOICES,
  fastModeSwitchDescriptor,
  resolveNewThreadRuntimeMode,
  runtimeModeChoicesForBoth,
  withManagedRuntimeModeLimits,
} from "./thread-settings-options";

const policy = (organization: string, maxRuntimeMode?: RuntimeMode): ManagedPolicySummary => ({
  organization,
  lockedSettings: [],
  ...(maxRuntimeMode === undefined ? {} : { limits: { maxRuntimeMode } }),
});

describe("managed runtime mode limits", () => {
  it("disables modes above the strictest target's ceiling with that target's reason", () => {
    const choices = withManagedRuntimeModeLimits(RUNTIME_MODE_CHOICES, [
      policy("Wide Corp", "auto"),
      undefined,
      policy("Narrow Corp", "auto-accept-edits"),
    ]);

    expect(choices.map((choice) => [choice.mode, choice.disabledReason])).toEqual([
      ["approval-required", undefined],
      ["auto-accept-edits", undefined],
      ["auto", "Narrow Corp limits threads to Auto-accept edits."],
      ["full-access", "Wide Corp limits threads to Auto."],
    ]);
  });

  it("drops a new thread's draft mode above the ceiling for the default", () => {
    const capped = policy("Corp", "auto");
    expect(resolveNewThreadRuntimeMode("full-access", "auto", capped)).toBe("auto");
    expect(resolveNewThreadRuntimeMode("approval-required", "auto", capped)).toBe(
      "approval-required",
    );
    expect(resolveNewThreadRuntimeMode(undefined, "auto", capped)).toBe("auto");
    expect(resolveNewThreadRuntimeMode("full-access", "auto", undefined)).toBe("full-access");
  });
});

const effortDescriptor: Extract<ProviderOptionDescriptor, { type: "select" }> = {
  id: "effort",
  label: "Reasoning",
  type: "select",
  options: [
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium", isDefault: true },
    { id: "high", label: "High" },
    { id: "ultrathink", label: "Ultrathink" },
    { id: "ultracode", label: "Ultracode" },
  ],
  currentValue: "high",
  promptInjectedValues: ["ultrathink"],
};

describe("runtime choices while a model is staged", () => {
  it("offers only modes the applied model also takes, with its reasons", () => {
    const choice = (mode: RuntimeMode, disabledReason?: string) => ({
      ...RUNTIME_MODE_CHOICES.find((entry) => entry.mode === mode)!,
      ...(disabledReason === undefined ? {} : { disabledReason }),
    });
    const staged = [choice("approval-required"), choice("auto"), choice("full-access")];
    const applied = [choice("approval-required"), choice("full-access", "Capped by policy")];

    expect(runtimeModeChoicesForBoth(staged, applied)).toEqual([
      choice("approval-required"),
      choice("full-access", "Capped by policy"),
    ]);
  });
});

describe("fast mode switch", () => {
  // regression: #29729 Cursor reports Fast on by default, but its picker shows an unset fastMode as off
  it("shows a Fast switch, saves an unset fast mode as off, and saves on and off when toggled", () => {
    const capabilities = {
      optionDescriptors: [
        { id: "fastMode", label: "Fast", type: "boolean", currentValue: true } as const,
      ],
    };
    const selection = { instanceId: ProviderInstanceId.make("cursor"), model: "composer-2.5" };
    const descriptors = resolveProviderOptionDescriptors({ capabilities, selections: undefined });
    const fast = fastModeSwitchDescriptor(descriptors);
    const enabled = resolveProviderOptionDescriptors({
      capabilities,
      selections: [{ id: "fastMode", value: true }],
    });

    expect(fast).toMatchObject({ id: "fastMode", type: "boolean", label: "Fast" });
    expect({
      shown: fast?.currentValue,
      saved: withImplicitFastModeSelection(selection, [
        { instanceId: selection.instanceId, models: [{ slug: selection.model, capabilities }] },
      ]).options,
      turnedOff: applyProviderOptionSelection(descriptors, { id: "fastMode", value: false }),
      turnedOn: applyProviderOptionSelection(descriptors, { id: "fastMode", value: true }),
      shownWhenOn: fastModeSwitchDescriptor(enabled)?.currentValue,
      turnedOffAgain: applyProviderOptionSelection(enabled, { id: "fastMode", value: false }),
    }).toEqual({
      shown: false,
      saved: [{ id: "fastMode", value: false }],
      turnedOff: [{ id: "fastMode", value: false }],
      turnedOn: [{ id: "fastMode", value: true }],
      shownWhenOn: true,
      turnedOffAgain: [{ id: "fastMode", value: false }],
    });
  });

  it("treats a boolean named fast as the same switch and omits it when the model has none", () => {
    const fastDescriptor = {
      id: "fast",
      label: "Fast",
      type: "boolean",
      currentValue: false,
    } as const;
    expect(fastModeSwitchDescriptor([fastDescriptor])?.id).toBe("fast");
    expect(applyProviderOptionSelection([fastDescriptor], { id: "fast", value: true })).toEqual([
      { id: "fast", value: true },
    ]);
    expect(fastModeSwitchDescriptor([effortDescriptor])).toBeUndefined();
  });
});

describe("prompt-controlled reasoning", () => {
  it("removes the prefix when choosing a regular effort and saves Ultracode as an option", () => {
    const descriptors = [effortDescriptor];
    const prompt = "Ultrathink:\nsolve it";
    expect(
      getTraitSelectChange(
        { ...getPromptControlledTraits(descriptors, prompt), descriptors },
        effortDescriptor,
        prompt,
        "ultracode",
      ),
    ).toEqual({ prompt: "solve it", modelOptions: [{ id: "effort", value: "ultracode" }] });
  });
});
