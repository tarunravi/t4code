import { createFileRoute } from "@tanstack/react-router";

import { BotsPage } from "../components/bots/BotsPage";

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

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: botsSearch,
  component: BotsPage,
});
