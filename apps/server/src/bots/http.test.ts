import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { normalizeColor, normalizeShape } from "@t3tools/bots/look";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  ProjectId,
  type AuthEnvironmentScope,
  type BotDelivery,
  type BotId,
  type OrchestrationV2AppThread,
  type Project,
  type ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import type * as NetAddress from "effect/net/NetAddress";

import * as BotServices from "../testUtils/botServices.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as BotDatabase from "./BotDatabase.ts";
import * as BotMemory from "./BotMemory.ts";
import * as BotStore from "./BotStore.ts";
import * as BotComputerService from "./computer/BotComputerService.ts";
import * as BotComputerViewerProxy from "./computer/BotComputerViewerProxy.ts";
import * as CuaSpaceAdapter from "./computer/CuaSpaceAdapter.ts";
import * as FakeCuaSpaceAdapter from "./computer/FakeCuaSpaceAdapter.ts";
import * as BotHttp from "./http.ts";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

interface PresentedBot {
  readonly handle: string;
  readonly name: string;
  readonly main: boolean;
  readonly character: string;
  readonly threadId: string | null;
  readonly projectId?: string | null;
  readonly shape: string;
  readonly color: string;
  readonly characterMode: boolean;
  readonly pet: boolean;
  readonly configuredPet: boolean | null;
}

const orchestrator = Effect.gen(function* () {
  const threads = yield* Ref.make<ReadonlyArray<{ id: ThreadId; botId: BotId }>>([]);
  return BotServices.orchestration({
    dispatch: (command) =>
      Effect.gen(function* () {
        if (command.type !== "thread.create" || command.managedByBotId === undefined) {
          return yield* Effect.die(`unexpected ${command.type}`);
        }
        const row = { id: command.threadId, botId: command.managedByBotId };
        yield* Ref.update(threads, (rows) => [...rows, row]);
        return { sequence: 1, storedEvents: [] };
      }),
    findManagedBotThreadId: (botId) =>
      Ref.get(threads).pipe(
        Effect.map((rows) => rows.find((row) => row.botId === botId)?.id ?? null),
      ),
    findThread: (id) =>
      Ref.get(threads).pipe(
        Effect.map((rows) => {
          const row = rows.find((entry) => entry.id === id);
          return row === undefined
            ? null
            : ({ id, managedByBotId: row.botId, deletedAt: null } as OrchestrationV2AppThread);
        }),
      ),
  });
});

// A store whose handle check always misses, as when another request inserts the handle between
// the check and the insert.
const racingStore = Layer.effect(
  BotStore.BotStore,
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    return { ...store, handleTaken: () => Effect.succeed(false) };
  }),
).pipe(Layer.provide(BotStore.layer));

const serveBots = (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  store: Layer.Layer<BotStore.BotStore, never, BotDatabase.BotDatabase> = BotStore.layer,
  secrets: Readonly<Record<string, string>> = {},
  google: {
    readonly token?: (form: URLSearchParams) => Response;
    readonly upstream?: (
      url: string,
      method: string,
      body: string,
      auth: string | undefined,
    ) => Response;
    readonly secretWrites?: Array<string>;
    readonly secretRemoves?: Array<string>;
  } = {},
) =>
  Effect.gen(function* () {
    const cua = yield* FakeCuaSpaceAdapter.make;
    const seededSecrets = Layer.effect(
      ServerSecretStore.ServerSecretStore,
      Effect.gen(function* () {
        const secretStore = yield* ServerSecretStore.ServerSecretStore;
        for (const [name, value] of Object.entries(secrets)) {
          yield* secretStore.set(name, new TextEncoder().encode(value)).pipe(Effect.orDie);
        }
        return {
          ...secretStore,
          set: (name: string, value: Uint8Array) => {
            google.secretWrites?.push(name);
            return secretStore.set(name, value);
          },
          remove: (name: string) => {
            google.secretRemoves?.push(name);
            return secretStore.remove(name);
          },
        };
      }),
    ).pipe(
      Layer.provide(
        ServerSecretStore.layer.pipe(
          Layer.provide(ServerConfig.layerTest("/tmp", { prefix: "t3-bot-email-secrets-" })),
          Layer.provide(SecureRandom.layerWebCrypto),
          Layer.provide(NodeServices.layer),
        ),
      ),
    );
    const deps = Layer.mergeAll(
      Sqlite.layerMemory,
      store.pipe(Layer.provide(BotDatabase.layerAt(":memory:"))),
      BotMemory.layer,
      ServerConfig.layerTest("/tmp", { prefix: "t3-bot-http-" }),
      yield* orchestrator,
      BotServices.projects({
        bootstrap: () =>
          Effect.succeed({
            created: true,
            project: { id: ProjectId.make("proj-bot"), deletedAt: null } as Project,
          }),
        getById: (projectId) => Effect.succeedSome({ id: projectId, deletedAt: null } as Project),
      }),
      ServerSettings.layerTest(),
      seededSecrets,
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            const body =
              request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
            const response =
              request.url === "https://oauth2.googleapis.com/token" && google.token
                ? google.token(new URLSearchParams(body))
                : google.upstream
                  ? google.upstream(
                      request.url,
                      request.method,
                      body,
                      request.headers.authorization,
                    )
                  : new Response(null, { status: 599 });
            return HttpClientResponse.fromWeb(request, response);
          }),
        ),
      ),
      BotServices.auth({
        authenticateHttpRequest: () =>
          Effect.succeed({ scopes } as unknown as EnvironmentAuth.AuthenticatedSession),
      }),
      // The bot-computer control plane shares one service + proxy instance.
      BotComputerViewerProxy.layer.pipe(
        Layer.provideMerge(BotComputerService.layer),
        Layer.provide(
          Layer.mergeAll(
            store.pipe(Layer.provide(BotDatabase.layerAt(":memory:"))),
            Layer.succeed(CuaSpaceAdapter.CuaSpaceAdapter, cua.service),
            BotServices.sessions({
              cookieName: "t3_session",
              legacyCookieName: undefined,
              awaitInvalidation: () => Effect.never,
            }),
            BotServices.threads({}),
            FetchHttpClient.layer,
          ),
        ),
      ),
    ).pipe(Layer.provideMerge(NodeServices.layer));
    yield* Layer.build(
      HttpRouter.serve(BotHttp.layer, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provide(deps),
      ),
    );
    const server = yield* HttpServer.HttpServer;
    const address = server.address as NetAddress.InetAddress;
    const host = address._tag === "InetAddressV6" ? "[::1]" : "127.0.0.1";
    const fetch = yield* FetchHttpClient.Fetch;
    return (path: string, init?: RequestInit) =>
      Effect.promise(async () => {
        const response = await fetch(`http://${host}:${address.port}${path}`, {
          ...init,
          headers: { "content-type": "application/json" },
        });
        const body = (await response.json().catch(() => null)) as {
          readonly bot?: PresentedBot;
          readonly bots?: ReadonlyArray<PresentedBot>;
          readonly exchanges?: ReadonlyArray<BotDelivery>;
          readonly connectors?: ReadonlyArray<{
            readonly id: string;
            readonly connected: boolean;
            readonly account?: string | null;
            readonly scopes?: ReadonlyArray<string>;
            readonly category?: string;
            readonly actions?: ReadonlyArray<{
              readonly id: string;
              readonly title: string;
              readonly approval: boolean;
            }>;
            readonly endpointUrl?: string | null;
            readonly hasSecret?: boolean;
          }>;
          readonly error?: string;
          readonly connected?: boolean;
          readonly email?: string | null;
          readonly account?: string | null;
          readonly authorizationUrl?: string;
          readonly ok?: boolean;
        } | null;
        return { status: response.status, body };
      });
  });

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const patch = (body: unknown): RequestInit => ({ method: "PATCH", body: JSON.stringify(body) });
const remove: RequestInit = { method: "DELETE" };

it.live("creates a bot with a normalised look, its own handle and its thread", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const workParent = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-http-workdir-" });
    const request = yield* serveBots([AuthOrchestrationReadScope, AuthSettingsWriteScope]);
    const created = yield* request(
      "/api/bots",
      post({ name: " Nova ", shape: "hexagon", color: "#2b90f0" }),
    );
    assert.strictEqual(created.status, 201);
    assert.deepInclude(created.body?.bot, {
      handle: "nova",
      name: "Nova",
      main: false,
      character: "custom",
      shape: "hex",
      color: "blue",
    });
    assert.isString(created.body?.bot?.threadId);
    assert.strictEqual(created.body?.bot?.projectId, "proj-bot");

    const again = yield* request("/api/bots", post({ name: "Nova" }));
    assert.strictEqual(again.status, 201);
    assert.strictEqual(again.body?.bot?.handle, "nova-2");
    assert.strictEqual(again.body?.bot?.shape, normalizeShape(undefined, "nova-2"));
    assert.strictEqual(again.body?.bot?.color, normalizeColor(undefined, "nova-2").id);

    const read = yield* request("/api/bots/nova");
    assert.strictEqual(read.body?.bot?.color, "blue");
    const exchanges = yield* request("/api/bots/nova/exchanges?threadId=unknown");
    assert.strictEqual(exchanges.status, 200);
    assert.deepStrictEqual(exchanges.body, { exchanges: [] });
    assert.strictEqual((yield* request("/api/bots/nova/exchanges")).status, 400);

    assert.strictEqual((yield* request("/api/bots", post({ name: "" }))).status, 400);
    assert.strictEqual((yield* request("/api/bots", post({ name: "X", main: true }))).status, 400);
    const withDirectory = yield* request(
      "/api/bots",
      post({ name: "Dot", workDirectory: workParent }),
    );
    assert.strictEqual(withDirectory.status, 201);
    assert.strictEqual(withDirectory.body?.bot?.handle, "dot");
    assert.strictEqual(withDirectory.body?.bot?.projectId, "proj-bot");
    assert.isTrue(
      (yield* fs.readFileString(path.join(workParent, "dot", "AGENT.md"))).includes(
        "delegate_task",
      ),
    );
    const rejected = yield* request(
      "/api/bots",
      post({ name: "Dot", workDirectory: "/work/bad\npath" }),
    );
    assert.strictEqual(rejected.status, 400);
    assert.strictEqual(rejected.body?.error, "workDirectory is a path on one line.");
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeHttpServer.layerTest, NodeServices.layer))),
);

it.live("takes the next handle when another request claims it first", () =>
  Effect.gen(function* () {
    const request = yield* serveBots(
      [AuthOrchestrationReadScope, AuthSettingsWriteScope],
      racingStore,
    );
    const first = yield* request("/api/bots", post({ name: "Nova" }));
    const second = yield* request("/api/bots", post({ name: "Nova" }));
    assert.deepStrictEqual(
      [first.status, first.body?.bot?.handle, second.status, second.body?.bot?.handle],
      [201, "nova", 201, "nova-2"],
    );
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live(
  "creates Wren without marking email connected and a second create does not invent Lumi or Kai",
  () =>
    Effect.gen(function* () {
      const request = yield* serveBots([AuthOrchestrationReadScope, AuthSettingsWriteScope]);
      const created = yield* request("/api/bots", post({ name: "Wren", connectors: ["email"] }));
      assert.strictEqual(created.status, 201);
      assert.deepInclude(created.body?.bot, {
        handle: "wren",
        name: "Wren",
        character: "custom",
        characterMode: false,
      });

      const connectors = yield* request("/api/bots/wren/connectors");
      assert.strictEqual(connectors.status, 200);
      assert.deepStrictEqual(
        connectors.body?.connectors?.map((connector) => ({
          id: connector.id,
          connected: connector.connected,
        })),
        [
          { id: "email", connected: false },
          { id: "stripe", connected: false },
          { id: "revenuecat", connected: false },
          { id: "tailscale", connected: false },
          { id: "cloudflare", connected: false },
        ],
      );
      const stripe = connectors.body?.connectors?.find((connector) => connector.id === "stripe");
      assert.strictEqual(stripe?.category, "finance");
      assert.strictEqual(stripe?.connected, false);
      assert.strictEqual(
        stripe?.actions?.some((action) => action.id === "stripe_refund" && action.approval),
        true,
      );
      const email = connectors.body?.connectors?.find((connector) => connector.id === "email");
      assert.strictEqual(email?.category, "email");
      assert.strictEqual(
        email?.actions?.some((action) => action.id === "email_send" && action.approval),
        true,
      );

      const second = yield* request("/api/bots", post({ name: "Poe" }));
      assert.strictEqual(second.status, 201);
      assert.deepInclude(second.body?.bot, { handle: "poe", character: "custom" });

      const listed = yield* request("/api/bots");
      assert.deepStrictEqual(
        listed.body?.bots?.map((bot) => ({ handle: bot.handle, character: bot.character })),
        [
          { handle: "poe", character: "custom" },
          { handle: "wren", character: "custom" },
        ],
      );
    }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live("does not connect Gmail when no OAuth client is configured", () =>
  Effect.gen(function* () {
    const request = yield* serveBots([AuthOrchestrationReadScope, AuthSettingsWriteScope]);
    assert.strictEqual((yield* request("/api/bots", post({ name: "Wren" }))).status, 201);
    const connect = yield* request("/api/bots/wren/connectors/email", post({ provider: "gmail" }));
    assert.strictEqual(connect.status, 400);
    assert.strictEqual(connect.body?.ok, false);
    assert.strictEqual(connect.body?.connected, false);
    assert.strictEqual(connect.body?.authorizationUrl, undefined);
    assert.strictEqual(
      connect.body?.error,
      "Missing from the secret store: bot-gmail-oauth-client-id, bot-gmail-oauth-client-secret. The mailbox stays disconnected.",
    );
    const toggled = yield* request(
      "/api/bots/wren/connectors",
      post({ id: "email", connected: true }),
    );
    assert.strictEqual(toggled.status, 400);
    const connectors = yield* request("/api/bots/wren/connectors");
    assert.strictEqual(
      connectors.body?.connectors?.find((connector) => connector.id === "email")?.connected,
      false,
    );
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

const desktopClient = {
  "bot-gmail-oauth-client-id": "desktop-client.apps.googleusercontent.com",
  "bot-gmail-oauth-client-secret": "fake-client-secret",
  "bot-gmail-oauth-redirect-uri": "http://127.0.0.1",
};

const emailConnected = (
  body: { readonly connectors?: ReadonlyArray<{ id: string; connected: boolean }> } | null,
) => body?.connectors?.find((connector) => connector.id === "email")?.connected;

it.live("returns Google's PKCE consent URL for a Desktop client in the secret store", () =>
  Effect.gen(function* () {
    const request = yield* serveBots(
      [AuthOrchestrationReadScope, AuthSettingsWriteScope],
      BotStore.layer,
      desktopClient,
    );
    assert.strictEqual((yield* request("/api/bots", post({ name: "Wren" }))).status, 201);
    const connect = yield* request("/api/bots/wren/connectors/email", post({ provider: "gmail" }));
    assert.strictEqual(connect.status, 200);
    assert.strictEqual(connect.body?.connected, false);
    const url = new URL(connect.body?.authorizationUrl ?? "");
    assert.strictEqual(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.strictEqual(
      url.searchParams.get("client_id"),
      "desktop-client.apps.googleusercontent.com",
    );
    assert.strictEqual(url.searchParams.get("redirect_uri"), "http://127.0.0.1");
    assert.strictEqual(url.searchParams.get("access_type"), "offline");
    assert.strictEqual(url.searchParams.get("code_challenge_method"), "S256");
    assert.match(url.searchParams.get("code_challenge") ?? "", /^[\w-]{43}$/u);
    assert.match(url.searchParams.get("state") ?? "", /^[\w-]{43}$/u);
    assert.strictEqual(url.toString().includes("fake-client-secret"), false);
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live("keeps Gmail disconnected when Google's callback has no code", () =>
  Effect.gen(function* () {
    const secretWrites: Array<string> = [];
    const request = yield* serveBots(
      [AuthOrchestrationReadScope, AuthSettingsWriteScope],
      BotStore.layer,
      desktopClient,
      { secretWrites },
    );
    assert.strictEqual((yield* request("/api/bots", post({ name: "Wren" }))).status, 201);
    const connect = yield* request("/api/bots/wren/connectors/email", post({ provider: "gmail" }));
    const state = new URL(connect.body?.authorizationUrl ?? "").searchParams.get("state");
    const finish = yield* request(
      "/api/bots/wren/connectors/email",
      post({ provider: "gmail", callbackUrl: `http://127.0.0.1/?state=${state}` }),
    );
    assert.strictEqual(finish.status, 400);
    assert.deepStrictEqual(finish.body, {
      ok: false,
      connected: false,
      error: "Google sent no code. The mailbox stays disconnected.",
    });
    const replay = yield* request(
      "/api/bots/wren/connectors/email",
      post({ provider: "gmail", callbackUrl: `http://127.0.0.1/?state=${state}&code=late` }),
    );
    assert.match(replay.body?.error ?? "", /expired or was already used/u);
    assert.deepStrictEqual(secretWrites, []);
    assert.strictEqual(emailConnected((yield* request("/api/bots/wren/connectors")).body), false);
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live("stores Google's refresh token and shows Gmail connected", () =>
  Effect.gen(function* () {
    const secretWrites: Array<string> = [];
    const forms: Array<URLSearchParams> = [];
    const request = yield* serveBots(
      [AuthOrchestrationReadScope, AuthSettingsWriteScope],
      BotStore.layer,
      desktopClient,
      {
        secretWrites,
        token: (form) => {
          forms.push(form);
          return Response.json({ access_token: "ya29.fake", refresh_token: "1//fake-refresh" });
        },
      },
    );
    assert.strictEqual((yield* request("/api/bots", post({ name: "Wren" }))).status, 201);
    const connect = yield* request("/api/bots/wren/connectors/email", post({ provider: "gmail" }));
    const consent = new URL(connect.body?.authorizationUrl ?? "");
    const state = consent.searchParams.get("state");
    const finish = yield* request(
      "/api/bots/wren/connectors/email",
      post({ provider: "gmail", callbackUrl: `http://127.0.0.1/?state=${state}&code=4/fake-code` }),
    );
    assert.strictEqual(finish.status, 200);
    assert.deepInclude(finish.body, { ok: true, connected: true });
    assert.include(secretWrites, "bot-gmail-oauth-refresh-token");
    const form = forms[0];
    assert.strictEqual(form?.get("grant_type"), "authorization_code");
    assert.strictEqual(form?.get("code"), "4/fake-code");
    assert.strictEqual(form?.get("client_secret"), "fake-client-secret");
    assert.strictEqual(form?.get("redirect_uri"), "http://127.0.0.1");
    const verifier = form?.get("code_verifier") ?? "";
    const challenge = Buffer.from(
      yield* Effect.promise(() =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
      ),
    ).toString("base64url");
    assert.strictEqual(challenge, consent.searchParams.get("code_challenge"));
    assert.strictEqual(emailConnected((yield* request("/api/bots/wren/connectors")).body), true);
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live(
  "completes Gmail OAuth over an OS-assigned ephemeral loopback port (server mode) and supports disconnect",
  () =>
    Effect.gen(function* () {
      const secretWrites: Array<string> = [];
      const secretRemoves: Array<string> = [];
      const forms: Array<URLSearchParams> = [];
      const request = yield* serveBots(
        [AuthOrchestrationReadScope, AuthSettingsWriteScope],
        BotStore.layer,
        desktopClient,
        {
          secretWrites,
          secretRemoves,
          token: (form) => {
            forms.push(form);
            return Response.json({
              access_token: "ya29.live",
              refresh_token: "1//ephemeral-refresh",
              scope:
                "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send",
            });
          },
          upstream: (url) =>
            url.endsWith("/gmail/v1/users/me/profile")
              ? Response.json({ emailAddress: "ada@example.com" })
              : new Response(null, { status: 404 }),
        },
      );
      assert.strictEqual((yield* request("/api/bots", post({ name: "Wren" }))).status, 201);
      const start = yield* request(
        "/api/bots/wren/connectors/email",
        post({ provider: "gmail", loopback: "server" }),
      );
      assert.strictEqual(start.status, 200);
      const authUrl = new URL(start.body?.authorizationUrl ?? "");
      const boundRedirect = authUrl.searchParams.get("redirect_uri") ?? "";
      assert.match(boundRedirect, /^http:\/\/127\.0\.0\.1:\d+\/$/u);
      const state = authUrl.searchParams.get("state") ?? "";

      // Hit the actual server-bound ephemeral loopback port as Google's redirect would.
      const fetch = yield* FetchHttpClient.Fetch;
      const callbackRes = yield* Effect.promise(() =>
        fetch(`${boundRedirect}?state=${encodeURIComponent(state)}&code=4/ephemeral-code`),
      );
      assert.strictEqual(callbackRes.status, 200);
      assert.strictEqual(forms[0]?.get("redirect_uri"), boundRedirect);

      const afterConnect = yield* request("/api/bots/wren/connectors");
      const gmail = afterConnect.body?.connectors?.find((c) => c.id === "email");
      assert.strictEqual(gmail?.connected, true);
      assert.strictEqual(gmail?.account, "ada@example.com");
      assert.include(secretWrites, "bot-gmail-oauth-refresh-token");

      const disc = yield* request("/api/bots/wren/connectors/email/disconnect", post({}));
      assert.strictEqual(disc.status, 200);
      assert.strictEqual(disc.body?.connectors?.find((c) => c.id === "email")?.connected, false);
      assert.include(secretRemoves, "bot-gmail-oauth-refresh-token");
    }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live(
  "verifies Stripe, RevenueCat, Tailscale, Cloudflare, and Custom connectors before marking connected",
  () =>
    Effect.gen(function* () {
      const secretWrites: Array<string> = [];
      const secretRemoves: Array<string> = [];
      const request = yield* serveBots(
        [AuthOrchestrationReadScope, AuthSettingsWriteScope],
        BotStore.layer,
        {},
        {
          secretWrites,
          secretRemoves,
          upstream: (url, _method, body, auth) => {
            if (url === "https://api.stripe.com/v1/account") {
              return auth === "Bearer rk_test_validkey123456"
                ? Response.json({ id: "acct_123", business_profile: { name: "Acme Labs" } })
                : Response.json({ error: { message: "Invalid API Key" } }, { status: 401 });
            }
            if (url === "https://api.revenuecat.com/v2/projects/proj_abc/metrics/overview") {
              return auth === "Bearer sk_rc_valid_secret_key"
                ? Response.json({ metrics: [] })
                : Response.json({ message: "Unauthorized" }, { status: 401 });
            }
            if (url === "https://api.tailscale.com/api/v2/oauth/token") {
              return body.includes("good-secret")
                ? Response.json({ access_token: "ts-access-ok" })
                : Response.json({ error: "invalid_client" }, { status: 401 });
            }
            if (url === "https://api.tailscale.com/api/v2/tailnet/-/devices") {
              return auth === "Bearer ts-access-ok"
                ? Response.json({ devices: [{ name: "spark-t1" }, { name: "macbook" }] })
                : Response.json({ message: "Unauthorized" }, { status: 401 });
            }
            if (url === "https://api.cloudflare.com/client/v4/user/tokens/verify") {
              return auth === "Bearer cf-valid-token-1234567890"
                ? Response.json({ success: true, result: { status: "active" } })
                : Response.json(
                    { success: false, errors: [{ message: "Invalid token" }] },
                    { status: 401 },
                  );
            }
            return new Response(null, { status: 404 });
          },
        },
      );
      assert.strictEqual((yield* request("/api/bots", post({ name: "Wren" }))).status, 201);

      // Invalid keys must be rejected and stay disconnected without writing secrets.
      const badStripe = yield* request(
        "/api/bots/wren/connectors/stripe/connect",
        post({ apiKey: "rk_test_invalid99999" }),
      );
      assert.strictEqual(badStripe.status, 400);
      assert.strictEqual(badStripe.body?.connected, false);
      assert.deepStrictEqual(secretWrites, []);

      const badCf = yield* request(
        "/api/bots/wren/connectors/cloudflare/connect",
        post({ apiToken: "cf-bad-token-1234567890" }),
      );
      assert.strictEqual(badCf.status, 400);
      assert.strictEqual(badCf.body?.connected, false);
      assert.deepStrictEqual(secretWrites, []);

      // Valid keys verify and connect.
      const okStripe = yield* request(
        "/api/bots/wren/connectors/stripe/connect",
        post({ apiKey: "rk_test_validkey123456" }),
      );
      assert.strictEqual(okStripe.status, 200);
      assert.strictEqual(okStripe.body?.connected, true);
      assert.strictEqual(okStripe.body?.account, "Acme Labs");

      const okRc = yield* request(
        "/api/bots/wren/connectors/revenuecat/connect",
        post({ apiKey: "sk_rc_valid_secret_key", projectId: "proj_abc" }),
      );
      assert.strictEqual(okRc.status, 200);
      assert.strictEqual(okRc.body?.connected, true);

      const okTs = yield* request(
        "/api/bots/wren/connectors/tailscale/connect",
        post({ oauthClientId: "k123", oauthClientSecret: "good-secret", tailnet: "-" }),
      );
      assert.strictEqual(okTs.status, 200);
      assert.strictEqual(okTs.body?.account, "Default tailnet (2 devices)");

      const okCf = yield* request(
        "/api/bots/wren/connectors/cloudflare/connect",
        post({ apiToken: "cf-valid-token-1234567890", accountId: "acc999" }),
      );
      assert.strictEqual(okCf.status, 200);
      assert.strictEqual(okCf.body?.account, "Account acc999");

      // Custom connector saves secret in ServerSecretStore only and never returns it in GET.
      const okCustom = yield* request(
        "/api/bots/wren/connectors/custom/connect",
        post({
          name: "Linear MCP",
          description: "Issue tracker",
          transport: "mcp-http",
          endpointUrl: "https://mcp.linear.app/sse",
          headerName: "Authorization",
          secretValue: "Bearer lin_secret_do_not_leak",
        }),
      );
      assert.strictEqual(okCustom.status, 200);
      const listed = yield* request("/api/bots/wren/connectors");
      assert.strictEqual(JSON.stringify(listed.body).includes("lin_secret_do_not_leak"), false);
      assert.strictEqual(JSON.stringify(listed.body).includes("rk_test_validkey123456"), false);
      const linear = listed.body?.connectors?.find((c) => c.id === "linear-mcp");
      assert.strictEqual(linear?.connected, true);
      assert.strictEqual(linear?.hasSecret, true);
      assert.strictEqual(linear?.endpointUrl, "https://mcp.linear.app/sse");

      // Disconnect removes secrets and marks disconnected.
      const discStripe = yield* request("/api/bots/wren/connectors/stripe/disconnect", post({}));
      assert.strictEqual(discStripe.status, 200);
      assert.strictEqual(
        discStripe.body?.connectors?.find((c) => c.id === "stripe")?.connected,
        false,
      );
      assert.include(secretRemoves, "bot-stripe-restricted-key");

      const discCustom = yield* request(
        "/api/bots/wren/connectors/linear-mcp/disconnect",
        post({}),
      );
      assert.strictEqual(discCustom.status, 200);
      assert.strictEqual(
        discCustom.body?.connectors?.some((c) => c.id === "linear-mcp"),
        false,
      );
      assert.include(secretRemoves, "bot-custom-connector-linear-mcp-secret");
    }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live("names Google's refusal without the code or the client secret", () =>
  Effect.gen(function* () {
    const secretWrites: Array<string> = [];
    const request = yield* serveBots(
      [AuthOrchestrationReadScope, AuthSettingsWriteScope],
      BotStore.layer,
      desktopClient,
      {
        secretWrites,
        token: () =>
          Response.json(
            { error: "invalid_client", error_description: "fake-client-secret is wrong" },
            { status: 401 },
          ),
      },
    );
    assert.strictEqual((yield* request("/api/bots", post({ name: "Wren" }))).status, 201);
    const connect = yield* request("/api/bots/wren/connectors/email", post({ provider: "gmail" }));
    const state = new URL(connect.body?.authorizationUrl ?? "").searchParams.get("state");
    const finish = yield* request(
      "/api/bots/wren/connectors/email",
      post({ provider: "gmail", callbackUrl: `http://127.0.0.1/?state=${state}&code=4/fake-code` }),
    );
    assert.strictEqual(finish.status, 400);
    assert.strictEqual(
      finish.body?.error,
      "Google refused the code (invalid_client). The mailbox stays disconnected.",
    );
    assert.deepStrictEqual(secretWrites, []);
    assert.strictEqual(emailConnected((yield* request("/api/bots/wren/connectors")).body), false);
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live("requires orchestration read access before looking up a bot exchange", () =>
  Effect.gen(function* () {
    const request = yield* serveBots([AuthSettingsWriteScope]);
    assert.strictEqual((yield* request("/api/bots/nova/exchanges?threadId=unknown")).status, 401);
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live("refuses to create a bot without the settings write scope", () =>
  Effect.gen(function* () {
    const request = yield* serveBots([AuthOrchestrationReadScope]);
    assert.strictEqual((yield* request("/api/bots", post({ name: "Nova" }))).status, 401);
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live("archives a bot and promotes the next active bot by handle", () =>
  Effect.gen(function* () {
    const request = yield* serveBots([AuthOrchestrationReadScope, AuthSettingsWriteScope]);
    for (const name of ["Nova", "Lumi", "Kai", "Zed"]) {
      assert.strictEqual((yield* request("/api/bots", post({ name }))).status, 201);
    }
    assert.strictEqual((yield* request("/api/bots/lumi", patch({ main: true }))).status, 200);
    assert.strictEqual((yield* request("/api/bots/zed", remove)).status, 204);
    assert.strictEqual((yield* request("/api/bots/lumi")).body?.bot?.main, true);
    assert.strictEqual((yield* request("/api/bots/lumi/threads", remove)).status, 404);
    assert.strictEqual((yield* request("/api/bots/lumi", remove)).status, 204);
    assert.strictEqual((yield* request("/api/bots/lumi")).status, 404);
    assert.strictEqual((yield* request("/api/bots/lumi", remove)).status, 404);
    assert.strictEqual((yield* request("/api/bots/kai")).body?.bot?.main, true);
    assert.strictEqual((yield* request("/api/bots/nova")).body?.bot?.main, false);
    assert.strictEqual((yield* request("/api/bots/kai", remove)).status, 204);
    assert.strictEqual((yield* request("/api/bots/nova")).body?.bot?.main, true);
    assert.strictEqual((yield* request("/api/bots/nova", remove)).status, 204);
    assert.deepStrictEqual((yield* request("/api/bots")).body?.bots, []);
    assert.strictEqual(
      (yield* request("/api/bots", post({ name: "Lumi" }))).body?.bot?.handle,
      "lumi-2",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live("refuses to archive a bot without the settings write scope", () =>
  Effect.gen(function* () {
    const request = yield* serveBots([AuthOrchestrationReadScope]);
    assert.strictEqual((yield* request("/api/bots/lumi", remove)).status, 401);
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live("patches a preset bot's shape and colour, and null goes back to its own look", () =>
  Effect.gen(function* () {
    const request = yield* serveBots([AuthOrchestrationReadScope, AuthSettingsWriteScope]);
    yield* request("/api/bots", post({ name: "Kai", characterMode: true, character: "kai" }));
    const seeded = yield* request("/api/bots/kai");
    assert.strictEqual(seeded.body?.bot?.shape, normalizeShape(undefined, "kai"));
    assert.strictEqual(seeded.body?.bot?.color, normalizeColor(undefined, "kai").id);

    const changed = yield* request("/api/bots/kai", patch({ shape: "Star", color: "#ff3e50" }));
    assert.strictEqual(changed.status, 200);
    assert.strictEqual(changed.body?.bot?.shape, "star");
    assert.strictEqual(changed.body?.bot?.color, "red");
    assert.strictEqual((yield* request("/api/bots/kai")).body?.bot?.shape, "star");

    const cleared = yield* request("/api/bots/kai", patch({ shape: null, color: null }));
    assert.strictEqual(cleared.body?.bot?.shape, seeded.body?.bot?.shape);
    assert.strictEqual(cleared.body?.bot?.color, seeded.body?.bot?.color);

    assert.strictEqual((yield* request("/api/bots/kai", patch({ shape: 3 }))).status, 400);
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live("patches Character Mode and the pet, and the pet follows Character Mode", () =>
  Effect.gen(function* () {
    const request = yield* serveBots([AuthOrchestrationReadScope, AuthSettingsWriteScope]);
    yield* request("/api/bots", post({ name: "Lumi" }));
    const seeded = yield* request("/api/bots/lumi");
    assert.deepInclude(seeded.body?.bot, { characterMode: false, pet: false, configuredPet: null });

    const on = yield* request("/api/bots/lumi", patch({ characterMode: true }));
    assert.deepInclude(on.body?.bot, { characterMode: true, pet: true, configuredPet: null });

    const optedOut = yield* request("/api/bots/lumi", patch({ pet: false }));
    assert.deepInclude(optedOut.body?.bot, {
      characterMode: true,
      pet: false,
      configuredPet: false,
    });

    const cleared = yield* request("/api/bots/lumi", patch({ characterMode: null, pet: null }));
    assert.deepInclude(cleared.body?.bot, { characterMode: false, pet: false });

    assert.strictEqual((yield* request("/api/bots/lumi", patch({ pet: "yes" }))).status, 400);
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.live(
  "serves a preset bot's bundled model and takes its avatar failure report with read scope",
  () =>
    Effect.gen(function* () {
      const request = yield* serveBots([AuthOrchestrationReadScope, AuthSettingsWriteScope]);
      yield* request("/api/bots", post({ name: "Lumi", characterMode: true, character: "lumi" }));
      const model = yield* request("/api/bots/lumi/avatar/model/model3.json");
      assert.strictEqual(model.status, 200);
      const report = post({ stage: "model", message: "WebGL unsupported" });
      assert.strictEqual((yield* request("/api/bots/lumi/avatar-error", report)).status, 204);
      assert.strictEqual((yield* request("/api/bots/lumi/avatar-error")).status, 405);
      const none = yield* serveBots([]);
      assert.strictEqual((yield* none("/api/bots/lumi/avatar-error", report)).status, 401);
    }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);
