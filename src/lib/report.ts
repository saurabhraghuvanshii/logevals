import { z } from "zod";
import { buildReport, type Report } from "@/core/recommend/report";
import { getDb } from "@/db";
import { loadReportInputs } from "@/db/report";
import { jsonError } from "@/lib/api";
import { keyLimits } from "../../limits.config";

const boolParam = z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");

/** Report settings from the query string; all optional. */
export const reportQuerySchema = z.object({
  bar: z.coerce.number().min(0).max(1).optional(),
  strict: boolParam.optional(),
  /** Requests per month, when the logs have no timestamps. */
  monthlyVolume: z.coerce.number().positive().optional(),
});

/** Builds a run's report from stored data with the request's settings, or an error response. */
export function reportForRequest(request: Request, runId: string) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const query = reportQuerySchema.safeParse(params);
  if (!query.success) {
    return {
      error: jsonError(400, "Invalid report settings", z.flattenError(query.error).fieldErrors),
    };
  }
  const inputs = loadReportInputs(getDb(), runId, keyLimits);
  if (!inputs) return { error: jsonError(404, "Run not found") };
  const { bar, strict, monthlyVolume } = query.data;
  const report: Report = buildReport(inputs, {
    bar: bar ?? inputs.run.qualityBar,
    ...(strict === undefined ? {} : { strict }),
    ...(monthlyVolume === undefined ? {} : { monthlyVolume }),
  });
  return { report };
}
