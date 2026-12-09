import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
  type ServerConfig,
  type ServerSettings,
} from "@t3tools/contracts";

import { providerAccounts } from "../features/settings/providerAccountGroups";
import {
  automaticRoutingModelOption,
  buildModelOptions,
  modelOptionForSelection,
  describeUnavailableModelSelection,
  groupByProvider,
  isModelSelectionUnavailable,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
  resolveSelectableModelSelection,
  type ModelOption,
} from "./modelOptions";

describe("mobile model options", () => {
  it("reuses options for the same config and rebuilds them for a pushed one", () => {
    const provider = {
      instanceId: "codex",
      driver: "codex",
      enabled: true,
      installed: true,
      auth: { status: "authenticated" },
      models: [{ slug: "gpt-6", name: "GPT-6", isCustom: false, capabilities: null }],
    };
    const config = { providers: [provider] } as unknown as ServerConfig;
    const selection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6" };

    const options = buildModelOptions(config, selection, undefined, null);
    expect(buildModelOptions(config, { ...selection }, undefined, null)).toBe(options);
    expect(buildModelOptions(config, null, undefined, null)).not.toBe(options);

    const pushed = {
      providers: [
        { ...provider, models: [{ ...provider.models[0], slug: "gpt-7", name: "GPT-7" }] },
      ],
    } as unknown as ServerConfig;
    expect(buildModelOptions(pushed, null, undefined, null).map((option) => option.label)).toEqual([
      "GPT-7",
    ]);
  });

  it("distinguishes same-name OpenCode models without changing their routing", () => {
    const sources = [
      { id: "anthropic", label: "Anthropic" },
      { id: "github-copilot", label: "GitHub Copilot" },
      { id: "opencode", label: "OpenCode Zen" },
    ];
    const config = {
      providers: [
        {
          instanceId: "opencode_work",
          driver: "opencode",
          displayName: "OpenCode Work",
          enabled: true,
          installed: true,
          auth: { status: "authenticated" },
          models: sources.map((source) => ({
            slug: `${source.id}/claude-fable-5`,
            name: "Claude Fable 5",
            subProvider: source.label,
            isCustom: false,
            capabilities: null,
          })),
        },
      ],
    } as unknown as ServerConfig;
    const selection = {
      instanceId: ProviderInstanceId.make("opencode_work"),
      model: "github-copilot/claude-fable-5",
    };

    const options = buildModelOptions(config, selection, undefined, null);

    expect(options).toMatchObject(
      sources.map((source) => ({
        key: `opencode_work:${source.id}/claude-fable-5`,
        label: "Claude Fable 5",
        subtitle: source.label,
        providerLabel: "OpenCode Work",
        selection: {
          instanceId: "opencode_work",
          model: `${source.id}/claude-fable-5`,
        },
      })),
    );
    expect(groupByProvider(options)).toEqual([
      { providerKey: "opencode_work", providerLabel: "OpenCode Work", models: options },
    ]);
  });

  it("limits existing threads to their provider while new tasks keep every provider", () => {
    const providers = ["codex", "claudeAgent"].map((instanceId) => ({
      instanceId,
      driver: instanceId,
      enabled: true,
      installed: true,
      auth: { status: "authenticated" },
      models: [{ slug: "test", name: instanceId, capabilities: null }],
    }));
    const config = { providers } as unknown as ServerConfig;
    const selection = { instanceId: ProviderInstanceId.make("codex"), model: "test" };

    expect(
      buildModelOptions(config, selection, undefined, null).map((option) => option.providerKey),
    ).toEqual(["codex", "claudeAgent"]);
    expect(buildModelOptions(config, selection, selection.instanceId, null)).toEqual(
      buildModelOptions(config, selection, undefined, null).filter(
        (option) => option.providerKey === "codex",
      ),
    );
  });

  it("keeps accounts in the continuation group and excludes other providers", () => {
    const config = {
      providers: [
        { instanceId: "codex", driver: "codex", continuation: { groupKey: "shared" } },
        { instanceId: "codex_work", driver: "codex", continuation: { groupKey: "shared" } },
        { instanceId: "codex_other", driver: "codex", continuation: { groupKey: "other" } },
        { instanceId: "claude", driver: "claudeAgent", continuation: { groupKey: "shared" } },
      ].map((provider) => ({
        ...provider,
        enabled: true,
        installed: true,
        auth: { status: "authenticated" },
        models: [{ slug: "test", name: "Test", capabilities: null }],
      })),
    } as unknown as ServerConfig;
    const options = buildModelOptions(config, null, ProviderInstanceId.make("codex"), null);
    expect(options.map((option) => option.providerKey)).toEqual(["codex"]);
    expect(options.map((option) => option.selection.instanceId)).toEqual(["codex"]);
    expect(options[0]?.accountOptions?.map((option) => option.selection.instanceId)).toEqual([
      "codex",
      "codex_work",
    ]);
  });

  it.each(["disabled", "unavailable", "missing"] as const)(
    "retains the selected %s provider's fallback in a filtered catalog",
    (state) => {
      const selection = {
        instanceId: ProviderInstanceId.make("google_work"),
        model: "saved-model",
        options: [{ id: "native-option", value: "saved-choice" }],
      };
      const provider = {
        instanceId: selection.instanceId,
        driver: "antigravity",
        displayName: "Google Work",
        enabled: state !== "disabled",
        installed: true,
        availability: state === "unavailable" ? "unavailable" : "available",
        auth: { status: "authenticated" },
        models: [{ slug: selection.model, name: "Saved model", capabilities: null }],
      };
      const config = {
        providers: state === "missing" ? [] : [provider],
        settings: { providerInstances: { google_work: { driver: "antigravity" } } },
      } as unknown as ServerConfig;
      const options = buildModelOptions(config, selection, selection.instanceId, null);
      expect(options).toEqual(buildModelOptions(config, selection, undefined, null));
      expect(options).toHaveLength(1);
      expect(options[0]).toMatchObject({ selection, isUnavailable: true });
    },
  );

  it("rejects stored selections whose provider is not usable", () => {
    const config = {
      providers: [
        {
          instanceId: "codex",
          driver: "codex",
          enabled: true,
          installed: true,
          auth: { status: "authenticated" },
          models: [],
        },
        {
          instanceId: "claudeAgent",
          driver: "claudeAgent",
          enabled: false,
          installed: true,
          auth: { status: "authenticated" },
          models: [],
        },
      ],
    } as unknown as ServerConfig;

    const usable = {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.6-sol",
    };
    const disabled = {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-5",
    };
    const removed = {
      instanceId: ProviderInstanceId.make("codex_personal"),
      model: "gpt-5.6-sol",
    };

    expect(resolveSelectableModelSelection(config, usable, null)).toBe(usable);
    expect(resolveSelectableModelSelection(config, disabled, null)).toBeNull();
    expect(resolveSelectableModelSelection(config, removed, null)).toBeNull();
    expect(isModelSelectionUnavailable(config, disabled, null)).toBe(true);
    expect(isModelSelectionUnavailable(config, removed, null)).toBe(false);
    expect(resolveSelectableModelSelection(null, disabled, null)).toBe(disabled);
  });

  it("keeps legacy models out of implicit defaults", () => {
    const config = {
      providers: [
        {
          instanceId: "codex",
          driver: "codex",
          displayName: "Codex",
          enabled: true,
          installed: true,
          auth: { status: "authenticated" },
          models: [
            { slug: "gpt-5.6-sol", name: "GPT-5.6 Sol", isCustom: false, capabilities: null },
            {
              slug: "gpt-5.4",
              name: "GPT-5.4",
              isCustom: false,
              isLegacy: true,
              capabilities: null,
            },
          ],
        },
      ],
    } as unknown as ServerConfig;

    const current = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" };
    const legacy = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };

    expect(resolveDefaultableModelSelection(config, current, null)).toBe(current);
    expect(resolveDefaultableModelSelection(config, legacy, null)).toBeNull();
    expect(resolveDefaultableModelSelection(null, legacy, null)).toBe(legacy);
  });

  it("resolves new tasks from draft, project, sticky, then provider defaults", () => {
    const draft = { instanceId: ProviderInstanceId.make("codex"), model: "draft" };
    const project = { instanceId: ProviderInstanceId.make("codex"), model: "project" };
    const sticky = { instanceId: ProviderInstanceId.make("codex"), model: "sticky" };
    const providerDefault = {
      selection: { instanceId: ProviderInstanceId.make("codex"), model: "default" },
      isDefault: true,
    } as ModelOption;
    const resolve = (
      draftSelection: ModelSelection | null,
      projectDefaultSelection: ModelSelection | null,
      stickySelection: ModelSelection | null,
    ) =>
      resolveNewTaskModelSelection({
        draftSelection,
        projectDefaultSelection,
        stickySelection,
        modelOptions: [providerDefault],
      });

    expect(resolve(draft, project, sticky)).toBe(draft);
    expect(resolve(null, project, sticky)).toBe(project);
    expect(resolve(null, null, sticky)).toBe(sticky);
    expect(resolve(null, null, null)).toBe(providerDefault.selection);

    const unavailable = { ...providerDefault, isUnavailable: true };
    expect(
      resolveNewTaskModelSelection({
        draftSelection: null,
        projectDefaultSelection: null,
        stickySelection: null,
        modelOptions: [unavailable],
      }),
    ).toBeNull();
  });

  describe("project-aware enablement", () => {
    const projectId = ProjectId.make("project-a");
    const instanceId = ProviderInstanceId.make("codex_work");

    function configWith(settings: ServerSettings): ServerConfig {
      return {
        providers: [
          {
            instanceId,
            driver: "codex",
            displayName: "Codex Work",
            enabled: true,
            installed: true,
            auth: { status: "authenticated" },
            models: [{ slug: "model-a", name: "Model A", isCustom: false, capabilities: null }],
          },
        ],
        settings,
      } as unknown as ServerConfig;
    }

    it("refuses to send a non-Antigravity model the project turned off", () => {
      const settings: ServerSettings = {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
        },
        projectSettingsOverrides: {
          [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
        },
      };
      const selection = { instanceId, model: "model-a" };

      expect(isModelSelectionUnavailable(configWith(settings), selection, projectId)).toBe(true);
      expect(isModelSelectionUnavailable(configWith(settings), selection, null)).toBe(false);
    });

    it("hides an instance the project disables even though the machine enables it", () => {
      const settings: ServerSettings = {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
        },
        projectSettingsOverrides: {
          [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
        },
      };

      expect(buildModelOptions(configWith(settings), null, undefined, projectId)).toEqual([]);
    });
  });
});

describe("synchronized mobile model visibility", () => {
  const provider = ProviderInstanceId.make("codex_work");
  const other = ProviderInstanceId.make("codex_personal");
  const models = [
    { slug: "hidden", name: "Hidden", isCustom: false, capabilities: null },
    { slug: "first", name: "First", isCustom: false, capabilities: null },
    { slug: "second", name: "Second", isCustom: false, capabilities: null },
    { slug: "custom", name: "Custom", isCustom: true, capabilities: null },
  ];
  const config = {
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [provider]: { driver: ProviderDriverKind.make("codex"), enabled: true },
        [other]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      },
      providerModelPreferences: {
        [provider]: {
          hiddenModels: ["hidden", "custom", "missing"],
          modelOrder: ["second", "first"],
        },
      },
    },
    providers: [provider, other].map((instanceId) => ({
      instanceId,
      continuation: { groupKey: instanceId },
      driver: "codex",
      enabled: true,
      installed: true,
      auth: { status: "authenticated" },
      models,
    })),
  } as unknown as ServerConfig;

  it("applies logical provider visibility and ordering across a driver's accounts", () => {
    const options = buildModelOptions(config, null, undefined, null);
    expect(options.map((option) => option.providerKey)).toEqual(["codex", "codex", "codex"]);
    expect(options.map((option) => option.selection.model)).toEqual(["second", "first", "custom"]);
    expect(new Set(options.map((option) => option.selection.instanceId))).toEqual(
      new Set([provider]),
    );
  });

  it("keeps logical ordering global when models are split across accounts", () => {
    const splitConfig = {
      ...config,
      providers: config.providers.map((providerConfig, index) => ({
        ...providerConfig,
        models: index === 0 ? [models[1]!] : [models[2]!, models[3]!],
      })),
    } as unknown as ServerConfig;

    const options = buildModelOptions(splitConfig, null, undefined, null);

    expect(options.map((option) => option.selection.model)).toEqual(["second", "first", "custom"]);
    expect(options).toHaveLength(3);
  });

  it("keeps a saved default alias on its catalog row and hides that row by its slug", () => {
    const saved = {
      instanceId: provider,
      model: "antigravity-default",
      options: [{ id: "thought_level", value: "high" }],
    };
    const withHidden = (hiddenModels: ReadonlyArray<string>) =>
      ({
        ...config,
        settings: {
          ...config.settings,
          providerModelPreferences: { [provider]: { hiddenModels, modelOrder: [] } },
        },
        providers: config.providers.map((entry) => ({
          ...entry,
          driver: "antigravity",
          models: models.map((model) =>
            model.slug === "first" ? { ...model, isDefault: true, aliases: [saved.model] } : model,
          ),
        })),
      }) as unknown as ServerConfig;
    const slugs = (config: ServerConfig, includeHidden = false) =>
      buildModelOptions(config, saved, provider, null, includeHidden).map((row) => row.slug);

    const shown = withHidden([]);
    expect(isModelSelectionUnavailable(shown, saved, null)).toBe(false);
    expect(slugs(shown)).toEqual(["hidden", "first", "second", "custom"]);
    expect(buildModelOptions(shown, saved, provider, null)[1]).toMatchObject({
      isDefault: true,
      selection: saved,
    });

    const hidden = withHidden(["first"]);
    expect(slugs(hidden)).toEqual(["hidden", "second", "custom"]);
    expect(buildModelOptions(hidden, saved, provider, null, true)[1]).toMatchObject({
      slug: "first",
      isHidden: true,
      selection: saved,
    });
  });

  it("keeps a saved default alias on its catalog row and hides that row by its slug", () => {
    const saved = {
      instanceId: provider,
      model: "antigravity-default",
      options: [{ id: "thought_level", value: "high" }],
    };
    const withHidden = (hiddenModels: ReadonlyArray<string>) =>
      ({
        ...config,
        settings: {
          ...config.settings,
          providerModelPreferences: { [provider]: { hiddenModels, modelOrder: [] } },
        },
        providers: config.providers.map((entry) => ({
          ...entry,
          driver: "antigravity",
          models: models.map((model) =>
            model.slug === "first" ? { ...model, isDefault: true, aliases: [saved.model] } : model,
          ),
        })),
      }) as unknown as ServerConfig;
    const slugs = (config: ServerConfig, includeHidden = false) =>
      buildModelOptions(config, saved, provider, null, includeHidden).map((row) => row.slug);

    const shown = withHidden([]);
    expect(isModelSelectionUnavailable(shown, saved, null)).toBe(false);
    expect(slugs(shown)).toEqual(["hidden", "first", "second", "custom"]);
    expect(buildModelOptions(shown, saved, provider, null)[1]).toMatchObject({
      isDefault: true,
      selection: saved,
    });

    const hidden = withHidden(["first"]);
    expect(slugs(hidden)).toEqual(["hidden", "second", "custom"]);
    expect(buildModelOptions(hidden, saved, provider, null, true)[1]).toMatchObject({
      slug: "first",
      isHidden: true,
      selection: saved,
    });
  });

  describe("managed provider policy", () => {
    const config = {
      providers: [
        {
          instanceId: "codex",
          driver: "codex",
          enabled: true,
          installed: true,
          auth: { status: "authenticated" },
          models: [{ slug: "gpt-5.6-sol", name: "GPT", isCustom: false, capabilities: null }],
        },
        {
          instanceId: "claudeAgent",
          driver: "claudeAgent",
          enabled: true,
          installed: true,
          auth: { status: "authenticated" },
          models: [
            { slug: "claude-sonnet-5", name: "Sonnet", isCustom: false, capabilities: null },
          ],
        },
      ],
      managedPolicy: {
        organization: "Example Corp",
        lockedSettings: [],
        limits: { providers: { allowedDrivers: [ProviderDriverKind.make("codex")] } },
      },
    } as unknown as ServerConfig;
    const disallowed = {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-5",
    };

    it("leaves drivers the policy does not allow out of the picker", () => {
      expect(
        buildModelOptions(config, null, undefined, null).map((option) => option.providerKey),
      ).toEqual(["codex"]);
    });

    it("marks a thread's selection on a disallowed driver unavailable with the policy reason", () => {
      expect(
        buildModelOptions(config, disallowed, undefined, null).find(
          (option) => option.providerKey === "claudeAgent",
        )?.isUnavailable,
      ).toBe(true);
      expect(isModelSelectionUnavailable(config, disallowed, null)).toBe(true);
      expect(describeUnavailableModelSelection(config, disallowed, null)).toEqual({
        title: "Provider not allowed",
        detail: "Example Corp's policy does not allow the Claude provider. Choose another model.",
      });
    });
  });

  it("matches a logical provider selection even when only a secondary account is enabled", () => {
    const workId = ProviderInstanceId.make("codex_work");
    const config = {
      providers: [
        {
          instanceId: workId,
          driver: "codex",
          displayName: "Codex - Work",
          enabled: true,
          installed: true,
          auth: { status: "authenticated" },
          models: [{ slug: "gpt-5.6-sol", name: "GPT", isCustom: false, capabilities: null }],
        },
      ],
    } as unknown as ServerConfig;

    const options = buildModelOptions(config, null, undefined, null);
    const logical = automaticRoutingModelOption(options[0]!);
    expect(logical.selection).toEqual({ instanceId: "codex", model: "gpt-5.6-sol" });
    expect(modelOptionForSelection(options, logical.selection)).toBe(options[0]);
  });

  it("collapses Cursor accounts that offer grok-4.7, and keeps exhausted accounts off their own row", () => {
    const cursor = ProviderDriverKind.make("cursor");
    const exhausted = {
      checkedAt: "2026-06-01T00:00:00.000Z",
      windows: [
        {
          id: "apiPercentUsed",
          kind: "monthly" as const,
          label: "API",
          usedPercent: 100,
          resetsAt: "2099-01-01T00:00:00.000Z",
        },
        {
          id: "autoPercentUsed",
          kind: "monthly" as const,
          label: "Auto",
          usedPercent: 100,
          resetsAt: "2099-01-01T00:00:00.000Z",
        },
      ],
    };
    const account = (instanceId: string, displayName: string, limits?: typeof exhausted) => ({
      instanceId,
      driver: "cursor",
      displayName,
      enabled: true,
      installed: true,
      auth: { status: "authenticated" },
      models: [{ slug: "grok-4.7", name: "Grok 4.7", isCustom: false, capabilities: null }],
      ...(limits ? { usageLimits: limits } : {}),
    });
    const providers = [
      account("cursor_2", "Cursor account 2"),
      account("cursor_3", "Cursor account 3"),
      account("cursor_4", "Cursor account 4", exhausted),
    ];
    const config = {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          cursor_2: { driver: cursor, enabled: true, displayName: "Cursor account 2" },
          cursor_3: { driver: cursor, enabled: true, displayName: "Cursor account 3" },
          cursor_4: { driver: cursor, enabled: true, displayName: "Cursor account 4" },
        },
        modelAccounts: { cursor: { "grok-4.7": ProviderInstanceId.make("cursor_3") } },
      },
      providers,
    } as unknown as ServerConfig;

    const options = buildModelOptions(config, null, undefined, null);
    const rows = options.filter((option) => option.selection.model === "grok-4.7");

    expect(rows).toHaveLength(1);
    expect(rows[0]?.providerLabel).toBe("Grok Build");
    expect(rows.map((option) => option.accountLabel)).toEqual([undefined]);
    expect(rows[0]?.poolBlock).toBeUndefined();
    expect(automaticRoutingModelOption(rows[0]!).selection.instanceId).toBe("cursor");
    expect(
      providerAccounts(
        cursor,
        config.providers,
        { "grok-4.7": ProviderInstanceId.make("cursor_3") },
        new Set(),
      ).accounts.map((account) => account.label),
    ).toEqual(["Cursor account 2", "Cursor account 3", "Cursor account 4"]);

    const spent = buildModelOptions(
      {
        ...config,
        providers: providers.map((provider) => ({ ...provider, usageLimits: exhausted })),
      } as unknown as ServerConfig,
      null,
      undefined,
      null,
    );
    expect(spent.filter((option) => option.slug === "grok-4.7")).toEqual([
      expect.objectContaining({ poolBlock: "exhausted", isUnavailable: true }),
    ]);
  });

  it("pools Cursor, Codex, and Antigravity into one section each", () => {
    const account = (instanceId: string, driver: string, slug: string) => ({
      instanceId,
      driver,
      displayName: instanceId,
      enabled: true,
      installed: true,
      auth: { status: "authenticated" },
      models: [{ slug, name: slug, isCustom: false, capabilities: null }],
    });
    const cursor = ProviderDriverKind.make("cursor");
    const codex = ProviderDriverKind.make("codex");
    const antigravity = ProviderDriverKind.make("antigravity");
    const config = {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          cursor_a: { driver: cursor, enabled: true, displayName: "Cursor A" },
          cursor_b: { driver: cursor, enabled: true, displayName: "Cursor B" },
          codex_a: { driver: codex, enabled: true, displayName: "Codex A" },
          codex_b: { driver: codex, enabled: true, displayName: "Codex B" },
          google_a: { driver: antigravity, enabled: true, displayName: "Google A" },
          google_b: { driver: antigravity, enabled: true, displayName: "Google B" },
        },
        accountPools: { codex: true },
      },
      providers: [
        account("cursor_a", "cursor", "grok-4.7"),
        account("cursor_b", "cursor", "grok-4.7"),
        account("codex_a", "codex", "gpt-5.5"),
        account("codex_b", "codex", "gpt-5.5"),
        account("google_a", "antigravity", "gemini-3"),
        account("google_b", "antigravity", "gemini-3"),
      ],
    } as unknown as ServerConfig;

    const groups = groupByProvider(buildModelOptions(config, null, undefined, null));

    expect(
      groups.map((group) => [group.providerKey, group.providerLabel, group.models.length]),
    ).toEqual([
      ["cursor", "Grok Build", 1],
      ["codex", "Codex", 1],
      ["antigravity", "Antigravity", 1],
    ]);
  });
});
