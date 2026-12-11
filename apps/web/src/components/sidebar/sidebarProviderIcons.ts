import {
  MULTI_ACCOUNT_DRIVERS,
  PROVIDER_DISPLAY_NAMES,
  type ProviderDriverKind,
} from "@t3tools/contracts";

import { shouldShowInstanceBadge, type ProviderInstanceEntry } from "../../providerInstances";

export type SidebarProviderIconEntry = Pick<
  ProviderInstanceEntry,
  | "driverKind"
  | "enabled"
  | "displayName"
  | "accentColor"
  | "acpRegistryAgentId"
  | "acpRegistryIconUrl"
>;

export interface SidebarProviderIconMark {
  readonly key: string;
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string | undefined;
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
  readonly showBadge: boolean;
}

/**
 * One mark per provider on a thread row. Accounts of a pooled driver (Cursor, Codex,
 * Antigravity) stay behind that one brand icon, so they do not stack or wear initials.
 */
export function sidebarProviderIconMarks(
  stack: ReadonlyArray<string>,
  entries: ReadonlyMap<string, SidebarProviderIconEntry>,
): ReadonlyArray<SidebarProviderIconMark> {
  const seenPools = new Set<ProviderDriverKind>();
  const marks: SidebarProviderIconMark[] = [];
  for (const instanceId of stack) {
    const entry = entries.get(instanceId);
    if (entry === undefined) continue;
    const pooled = MULTI_ACCOUNT_DRIVERS.has(entry.driverKind);
    if (pooled) {
      if (seenPools.has(entry.driverKind)) continue;
      seenPools.add(entry.driverKind);
    }
    const brand = pooled ? PROVIDER_DISPLAY_NAMES[entry.driverKind] : undefined;
    marks.push({
      key: pooled ? entry.driverKind : instanceId,
      driverKind: entry.driverKind,
      displayName: brand ?? entry.displayName,
      ...(pooled || entry.accentColor === undefined ? {} : { accentColor: entry.accentColor }),
      ...(entry.acpRegistryAgentId === undefined
        ? {}
        : { acpRegistryAgentId: entry.acpRegistryAgentId }),
      ...(entry.acpRegistryIconUrl === undefined
        ? {}
        : { acpRegistryIconUrl: entry.acpRegistryIconUrl }),
      showBadge: pooled ? false : shouldShowInstanceBadge(entry, entries.values()),
    });
  }
  return marks;
}

/** Thread rows hide the account initials of a pooled driver. */
export function sidebarShowsAccountBadge(
  entry: SidebarProviderIconEntry | null,
  entries: Iterable<SidebarProviderIconEntry>,
): boolean {
  if (entry === null || MULTI_ACCOUNT_DRIVERS.has(entry.driverKind)) return false;
  return shouldShowInstanceBadge(entry, entries);
}
