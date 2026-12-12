import { z } from "zod";
import { buildReport, type Report } from "@/core/recommend/report";
import { getDb } from "@/db";
import type { Db } from "@/db/client";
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
export type ReportQuery = z.infer<typeof reportQuerySchema>;

type ReportResult =
  | { report: Report; query: ReportQuery }
  | { status: 400 | 404; message: string; details?: unknown };

/** A run's report from stored data with the given settings. */
export function reportFromParams(
  db: Db,
  runId: string,
  params: Record<string, unknown>,
): ReportResult {
  const query = reportQuerySchema.safeParse(params);
  if (!query.success) {
    return {
      status: 400,
      message: "Invalid report settings",
      details: z.flattenError(query.error).fieldErrors,
    };
  }
  const inputs = loadReportInputs(db, runId, keyLimits);
  if (!inputs) return { status: 404, message: "Run not found" };
  const { bar, strict, monthlyVolume } = query.data;
  const report = buildReport(inputs, {
    bar: bar ?? inputs.run.qualityBar,
    ...(strict === undefined ? {} : { strict }),
    ...(monthlyVolume === undefined ? {} : { monthlyVolume }),
  });
  return { report, query: query.data };
}

/** Builds a run's report from stored data with the request's settings, or an error response. */
export function reportForRequest(request: Request, runId: string) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const result = reportFromParams(getDb(), runId, params);
  if ("status" in result)
    return { error: jsonError(result.status, result.message, result.details) };
  return { report: result.report };
}
