import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";

import {
  formatAgo,
  formatCount,
  formatGib,
  loadSparkFleet,
  type SparkFleetSnapshot,
  type SparkNode,
} from "./localInference";

const REFRESH_MS = 10_000;

function percentOf(value: number | null): number | null {
  if (value === null) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function Meter(props: { readonly label: string; readonly percent: number | null }) {
  const value = percentOf(props.percent);
  return (
    <div
      className="h-1.5 overflow-hidden rounded-full bg-muted"
      {...(value === null
        ? {}
        : {
            role: "meter" as const,
            "aria-label": props.label,
            "aria-valuemin": 0,
            "aria-valuemax": 100,
            "aria-valuenow": value,
          })}
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width] duration-700 ease-out",
          value !== null && value >= 85 ? "bg-warning" : "bg-success",
        )}
        style={{ width: `${value ?? 0}%` }}
      />
    </div>
  );
}

function Stat(props: { readonly label: string; readonly value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{props.label}</dt>
      <dd className="text-sm font-medium tabular-nums">{props.value}</dd>
    </div>
  );
}

function SparkMachineCard(props: { readonly node: SparkNode; readonly now: number }) {
  const gt = useGT();
  const { node, now } = props;
  const missing = gt`n/a`;
  const gpu = node.gpuPercent === null ? missing : `${node.gpuPercent.toFixed(1)}%`;
  const temp = node.tempC === null ? missing : gt`${{ temp: Math.round(node.tempC) }}°C`;
  const power = node.powerW === null ? missing : gt`${{ watts: node.powerW.toFixed(1) }} W`;
  const workloads = node.workloads ?? [];
  const used = node.vramUsedMb ?? null;
  const available = node.vramAvailableMb ?? null;
  const total = node.vramTotalMb ?? null;
  const ago = formatAgo(now, node.sampledAt);
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/70 bg-card p-4 shadow-xs/5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <h3 className="text-lg font-semibold tracking-tight">{node.name}</h3>
          {node.host ? (
            <span className="truncate text-xs text-muted-foreground">{node.host}</span>
          ) : null}
        </div>
        <span
          className={cn(
            "shrink-0 text-xs font-medium",
            node.error ? "text-destructive" : node.stale ? "text-warning" : "text-success",
          )}
        >
          {node.error ? gt`Unreachable` : node.stale ? gt`Stale` : gt`Observed`}
        </span>
      </div>
      {node.role || node.ip ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {node.role ? (
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium">{node.role}</span>
          ) : null}
          {node.ip ? (
            <span className="font-mono text-xs text-muted-foreground">{node.ip}</span>
          ) : null}
        </div>
      ) : null}
      <div className="min-h-9 text-xs">
        {node.error ? (
          <p className="truncate text-destructive">{node.error}</p>
        ) : workloads.length === 0 ? (
          <p className="text-muted-foreground">{gt`No recognized model or job observed`}</p>
        ) : (
          workloads.map((workload) => (
            <div key={workload.name} className="min-w-0">
              <p className="truncate text-sm font-medium">{workload.name}</p>
              {workload.endpoint ? (
                <p className="truncate font-mono text-2xs text-muted-foreground">
                  {workload.note ? `${workload.endpoint} · ${workload.note}` : workload.endpoint}
                </p>
              ) : null}
            </div>
          ))
        )}
      </div>
      <dl className="grid grid-cols-3 gap-2">
        <Stat label={gt`GPU`} value={gpu} />
        <Stat label={gt`Temperature`} value={temp} />
        <Stat label={gt`GPU power`} value={power} />
      </dl>
      <Meter label={gt`${{ name: node.name }} GPU`} percent={node.gpuPercent} />
      <div className="flex flex-col gap-1.5 border-t border-border/60 pt-3 text-xs">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-muted-foreground">{gt`Unified pool`}</span>
          <span className="text-muted-foreground tabular-nums">
            {node.vramPercent === null ? missing : `${Math.round(node.vramPercent)}%`}
          </span>
        </div>
        {used !== null && available !== null && total !== null ? (
          <p className="truncate tabular-nums">
            <span className="font-semibold">{formatGib(used)}</span>
            {gt` used · `}
            <span className="font-semibold">{formatGib(available)}</span>
            {gt` free of ${{ total: formatGib(total) }}`}
          </p>
        ) : null}
        <Meter label={gt`${{ name: node.name }} VRAM`} percent={node.vramPercent} />
      </div>
      {node.placement || ago ? (
        <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          {node.placement ? (
            <p className="truncate">
              <span className="text-foreground/80">{gt`Placement:`}</span> {node.placement}
            </p>
          ) : null}
          {ago ? <p>{gt`Sampled ${{ ago }} ago`}</p> : null}
        </div>
      ) : null}
    </li>
  );
}

function FleetHeader(props: { readonly snapshot: SparkFleetSnapshot; readonly now: number }) {
  const gt = useGT();
  const { snapshot, now } = props;
  const online = snapshot.nodes.filter((node) => !node.stale && !node.error).length;
  const totalMb = snapshot.nodes.reduce((sum, node) => sum + (node.vramTotalMb ?? 0), 0);
  const ago = formatAgo(now, snapshot.generatedAt);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{gt`${{ count: snapshot.nodes.length }} Sparks`}</span>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 font-medium",
            online === snapshot.nodes.length
              ? "bg-success/12 text-success"
              : "bg-warning/12 text-warning",
          )}
        >
          {gt`${{ online }}/${{ count: snapshot.nodes.length }} online`}
        </span>
        {totalMb > 0 ? <span>{gt`${{ memory: formatGib(totalMb) }} unified memory`}</span> : null}
      </div>
      {ago ? (
        <span className="text-xs text-success tabular-nums">{gt`Fresh · ${{ ago }} ago`}</span>
      ) : null}
    </div>
  );
}

function ClusterNow(props: { readonly snapshot: SparkFleetSnapshot }) {
  const gt = useGT();
  const { snapshot } = props;
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={gt`Model groups`}>
      <h3 className="text-sm font-semibold">{gt`Cluster now`}</h3>
      {snapshot.groups.length === 0 ? (
        <p className="text-xs text-muted-foreground">{gt`No model is serving.`}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {snapshot.groups.map((group) => (
            <li key={group.name} className="min-w-0 text-xs">
              <p className="truncate">
                <span className="text-sm font-medium">{group.name}</span>
                <span className="text-muted-foreground">
                  {" · "}
                  {group.members.join(", ")}
                  {typeof group.expected === "number"
                    ? gt` (${{ seen: group.members.length }}/${{ expected: group.expected }} ranks observed)`
                    : ""}
                </span>
              </p>
              {group.endpoints.length === 0 ? null : (
                <p className="truncate font-mono text-2xs text-muted-foreground">
                  {group.endpoints.join(", ")}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RunningNow(props: { readonly snapshot: SparkFleetSnapshot }) {
  const gt = useGT();
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={gt`Running now`}>
      <h3 className="text-sm font-semibold">{gt`What's running`}</h3>
      <ul className="flex flex-col gap-1 text-xs">
        {props.snapshot.nodes.map((node) => {
          const names = (node.workloads ?? []).map((workload) => workload.name);
          return (
            <li key={node.id} className="truncate">
              <span className="font-semibold">{`${node.name} ·`}</span>
              <span className="text-muted-foreground">
                {" "}
                {names.length === 0 ? gt`No recognized job observed` : names.join(", ")}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function SparkFleetBody(props: { readonly compact?: boolean }) {
  const gt = useGT();
  const [snapshot, setSnapshot] = useState<SparkFleetSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the SparkDash snapshot from this app's server while the panel is mounted
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void loadSparkFleet().then((result) => {
        if (cancelled) return;
        setNow(Date.now());
        if (result.ok) {
          setSnapshot(result.snapshot);
          setError(null);
          setNotConfigured(false);
        } else if (result.notConfigured) {
          setSnapshot(null);
          setError(null);
          setNotConfigured(true);
        } else {
          setNotConfigured(false);
          setError(result.error);
        }
      });
    load();
    const refresh = setInterval(load, REFRESH_MS);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      cancelled = true;
      clearInterval(refresh);
      clearInterval(tick);
    };
  }, []);
  if (notConfigured) {
    return <p className="px-1 text-sm text-muted-foreground">{gt`The collector is not set up.`}</p>;
  }
  if (error !== null && snapshot === null) {
    return <p className="px-1 text-sm text-destructive">{error}</p>;
  }
  if (snapshot === null) {
    return <p className="px-1 text-sm text-muted-foreground">{gt`Reading the Sparks…`}</p>;
  }
  const watts = snapshot.energy.watts === null ? null : `${Math.round(snapshot.energy.watts)} W`;
  const kwh = snapshot.energy.kwh24h === null ? null : `${snapshot.energy.kwh24h.toFixed(2)} kWh`;
  const output =
    snapshot.energy.outputTokens24h === null ? null : formatCount(snapshot.energy.outputTokens24h);
  return (
    <div className="flex flex-col gap-4 px-1 pb-2 text-sm">
      <FleetHeader snapshot={snapshot} now={now} />
      <ul
        className={cn(
          "grid gap-3",
          props.compact ? "grid-cols-1" : "grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))]",
        )}
        aria-label={gt`Spark machines`}
      >
        {snapshot.nodes.map((node) => (
          <SparkMachineCard key={node.id} node={node} now={now} />
        ))}
      </ul>
      {props.compact ? null : (
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-border/70 bg-card p-4 sm:grid-cols-2">
          <ClusterNow snapshot={snapshot} />
          <RunningNow snapshot={snapshot} />
        </div>
      )}
      {props.compact || snapshot.tokens.length === 0 ? null : (
        <section className="flex flex-col gap-2" aria-label={gt`Local compute`}>
          <h3 className="text-sm font-semibold">{gt`Local compute`}</h3>
          <ul className="flex flex-col gap-2">
            {snapshot.tokens.map((row) => (
              <li
                key={`${row.sparkId}:${row.port ?? ""}`}
                className="flex items-baseline justify-between gap-3 rounded-lg border border-border/60 bg-card px-3 py-2"
              >
                <span className="min-w-0 truncate font-medium">
                  {row.model ?? gt`Unknown model`}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {row.cacheShare === null
                    ? gt`${{ prompt: formatCount(row.promptTokens) }} prompt · ${{ output: formatCount(row.completionTokens) }} out`
                    : gt`${{ prompt: formatCount(row.promptTokens) }} prompt · ${{ output: formatCount(row.completionTokens) }} out · ${{ cached: Math.round(row.cacheShare * 100) }}% cached`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {watts === null && kwh === null && output === null ? null : (
        <section
          aria-label={gt`Fleet`}
          className="rounded-xl border border-border/70 bg-card p-4 shadow-xs/5"
        >
          <h3 className="text-sm font-semibold">{gt`Fleet power`}</h3>
          <dl className="mt-2 grid grid-cols-3 gap-2">
            <Stat label={gt`Now`} value={watts ?? gt`Unknown`} />
            <Stat label={gt`24h`} value={kwh ?? gt`Unknown`} />
            <Stat label={gt`Out in 24h`} value={output ?? gt`0`} />
          </dl>
        </section>
      )}
    </div>
  );
}
