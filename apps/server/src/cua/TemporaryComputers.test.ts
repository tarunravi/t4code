// @effect-diagnostics nodeBuiltinImport:off - Exercise the CLI adapter with a real temporary journal and PNG files.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ThreadId, type TemporaryComputerInput } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { TemporaryComputers } from "./TemporaryComputers.ts";

const id = ThreadId.make("one");
const look = { action: "look" } as const;
function fixture() {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-guests-"));
  const calls: string[][] = [];
  const machines = new Map<string, string>();
  let now = 0;
  let fail = false;
  let block: Promise<void> | undefined;
  const invoke = async (...args: string[]) => {
    calls.push(args);
    if (fail) throw new Error("offline");
    const [, op, target] = args;
    if (op === "ls")
      return JSON.stringify(
        [...machines].map(([name, state]) => ({ id: name, kind: "container", state })),
      );
    if (op === "create") {
      await block;
      machines.set("local:" + args[args.indexOf("--name") + 1], "running");
    }
    if (op === "stop") machines.set(target!, "stopped");
    if (op === "delete") machines.delete(target!);
    if (op === "screenshot") NodeFS.writeFileSync(args[4]!, Buffer.alloc(24));
    return "";
  };
  const restore = () => new TemporaryComputers(dir, invoke, () => now);
  let service = restore();
  let generation: string | undefined;
  return {
    get service() {
      return service;
    },
    calls,
    machines,
    restart() {
      service = restore();
    },
    advance(ms: number) {
      now += ms;
    },
    offline(value: boolean) {
      fail = value;
    },
    blockCreation(until: Promise<void>) {
      block = until;
    },
    async user(operation: TemporaryComputerInput["operation"], controller = "phone") {
      const state = await service.user({
        threadId: id,
        controller,
        operation,
        ...(generation ? { generation } : {}),
      });
      generation = state.generation;
      return state;
    },
    [Symbol.dispose]() {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    },
  };
}
it("requires consent, drains an in-flight capture and restores exclusive control until handback", async () => {
  using f = fixture();
  await expect(f.service.agent(id, look)).rejects.toThrow("pending");
  expect((await f.user("deny")).power).toBe("off");
  await f.user("approve");
  expect(f.calls).toHaveLength(0);
  const first = f.service.agent(id, look);
  const second = f.service.agent(id, look);
  const takeover = f.user("take");
  await Promise.all([first, second, takeover]);
  expect(f.calls.filter((c) => c[1] === "create")).toHaveLength(1);
  f.restart();
  const before = f.calls.length;
  await expect(f.service.agent(id, look)).rejects.toThrow("control");
  await expect(f.service.agent(ThreadId.make("two"), look)).rejects.toThrow("pending");
  expect((await f.user("watch", "other")).frame).toBeUndefined();
  expect((await f.user("release", "other")).control).toBe("other");
  const paused = f.service.perform(
    id,
    { action: "click", x: 10, y: 30 },
    new AbortController().signal,
  );
  await f.service.cleanup(id, "settled");
  expect(f.calls).toHaveLength(before);
  await f.user("release");
  await paused;
  expect(f.calls.slice(before).map((c) => c[1])).toEqual(["screenshot"]);
});
it("defers idle stop until work ends and retries deletion across restart", async () => {
  using f = fixture();
  await f.user("approve");
  await f.service.agent(id, look);
  f.advance(900000);
  await f.service.cleanup(id, "busy");
  expect([...f.machines.values()]).toEqual(["running"]);
  await f.service.cleanup(id, "idle");
  expect([...f.machines.values()]).toEqual(["stopped"]);
  f.advance(86400000);
  f.offline(true);
  await expect(f.service.cleanup(id, "idle")).rejects.toThrow("offline");
  f.restart();
  f.offline(false);
  await f.service.cleanup(id, "idle");
  expect(f.machines.size).toBe(0);
  expect(f.service.enabled(id)).toBe(false);
});
it("disposes a late create on cancellation without delivering input", async () => {
  using f = fixture();
  await f.user("approve");
  const gate = Promise.withResolvers<void>();
  f.blockCreation(gate.promise);
  const abort = new AbortController();
  const pending = f.service.perform(id, { action: "key", text: "Return" }, abort.signal);
  await Promise.resolve();
  abort.abort();
  gate.resolve();
  await expect(pending).rejects.toThrow();
  expect(f.calls.map((c) => c[1])).toEqual(["create", "ls", "delete"]);
  expect(f.machines.size).toBe(0);
});
