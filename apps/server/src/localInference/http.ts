// SparkDash on the homeserver (spark.tarunravi.com) is the fleet's collector.
// Its API listens on that machine's loopback, so this route asks over SSH and
// returns only the fields the settings page shows.
import * as NodeChildProcess from "node:child_process";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/unstable/http/HttpRouter";
import * as HttpServerRequest from "effect/unstable/http/HttpServerRequest";
import * as HttpServerResponse from "effect/unstable/http/HttpServerResponse";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";

const NO_STORE = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
} as const;

const HOMESERVER = "tarun@100.96.144.83";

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
    })
groups = []
for group in activity.get("groups") or []:
    groups.append({
        "name": group.get("name"),
        "members": [member for member in (group.get("members") or []) if isinstance(member, str)],
        "endpoints": [endpoint for endpoint in (group.get("endpoints") or []) if isinstance(endpoint, str)],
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

const readSparkDash = () =>
  new Promise<string>((resolve, reject) => {
    const child = NodeChildProcess.spawn(
      "ssh",
      ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", HOMESERVER, "python3", "-"],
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
  const body = yield* Effect.tryPromise({
    try: readSparkDash,
    catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
  }).pipe(Effect.either);
  if (body._tag === "Left") {
    return yield* HttpServerResponse.json(
      { ok: false, error: "The Spark dashboard could not be read." },
      { status: 502, headers: NO_STORE },
    );
  }
  const parsed = yield* Effect.try({
    try: () => JSON.parse(body.right) as unknown,
    catch: () => "The Spark dashboard returned an unreadable snapshot.",
  }).pipe(Effect.either);
  if (parsed._tag === "Left") {
    return yield* HttpServerResponse.json(
      { ok: false, error: parsed.left },
      { status: 502, headers: NO_STORE },
    );
  }
  return yield* HttpServerResponse.json(parsed.right, { headers: NO_STORE });
});

export const layer = HttpRouter.add("GET", "/api/local-inference/spark", snapshot);
