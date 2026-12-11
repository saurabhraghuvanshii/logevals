/** Reads RouterPlus response headers. Missing headers are null / empty, never guessed. */
export function parseGatewayHeaders(headers: Headers): {
  attempts: number | null;
  droppedParams: string[];
} {
  const rawAttempts = headers.get("x-tm-attempts");
  const attempts = rawAttempts === null ? NaN : Number.parseInt(rawAttempts, 10);
  const dropped = headers.get("x-tm-dropped-params") ?? "";
  return {
    attempts: Number.isFinite(attempts) && attempts >= 0 ? attempts : null,
    droppedParams: dropped
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean),
  };
}

/** `retry-after` as milliseconds: delta seconds or an HTTP date. Null if absent or invalid. */
export function parseRetryAfter(headers: Headers | null, now = Date.now()): number | null {
  const value = headers?.get("retry-after");
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}
