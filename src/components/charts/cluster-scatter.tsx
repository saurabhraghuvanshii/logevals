"use client";

import { ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { clusterColor } from "./colors";

export type ScatterCluster = {
  id: string;
  label: string;
  index: number;
  points: { x: number; y: number }[];
};

/** Each request's 2D projection, coloured and named by cluster. */
export function ClusterScatter({ clusters }: { clusters: ScatterCluster[] }) {
  return (
    <figure aria-label="Requests in 2D, by task cluster" className="w-full">
      <ResponsiveContainer width="100%" height={320}>
        <ScatterChart margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
          <XAxis type="number" dataKey="x" hide domain={["auto", "auto"]} />
          <YAxis type="number" dataKey="y" hide domain={["auto", "auto"]} />
          <ZAxis range={[14, 14]} />
          <Tooltip
            cursor={false}
            content={({ payload }) => {
              const name = payload?.[0]?.payload as { cluster?: string } | undefined;
              return name?.cluster ? (
                <div className="rounded-md border bg-popover px-2 py-1 text-xs">{name.cluster}</div>
              ) : null;
            }}
          />
          {clusters.map((c) => (
            <Scatter
              key={c.id}
              name={c.label}
              data={c.points.map((p) => ({ ...p, cluster: c.label }))}
              fill={clusterColor(c.index)}
              fillOpacity={0.7}
              isAnimationActive={false}
            />
          ))}
        </ScatterChart>
      </ResponsiveContainer>
      <figcaption>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {clusters.map((c) => (
            <li key={c.id} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="inline-block size-2.5 rounded-full"
                style={{ background: clusterColor(c.index) }}
              />
              {c.index + 1}. {c.label}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
