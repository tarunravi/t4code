import { createComputerViewer, createCuaEnvironmentAtoms } from "@t3tools/client-runtime/state/cua";
import type { ScopedThreadRef, TemporaryComputerState } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { connectionAtomRuntime } from "~/connection/runtime";
import { randomUUID } from "~/lib/utils";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "~/components/ui/button";

const returnKey = "Return";
const computer = createCuaEnvironmentAtoms(connectionAtomRuntime).computer;
function controller() {
  const key = "t3.temporary-controller";
  const id = sessionStorage.getItem(key) ?? randomUUID();
  sessionStorage.setItem(key, id);
  return id;
}

export function TemporaryComputer({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<TemporaryComputerState | null>(null);
  const send = useAtomCommand(computer, { reportFailure: false });
  const [viewer] = useState(() => createComputerViewer(threadRef, controller, send, setState));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Capture frames only while this viewer is open.
  useEffect(() => (open ? viewer.watch() : undefined), [open, viewer]);
  const { act } = viewer;
  const frame = state?.frame;
  const mine = state?.control === "mine";
  return (
    <div className="relative flex justify-end">
      <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
        {gt`Temporary computer`}
        {mine ? gt` · You have control` : ""}
      </Button>
      {open ? (
        <section className="absolute bottom-full right-0 z-30 mb-2 flex max-h-[68dvh] w-[min(34rem,94vw)] flex-col gap-2 overflow-auto rounded-xl border bg-background p-3 shadow-lg">
          <div className="flex items-center justify-between">
            <strong>{gt`Temporary computer`}</strong>
            <Button size="xs" variant="ghost" onClick={() => setOpen(false)}>{gt`Close`}</Button>
          </div>
          {state === null ? (
            <Button size="xs" onClick={() => void act("status")}>{gt`Reconnect`}</Button>
          ) : (
            <>
              {state.error ? <p role="alert">{state.error}</p> : null}
              {state.power === "off" || state.power === "requested" ? (
                <>
                  <p className="text-sm">
                    {state.power === "requested"
                      ? gt`The agent requested a temporary computer.`
                      : null}{" "}
                    {gt`Allow this thread to use an offline Linux desktop on this environment? Files stay in the guest. Its disk is deleted after 24 hours stopped.`}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => void act("approve")}
                    >{gt`Allow for this thread`}</Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        void act("deny");
                        setOpen(false);
                      }}
                    >{gt`Deny`}</Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm">
                    {state.control === "other"
                      ? gt`Another client has control`
                      : state.power === "stopped"
                        ? gt`Stopped · disk retained`
                        : state.power === "ready"
                          ? gt`Approved · starts on first use`
                          : state.power === "deleting"
                            ? gt`Deletion pending`
                            : state.power === "unknown"
                              ? gt`Power unknown`
                              : mine
                                ? gt`You have control · agent paused`
                                : gt`Running · agent has control`}
                  </p>
                  {frame ? (
                    <button
                      type="button"
                      disabled={!mine}
                      onClick={(event) => {
                        const r = event.currentTarget.getBoundingClientRect();
                        void act("input", {
                          action: "click",
                          x: Math.floor(((event.clientX - r.left) * frame.width) / r.width),
                          y: Math.floor(((event.clientY - r.top) * frame.height) / r.height),
                        });
                      }}
                    >
                      <img
                        className="w-full"
                        src={`data:image/png;base64,${frame.dataBase64}`}
                        alt={gt`Live Linux desktop`}
                      />
                    </button>
                  ) : null}
                  {mine ? (
                    <form
                      className="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const field = e.currentTarget.elements.namedItem("text");
                        if (field instanceof HTMLInputElement && field.value) {
                          void act("input", { action: "type", text: field.value });
                          field.value = "";
                        }
                      }}
                    >
                      <input
                        name="text"
                        className="min-w-0 flex-1 rounded border px-2"
                        placeholder={gt`Type on desktop`}
                        maxLength={1024}
                      />
                      <Button size="sm" type="submit">{gt`Type`}</Button>
                      <Button
                        size="sm"
                        type="button"
                        onClick={() => void act("input", { action: "key", text: returnKey })}
                      >{gt`Enter`}</Button>
                    </form>
                  ) : null}
                  {state.control !== "other" ? (
                    <div className="flex flex-wrap gap-2">
                      {state.power !== "deleting" ? (
                        <Button size="sm" onClick={() => void act(mine ? "release" : "take")}>
                          {mine ? gt`Hand back to agent` : gt`Take control`}
                        </Button>
                      ) : null}
                      {!mine && state.power === "running" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void act("stop")}
                        >{gt`Stop`}</Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          if (window.confirm(gt`Delete this temporary computer and all its files?`))
                            void act("delete");
                        }}
                      >{gt`Delete`}</Button>
                    </div>
                  ) : null}
                </>
              )}
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
