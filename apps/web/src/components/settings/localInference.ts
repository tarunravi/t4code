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
}

export interface SparkGroup {
  readonly name: string;
  readonly members: readonly string[];
  readonly endpoints: readonly string[];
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
  | { readonly ok: false; readonly error: string };

export async function loadSparkFleet(): Promise<SparkFleetResult> {
  try {
    const response = await fetchPrimaryEnvironment(
      resolvePrimaryEnvironmentHttpUrl("/api/local-inference/spark"),
    );
    const body = (await response.json().catch(() => null)) as
      | (SparkFleetSnapshot & { readonly error?: string })
      | null;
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
