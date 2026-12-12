/** Cluster colours from the CSS chart palette; every chart also labels clusters in text. */
export const clusterColor = (index: number) => `var(--chart-${(index % 8) + 1})`;
