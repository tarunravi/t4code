import { Navigate, createFileRoute } from "@tanstack/react-router";

import { resolveOpenBot, useBotRegistry } from "../components/bots/botRegistry";

function botsSearch(search: Record<string, unknown>): { bot?: string; environment?: string } {
  const bot =
    typeof search.bot === "string" && search.bot.length > 0 && search.bot.length < 80
      ? search.bot
      : undefined;
  const environment =
    typeof search.environment === "string" &&
    search.environment.length > 0 &&
    search.environment.length < 200
      ? search.environment
      : undefined;
  return {
    ...(bot === undefined ? {} : { bot }),
    ...(environment === undefined ? {} : { environment }),
  };
}

/** The separate bots page was a second sidebar. Open the bot as a normal thread. */
function BotsRedirect() {
  const search = Route.useSearch();
  const bots = useBotRegistry();
  if (bots.length === 0) return null;
  const bot = resolveOpenBot(bots, search);
  if (bot === null || bot.threadId === null) {
    return <Navigate to="/" replace />;
  }
  return (
    <Navigate
      to="/$environmentId/$threadId"
      params={{ environmentId: bot.environmentId, threadId: bot.threadId }}
      replace
    />
  );
}

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: botsSearch,
  component: BotsRedirect,
});
