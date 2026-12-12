import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";
import { ConnectionDriver } from "../../../packages/client-runtime/src/connection/driver";
import { fakeDriver } from "./fakeEnvironment";

// The app builds the connection service at import, before the first render.
// Substitute the in-process transport only while loading that service.
export async function loadBotClient() {
  using _transport = vi.spyOn(ConnectionDriver, "of").mockReturnValue({
    ...fakeDriver,
    preflight: () => Effect.succeed("ready" as const),
  });
  const [app, settings, router] = await Promise.all([
    import("~/AppRoot"),
    import("~/hooks/useSettings"),
    import("~/router"),
    import("~/components/ChatView"),
  ]);
  return {
    AppRoot: app.AppRoot,
    __setClientSettingsForTests: settings.__setClientSettingsForTests,
    getRouter: router.getRouter,
  };
}
