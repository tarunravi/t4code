import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveLogicalProviderInstanceEntries,
  deriveProviderInstanceEntries,
} from "../../providerInstances";
import { providerAccounts } from "../settings/ProviderAccounts.logic";
import { modelAccountChoices, modelRowAccountChipLabels } from "./ProviderModelPicker.logical";

const NOW = Date.parse("2026-06-01T00:00:00.000Z");
const cursor = ProviderDriverKind.make("cursor");
const antigravity = ProviderDriverKind.make("antigravity");

const exhaustedCursorLimits: ServerProviderUsageLimits = {
  checkedAt: "2026-06-01T00:00:00.000Z",
  windows: [
    {
      id: "apiPercentUsed",
      kind: "monthly",
      label: "API",
      usedPercent: 100,
      resetsAt: "2099-01-01T00:00:00.000Z",
    },
    {
      id: "autoPercentUsed",
      kind: "monthly",
      label: "Auto",
      usedPercent: 100,
      resetsAt: "2099-01-01T00:00:00.000Z",
    },
  ],
};

const provider = (
  driver: ProviderDriverKind,
  instanceId: string,
  models: ReadonlyArray<string>,
  extras: Partial<ServerProvider> = {},
) => ({
  instanceId: instanceId as ProviderInstanceId,
  driver,
  enabled: true,
  installed: true,
  version: null,
  status: "ready" as const,
  auth: { status: "authenticated" as const },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: models.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
  slashCommands: [],
  skills: [],
  ...extras,
});

const logical = (providers: ReadonlyArray<ServerProvider>) =>
  deriveLogicalProviderInstanceEntries(deriveProviderInstanceEntries(providers))[0]!;

describe("logical model account routing", () => {
  it("collapses several Cursor accounts to one choice and draws no account chip", () => {
    const providers = [
      provider(cursor, "cursor_2", ["grok-4.7"], { displayName: "Cursor account 2" }),
      provider(cursor, "cursor_3", ["grok-4.7"], { displayName: "Cursor account 3" }),
      provider(cursor, "cursor_4", ["grok-4.7", "composer-2.5"], {
        displayName: "Cursor account 4",
      }),
    ];
    const entry = logical(providers);
    const choices = modelAccountChoices(entry, "grok-4.7", undefined, NOW);

    expect(entry.accountEntries.length).toBeGreaterThan(1);
    expect(
      choices.map((choice) => [choice.entry.instanceId, choice.selectable, choice.disabledReason]),
    ).toEqual([["cursor", true, null]]);
    expect(modelRowAccountChipLabels(choices)).toEqual([]);
  });

  it("does not surface a pinned or exhausted account as its own row", () => {
    const pinned = ProviderInstanceId.make("cursor_3");
    const providers = [
      provider(cursor, "cursor_2", ["grok-4.7"], { displayName: "Cursor account 2" }),
      provider(cursor, "cursor_3", ["grok-4.7"], { displayName: "Cursor account 3" }),
      provider(cursor, "cursor_4", ["grok-4.7"], {
        displayName: "Cursor account 4",
        usageLimits: exhaustedCursorLimits,
      }),
    ];
    const choices = modelAccountChoices(logical(providers), "grok-4.7", undefined, NOW);

    expect(choices).toHaveLength(1);
    expect(choices[0]?.entry.instanceId).toBe("cursor");
    expect(choices[0]?.selectable).toBe(true);
    expect(choices.map((choice) => choice.entry.instanceId)).not.toContain(pinned);
    expect(choices.map((choice) => choice.entry.instanceId)).not.toContain("cursor_4");
  });

  it("disables the pooled choice when every account for the model is exhausted", () => {
    const providers = [
      provider(cursor, "cursor_2", ["grok-4.7"], {
        displayName: "Cursor account 2",
        usageLimits: exhaustedCursorLimits,
      }),
      provider(cursor, "cursor_3", ["grok-4.7"], {
        displayName: "Cursor account 3",
        usageLimits: exhaustedCursorLimits,
      }),
    ];

    expect(
      modelAccountChoices(logical(providers), "grok-4.7", undefined, NOW).map((choice) => [
        choice.entry.instanceId,
        choice.selectable,
        choice.disabledReason,
      ]),
    ).toEqual([["cursor", false, "exhausted"]]);
  });

  it("leaves the settings account list as one row per account", () => {
    const providers = [
      provider(cursor, "cursor_2", ["grok-4.7"], { displayName: "Cursor account 2" }),
      provider(cursor, "cursor_3", ["grok-4.7"], { displayName: "Cursor account 3" }),
      provider(cursor, "cursor_4", ["grok-4.7"], {
        displayName: "Cursor account 4",
        usageLimits: exhaustedCursorLimits,
      }),
    ];
    const listed = providerAccounts(
      cursor,
      providers,
      { "grok-4.7": ProviderInstanceId.make("cursor_3") },
      new Set(),
    );

    expect(listed.accounts.map((account) => [account.instanceId, account.label])).toEqual([
      ["cursor_2", "Cursor account 2"],
      ["cursor_3", "Cursor account 3"],
      ["cursor_4", "Cursor account 4"],
    ]);
    expect(modelAccountChoices(logical(providers), "grok-4.7", undefined, NOW)).toHaveLength(1);
  });

  it("ignores an account that does not offer the model", () => {
    const entry = logical([
      provider(antigravity, "antigravity", ["gemini-4-neon", "gemini-4-hydrogen"]),
      provider(antigravity, "antigravity_work", ["gemini-4-hydrogen"]),
    ]);

    expect(
      modelAccountChoices(entry, "gemini-4-neon", undefined, NOW).map((choice) => [
        choice.entry.instanceId,
        choice.selectable,
        choice.disabledReason,
      ]),
    ).toEqual([["antigravity", true, null]]);
  });

  it("disables the choice when every account that offers the model is unavailable", () => {
    const entry = logical([
      provider(antigravity, "antigravity", ["gemini-4-neon"], { enabled: false }),
      provider(antigravity, "antigravity_work", ["gemini-4-neon"], {
        availability: "unavailable",
      }),
    ]);

    expect(
      modelAccountChoices(entry, "gemini-4-neon", undefined, NOW).map((choice) => [
        choice.selectable,
        choice.disabledReason,
      ]),
    ).toEqual([[false, "unavailable"]]);
  });
});
