import { BOT_COLORS } from "@t3tools/bots/look";
import { brainProjectDirectory } from "@t3tools/bots/workDirectory";
import { MAX_BOT_NAME } from "@t3tools/bots/settings";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { indexBotActivity, isBotHelperThread } from "@t3tools/client-runtime/state/models";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { type EnvironmentId, type ScopedThreadRef, type ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PlusIcon, StarIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { CollapsibleSectionHeader } from "~/components/ui/collapsible-section-header";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
  useComboboxFilter,
} from "~/components/ui/combobox";
import { Input } from "~/components/ui/input";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useScratchProject } from "~/hooks/useScratchProject";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { useListedProjects, useQuietThreadShells } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";

import { BotLookPicker } from "./BotLookPicker.tsx";
import { BotMachineSelect } from "./BotMachineSelect.tsx";
import { BotMascot } from "./BotMascot.tsx";
import {
  createBot,
  loadBotRegistry,
  saveBotSettings,
  useBotMachines,
  useBotRegistry,
  type BotCard,
  type BotMachineChoice,
} from "./botRegistry.ts";
import { botPreview, mainFirst } from "./botSidebar.logic.ts";

const BOTS_SECTION_EXPANDED_KEY = "t3code:sidebar:bots-expanded";
const CHOOSE_FOLDER = "choose-folder";

interface DirectoryChoice {
  readonly value: string;
  readonly label: string;
  readonly path: string | null;
}

/** The projects on one machine, picked the same way a new thread picks its project. */
function BotWorkDirectoryField(props: {
  readonly environmentId: EnvironmentId | undefined;
  readonly value: string;
  readonly onChange: (path: string) => void;
}) {
  const gt = useGT();
  const projects = useListedProjects();
  const { scratchWorkspaceRootFor } = useScratchProject();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const filter = useComboboxFilter();
  const scratchRoot =
    props.environmentId === undefined ? null : scratchWorkspaceRootFor(props.environmentId);
  const choices: DirectoryChoice[] = projects
    .filter(
      (project) =>
        project.environmentId === props.environmentId && !isScratchProject(project, scratchRoot),
    )
    .map((project) => ({
      value: project.workspaceRoot,
      label: project.title,
      path: project.workspaceRoot,
    }));
  const canPickFolder = window.desktopBridge?.pickFolder !== undefined;
  const items: DirectoryChoice[] = canPickFolder
    ? [...choices, { value: CHOOSE_FOLDER, label: gt`Choose a folder…`, path: null }]
    : choices;
  const search = query.trim();
  const filtered =
    search === ""
      ? items
      : items.filter(
          (item) =>
            item.value === CHOOSE_FOLDER ||
            filter.contains(item, search, (candidate) => candidate.label),
        );
  const selected = choices.find((item) => item.path === props.value) ?? null;
  const triggerLabel = selected?.label ?? (props.value === "" ? gt`Choose a project` : props.value);
  const pickFolder = async () => {
    const pick = window.desktopBridge?.pickFolder;
    if (pick === undefined || props.environmentId === undefined) return;
    const path = await pick({ targetEnvironmentId: props.environmentId }).catch(() => null);
    if (path) props.onChange(path);
  };

  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs">
      <span className="text-muted-foreground">{gt`Work directory`}</span>
      <span className="text-muted-foreground">
        {gt`A folder for this bot is created inside it, with instructions to delegate the work.`}
      </span>
      <Combobox
        items={items}
        filteredItems={filtered}
        autoHighlight
        itemToStringLabel={(item) => item.label}
        isItemEqualToValue={(left, right) => left.value === right.value}
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
        value={selected}
        onValueChange={(item) => {
          if (!item) return;
          setOpen(false);
          if (item.value === CHOOSE_FOLDER) {
            void pickFolder();
            return;
          }
          if (item.path !== null) props.onChange(item.path);
        }}
      >
        <div className="overflow-hidden rounded-md border border-border bg-background">
          <ComboboxTrigger
            aria-label={gt`Work directory`}
            className="flex h-7 w-full min-w-0 items-center text-left"
          >
            <span className="min-w-0 flex-1 truncate px-2 text-xs text-foreground">
              {triggerLabel}
            </span>
          </ComboboxTrigger>
        </div>
        <ComboboxPopup className="w-72">
          <ComboboxSearchInput
            aria-label={gt`Search projects`}
            placeholder={gt`Search projects...`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ComboboxEmpty>{gt`No matching projects.`}</ComboboxEmpty>
          <ComboboxList>
            {(item: DirectoryChoice) => (
              <ComboboxItem key={item.value} hideIndicator value={item}>
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
    </label>
  );
}

/**
 * The "Threads" header under the bots, styled like the Settled and Working
 * headers. It shows only while the bots section does, so the thread list keeps
 * its plain look for anyone without bots.
 */
export function SidebarThreadsHeader(props: {
  readonly count: number;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <div className="relative mx-0.5 h-8" data-testid="sidebar-threads-header">
      <CollapsibleSectionHeader
        expanded={props.expanded}
        onClick={props.onToggle}
        data-testid="sidebar-threads-toggle"
        accessory={<span className="font-normal tabular-nums">{props.count}</span>}
      >
        {gt({ context: "sidebar section" })`Threads`}
      </CollapsibleSectionHeader>
    </div>
  );
}

/** Amber star pinned to the main bot's mascot; the parent must be `relative`. */
function MainBotStar() {
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Parent bot: its avatar is the main VTuber`}
      className="absolute -top-1 -right-1 flex size-3.5 items-center justify-center rounded-full border-2 border-sidebar bg-warning text-4xs leading-none text-white shadow-sm"
    >
      ★
    </span>
  );
}

function NewBotForm(props: {
  readonly machines: readonly BotMachineChoice[];
  readonly initialError?: string | null;
  /** When this chat is already a bot in a Second Brain project, the new bot's folder goes there. */
  readonly suggested?: {
    readonly environmentId: EnvironmentId;
    readonly directory: string;
  } | null;
  readonly onDone: (bot: BotCard | null) => void;
  readonly onFailed: (error: string) => void;
}) {
  const gt = useGT();
  const primaryId = usePrimaryEnvironmentId();
  const suggested = props.suggested;
  const suggestedId =
    suggested != null &&
    props.machines.some((machine) => machine.environmentId === suggested.environmentId)
      ? suggested.environmentId
      : undefined;
  const initial =
    suggestedId ??
    (primaryId !== null && props.machines.some((machine) => machine.environmentId === primaryId)
      ? primaryId
      : props.machines[0]?.environmentId);
  const [environmentId, setEnvironmentId] = useState<EnvironmentId | undefined>(initial);
  const [name, setName] = useState("");
  const suggestedDirectory = (environmentId: EnvironmentId | undefined) =>
    props.suggested != null && props.suggested.environmentId === environmentId
      ? props.suggested.directory
      : "";
  const [workDirectory, setWorkDirectory] = useState(() => suggestedDirectory(initial));
  const [shape, setShape] = useState("hex");
  const [color, setColor] = useState<string>(
    () => BOT_COLORS[Math.floor(Math.random() * BOT_COLORS.length)]!.id,
  );
  const error = props.initialError ?? null;
  const [saving, setSaving] = useState(false);
  const chosen =
    props.machines.find((machine) => machine.environmentId === environmentId)?.environmentId ??
    props.machines[0]?.environmentId;

  const create = async () => {
    if (name.trim() === "" || saving || chosen === undefined) return;
    const directory = workDirectory.trim();
    const input = {
      name: name.trim(),
      shape,
      color,
      characterMode: false as const,
      character: "custom" as const,
      ...(directory === "" ? {} : { workDirectory: directory }),
    };
    const environmentId = chosen;
    setSaving(true);
    // Creating the bot and its chat takes a few seconds. Close this form now.
    props.onDone(null);
    try {
      const result = await createBot(input, environmentId);
      if ("error" in result) {
        props.onFailed(result.error);
        return;
      }
      props.onDone(result.bot);
    } catch (caught) {
      props.onFailed(caught instanceof Error ? caught.message : String(caught));
    }
  };

  return (
    <form
      className="mx-1 mb-1 flex shrink-0 flex-col gap-2 rounded-lg border border-border bg-card p-2"
      aria-label={gt`New bot`}
      data-new-bot-form
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <BotMachineSelect
        machines={props.machines}
        value={chosen ?? ""}
        onChange={(value) => {
          const next = value as EnvironmentId;
          setEnvironmentId(next);
          setWorkDirectory(suggestedDirectory(next));
        }}
      />
      <div className="flex items-center gap-2">
        <BotMascot shape={shape} color={color} size={32} />
        <Input
          size="compact"
          autoFocus
          maxLength={MAX_BOT_NAME}
          aria-label={gt`Bot name`}
          placeholder={gt`Name your bot`}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") props.onDone(null);
          }}
        />
      </div>
      <BotLookPicker
        shape={shape}
        color={color}
        onShapeChange={setShape}
        onColorChange={setColor}
      />
      <BotWorkDirectoryField
        environmentId={chosen}
        value={workDirectory}
        onChange={setWorkDirectory}
      />
      {error === null ? null : <p className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-1">
        <Button type="button" size="compact" variant="ghost" onClick={() => props.onDone(null)}>
          {gt`Cancel`}
        </Button>
        <Button
          type="submit"
          size="compact"
          disabled={name.trim() === "" || saving || chosen === undefined}
        >
          {gt`Create bot`}
        </Button>
      </div>
    </form>
  );
}

/**
 * The bots, one row each, in their own section above the thread list. A bot
 * has one conversation: its row opens it in the chat view and leaves the thread
 * list alone. The star marks the parent bot, whose avatar is the main VTuber; a
 * row's hover star moves it there.
 */
export function BotsSidebarSection(props: {
  readonly activeThread: ScopedThreadRef | null;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const bots = useBotRegistry();
  const { writable } = useBotMachines();
  const threads = useQuietThreadShells(false, true);
  const canCreate = writable.length > 0;
  const [open, setOpen] = useLocalStorage(BOTS_SECTION_EXPANDED_KEY, true, Schema.Boolean);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // A bot with no chat is a dead row: clicking it cannot open anything.
  const listed = mainFirst(bots).filter((bot) => bot.threadId !== null);
  const activityIndex = indexBotActivity(threads);
  const listedBotIds = new Set(bots.map((bot) => `${bot.environmentId}:${bot.id}`));
  const unlistedBotIds = [
    ...new Set(
      threads.flatMap((thread) => {
        const id = thread.source.managedByBotId;
        const key = `${thread.environmentId}:${id ?? ""}`;
        return id !== undefined && !isBotHelperThread(thread) && !listedBotIds.has(key)
          ? [key]
          : [];
      }),
    ),
  ]
    .sort()
    .join(",");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a new bot thread invalidates the HTTP bot registry
  useEffect(() => {
    if (unlistedBotIds !== "") void loadBotRegistry({ refresh: true });
  }, [unlistedBotIds]);

  const openBot = (bot: BotCard) => {
    if (bot.threadId === null) return;
    props.onOpenThread(scopeThreadRef(bot.environmentId, bot.threadId as ThreadId));
  };
  const projects = useListedProjects();
  const activeThread = props.activeThread;
  const suggested =
    activeThread === null
      ? null
      : (() => {
          const thread = threads.find(
            (item) =>
              item.environmentId === activeThread.environmentId &&
              item.id === activeThread.threadId,
          );
          if (thread?.source.managedByBotId == null) return null;
          const project = projects.find(
            (item) => item.environmentId === thread.environmentId && item.id === thread.projectId,
          );
          const directory =
            project === undefined ? null : brainProjectDirectory(project.workspaceRoot);
          return directory === null ? null : { environmentId: thread.environmentId, directory };
        })();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cmd+# is a window key listener that cycles the mounted bot list
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const hash = event.key === "#" || (event.shiftKey && event.code === "Digit3");
      if (!(event.metaKey || event.ctrlKey) || event.altKey || !hash || event.repeat) return;
      if (window.location.pathname === "/usage") return;
      if (listed.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const current = listed.findIndex(
        (bot) =>
          activeThread?.environmentId === bot.environmentId &&
          activeThread.threadId === bot.threadId,
      );
      const next = listed[(current + 1) % listed.length];
      if (next !== undefined) openBot(next);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [listed, activeThread, openBot]);

  return (
    <section
      // Cancels the fixed header's bottom inset so "Threads" stacks right under the bots.
      className="-mb-[var(--sidebar-content-inset)] flex flex-col"
      aria-label={gt`Bots`}
      data-bots-section
    >
      {/* Same box as the Settled header, so the count and chevron line up with it. */}
      <div className="group/bots-header relative mx-0.5 h-8">
        <CollapsibleSectionHeader
          expanded={open}
          onClick={() => setOpen(!open)}
          data-testid="sidebar-bots-toggle"
          accessory={<span className="font-normal tabular-nums">{listed.length}</span>}
        >
          {gt({ context: "sidebar section" })`Bots`}
        </CollapsibleSectionHeader>
        {canCreate ? (
          <div
            className={cn(
              "absolute inset-y-0 end-12 flex items-center",
              bots.length > 0 &&
                "opacity-0 group-hover/bots-header:opacity-100 group-focus-within/bots-header:opacity-100 has-[[aria-expanded=true]]:opacity-100 max-sm:opacity-100",
            )}
          >
            <SharedTooltipTrigger
              label={gt`New bot`}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`New bot`}
                  aria-expanded={creating}
                  onClick={() => setCreating(!creating)}
                />
              }
            >
              <PlusIcon />
            </SharedTooltipTrigger>
          </div>
        ) : null}
      </div>
      {canCreate && creating ? (
        <NewBotForm
          machines={writable}
          suggested={suggested}
          initialError={createError}
          onFailed={(message) => {
            setCreateError(message);
            setCreating(true);
          }}
          onDone={(bot) => {
            setCreating(false);
            if (bot === null) {
              setCreateError(null);
              return;
            }
            setCreateError(null);
            setOpen(true);
            openBot(bot);
          }}
        />
      ) : null}
      {open ? (
        <ul className="flex flex-col gap-px" aria-label={gt`Bots`}>
          {listed.length === 0 ? (
            <li className="px-2 py-1.5 text-xs text-sidebar-muted-foreground">{gt`No bots yet`}</li>
          ) : null}
          {listed.map((bot) => {
            const active =
              props.activeThread?.environmentId === bot.environmentId &&
              props.activeThread?.threadId === bot.threadId;
            const activity = activityIndex.forBot(bot.environmentId, bot.id, bot.threadId);
            return (
              <li
                key={`${bot.environmentId}:${bot.id}`}
                data-bot-row={bot.handle}
                data-bot-environment={bot.environmentId}
              >
                <div
                  className={cn(
                    "group/bot relative flex items-center rounded-lg",
                    active
                      ? "bg-sidebar-row-selected text-sidebar-foreground"
                      : "text-sidebar-foreground/85 hover:bg-sidebar-row-hover",
                  )}
                >
                  <SharedTooltipTrigger
                    label={bot.name}
                    render={
                      <button
                        type="button"
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                          !bot.main &&
                            "group-hover/bot:pe-8 group-focus-within/bot:pe-8 max-sm:pe-8",
                        )}
                        aria-current={active ? "page" : undefined}
                        aria-label={gt`Chat with ${{ name: bot.name }}`}
                        onClick={() => openBot(bot)}
                      />
                    }
                  >
                    <span className="relative shrink-0">
                      <BotMascot
                        shape={bot.shape}
                        color={bot.color}
                        size={30}
                        working={activity?.working ?? false}
                      />
                      {bot.main ? <MainBotStar /> : null}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="min-w-0 truncate text-sm font-medium">{bot.name}</span>
                      <span
                        className={cn(
                          "truncate text-xs",
                          bot.computer?.pendingTakeover
                            ? "text-warning"
                            : "text-sidebar-muted-foreground",
                        )}
                      >
                        {bot.computer?.pendingTakeover
                          ? gt`Waiting for you: ${{
                              reason: bot.computer.takeoverReason?.trim() || gt`Needs you`,
                            }}`
                          : (botPreview(activity?.ownedThreads ?? [], bot.id) ?? gt`Say hi`)}
                      </span>
                    </span>
                    {bot.computer?.pendingTakeover ? (
                      <span
                        aria-hidden
                        className="size-2 shrink-0 rounded-full bg-warning"
                        data-bot-needs-you
                      />
                    ) : null}
                  </SharedTooltipTrigger>
                  {bot.main ? null : (
                    <div className="pointer-events-none absolute inset-y-0 end-1 flex items-center opacity-0 group-hover/bot:pointer-events-auto group-hover/bot:opacity-100 group-focus-within/bot:pointer-events-auto group-focus-within/bot:opacity-100 max-sm:pointer-events-auto max-sm:opacity-100">
                      <SharedTooltipTrigger
                        label={gt`Make ${{ name: bot.name }} the parent bot`}
                        render={
                          <Button
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label={gt`Make ${{ name: bot.name }} the parent bot`}
                            onClick={() =>
                              void saveBotSettings(bot.handle, { main: true }, bot.environmentId)
                            }
                          />
                        }
                      >
                        <StarIcon />
                      </SharedTooltipTrigger>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
