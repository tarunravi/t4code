// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - Local SSH probe spawns ssh with a hard timeout.
// SparkDash listens on 127.0.0.1:5555 on the machine named by the collector
// setting. This route asks over SSH and returns only the fields the settings
// page shows. Nothing here names a default host.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { AuthOrchestrationReadScope, sparkCollectorSshTarget } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSettings from "../serverSettings.ts";

const decodeUnknownJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

const NO_STORE = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
} as const;

const NOT_CONFIGURED = "The collector is not set up.";

const REMOTE_SCRIPT = String.raw`
import json, urllib.request
base = "http://127.0.0.1:5555"
def get(path):
    with urllib.request.urlopen(base + path, timeout=8) as response:
        return json.load(response)
activity = get("/api/fleet-activity")
tokens = get("/api/llm-token-totals")
energy = get("/api/fleet-energy")
nodes = []
for node in activity.get("nodes") or []:
    gpu = node.get("gpu") or {}
    vram = gpu.get("vram") if isinstance(gpu.get("vram"), dict) else {}
    power = gpu.get("power") if isinstance(gpu.get("power"), dict) else {}
    nodes.append({
        "id": node.get("id"),
        "name": node.get("name"),
        "stale": bool(node.get("stale")),
        "error": node.get("error") if isinstance(node.get("error"), str) else None,
        "gpuPercent": gpu.get("usage") if isinstance(gpu.get("usage"), (int, float)) else None,
        "tempC": gpu.get("temperature") if isinstance(gpu.get("temperature"), (int, float)) else None,
        "powerW": power.get("draw") if isinstance(power.get("draw"), (int, float)) else None,
        "vramPercent": vram.get("percentage") if isinstance(vram.get("percentage"), (int, float)) else None,
        "host": node.get("id") if isinstance(node.get("id"), str) else None,
        "ip": node.get("ip") if isinstance(node.get("ip"), str) else None,
        "role": node.get("role") if isinstance(node.get("role"), str) else None,
        "placement": node.get("rule") if isinstance(node.get("rule"), str) else None,
        "sampledAt": node.get("sampledAt") if isinstance(node.get("sampledAt"), (int, float)) else None,
        "vramUsedMb": vram.get("used") if isinstance(vram.get("used"), (int, float)) else None,
        "vramAvailableMb": vram.get("available") if isinstance(vram.get("available"), (int, float)) else None,
        "vramTotalMb": vram.get("total") if isinstance(vram.get("total"), (int, float)) else None,
        "workloads": [
            {
                "name": workload.get("name"),
                "endpoint": workload.get("endpoint") if isinstance(workload.get("endpoint"), str) else None,
                "note": workload.get("endpointNote") if isinstance(workload.get("endpointNote"), str) else None,
            }
            for workload in (node.get("workloads") or [])
            if isinstance(workload, dict) and isinstance(workload.get("name"), str)
        ],
    })
groups = []
for group in activity.get("groups") or []:
    groups.append({
        "name": group.get("name"),
        "members": [member for member in (group.get("members") or []) if isinstance(member, str)],
        "endpoints": [endpoint for endpoint in (group.get("endpoints") or []) if isinstance(endpoint, str)],
        "expected": group.get("expected") if isinstance(group.get("expected"), int) else None,
    })
series = []
for row in tokens.get("series") or []:
    totals = row.get("totals") or {}
    prompt = totals.get("promptTokens") or 0
    cached = totals.get("cachedTokens") or 0
    models = []
    for model in row.get("models") or []:
        models.append({
            "id": model.get("modelId"),
            "promptTokens": model.get("promptTokens") or 0,
            "completionTokens": model.get("completionTokens") or 0,
            "cachedTokens": model.get("cachedTokens") or 0,
        })
    series.append({
        "sparkId": row.get("sparkId"),
        "port": row.get("port"),
        "model": row.get("lastModelId"),
        "promptTokens": prompt,
        "completionTokens": totals.get("completionTokens") or 0,
        "cachedTokens": cached,
        "cacheShare": (cached / prompt) if prompt else None,
        "models": models,
    })
print(json.dumps({
    "ok": True,
    "generatedAt": activity.get("generatedAt"),
    "intervalMs": activity.get("intervalMs"),
    "nodes": nodes,
    "groups": groups,
    "tokens": series,
    "energy": {
        "watts": energy.get("currentWatts30s"),
        "kwh24h": energy.get("energy24hKwh"),
        "outputTokens24h": energy.get("outputTokens24h"),
    },
}))
`;

const sshProgram = () => (NodeFS.existsSync("/usr/bin/ssh") ? "/usr/bin/ssh" : "ssh");

/** A GUI app often has no ssh-agent, so use the login key when it is on disk. */
const sshIdentity = () => {
  const dir = NodePath.join(NodeOS.homedir(), ".ssh");
  for (const name of ["id_ed25519", "id_rsa"]) {
    const file = NodePath.join(dir, name);
    if (NodeFS.existsSync(file)) return file;
  }
  return undefined;
};

const readSparkDash = (target: string) =>
  new Promise<string>((resolve, reject) => {
    const identity = sshIdentity();
    const child = NodeChildProcess.spawn(
      sshProgram(),
      [
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=5",
        ...(identity === undefined ? [] : ["-i", identity]),
        target,
        "python3",
        "-",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("SparkDash did not answer in time."));
    }, 12_000);
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(stdout).toString("utf8"));
      else reject(new Error(Buffer.concat(stderr).toString("utf8").trim() || `ssh exited ${code}`));
    });
    child.stdin.end(REMOTE_SCRIPT);
  });

const snapshot = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
  if (session._tag === "None" || !session.value.scopes.includes(AuthOrchestrationReadScope)) {
    return yield* HttpServerResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE },
    );
  }
  const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
  const target = sparkCollectorSshTarget(settings.sparkCollector);
  if (target === null) {
    return yield* HttpServerResponse.json(
      { ok: false, code: "not_configured", error: NOT_CONFIGURED },
      { headers: NO_STORE },
    );
  }
  const body = yield* Effect.result(
    Effect.tryPromise({
      try: () => readSparkDash(target),
      catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
    }),
  );
  if (body._tag === "Failure") {
    const detail = body.failure.replace(/\s+/gu, " ").trim().slice(0, 180);
    return yield* HttpServerResponse.json(
      {
        ok: false,
        error:
          detail === ""
            ? "The Spark dashboard could not be read."
            : `The Spark dashboard could not be read. ${detail}`,
      },
      { status: 502, headers: NO_STORE },
    );
  }
  const parsed = yield* Effect.result(decodeUnknownJson(body.success));
  if (parsed._tag === "Failure") {
    return yield* HttpServerResponse.json(
      { ok: false, error: "The Spark dashboard returned an unreadable snapshot." },
      { status: 502, headers: NO_STORE },
    );
  }
  return yield* HttpServerResponse.json(parsed.success, { headers: NO_STORE });
});

export const layer = HttpRouter.add("GET", "/api/local-inference/spark", snapshot);
