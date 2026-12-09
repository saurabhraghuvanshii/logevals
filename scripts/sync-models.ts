import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { buildCatalog } from "@/core/models/catalog";
import { envSchema, parseEnvSubset } from "@/lib/env";
import { logger } from "@/lib/logger";

export const CATALOG_PATH = "src/generated/model-catalog.json";

async function main(): Promise<void> {
  const { MODEL_CATALOG_URL } = parseEnvSubset(
    envSchema.pick({ MODEL_CATALOG_URL: true }),
    process.env,
  );
  const res = await fetch(MODEL_CATALOG_URL, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Catalog request failed with HTTP ${res.status}`);
  const catalog = buildCatalog(await res.json(), MODEL_CATALOG_URL, new Date());
  mkdirSync(dirname(CATALOG_PATH), { recursive: true });
  writeFileSync(CATALOG_PATH, `${JSON.stringify(catalog, null, 2)}\n`);
  logger.info("model catalog synced", { path: CATALOG_PATH, textModels: catalog.models.length });
}

main().catch((err: unknown) => {
  const error = err instanceof Error ? err : new Error(String(err));
  process.stderr.write(`${error.name}: ${error.message}\n`);
  process.exit(1);
});
