"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ErrorBar,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { pct } from "@/lib/format";

const axis = { fontSize: 11, fill: "var(--muted-foreground)" };
/** Task names shortened for the x axis; the tooltip shows the full name. */
const shortLabel = (label: string) => (label.length > 14 ? `${label.slice(0, 13)}…` : label);
const tooltipStyle = { background: "var(--popover)", borderColor: "var(--border)", fontSize: 12 };

export type CostDatum = { label: string; current: number | null; recommended: number | null };

/** Cost per 1,000 requests, current model vs the recommendation, per task. */
export function CostChart({ data }: { data: CostDatum[] }) {
  return (
    <figure aria-label="Cost per 1,000 requests before and after, per task">
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" tick={axis} interval={0} tickFormatter={shortLabel} />
          <YAxis tick={axis} tickFormatter={(v: number) => `$${v}`} width={48} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => `$${Number(v).toFixed(2)}`} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar
            dataKey="current"
            name="Current model"
            fill="var(--incumbent)"
            isAnimationActive={false}
          />
          <Bar
            dataKey="recommended"
            name="Recommended"
            fill="var(--recommended)"
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </figure>
  );
}

export type QualityDatum = {
  label: string;
  model: string;
  rate: number;
  /** Distance from the rate down and up to the interval ends. */
  error: [number, number];
  switched: boolean;
};

/** Non-inferiority rate of the recommended (or closest) candidate with its 95% interval. */
export function QualityChart({ data, bar }: { data: QualityDatum[]; bar: number }) {
  return (
    <figure aria-label="Quality per task with 95% intervals, against the bar">
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" tick={axis} interval={0} tickFormatter={shortLabel} />
          <YAxis tick={axis} domain={[0, 1]} tickFormatter={(v: number) => pct(v)} width={44} />
          <Tooltip
            contentStyle={tooltipStyle}
            formatter={(v, _n, item) => {
              const d = item.payload as QualityDatum;
              return [
                `${pct(Number(v), 1)} (${d.switched ? "recommended" : "closest"}: ${d.model})`,
                "Quality",
              ];
            }}
          />
          <ReferenceLine
            y={bar}
            stroke="var(--foreground)"
            strokeDasharray="4 4"
            label={{
              value: `Bar ${pct(bar)}`,
              position: "insideTopRight",
              fontSize: 11,
              fill: "var(--foreground)",
            }}
          />
          <Bar dataKey="rate" name="Quality" isAnimationActive={false} fill="var(--recommended)">
            <ErrorBar dataKey="error" width={6} stroke="var(--foreground)" />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </figure>
  );
}

export type LatencyDatum = {
  label: string;
  currentP50: number | null;
  currentP95: number | null;
  recommendedP50: number | null;
  recommendedP95: number | null;
};

export function LatencyChart({ data }: { data: LatencyDatum[] }) {
  return (
    <figure aria-label="Latency p50 and p95 per task, current vs recommended">
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" tick={axis} interval={0} tickFormatter={shortLabel} />
          <YAxis
            tick={axis}
            tickFormatter={(v: number) => `${(v / 1000).toFixed(1)}s`}
            width={44}
          />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => `${Math.round(Number(v))} ms`} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar
            dataKey="currentP50"
            name="Current p50"
            fill="var(--incumbent)"
            fillOpacity={0.55}
            isAnimationActive={false}
          />
          <Bar
            dataKey="currentP95"
            name="Current p95"
            fill="var(--incumbent)"
            isAnimationActive={false}
          />
          <Bar
            dataKey="recommendedP50"
            name="Recommended p50"
            fill="var(--recommended)"
            fillOpacity={0.55}
            isAnimationActive={false}
          />
          <Bar
            dataKey="recommendedP95"
            name="Recommended p95"
            fill="var(--recommended)"
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </figure>
  );
}
