import { BOT_COLORS } from "@t3tools/bots/look";
import { MAX_BOT_NAME } from "@t3tools/bots/settings";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { indexBotActivity, isBotHelperThread } from "@t3tools/client-runtime/state/models";
import { type EnvironmentId, type ScopedThreadRef, type ThreadId } from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import { BotIcon, PlusIcon, StarIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { CollapsibleSectionHeader } from "~/components/ui/collapsible-section-header";
import { Input } from "~/components/ui/input";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { useQuietThreadShells } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";

import { BotLookPicker } from "./BotLookPicker.tsx";
import { BotMachineSelect, machineLabel } from "./BotMachineSelect.tsx";
import { BotMascot } from "./BotMascot.tsx";
import {
  botsOnMachine,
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
const VISIBLE_HELPER_LIMIT = 3;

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
  readonly onDone: (bot: BotCard | null) => void;
}) {
  const gt = useGT();
  const primaryId = usePrimaryEnvironmentId();
  const initial =
    primaryId !== null && props.machines.some((machine) => machine.environmentId === primaryId)
      ? primaryId
      : props.machines[0]?.environmentId;
  const [environmentId, setEnvironmentId] = useState<EnvironmentId | undefined>(initial);
  const [name, setName] = useState("");
  const [shape, setShape] = useState("hex");
  const [color, setColor] = useState<string>(
    () => BOT_COLORS[Math.floor(Math.random() * BOT_COLORS.length)]!.id,
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const chosen =
    props.machines.find((machine) => machine.environmentId === environmentId)?.environmentId ??
    props.machines[0]?.environmentId;

  const create = async () => {
    if (name.trim() === "" || saving || chosen === undefined) return;
    setSaving(true);
    const result = await createBot(
      {
        name: name.trim(),
        shape,
        color,
        characterMode: false,
        character: "custom",
      },
      chosen,
    );
    if ("error" in result) {
      setSaving(false);
      setError(result.error);
      return;
    }
    // Unmount before any later render from the refreshed bot list can keep the form up.
    props.onDone(result.bot);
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
        onChange={(value) => setEnvironmentId(value as EnvironmentId)}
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
  const navigate = useNavigate();
  const bots = useBotRegistry();
  const { connected, writable } = useBotMachines();
  const threads = useQuietThreadShells(false, true);
  const canCreate = writable.length > 0;
  const [open, setOpen] = useLocalStorage(BOTS_SECTION_EXPANDED_KEY, true, Schema.Boolean);
  const [creating, setCreating] = useState(false);
  const [machineId, setMachineId] = useState("");
  const machineFilter = connected.some((machine) => machine.environmentId === machineId)
    ? machineId
    : "";
  const listed = mainFirst(botsOnMachine(bots, machineFilter === "" ? null : machineFilter));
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
        {/* Over the header's empty middle, so the header keeps the Settled layout. */}
        <div className="absolute inset-y-0 end-12 flex items-center">
          <SharedTooltipTrigger
            label={gt`Open the bots page`}
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Open the bots page`}
                onClick={() => void navigate({ to: "/bots" })}
              />
            }
          >
            <BotIcon />
          </SharedTooltipTrigger>
        </div>
        {canCreate ? (
          <div
            className={cn(
              "absolute inset-y-0 end-20 flex items-center",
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
      <BotMachineSelect
        className="mx-1 mb-1"
        machines={connected}
        value={machineFilter}
        allowAll
        onChange={setMachineId}
      />
      {canCreate && creating ? (
        <NewBotForm
          machines={writable}
          onDone={(bot) => {
            setCreating(false);
            if (bot === null) return;
            setOpen(true);
            void navigate({
              to: "/bots",
              search: { bot: bot.handle, environment: bot.environmentId },
            });
          }}
        />
      ) : null}
      {open ? (
        <ul className="flex flex-col gap-px" aria-label={gt`Bots`}>
          {listed.length === 0 ? (
            <li className="px-2 py-1.5 text-xs text-sidebar-muted-foreground">{gt`No bots yet`}</li>
          ) : null}
          {listed.map((bot) => {
            const where = machineLabel(connected, bot.environmentId);
            const active =
              props.activeThread?.environmentId === bot.environmentId &&
              props.activeThread?.threadId === bot.threadId;
            const activity = activityIndex.forBot(bot.environmentId, bot.id, bot.threadId);
            const helpers = activity?.helpers ?? [];
            const helperCount =
              helpers.length === 0
                ? null
                : gt`${plural(
                    { count: helpers.length },
                    {
                      one: part`${{ count: helpers.length }} active helper`,
                      other: part`${{ count: helpers.length }} active helpers`,
                    },
                  )}`;
            const description = helperCount;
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
                        aria-label={
                          where === null
                            ? gt`Chat with ${{ name: bot.name }}`
                            : gt`Chat with ${{ name: bot.name }} on ${{ machine: where }}`
                        }
                        aria-description={description ?? undefined}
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
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="min-w-0 truncate text-sm font-medium">{bot.name}</span>
                        {where === null ? null : (
                          <span className="shrink-0 truncate text-xs font-normal text-sidebar-muted-foreground">
                            {where}
                          </span>
                        )}
                      </span>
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
                {helpers.length > 0 ? (
                  <div className="ms-5.5 mt-0.5 mb-1.5 border-s border-sidebar-border ps-2 text-xs">
                    <p className="px-2 py-1 text-sidebar-muted-foreground">{helperCount}</p>
                    <ul>
                      {helpers.slice(0, VISIBLE_HELPER_LIMIT).map((helper) => {
                        const ref = helper.threadRef;
                        const selected =
                          ref !== null &&
                          props.activeThread?.environmentId === ref.environmentId &&
                          props.activeThread.threadId === ref.threadId;
                        const status = helper.needsAttention
                          ? gt`Needs attention`
                          : gt({ context: "thread status" })`Working`;
                        const title = helper.title ?? gt`Helper`;
                        const label = gt`${{ title }}. ${{ status }}.`;
                        const className =
                          "flex min-h-7 w-full items-center gap-2 rounded-md px-2 py-1 text-left";
                        return (
                          <li key={helper.key}>
                            <SharedTooltipTrigger
                              label={label}
                              render={
                                ref === null ? (
                                  <span className={className} />
                                ) : (
                                  <button
                                    type="button"
                                    className={cn(
                                      className,
                                      "hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none",
                                      selected && "bg-sidebar-row-selected",
                                    )}
                                    aria-label={label}
                                    aria-current={selected ? "page" : undefined}
                                    onClick={() => props.onOpenThread(ref)}
                                  />
                                )
                              }
                            >
                              <span
                                className={cn(
                                  "size-1.5 shrink-0 rounded-full",
                                  helper.needsAttention
                                    ? "bg-warning"
                                    : "bg-sidebar-muted-foreground/70",
                                )}
                                aria-hidden
                              />
                              <span className="min-w-0 flex-1 truncate">{title}</span>
                              {ref === null ? <span className="sr-only"> ({status})</span> : null}
                            </SharedTooltipTrigger>
                          </li>
                        );
                      })}
                      {helpers.length > VISIBLE_HELPER_LIMIT ? (
                        <li className="px-2 py-1 text-sidebar-muted-foreground">
                          {gt`+${{ count: helpers.length - VISIBLE_HELPER_LIMIT }} more`}
                        </li>
                      ) : null}
                    </ul>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
