// throughput.config.ts
// shared types, metric definitions, and the registry of every throughput site
// to add a warehouse drop a new file in configs/ and register it below
import { northfield } from "./configs/northfield/northfield_tp.config";
import { riverside } from "./configs/riverside/riverside_tp.config";

// canonical metric keys, single source of truth for card rendering
export const throughputmetrics = {
  cases:   { label: "Cases",   unit: "cases" },
  pallets: { label: "Pallets", unit: "pallets" },
  trays:   { label: "Trays",   unit: "trays" },
} as const;

export type MetricKey = keyof typeof throughputmetrics;

export interface ThroughputRawRow {
  hourbucket: Date;
  location: string;
  line: string;
  metric: string;   // raw, run through aliases
  qty: number;
}

export interface ThroughputSite {
  key: string;     // matches SiteConfig.key, what /tp and the registry use
  dbkey: string;   // env prefix for the throughput db, often === key  name: string;
  name: string;
  system: string;
  metrics: MetricKey[];
  locations: string[];      // new, the canonical labels this site's sql emits
  aliases: Record<string, MetricKey>;
  sql: string;
}


// register each site here, slug is what routes and cards use
export const throughputsites: Record<string, ThroughputSite> = {
  [northfield.key]: northfield,
  [riverside.key]: riverside,
};

// order here is the order sites show in the picker
export const throughputsitelist: ThroughputSite[] = [northfield, riverside];

export interface ThroughputRow {
  location: string;
  line: string;
  metrics: { key: MetricKey; label: string; value: number; unit: string }[];
}

export interface ThroughputResult {
  slug: string;
  name: string;
  system: string;
  window: { from: Date; to: Date; location?: string };
  rows: ThroughputRow[];      // per location, empty if window had no movement
  totals: { key: MetricKey; label: string; value: number; unit: string }[];
}