import { ProviderDriverKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  sidebarProviderIconMarks,
  sidebarShowsAccountBadge,
  type SidebarProviderIconEntry,
} from "./sidebarProviderIcons";

const cursor = ProviderDriverKind.make("cursor");
const codex = ProviderDriverKind.make("codex");
const claude = ProviderDriverKind.make("claudeAgent");

function entry(
  driverKind: SidebarProviderIconEntry["driverKind"],
  displayName: string,
): SidebarProviderIconEntry {
  return { driverKind, enabled: true, displayName };
}

describe("sidebar provider icons", () => {
  it("draws one brand icon for several Cursor accounts and no account initials", () => {
    const entries = new Map<string, SidebarProviderIconEntry>([
      ["cursor", entry(cursor, "Cursor")],
      ["cursor_2", entry(cursor, "Cursor account 2")],
      ["cursor_3", entry(cursor, "Cursor account 3")],
      ["claude", entry(claude, "Claude")],
    ]);

    const marks = sidebarProviderIconMarks(["cursor_2", "cursor_3", "cursor", "claude"], entries);

    expect(marks.map((mark) => [mark.key, mark.displayName, mark.showBadge])).toEqual([
      ["cursor", "Grok Build", false],
      ["claude", "Claude", false],
    ]);
    expect(sidebarShowsAccountBadge(entries.get("cursor_2") ?? null, entries.values())).toBe(false);
  });

  it("hides CA/account initials for multiple Codex accounts", () => {
    const entries = new Map<string, SidebarProviderIconEntry>([
      ["codex", entry(codex, "Codex")],
      ["codex_alt", entry(codex, "Codex Alt")],
    ]);

    expect(sidebarShowsAccountBadge(entries.get("codex_alt") ?? null, entries.values())).toBe(
      false,
    );
    expect(
      sidebarProviderIconMarks(["codex", "codex_alt"], entries).map((mark) => [
        mark.key,
        mark.displayName,
        mark.showBadge,
      ]),
    ).toEqual([["codex", "Codex", false]]);
  });
});
