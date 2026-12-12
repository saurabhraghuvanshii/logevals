import { NextResponse, type NextRequest } from "next/server";
import { clientKey, createRateLimiter, isBlockedWrite } from "@/core/http/guard";
import { demoMode } from "@/lib/demoMode";

let limiter: ReturnType<typeof createRateLimiter> | undefined;

/**
 * Guards for a hosted demo: a per-client rate limit on every request, and in
 * read-only mode (READ_ONLY_DEMO=true) a refusal of every API call that writes.
 */
export function proxy(request: NextRequest) {
  const mode = demoMode();
  limiter ??= createRateLimiter({ limit: mode.rateLimitPerMinute, windowMs: 60_000 });
  const decision = limiter(clientKey(request.headers.get("x-forwarded-for")));
  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Try again shortly." },
      { status: 429, headers: { "retry-after": String(decision.retryAfterSec) } },
    );
  }
  if (isBlockedWrite(mode.readOnly, request.method, request.nextUrl.pathname)) {
    return NextResponse.json(
      { error: "This is a read-only demo. Run the project locally to upload logs or start runs." },
      { status: 403 },
    );
  }
  return NextResponse.next();
}

export const config = {
  // Static assets are served without the guard.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
