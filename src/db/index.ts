import { getEnv } from "@/lib/env";
import { openDb, type Db } from "./client";

const globalForDb = globalThis as unknown as { __db?: Db };

/** One shared connection per process (survives Next dev hot reloads). */
export function getDb(): Db {
  globalForDb.__db ??= openDb(getEnv().DATABASE_URL).db;
  return globalForDb.__db;
}
