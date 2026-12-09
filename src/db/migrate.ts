import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { openDb } from "./client";

export const MIGRATIONS_FOLDER = "./src/db/migrations";

const { db, sqlite } = openDb(getEnv().DATABASE_URL);
migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
sqlite.close();
logger.info("migrations applied");
