/** Small fetch wrapper for the browser: JSON in, JSON out, the server's error message on failure. */
export type ApiResult =
  | { ok: true; status: number; data: unknown }
  | { ok: false; status: number; error: string; data: unknown };

export async function callApi(
  url: string,
  init: { method?: "POST" | "PATCH" | "DELETE"; body?: unknown } = {},
): Promise<ApiResult> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? "POST",
      headers: init.body === undefined ? {} : { "content-type": "application/json" },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch {
    return { ok: false, status: 0, error: "Could not reach the server", data: null };
  }
  const data: unknown = await res.json().catch(() => null);
  if (res.ok) return { ok: true, status: res.status, data };
  const message =
    typeof data === "object" && data !== null && "error" in data && typeof data.error === "string"
      ? data.error
      : `Request failed (HTTP ${res.status})`;
  return { ok: false, status: res.status, error: message, data };
}
