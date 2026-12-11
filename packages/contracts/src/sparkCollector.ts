import * as Schema from "effect/Schema";

import { TrimmedString } from "./baseSchemas.ts";

/**
 * `user@host` for an SSH session. Empty means nobody has set a collector.
 * The host is a hostname or an address, with no port, path, or shell syntax.
 */
const SPARK_COLLECTOR_TARGET =
  /^[A-Za-z0-9._-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/u;

const isSparkCollectorTarget = Schema.makeFilter(
  (value: string) => value === "" || SPARK_COLLECTOR_TARGET.test(value),
  { expected: "user@host or empty" },
);

/** Empty, or `user@host`. Anything else is not a collector target. */
export const SparkCollectorTarget = TrimmedString.check(isSparkCollectorTarget);

export function parseSparkCollectorTarget(
  value: string,
): { readonly ok: true; readonly target: string } | { readonly ok: false; readonly error: string } {
  const target = value.trim();
  if (target === "") return { ok: true, target: "" };
  if (SPARK_COLLECTOR_TARGET.test(target)) return { ok: true, target };
  return { ok: false, error: "Use user@host, or leave it empty." };
}

/** The SSH destination when one is set. Null when the collector is not set up. */
export function sparkCollectorSshTarget(value: string): string | null {
  const parsed = parseSparkCollectorTarget(value);
  return parsed.ok && parsed.target !== "" ? parsed.target : null;
}
