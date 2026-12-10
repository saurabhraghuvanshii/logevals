import { redactOutput, redactRequest } from "./redact";
import { normaliseLine, type NormaliseOptions } from "./normalise";
import { IngestRejection, type NormalisedRecord, type RejectReason } from "./types";
import type { Line } from "./reader";

export type IngestStats = {
  linesRead: number;
  accepted: number;
  duplicates: number;
  rejected: Partial<Record<RejectReason, number>>;
};

export function emptyStats(): IngestStats {
  return { linesRead: 0, accepted: 0, duplicates: 0, rejected: {} };
}

export type IngestOptions = NormaliseOptions & { redact: boolean; batchSize: number };

/**
 * Normalises lines into batches. Duplicate hashes within the file are dropped here;
 * the caller drops hashes already stored for the project.
 */
export async function* ingestBatches(
  lines: AsyncIterable<Line>,
  options: IngestOptions,
  stats: IngestStats,
): AsyncGenerator<NormalisedRecord[]> {
  const seen = new Set<string>();
  let batch: NormalisedRecord[] = [];
  for await (const line of lines) {
    stats.linesRead++;
    let record: NormalisedRecord;
    try {
      record = normaliseLine(line.text, options);
    } catch (err) {
      if (!(err instanceof IngestRejection)) throw err;
      stats.rejected[err.reason] = (stats.rejected[err.reason] ?? 0) + 1;
      continue;
    }
    if (seen.has(record.hash)) {
      stats.duplicates++;
      continue;
    }
    seen.add(record.hash);
    if (options.redact) {
      record = {
        ...record,
        request: redactRequest(record.request),
        incumbentOutput: redactOutput(record.incumbentOutput),
      };
    }
    batch.push(record);
    if (batch.length >= options.batchSize) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length > 0) yield batch;
}
