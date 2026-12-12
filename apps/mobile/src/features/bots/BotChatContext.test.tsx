import "../../../test/botChatHost";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";

import { BotChatScope } from "./BotChatContext";
import { useBotChatScope } from "./botChatScope";

function OpenConversation() {
  const scope = useBotChatScope();
  return (
    <button onClick={() => scope?.openSide({ kind: "sent", exchangeId: "exchange" })}>Open</button>
  );
}

it("discards an open conversation when either part of its chat identity changes", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = (environmentId: string, threadId: string) =>
    act(() =>
      root.render(
        <BotChatScope
          environmentId={EnvironmentId.make(environmentId)}
          threadId={ThreadId.make(threadId)}
          bot={null}
          bots={[]}
          working={false}
        >
          <OpenConversation />
        </BotChatScope>,
      ),
    );
  const open = () => act(() => container.querySelector("button")!.click());
  const dialog = () => container.querySelector('[role="dialog"]');

  try {
    render("first-environment", "common-thread");
    open();
    expect(dialog()?.textContent).toContain("Ready for review?");
    expect(dialog()?.textContent).toContain("Read-only");
    act(() => dialog()!.querySelector("button")!.click());
    expect(dialog()).toBeNull();
    open();
    expect(dialog()?.textContent).toContain("Ready for review?");
    render("second-environment", "common-thread");
    expect(dialog()).toBeNull();
    render("first-environment", "common-thread");
    expect(dialog()).toBeNull();
    open();
    render("first-environment", "another-thread");
    expect(dialog()).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});
