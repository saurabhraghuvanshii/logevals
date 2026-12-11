/**
 * `pnpm judge:sanity`: runs the configured judge (JUDGE_* env) on 20 hand-labelled
 * pairs and reports how often it agrees with the human label. It calls a real model
 * (or the mock gateway with JUDGE_MODEL=mock/judge), so it runs only on demand.
 * Each pair is judged like a real case: both orders, disagreement = tie.
 */
import { judgePair } from "@/core/score/judge";
import type { Verdict } from "@/core/score/types";
import { scoreDeps } from "@/worker/deps";
import { sanityPairs } from "../fixtures/judge-sanity";

// a = incumbent, b = candidate, so "B wins" is "better".
const expectedVerdict: Record<"A" | "B" | "tie", Verdict> = {
  A: "worse",
  B: "better",
  tie: "equal",
};

async function main() {
  const deps = scoreDeps();
  const signal = new AbortController().signal;
  let agree = 0;
  let consistent = 0;
  let calls = 0;
  let costUsd = 0;
  let unknownCost = false;
  const byKind = new Map<string, { agree: number; total: number }>();
  console.log(`Judge: ${deps.judgeModel} on ${sanityPairs.length} hand-labelled pairs\n`);
  for (const p of sanityPairs) {
    const res = await judgePair(deps.judge, {
      request: p.request,
      incumbent: p.a,
      candidate: p.b,
      seed: p.id,
      signal,
    });
    const want = expectedVerdict[p.expected];
    const ok = res.verdict === want;
    const votes = res.votes.map((v) =>
      v.winner === "tie" ? "tie" : v.winner === v.candidateIs ? "b" : "a",
    );
    const sameBothOrders = votes.length === 2 && votes[0] === votes[1];
    agree += ok ? 1 : 0;
    consistent += sameBothOrders ? 1 : 0;
    calls += res.calls;
    if (res.costUsd === null) unknownCost = true;
    else costUsd += res.costUsd;
    const k = byKind.get(p.kind) ?? { agree: 0, total: 0 };
    byKind.set(p.kind, { agree: k.agree + (ok ? 1 : 0), total: k.total + 1 });
    console.log(
      `${ok ? "ok  " : "MISS"} ${p.id.padEnd(26)} expected ${want.padEnd(6)} got ${String(res.verdict ?? "invalid").padEnd(7)} votes ${votes.join("/") || "-"}`,
    );
  }
  const pct = (n: number) => `${Math.round((100 * n) / sanityPairs.length)}%`;
  console.log(`\nAgreement with human labels: ${agree}/${sanityPairs.length} (${pct(agree)})`);
  for (const [kind, k] of byKind) console.log(`  ${kind.padEnd(6)} ${k.agree}/${k.total}`);
  console.log(
    `Same answer in both orders: ${consistent}/${sanityPairs.length} (${pct(consistent)}); the rest were position-sensitive and count as ties`,
  );
  console.log(
    `Judge calls: ${calls}, cost: ${unknownCost ? "unknown (no usage.cost on some calls)" : `$${costUsd.toFixed(5)}`}`,
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? `${err.name}: ${err.message}` : err);
  process.exit(1);
});
