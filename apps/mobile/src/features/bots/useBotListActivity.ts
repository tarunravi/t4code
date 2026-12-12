import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useMemo } from "react";

import { environmentThreadShells } from "../../state/threads";
import { botListRowsAtom, type ListBot } from "./botListOrder";

/** Track helpers across machines, but read live reply times only for the roster's own chats. */
export function useBotListActivity<T extends ListBot>(
  bots: readonly T[],
  environments: ReadonlyMap<EnvironmentId, { readonly connectionState: string }>,
) {
  return useAtomValue(
    useMemo(
      () => botListRowsAtom(bots, environments, environmentThreadShells),
      [bots, environments],
    ),
  );
}
