import { connection } from "next/server";
import { getDb } from "@/db";
import type { Db } from "@/db/client";

/**
 * The database for a page render. better-sqlite3 is synchronous, so without
 * `connection()` its queries would run once at build time and be frozen.
 */
export async function pageDb(): Promise<Db> {
  await connection();
  return getDb();
}
