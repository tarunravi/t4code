import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { AudioLines } from "lucide-react";
import { useEffect, useState } from "react";

import { SidebarInset } from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useQuietThreadShells } from "~/state/entities";

import ChatView from "../ChatView";
import { BotInspector } from "./BotInspector.tsx";
import { BotMachineSelect, machineLabel } from "./BotMachineSelect.tsx";
import { BotMascot } from "./BotMascot.tsx";
import { BotPageChromeProvider } from "./botPageChrome.tsx";
import { setVoiceMode } from "./botViewStore.ts";
import { botIsWorking, botPreview, mainFirst } from "./botSidebar.logic.ts";
import {
  botsOnMachine,
  resolveOpenBot,
  useBotMachines,
  useBotRegistry,
  type BotCard,
} from "./botRegistry.ts";
import { BotComputerFrame } from "./computer/BotComputerFrame.tsx";
import { computerAwake } from "./computer/botComputerClient.ts";
import "./BotsPage.css";

/** The black voice control on the right of the floating composer. */
function BotPageVoiceButton() {
  const gt = useGT();
  return (
    <button
      type="button"
      data-bot-page-voice
      aria-label={gt`Voice`}
      className="flex size-8 items-center justify-center rounded-full bg-black text-white"
      onClick={() => setVoiceMode(true)}
    >
      <AudioLines aria-hidden className="size-4" />
    </button>
  );
}

/** A bot's own page: a rail of marks, that bot's thread, and its computer. */
export function BotsPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/bots" });
  const navigate = useNavigate();
  const bots = mainFirst(useBotRegistry());
  const { connected } = useBotMachines();
  const threads = useQuietThreadShells(false, true);
  const [machineId, setMachineId] = useState("");
  const machineFilter = connected.some((machine) => machine.environmentId === machineId)
    ? machineId
    : "";
  const visible = botsOnMachine(bots, machineFilter === "" ? null : machineFilter);
  const selected = resolveOpenBot(visible, search);
  const [drawer, setDrawer] = useState(false);
  const [computer, setComputer] = useState(false);
  const threadRef = selected?.threadId
    ? scopeThreadRef(selected.environmentId, ThreadId.make(selected.threadId))
    : null;

  const openBot = (bot: BotCard) => {
    setDrawer(false);
    setComputer(bot.computer?.pendingTakeover === true);
    void navigate({
      to: "/bots",
      search: { bot: bot.handle, environment: bot.environmentId },
      replace: true,
    });
  };

  const showMachine = (environmentId: string) => {
    setMachineId(environmentId);
    const next = botsOnMachine(bots, environmentId === "" ? null : environmentId);
    const still = next.find(
      (bot) => bot.handle === selected?.handle && bot.environmentId === selected?.environmentId,
    );
    const opened = still ?? next[0] ?? null;
    if (opened === null) {
      void navigate({ to: "/bots", search: {}, replace: true });
      return;
    }
    if (opened.handle === search.bot && opened.environmentId === search.environment) return;
    openBot(opened);
  };

  // ChatView opens the Character tab for a bot thread. This page's right side is the
  // inspector, and only after the header mark is clicked.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the thread right panel closed while this page is mounted
  useEffect(() => {
    if (threadRef === null) return;
    const ref = threadRef;
    const shut = () => {
      const panels = useRightPanelStore.getState();
      const current = selectThreadRightPanelState(panels.byThreadKey, ref);
      if (current.maximized === true) panels.setMaximized(ref, false);
      if (current.isOpen) panels.close(ref);
    };
    shut();
    return useRightPanelStore.subscribe(shut);
  }, [threadRef]);

  return (
    <SidebarInset className="relative h-dvh min-h-0 overflow-hidden">
      <div data-bots-page className="flex min-h-0 flex-1 flex-col bg-background">
        <BotMachineSelect
          className="shrink-0 border-b border-black/6 px-3 py-2"
          machines={connected}
          value={machineFilter}
          allowAll
          onChange={showMachine}
        />
        <div className="flex min-h-0 flex-1">
          <nav
            aria-label={gt`Bots`}
            data-bot-rail
            className="relative z-20 flex w-[72px] shrink-0 flex-col items-center gap-3 overflow-visible border-r border-black/6 py-3"
          >
            {visible.length === 0 ? (
              <p className="px-2 text-center text-xs text-muted-foreground">
                <T>No bots yet</T>
              </p>
            ) : (
              visible.map((bot) => {
                const ownThreads = threads.filter(
                  (thread) => thread.environmentId === bot.environmentId,
                );
                const working = botIsWorking(ownThreads, bot.id);
                const current =
                  bot.handle === selected?.handle && bot.environmentId === selected?.environmentId;
                const preview = botPreview(ownThreads, bot.id);
                const where = machineLabel(connected, bot.environmentId);
                return (
                  <div
                    key={`${bot.environmentId}:${bot.id}`}
                    className="group relative"
                    data-bot-environment={bot.environmentId}
                  >
                    <button
                      type="button"
                      aria-current={current ? "page" : undefined}
                      aria-label={where === null ? bot.name : `${bot.name}, ${where}`}
                      data-bot-rail-mark
                      className={cn(
                        "relative flex size-11 items-center justify-center overflow-hidden rounded-full",
                        current && "ring-2 ring-black",
                      )}
                      onClick={() => openBot(bot)}
                    >
                      <BotMascot
                        shape={bot.shape}
                        color={bot.color}
                        size={44}
                        thinking={working}
                        disc
                      />
                      {bot.computer?.pendingTakeover ? (
                        <span
                          aria-hidden
                          className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-warning"
                        />
                      ) : computerAwake(bot.computer) ? (
                        <span
                          aria-hidden
                          className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-success"
                        />
                      ) : null}
                    </button>
                    <div
                      data-bot-rail-card
                      className="pointer-events-none absolute top-1/2 left-full z-20 ml-2 hidden w-52 -translate-y-1/2 rounded-xl border border-black/8 p-2.5 text-left group-hover:block group-focus-within:block"
                    >
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <BotMascot shape={bot.shape} color={bot.color} size={16} disc />
                        <span className="truncate">{bot.name}</span>
                        {where === null ? null : (
                          <span className="truncate text-xs font-normal text-muted-foreground">
                            {where}
                          </span>
                        )}
                      </p>
                      {preview === null ? null : (
                        <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground">
                          {preview}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </nav>
          <div className="flex min-h-0 min-w-0 flex-1">
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
              {selected === null ? (
                <p className="m-auto text-sm text-muted-foreground">
                  {visible.length === 0 ? <T>No bots yet</T> : <T>Choose a bot</T>}
                </p>
              ) : threadRef === null ? (
                <p className="m-auto text-sm text-muted-foreground">
                  <T>This bot has no thread yet.</T>
                </p>
              ) : (
                <BotPageChromeProvider openDrawer={() => setDrawer(true)}>
                  <ChatView
                    key={`${threadRef.environmentId}:${threadRef.threadId}`}
                    environmentId={threadRef.environmentId}
                    threadId={threadRef.threadId}
                    routeKind="server"
                    reserveTitleBarControlInset={false}
                  />
                </BotPageChromeProvider>
              )}
              {selected !== null && threadRef !== null ? <BotPageVoiceButton /> : null}
            </div>
            {drawer && selected !== null ? (
              <BotInspector
                key={`${selected.environmentId}:${selected.handle}`}
                bot={selected}
                onClose={() => setDrawer(false)}
                onOpenComputer={() => setComputer(true)}
              />
            ) : null}
          </div>
        </div>
      </div>
      {computer && selected !== null ? (
        <BotComputerFrame
          key={`${selected.environmentId}:${selected.handle}`}
          handle={selected.handle}
          threadId={selected.threadId}
          onClose={() => setComputer(false)}
        />
      ) : null}
    </SidebarInset>
  );
}
