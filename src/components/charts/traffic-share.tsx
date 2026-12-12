"use client";

import {
  Bar,
  BarChart,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { pct } from "@/lib/format";
import { clusterColor } from "./colors";

export type ShareDatum = { label: string; share: number; index: number };

/** Horizontal bars: share of logged requests per task cluster. */
export function TrafficShareChart({ data }: { data: ShareDatum[] }) {
  const height = Math.max(120, data.length * 34 + 24);
  return (
    <figure aria-label="Traffic share per task" className="w-full">
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 48, top: 4, bottom: 4 }}>
          <XAxis type="number" hide domain={[0, "dataMax"]} />
          <YAxis
            type="category"
            dataKey="label"
            width={160}
            tick={{ fontSize: 12, fill: "var(--foreground)" }}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip
            formatter={(v) => [pct(Number(v), 1), "Share of requests"]}
            contentStyle={{ background: "var(--popover)", borderColor: "var(--border)" }}
          />
          <Bar dataKey="share" radius={4} isAnimationActive={false}>
            {data.map((d) => (
              <Cell key={d.label} fill={clusterColor(d.index)} />
            ))}
            <LabelList
              dataKey="share"
              position="right"
              formatter={(v: unknown) => pct(Number(v))}
              style={{ fontSize: 12, fill: "var(--foreground)" }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </figure>
  );
}
