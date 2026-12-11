import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Pressable: ({ children }: { readonly children?: ReactNode }) => <button>{children}</button>,
  View: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { hairlineWidth: 1 },
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../state/bots", () => ({}));
vi.mock("../../state/query", () => ({}));
vi.mock("../../state/use-atom-command", () => ({}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light", themeVariables: {} }),
}));

import { EmailDraftCard } from "./EmailActionCards";

it("shows every copied recipient before the button that approves the draft", () => {
  const markup = renderToStaticMarkup(
    <EmailDraftCard
      action={{
        id: "draft",
        status: "pending",
        connector: "email",
        action: "send",
        to: ["to@example.test"],
        cc: ["first@example.test", "second@example.test"],
        subject: "Draft subject",
        body: "Draft body",
        error: null,
        from: null,
        sentAt: null,
        createdAt: "2026-12-08T00:00:00Z",
        reply: null,
      }}
      busy={false}
      canSend
      onDecline={() => undefined}
      onSend={() => undefined}
    />,
  );

  expect(markup).toMatch(/Cc.*first@example\.test, second@example\.test.*Send email/);
});

it("renders a sent email when an older server omits reply", () => {
  const action = {
    id: "sent",
    status: "sent" as const,
    connector: "email" as const,
    action: "send" as const,
    to: ["neo@example.test"],
    cc: [],
    subject: "Sent subject",
    body: "Sent body",
    error: null,
    from: null,
    sentAt: "2026-12-10T00:00:00Z",
    createdAt: "2026-12-10T00:00:00Z",
    reply: null,
  };
  delete (action as { reply?: null }).reply;
  const markup = renderToStaticMarkup(
    <EmailDraftCard
      action={action}
      busy={false}
      canSend={false}
      onDecline={() => undefined}
      onSend={() => undefined}
    />,
  );

  expect(markup).toContain("Sent");
  expect(markup).not.toContain("undefined");
});
