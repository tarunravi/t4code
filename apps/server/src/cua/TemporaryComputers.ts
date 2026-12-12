// @effect-diagnostics nodeBuiltinImport:off - Node adapter for the local Cua CLI and its persistent ownership journal.
import * as DateTime from "effect/DateTime";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import {
  ThreadId,
  type GuestAction,
  type TemporaryComputerInput,
  type TemporaryComputerState,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const RecordSchema = Schema.Struct({
  threadId: ThreadId,
  generation: Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/)),
  power: Schema.Literals(["ready", "running", "stopped", "deleting", "unknown"]),
  changed: Schema.Number,
  owner: Schema.NullOr(Schema.String),
});
const decodeGuests = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ id: Schema.String, state: Schema.String, kind: Schema.String })),
  ),
);
const decodeJournal = Schema.decodeSync(Schema.fromJsonString(Schema.Array(RecordSchema)));
type Guest = { -readonly [K in keyof typeof RecordSchema.Type]: (typeof RecordSchema.Type)[K] };
const run = NodeUtil.promisify(NodeChildProcess.execFile);
const cli = async (...args: string[]) =>
  (await run("cua", args, { timeout: 90000, maxBuffer: 4 * 1024 * 1024 })).stdout;
const unavailable = "Temporary computer unavailable. Check local Cua Spaces and retry.";
const denied =
  "Request denied or pending. Ask the user to approve Temporary computer in this thread. Do not use the host.";
const privateScreen = "The user has control. Wait for explicit handback.";
const nameOf = (g: Guest) => "t3-" + g.generation;
const target = (g: Guest) => "local:" + nameOf(g);

function command(input: GuestAction) {
  const { action, x, y, text } = input;
  if (
    action === "click" &&
    x !== undefined &&
    y !== undefined &&
    Number.isSafeInteger(x) &&
    Number.isSafeInteger(y) &&
    x >= 0 &&
    y >= 0 &&
    x < 32768 &&
    y < 32768
  )
    return `xdotool mousemove --sync ${x} ${y} click 1`;
  if (action === "key" && text && /^[a-zA-Z0-9_+]{1,64}$/.test(text)) return "xdotool key " + text;
  if (action === "type" && text && !text.includes("\0"))
    return "xdotool type --clearmodifiers --delay 2 -- '" + text.replaceAll("'", "'\\''") + "'";
  throw new Error("Invalid desktop input.");
}

export class TemporaryComputers {
  private readonly guests = new Map<ThreadId, Guest>();
  private readonly handbacks = new Map<Guest, Set<() => void>>();
  private readonly pending = new Set<ThreadId>();
  private readonly tails = new Map<ThreadId, Promise<void>>();
  private readonly file: string;
  private readonly invoke: typeof cli;
  private readonly now: () => number;
  constructor(dir: string, invoke = cli, now = Date.now) {
    this.invoke = invoke;
    this.now = now;
    this.file = NodePath.join(dir, "temporary-computers.json");
    if (NodeFS.existsSync(this.file)) {
      const rows = decodeJournal(NodeFS.readFileSync(this.file, "utf8"));
      for (const row of rows) this.guests.set(row.threadId, { ...row });
    }
  }
  private save() {
    NodeFS.writeFileSync(this.file + ".tmp", JSON.stringify([...this.guests.values()]), {
      mode: 0o600,
    });
    NodeFS.renameSync(this.file + ".tmp", this.file);
  }
  ids() {
    return [...this.guests.keys()];
  }
  enabled(id: ThreadId) {
    return this.guests.has(id);
  }
  // Hold the lane through capture and input so takeover drains in-flight agent work.
  private async serial<A>(id: ThreadId, work: () => Promise<A>) {
    const next = (this.tails.get(id) ?? Promise.resolve()).then(work);
    const tail = next.then(
      () => {},
      () => {},
    );
    this.tails.set(id, tail);
    try {
      return await next;
    } finally {
      if (this.tails.get(id) === tail) this.tails.delete(id);
    }
  }
  private async inspect(g: Guest) {
    const rows = decodeGuests(await this.invoke("sb", "ls", "--local", "--no-size", "--json"));
    const row = rows.find((r) => r.id === target(g) && r.kind === "container");
    if (!row) return null;
    if (row.state === "running" || row.state === "stopped") return row.state;
    throw new Error(unavailable);
  }
  private async start(g: Guest) {
    if (g.power === "deleting") throw new Error(unavailable);
    if (g.power === "unknown") {
      g.power = (await this.inspect(g)) ?? "ready";
    }
    if (g.power === "ready") {
      g.power = "unknown";
      this.save();
      await this.invoke(
        "spaces",
        "create",
        "linux",
        "--on",
        "local",
        "--kind",
        "container",
        "--name",
        nameOf(g),
        "--no-relay",
        "--network",
        "none",
        "--json",
      );
    } else if (g.power === "stopped") {
      await this.invoke("spaces", "start", target(g));
    }
    g.power = "running";
    g.changed = this.now();
    this.save();
  }
  private async frame(g: Guest, input?: GuestAction) {
    if (input && input.action !== "look")
      await this.invoke("sb", "exec", target(g), "--", command(input));
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-screen-"));
    try {
      const path = NodePath.join(dir, "frame.png");
      await this.invoke("sb", "screenshot", target(g), "-o", path);
      const png = await NodeFSP.readFile(path);
      return {
        width: png.readUInt32BE(16),
        height: png.readUInt32BE(20),
        mimeType: "image/png",
        dataBase64: png.toString("base64"),
        capturedAt: DateTime.formatIso(DateTime.makeUnsafe(this.now())),
      };
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  }
  private wake(g: Guest) {
    for (const resume of this.handbacks.get(g) ?? []) resume();
    this.handbacks.delete(g);
  }
  async perform(id: ThreadId, input: GuestAction, signal: AbortSignal) {
    const guest = this.guests.get(id);
    if (guest?.owner) {
      await new Promise<void>((resolve) => {
        const waiting = this.handbacks.get(guest) ?? new Set<() => void>();
        const resume = () => {
          waiting.delete(resume);
          signal.removeEventListener("abort", resume);
          resolve();
        };
        waiting.add(resume);
        this.handbacks.set(guest, waiting);
        signal.addEventListener("abort", resume, { once: true });
        if (signal.aborted) resume();
      });
      signal.throwIfAborted();
      if (this.guests.get(id) !== guest) throw new Error(denied);
      // A click chosen before takeover could target a different window after handback.
      return this.agent(id, { action: "look" }, signal);
    }
    return this.agent(id, input, signal);
  }
  agent(id: ThreadId, input: GuestAction, signal?: AbortSignal) {
    const expected = this.guests.get(id);
    return this.serial(id, async () => {
      signal?.throwIfAborted();
      const g = this.guests.get(id);
      if (!g || g !== expected) {
        if (!g) this.pending.add(id);
        throw new Error(denied);
      }
      if (g.owner) throw new Error(privateScreen);
      try {
        const creating = g.power === "ready";
        await this.start(g);
        if (signal?.aborted) {
          if (creating) await this.dispose(g, true);
          throw new Error(denied);
        }
        return await this.frame(g, input);
      } catch {
        throw new Error(unavailable);
      }
    });
  }
  private async dispose(g: Guest, remove: boolean) {
    if (remove && g.power === "ready") {
      this.guests.delete(g.threadId);
      this.wake(g);
      this.save();
      return;
    }
    if (remove) {
      g.power = "deleting";
      this.wake(g);
      this.save();
    }
    const power = await this.inspect(g);
    if (remove) {
      if (power) await this.invoke("spaces", "delete", target(g), "--force");
      this.guests.delete(g.threadId);
      this.wake(g);
    } else {
      if (power === "running") await this.invoke("spaces", "stop", target(g));
      g.power = power ? "stopped" : "ready";
      g.changed = this.now();
    }
    this.save();
  }
  cleanup(id: ThreadId, reason: "idle" | "busy" | "settled" | "deleted") {
    if (reason === "deleted") this.pending.delete(id);
    return this.serial(id, async () => {
      const g = this.guests.get(id);
      if (!g) return;
      if (reason === "deleted" || g.power === "deleting") return this.dispose(g, true);
      if (g.owner || reason === "busy") return;
      const age = this.now() - g.changed;
      if (g.power === "stopped" && age >= 86400000) return this.dispose(g, true);
      if (
        (g.power === "running" || g.power === "unknown") &&
        (reason === "settled" || age >= 900000)
      )
        await this.dispose(g, false);
    });
  }
  user(req: TemporaryComputerInput, hostEnabled = false): Promise<TemporaryComputerState> {
    const { threadId: id, operation: op } = req;
    const owner = NodeCrypto.createHash("sha256").update(req.controller).digest("hex");
    return this.serial<TemporaryComputerState>(id, async () => {
      let g = this.guests.get(id);
      const state = (): TemporaryComputerState =>
        g
          ? {
              power: g.power,
              generation: g.generation,
              control: g.owner === null ? "agent" : g.owner === owner ? "mine" : "other",
            }
          : { power: this.pending.has(id) ? "requested" : "off", control: "agent" };
      try {
        if (op === "deny") this.pending.delete(id);
        if (op === "status" && g && g.power !== "ready" && g.power !== "deleting") {
          const actual = await this.inspect(g);
          if (actual !== g.power) {
            g.power = actual ?? "unknown";
            g.changed = this.now();
            this.save();
          }
        }
        if (op === "approve" && !g) {
          if (hostEnabled)
            return {
              ...state(),
              error:
                "Disable host computer use and browser tabs, then restart the agent session first.",
            };
          this.pending.delete(id);
          g = {
            threadId: id,
            generation: NodeCrypto.randomUUID().replaceAll("-", ""),
            changed: this.now(),
            power: "ready",
            owner: null,
          };
          this.guests.set(id, g);
          try {
            this.save();
          } catch {
            this.guests.delete(id);
            g = undefined;
            throw new Error(unavailable);
          }
        }
        if (!g || op === "status" || op === "approve" || op === "deny") return state();
        if (req.generation !== g.generation)
          return { ...state(), error: "Computer changed. Retry." };
        if (g.owner && g.owner !== owner) return { ...state(), error: privateScreen };
        if (op === "delete") {
          await this.dispose(g, true);
          g = undefined;
          return state();
        }
        if (g.power === "deleting") return state();
        if (op === "release") {
          if (g.owner !== owner) return state();
          g.owner = null;
          g.changed = this.now();
          try {
            this.save();
          } catch {
            g.owner = owner;
            throw new Error(unavailable);
          }
          this.wake(g);
          return state();
        }
        if (op === "stop") {
          if (!g.owner && g.power === "running") await this.dispose(g, false);
          return state();
        }
        if (op === "take") {
          g.owner = owner;
          this.save();
        }
        if (op === "input" && g.owner !== owner)
          return { ...state(), error: "Take control first." };
        if (op === "watch" && g.power !== "running") return state();
        if (op !== "watch") await this.start(g);
        return { ...state(), frame: await this.frame(g, op === "input" ? req.input : undefined) };
      } catch {
        return { ...state(), error: unavailable };
      }
    });
  }
}

const instances = new Map<string, TemporaryComputers>();
export function computers(dir: string) {
  let service = instances.get(dir);
  if (!service) {
    service = new TemporaryComputers(dir);
    instances.set(dir, service);
  }
  return service;
}
