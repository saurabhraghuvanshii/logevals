import { describe, expect, it } from "vitest";
import { clientKey, createRateLimiter, isBlockedWrite } from "./guard";

describe("createRateLimiter", () => {
  it("allows up to the limit, then refuses with a retry time", () => {
    let t = 1_000;
    const check = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => t });
    expect([check("a"), check("a"), check("a")].every((d) => d.allowed)).toBe(true);
    t += 15_000;
    expect(check("a")).toEqual({ allowed: false, retryAfterSec: 45 });
  });

  it("counts each client separately", () => {
    const check = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0 });
    expect(check("a").allowed).toBe(true);
    expect(check("b").allowed).toBe(true);
    expect(check("a").allowed).toBe(false);
  });

  it("starts a new window when the old one ends", () => {
    let t = 0;
    const check = createRateLimiter({ limit: 1, windowMs: 1_000, now: () => t });
    expect(check("a").allowed).toBe(true);
    expect(check("a").allowed).toBe(false);
    t = 1_000;
    expect(check("a").allowed).toBe(true);
  });

  it("never tracks more clients than the cap", () => {
    let t = 0;
    const check = createRateLimiter({ limit: 1, windowMs: 1_000, now: () => t, maxClients: 2 });
    check("a");
    check("b");
    // Both windows are still active, so the oldest client ("a") is dropped for "c".
    expect(check("c").allowed).toBe(true);
    expect(check("b").allowed).toBe(false);
    expect(check("a").allowed).toBe(true);
    t = 5_000;
    expect(check("d").allowed).toBe(true);
  });
});

describe("clientKey", () => {
  it("takes the first forwarded address", () => {
    expect(clientKey("203.0.113.7, 10.0.0.1")).toBe("203.0.113.7");
    expect(clientKey(null)).toBe("local");
    expect(clientKey("  ")).toBe("local");
  });
});

describe("isBlockedWrite", () => {
  it("blocks API writes only in read-only mode", () => {
    expect(isBlockedWrite(true, "POST", "/api/projects")).toBe(true);
    expect(isBlockedWrite(true, "patch", "/api/scores/x")).toBe(true);
    expect(isBlockedWrite(true, "DELETE", "/api/runs/x/share")).toBe(true);
    expect(isBlockedWrite(true, "GET", "/api/runs/x/report")).toBe(false);
    expect(isBlockedWrite(true, "POST", "/projects/x")).toBe(false);
    expect(isBlockedWrite(false, "POST", "/api/projects")).toBe(false);
  });
});
