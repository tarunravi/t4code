import { msg } from "gt-react";

import { fetchPrimaryEnvironment } from "~/environments/primary/primaryFetch";
import { resolvePrimaryEnvironmentHttpUrl } from "~/environments/primary/target";
import { m } from "~/i18n/messages";

const STORAGE_KEY = "t3code:local-inference-composer";
const CHANGE_EVENT = "t3code-local-inference";

export function readLocalInferenceComposerEnabled(): boolean {
  return window.localStorage.getItem(STORAGE_KEY) === "1";
}

export function setLocalInferenceComposerEnabled(enabled: boolean) {
  window.localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeLocalInferenceComposer(listener: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

export interface SparkNode {
  readonly id: string;
  readonly name: string;
  readonly stale: boolean;
  readonly error: string | null;
  readonly gpuPercent: number | null;
  readonly tempC: number | null;
  readonly powerW: number | null;
  readonly vramPercent: number | null;
  /** SparkDash's machine id, such as spark-0a1b. Older collectors leave the rest out. */
  readonly host?: string | null;
  readonly ip?: string | null;
  /** What the machine is set aside for, as SparkDash names it. */
  readonly role?: string | null;
  /** The placement rule SparkDash keeps for the machine. */
  readonly placement?: string | null;
  readonly sampledAt?: number | null;
  readonly vramUsedMb?: number | null;
  readonly vramAvailableMb?: number | null;
  readonly vramTotalMb?: number | null;
  readonly workloads?: readonly SparkWorkload[];
}

export interface SparkWorkload {
  readonly name: string;
  readonly endpoint: string | null;
  readonly note: string | null;
}

export interface SparkGroup {
  readonly name: string;
  readonly members: readonly string[];
  readonly endpoints: readonly string[];
  readonly expected?: number | null;
}

export interface SparkTokenSeries {
  readonly sparkId: string;
  readonly port: number | null;
  readonly model: string | null;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly cachedTokens: number;
  readonly cacheShare: number | null;
  readonly models: ReadonlyArray<{
    readonly id: string | null;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly cachedTokens: number;
  }>;
}

export interface SparkFleetSnapshot {
  readonly ok: true;
  readonly generatedAt: number | null;
  readonly intervalMs?: number | null;
  readonly nodes: readonly SparkNode[];
  readonly groups: readonly SparkGroup[];
  readonly tokens: readonly SparkTokenSeries[];
  readonly energy: {
    readonly watts: number | null;
    readonly kwh24h: number | null;
    readonly outputTokens24h: number | null;
  };
}

export type SparkFleetResult =
  | { readonly ok: true; readonly snapshot: SparkFleetSnapshot }
  | { readonly ok: false; readonly error: string; readonly notConfigured?: boolean };

export async function loadSparkFleet(): Promise<SparkFleetResult> {
  try {
    const response = await fetchPrimaryEnvironment(
      resolvePrimaryEnvironmentHttpUrl("/api/local-inference/spark"),
    );
    const body = (await response.json().catch(() => null)) as
      | (SparkFleetSnapshot & { readonly error?: string; readonly code?: string })
      | null;
    if (body !== null && body.code === "not_configured") {
      return {
        ok: false,
        notConfigured: true,
        error: m(msg`The collector is not set up.`),
      };
    }
    if (!response.ok || body === null || body.ok !== true) {
      const detail = body !== null && typeof body.error === "string" ? body.error : null;
      return { ok: false, error: detail ?? m(msg`The Spark dashboard could not be read.`) };
    }
    return { ok: true, snapshot: body };
  } catch {
    return { ok: false, error: m(msg`The Spark dashboard could not be read.`) };
  }
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

/** SparkDash reports memory in MiB; the fleet page shows GiB like SparkDash does. */
export function formatGib(mb: number): string {
  return `${(mb / 1024).toFixed(1)} GiB`;
}

export function formatAgo(now: number, then: number | null | undefined): string | null {
  if (then === null || then === undefined) return null;
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.round(minutes / 60)}h`;
}
