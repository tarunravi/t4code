import { useMemo } from "react";

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  createThreadRowProviderInstanceResolver as createBaseThreadRowProviderInstanceResolver,
  resolveThreadProviderInstance,
  type ThreadRowProviderInstance,
} from "@t3tools/client-runtime/state/thread-provider-instance";
import {
  MULTI_ACCOUNT_DRIVERS,
  PROVIDER_DISPLAY_NAMES,
  isProviderDriverKind,
  type EnvironmentId,
} from "@t3tools/contracts";

import type { ThreadListProvider } from "../../state/thread-list-environments";

export { resolveThreadProviderInstance, type ThreadRowProviderInstance };

/** Thread rows hide sub-account initials (e.g. CU / C-) for pooled drivers, matching desktop. */
export function threadRowShowsAccountBadge(driverKind: string | null | undefined): boolean {
  return !(
    typeof driverKind === "string" &&
    isProviderDriverKind(driverKind) &&
    MULTI_ACCOUNT_DRIVERS.has(driverKind)
  );
}

export function createThreadRowProviderInstanceResolver(
  providersByEnvironmentId: ReadonlyMap<EnvironmentId, ReadonlyArray<ThreadListProvider>>,
): (thread: EnvironmentThreadShell) => ThreadRowProviderInstance | null {
  const resolveBase = createBaseThreadRowProviderInstanceResolver(providersByEnvironmentId);
  return (thread) => {
    const resolved = resolveBase(thread);
    if (resolved === null) return null;
    if (threadRowShowsAccountBadge(resolved.driverKind)) return resolved;
    const brand = isProviderDriverKind(resolved.driverKind)
      ? PROVIDER_DISPLAY_NAMES[resolved.driverKind]
      : undefined;
    return {
      ...resolved,
      displayName: brand ?? resolved.displayName,
      accentColor: undefined,
      showBadge: false,
    };
  };
}

export function useThreadRowProviderInstanceResolver(
  providersByEnvironmentId: ReadonlyMap<EnvironmentId, ReadonlyArray<ThreadListProvider>>,
): (thread: EnvironmentThreadShell) => ThreadRowProviderInstance | null {
  return useMemo(
    () => createThreadRowProviderInstanceResolver(providersByEnvironmentId),
    [providersByEnvironmentId],
  );
}
