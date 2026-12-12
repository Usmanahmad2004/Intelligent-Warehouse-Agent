// services/tp.ts, mirrors services/faults.ts
import sql from "mssql";
import { getpool, gettpsite } from "./configservice";
import type { SiteConfig } from "../faults.config";
import { throughputmetrics, type MetricKey, type ThroughputRow } from "../tp.config";



export const locationaliases: Record<string, string> = {
  palletizer: 'Palletizing',
  palletizers: 'Palletizing',
  palletizing: 'Palletizing',
  depal: 'Depalletizing',
  depalletizer: 'Depalletizing',
  depalletizing: 'Depalletizing',
  inbound: 'Inbound',
  highbay: 'Highbay',
  etl: 'ETL',
  sorter: 'Sorter',
  'p&h': 'P&H',
  ph: 'P&H',
  shipping: 'Shipping',
};

export const locationmetrics: Record<string, string[]> = {
  Inbound: ['cases', 'pallets'],
  Highbay: ['pallets'],
  Depalletizing: ['cases', 'pallets'],
  ETL: ['trays'],
  Sorter: ['trays'],
  Palletizing: ['cases', 'pallets'],
  'P&H': ['pallets'],
  Shipping: ['pallets'],
};

export const canonlocation = (s?: string | null) =>
  s ? (locationaliases[s.trim().toLowerCase()] ?? null) : null;

export const resolvemetric = (loc: string | null, requested: string | null) => {
  if (!loc) return requested;
  const valid = locationmetrics[loc] ?? [];
  if (!requested) return valid.length === 1 ? valid[0] : null;
  return valid.includes(requested) ? requested : null;
};


// one row per location + line, metrics folded in. hour buckets summed away.
export const queryThroughputWindow = async (
  site: SiteConfig,
  minsback: number,
  locations: string[] = [],
  metric?: MetricKey,
  from?: Date,
  to?: Date
): Promise<ThroughputRow[]> => {
  const tp = await gettpsite(site.key);
  if (!tp) return [];

  // throughput may live in a different db than faults, the tp credential picks
  // the pool and falls back to the faults credential when unset
  const pool = await getpool(tp.key, "tp");
  // window is computed server side, same as queryFaultsWindow. passing a js
  // Date as sql.DateTime serializes to UTC and matches nothing.
  // one location filters in sql, several bind null and filter below
  const single = locations.length === 1 ? locations[0] : null;
  const now = Date.now();
  const minsfrom = from ? Math.max(1, Math.round((now - from.getTime()) / 60000)) : minsback;
  const minsto   = to ? Math.max(0, Math.round((now - to.getTime()) / 60000)) : 0;
  const res = await pool.request()
    .input("minsback", sql.Int, minsfrom)
    .input("minsto", sql.Int, minsto)
    .input("location", sql.NVarChar(50), single)
    .input("from", sql.DateTime, from)
    .input("to", sql.DateTime, to)
    .query(tp.sql);

  const wanted = new Set(locations.map(l => l.toLowerCase()));

  const rows = new Map<string, ThroughputRow>();

  for (const r of res.recordset) {
    if (locations.length > 1 && !wanted.has(String(r.location).toLowerCase())) continue;
    const key = tp.aliases[r.metric] as MetricKey | undefined;
    if (!key || !tp.metrics.includes(key)) continue;
    if (metric && key !== metric) continue;

    const id = `${r.location}|${r.line}`;
    let row = rows.get(id);
    if (!row) {
      row = { location: r.location, line: r.line, metrics: [] };
      rows.set(id, row);
    }

    const found = row.metrics.find(m => m.key === key);
    if (found) found.value += r.qty;
    else row.metrics.push({ key, label: throughputmetrics[key].label, value: r.qty, unit: throughputmetrics[key].unit });
  }

  return [...rows.values()].sort((a, b) =>
    a.location.localeCompare(b.location) || a.line.localeCompare(b.line));
};