import { createContext, use, type ReactNode } from "react";

const BotPageChromeContext = createContext<(() => void) | null>(null);

/** The bots page's header mark opens the inspector. Elsewhere the mark keeps settings. */
export function BotPageChromeProvider(props: {
  readonly openDrawer: () => void;
  readonly children: ReactNode;
}) {
  return <BotPageChromeContext value={props.openDrawer}>{props.children}</BotPageChromeContext>;
}

export function useBotPageChrome(): (() => void) | null {
  return use(BotPageChromeContext);
}
