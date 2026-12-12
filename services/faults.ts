// services/faults.ts, fault querying, the in-memory log, and the ingest pipeline
import sql from "mssql";
import { app } from "../bot";
import { getpool } from "./configservice";
import { Fault, SiteConfig, retentionMinutes, pick, resolveSite } from "../faults.config";
import { getSubs, matchesLocation } from "./subscriptions";
import { buildFaultCard, cardMessage } from "../bot/cards";

// "current active" slot in site.faultquery, shared by rca and the live faults path
export const currentqueryindex = 4;

export const queryFaultsWindow = async (site: SiteConfig, minsback: number, locations: string[], current = 0, from?: Date | null, to?: Date | null, queryindex = 0): Promise<Fault[]> => {


  const now = Date.now();
  const minsfrom = from ? Math.max(1, Math.round((now - from.getTime()) / 60000)) : minsback;
  const minsto   = to ? Math.max(0, Math.round((now - to.getTime()) / 60000)) : 0;

  
  const single = locations.length === 1 && locations[0] !== "*" ? locations[0] : null;
  const p = await getpool(site);
  const t0 = Date.now();
  const result = await p.request()
    .input("minsback", sql.Int, minsfrom)
    .input("minsto", sql.Int, minsto)
    .input("current", sql.Bit, current)
    .input("location", sql.NVarChar, single)
    .query(site.faultquery[queryindex] ?? site.faultquery[0]);
  console.log(`[db] ${site.key} q${queryindex} ${result.recordset.length} rows ${Date.now() - t0}ms`);

  const all: Fault[] = result.recordset.map((r: any) => ({
    id: String(r.id ?? ""),
    name: String(r.name ?? ""),
    location: String(r.location ?? ""),
    severity: String(r.severity ?? ""),
    activeTime: r.activetime ? new Date(r.activetime).toISOString() : "",
    message: String(r.message ?? ""),
    durationMins: r.durationMins ?? r.durationmins,
    raw: r,
  }));
  if (locations.includes("*")) return all;
  return all.filter(f => locations.includes(f.location));
};

// in memory fault history, hot cache for live alerts, each entry tagged with its site
interface StoredFault { site: string; fault: Fault; at: number }
const faultLog: StoredFault[] = [];

// drop anything older than the retention window
const pruneLog = () => {
  const cutoff = Date.now() - retentionMinutes * 60000;
  while (faultLog.length && faultLog[0].at < cutoff) faultLog.shift();
};

// turn a sites raw payload into our canonical fault shape using its fieldMap
export const normalize = (site: SiteConfig, raw: Record<string, any>): Fault => ({
  id: pick(raw, site.fieldMap.id),
  name: pick(raw, site.fieldMap.name),
  location: pick(raw, site.fieldMap.location),
  severity: pick(raw, site.fieldMap.severity),
  activeTime: pick(raw, site.fieldMap.activeTime),
  message: pick(raw, site.fieldMap.message),
  raw,
});

// main entry point, pass the payload, site comes from the arg or the payload itself
export const ingestFault = async (raw: Record<string, any>, siteKey?: string) => {
  const site = resolveSite(raw, siteKey);
  if (!site) return; // unknown or missing site, nothing to do
  const f = normalize(site, raw);
  faultLog.push({ site: site.key, fault: f, at: Date.now() });
  pruneLog();

  // instant subscribers for this site + location get a card right away
  const subs = getSubs().filter(s => s.site === site.key && s.interval === 0 && matchesLocation(s, f.location));
  if (subs.length) {
    const msg = cardMessage(buildFaultCard(site, f));
    await Promise.allSettled(subs.map(s => app.send(s.conv, msg as any)));
  }
  return f;
};

export const ingestFaults = async (rawList: Record<string, any>[], siteKey?: string) => {
  for (const raw of rawList) await ingestFault(raw, siteKey);
};

// compat shims, site is optional now and can come from the payload
export const sendFaultAlert = (raw: Record<string, any>, siteKey?: string) => ingestFault(raw, siteKey);
export const sendFaultBatchAlert = (rawList: Record<string, any>[], siteKey?: string) => ingestFaults(rawList, siteKey);

// future ai assistant hooks into this, faults in a window for a site/location
export const getRecentFaults = (minutesBack: number, site?: string, location?: string): Fault[] => {
  const since = Date.now() - minutesBack * 60000;
  return faultLog
    .filter(e => e.at >= since
      && (!site || e.site === site)
      && (!location || location === "*" || e.fault.location === location))
    .map(e => e.fault);
};