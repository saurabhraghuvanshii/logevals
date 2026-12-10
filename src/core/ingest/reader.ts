import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

export type Line = { lineNo: number; text: string };

/** Streams non-blank lines of a file without loading it into memory. */
export async function* readJsonlLines(path: string): AsyncGenerator<Line> {
  const input = createReadStream(path, { encoding: "utf8" });
  const rl = createInterface({ input, crlfDelay: Infinity });
  let lineNo = 0;
  try {
    for await (const text of rl) {
      lineNo++;
      if (text.trim().length > 0) yield { lineNo, text };
    }
  } finally {
    rl.close();
    input.destroy();
  }
}
