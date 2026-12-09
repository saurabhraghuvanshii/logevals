import { setTimeout as sleep } from "node:timers/promises";
import { openDb } from "@/db/client";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { handlers } from "./handlers";
import { requeueInterruptedJobs } from "./queue";
import { runOnce } from "./runner";

const POLL_INTERVAL_MS = 1000;

async function main(): Promise<void> {
  const env = getEnv();
  const { db, sqlite } = openDb(env.DATABASE_URL);
  const log = logger.child({ component: "worker" });
  const controller = new AbortController();

  const stop = (signalName: string) => {
    log.info("stopping", { signal: signalName });
    controller.abort();
  };
  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));

  const requeued = requeueInterruptedJobs(db);
  log.info("worker started", { requeued, jobTypes: Object.keys(handlers) });

  while (!controller.signal.aborted) {
    const didWork = await runOnce(db, handlers, log, controller.signal);
    if (!didWork) {
      await sleep(POLL_INTERVAL_MS, undefined, { signal: controller.signal }).catch(
        () => undefined,
      );
    }
  }
  sqlite.close();
  log.info("worker stopped");
}

main().catch((err: unknown) => {
  const error = err instanceof Error ? err : new Error(String(err));
  process.stderr.write(`${error.name}: ${error.message}\n`);
  process.exit(1);
});
