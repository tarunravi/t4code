import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { usePrimaryEnvironmentId } from "~/state/environments";

import { BotConnectorsPanel } from "../bots/BotConnectorsPanel";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsSection } from "./settingsLayout";

/**
 * Settings → Bots → one bot: reuses the real BotConnectorsPanel (live credential verification,
 * OAuth, custom connectors, and bot-assisted setup — never fake on/off switches).
 */
export function BotConnectorsSection({
  handle,
  botName,
  threadId = null,
  environmentId,
}: {
  readonly handle: string;
  readonly botName: string;
  readonly threadId?: string | null;
  readonly environmentId?: EnvironmentId;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const primaryId = usePrimaryEnvironmentId();
  const resolvedEnvironmentId = environmentId ?? primaryId;

  return (
    <SettingsSection
      {...setting("bot-connectors")}
      description={gt`Connect real accounts and tools. Credentials are verified live and stored only in the secret store.`}
    >
      <div className="px-3 py-3 sm:px-4">
        {resolvedEnvironmentId !== null ? (
          <BotConnectorsPanel
            handle={handle}
            botName={botName}
            threadId={threadId}
            environmentId={resolvedEnvironmentId}
            layout="settings"
          />
        ) : null}
      </div>
    </SettingsSection>
  );
}
