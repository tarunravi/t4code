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
      }}
      busy={false}
      canSend
      onDecline={() => undefined}
      onSend={() => undefined}
    />,
  );

  expect(markup).toMatch(/Cc.*first@example\.test, second@example\.test.*Send email/);
});
