import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { openDb, type Db } from "@/db/client";
import { createLogger } from "@/lib/logger";
import type { JobContext } from "@/worker/handlers";

/** Fresh in-memory database with all migrations applied. */
export function testDb(): { db: Db; close: () => void } {
  const { db, sqlite } = openDb(":memory:");
  migrate(db, { migrationsFolder: "./src/db/migrations" });
  return { db, close: () => sqlite.close() };
}

export const silentLogger = createLogger({}, () => undefined);

export function testContext(db: Db, progress: unknown[] = []): JobContext {
  return {
    db,
    log: silentLogger,
    setProgress: (p) => progress.push(p),
    signal: new AbortController().signal,
  };
}
