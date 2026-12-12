// services/configservice.ts
// db-backed replacement for the static registries in faults.config / tp.config
// rebuilds the exact same SiteConfig / ThroughputSite shapes so handlers,
// cards, and format code do not change. storage lives behind configdb.ts
import sql from "mssql";
import { store } from "./configdb";
import { decrypt } from "./cryptovault";
import type { SiteConfig } from "../faults.config";
import type { ThroughputSite, MetricKey } from "../tp.config";

const ttlms = 5 * 60 * 1000;

let faultsites: Record<string, SiteConfig> = {};
let tpsites: Record<string, ThroughputSite> = {};
let siteorder: string[] = [];
let credblobs: Record<string, { faults: string | null; tp: string | null }> = {};
let loadedat = 0;
let loading: Promise<void> | null = null;

export async function refreshconfig(force = false): Promise<void> {
  if (!force && Date.now() - loadedat < ttlms && siteorder.length) return;
  if (loading) return loading;
  loading = (async () => {
    const rows = await store.allcurrent();

    const nf: Record<string, SiteConfig> = {};
    const nt: Record<string, ThroughputSite> = {};
    const order: string[] = [];

    for (const r of rows) {
      const fc = JSON.parse(r.faultsconfig);
      const tc = r.tpconfig ? JSON.parse(r.tpconfig) : null;
      const q = JSON.parse(r.queries);

      nf[r.sitekey] = {
        key: r.sitekey,
        name: r.displayname,
        fieldMap: fc.fieldMap,
        locations: fc.locations,
        severityLabels: fc.severityLabels,
        embedurl: fc.embedurl ?? null,
        dashboards: fc.dashboards ?? null,
        teamByLocation: fc.teamByLocation,
        defaultTeam: fc.defaultTeam,
        faultquery: (q.faults ?? []).map((x: { sql: string }) => x.sql),
      };

      if (tc && q.throughput) {
        nt[r.sitekey] = {
          key: r.sitekey,
          dbkey: r.sitekey,
          name: r.displayname,
          system: tc.system,
          metrics: tc.metrics as MetricKey[],
          locations: tc.locations,
          aliases: tc.aliases,
          sql: q.throughput,
        };
      }

      // credential changed means the cached pool is stale, evict it
      const prev = credblobs[r.sitekey];
      if (prev && (prev.faults !== r.faultscred_enc || prev.tp !== r.tpcred_enc)) evictpools(r.sitekey);
      credblobs[r.sitekey] = { faults: r.faultscred_enc, tp: r.tpcred_enc };
      order.push(r.sitekey);
    }

    faultsites = nf;
    tpsites = nt;
    siteorder = order;
    loadedat = Date.now();
  })();
  try { await loading; } finally { loading = null; }
}

export async function getsite(key: string): Promise<SiteConfig | undefined> {
  await refreshconfig();
  return faultsites[key];
}

export async function sitelist(): Promise<SiteConfig[]> {
  await refreshconfig();
  return siteorder.map(k => faultsites[k]);
}

export async function gettpsite(key: string): Promise<ThroughputSite | undefined> {
  await refreshconfig();
  return tpsites[key];
}

export async function tpsitelist(): Promise<ThroughputSite[]> {
  await refreshconfig();
  return siteorder.filter(k => tpsites[k]).map(k => tpsites[k]);
}

// one awaited call at the top of a handler, everything below it stays sync,
// keeps the diff in handlers.ts to two lines
export async function snapshot() {
  await refreshconfig();
  const alllocations = [...new Set([
    ...Object.values(faultsites).flatMap(s => s.locations ?? []),
    ...Object.values(tpsites).flatMap(t => t.locations ?? []),
  ])];
  return { sites: faultsites, throughputsites: tpsites, alllocations };
}

// ---------------- per-site warehouse pools ----------------

const pools: Record<string, sql.ConnectionPool> = {};

// accepts the old { key } object shape so existing getpool(site) calls keep working
export async function getpool(site: string | { key: string }, domain: "faults" | "tp" = "faults"): Promise<sql.ConnectionPool> {
  const sitekey = typeof site === "string" ? site : site.key;
  await refreshconfig();
  const conn = await resolvecred(sitekey, domain);
  const cachekey = `${sitekey}:${domain}`;
  if (pools[cachekey]) return pools[cachekey];
  const pool = await new sql.ConnectionPool(conn).connect();
  pools[cachekey] = pool;
  return pool;
}

function evictpools(sitekey: string) {
  for (const k of Object.keys(pools)) {
    if (k.startsWith(sitekey + ":")) {
      pools[k].close().catch(() => {});
      delete pools[k];
    }
  }
}

// decrypt a connection string, tp falls back to the faults credential
export async function resolvecred(sitekey: string, domain: "faults" | "tp"): Promise<string> {
  await refreshconfig();
  const blobs = credblobs[sitekey] ?? await store.getcred(sitekey);
  const blob = domain === "tp" ? (blobs.tp ?? blobs.faults) : blobs.faults;
  if (!blob) throw new Error(`no credential configured for ${sitekey}/${domain}`);
  return decrypt(blob);
}