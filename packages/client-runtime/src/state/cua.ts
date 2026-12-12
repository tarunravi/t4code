import { Effect, Fiber } from "effect";
import type {
  GuestAction,
  ScopedThreadRef,
  TemporaryComputerInput,
  TemporaryComputerState,
} from "@t3tools/contracts";

import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createCuaEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    computer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:cua:temporary",
      tag: WS_METHODS.temporaryComputer,
    }),
    /** Live frames of the window the agent is driving; the server captures only while subscribed. */
    windowPreview: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:cua:window-preview",
      tag: WS_METHODS.subscribeCuaWindowPreview,
      idleTtlMs: 1_000,
    }),
  };
}

export function createComputerViewer(
  ref: ScopedThreadRef,
  getController: () => string,
  send: (request: {
    environmentId: ScopedThreadRef["environmentId"];
    input: TemporaryComputerInput;
  }) => Promise<{ _tag: "Success"; value: TemporaryComputerState } | { _tag: "Failure" }>,
  update: (state: TemporaryComputerState | null) => void,
) {
  let state: TemporaryComputerState | null = null;
  let timer: Fiber.Fiber<void> | undefined;
  function cancel() {
    if (timer) Effect.runFork(Fiber.interrupt(timer));
    timer = undefined;
  }
  let controller: string | undefined;
  let open = false;
  let sequence = 0;
  async function act(operation: TemporaryComputerInput["operation"], input?: GuestAction) {
    cancel();
    const ticket = ++sequence;
    const result = await send({
      environmentId: ref.environmentId,
      input: {
        threadId: ref.threadId,
        controller: (controller ??= getController()),
        operation,
        ...(state?.generation ? { generation: state.generation } : {}),
        ...(input ? { input } : {}),
      },
    });
    if (ticket !== sequence) return;
    state = result._tag === "Success" ? result.value : null;
    update(state);
    schedule();
  }
  function schedule() {
    if (!open) return;
    const live = state?.power === "running" && state.control !== "other" && !state.error;
    timer = Effect.runFork(
      Effect.sleep(live ? 850 : 3000).pipe(
        Effect.andThen(
          Effect.sync(() => {
            timer = undefined;
            void act(live ? "watch" : "status");
          }),
        ),
      ),
    );
  }
  return {
    act,
    watch() {
      open = true;
      void act("status");
      return () => {
        open = false;
        state = null;
        update(null);
        sequence++;
        cancel();
      };
    },
  };
}
