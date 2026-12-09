import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { formatCount, loadSparkFleet, type SparkFleetSnapshot } from "./localInference";

export function SparkFleetBody(props: { readonly compact?: boolean }) {
  const gt = useGT();
  const [snapshot, setSnapshot] = useState<SparkFleetSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the SparkDash snapshot from this app's server while the panel is mounted
  useEffect(() => {
    let cancelled = false;
    void loadSparkFleet().then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setSnapshot(result.snapshot);
        setError(null);
      } else {
        setError(result.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  if (error !== null) return <p className="px-1 text-sm text-destructive">{error}</p>;
  if (snapshot === null) {
    return <p className="px-1 text-sm text-muted-foreground">{gt`Reading the Sparks…`}</p>;
  }
  const watts = snapshot.energy.watts === null ? null : `${Math.round(snapshot.energy.watts)} W`;
  const kwh = snapshot.energy.kwh24h === null ? null : `${snapshot.energy.kwh24h.toFixed(2)} kWh`;
  return (
    <div className="flex flex-col gap-3 px-1 pb-2 text-sm">
      <ul className="flex flex-col gap-2" aria-label={gt`Spark machines`}>
        {snapshot.nodes.map((node) => (
          <li key={node.id} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0">
              <span className="font-medium">{node.name}</span>
              {node.stale ? (
                <span className="ms-2 text-xs text-muted-foreground">{gt`Stale`}</span>
              ) : null}
              {node.error ? (
                <span className="mt-0.5 block truncate text-xs text-destructive">{node.error}</span>
              ) : null}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {node.gpuPercent === null
                ? null
                : gt`${{ percent: Math.round(node.gpuPercent) }}% GPU`}
              {node.tempC === null ? null : gt` ${{ temp: Math.round(node.tempC) }}°C`}
              {node.powerW === null ? null : gt` ${{ watts: Math.round(node.powerW) }} W`}
              {node.vramPercent === null
                ? null
                : gt` ${{ percent: Math.round(node.vramPercent) }}% VRAM`}
            </span>
          </li>
        ))}
      </ul>
      {snapshot.groups.length === 0 ? null : (
        <ul
          className="flex flex-col gap-1 text-xs text-muted-foreground"
          aria-label={gt`Model groups`}
        >
          {snapshot.groups.map((group) => (
            <li key={group.name}>
              {group.endpoints.length === 0
                ? gt`${{ name: group.name }}: ${{ members: group.members.join(", ") }}`
                : gt`${{ name: group.name }}: ${{ members: group.members.join(", ") }} at ${{ endpoints: group.endpoints.join(", ") }}`}
            </li>
          ))}
        </ul>
      )}
      {props.compact || snapshot.tokens.length === 0 ? null : (
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">{gt`Local compute`}</p>
          <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
            {snapshot.tokens.map((row) => (
              <li key={`${row.sparkId}:${row.port ?? ""}`}>
                {row.cacheShare === null
                  ? gt`${{ model: row.model ?? gt`Unknown model` }}: ${{ prompt: formatCount(row.promptTokens) }} prompt, ${{ output: formatCount(row.completionTokens) }} out`
                  : gt`${{ model: row.model ?? gt`Unknown model` }}: ${{ prompt: formatCount(row.promptTokens) }} prompt, ${{ output: formatCount(row.completionTokens) }} out, ${{ cached: Math.round(row.cacheShare * 100) }}% cached`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {watts === null && kwh === null ? null : (
        <p className="text-xs text-muted-foreground">
          {gt`Fleet: ${{ watts: watts ?? gt`unknown` }} now, ${{ energy: kwh ?? gt`unknown` }} in 24h, ${{ tokens: snapshot.energy.outputTokens24h ? formatCount(snapshot.energy.outputTokens24h) : gt`0` }} out in 24h`}
        </p>
      )}
    </div>
  );
}
