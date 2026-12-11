import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export type ComputerOwnership = "watching" | "control";

export interface ComputerPill {
  readonly status: string;
  readonly action: string;
  /** Paste is on screen only while the person holds the computer. */
  readonly paste: boolean;
}

/** The bottom ownership pill: Watching / Take control, or You're in control / Stop. */
export function computerPill(
  ownership: ComputerOwnership,
  resolve: MessageResolver = m,
): ComputerPill {
  if (ownership === "control") {
    return {
      status: resolve(msg`You're in control`),
      action: resolve(msg({ context: "verb, release the bot computer" })`Stop`),
      paste: true,
    };
  }
  return {
    status: resolve(msg({ context: "bot computer, viewing without control" })`Watching`),
    action: resolve(msg`Take control`),
    paste: false,
  };
}
