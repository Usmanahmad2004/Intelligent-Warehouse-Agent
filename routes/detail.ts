// routes/detail.ts, fault detail json + csv export endpoints
import type { Express } from "express";
import { getsite } from "../services/configservice";
import { queryFaultsWindow } from "../services/faults";
import { queryThroughputWindow } from "../services/tp";
import { severityLabel, faultDuration, csvescape } from "../bot/format";

// shared: resolve site + re-query the window. withmoves also pulls throughput totals per location.
const detailrows = async (req: any, withmoves = false) => {
  const sitekey = String(req.query.site || "");
  const mins = parseInt(String(req.query.mins || "1440"), 10) || 1440;
  const locsparam = String(req.query.locs || "*");
  const locs = locsparam === "*" ? ["*"] : locsparam.split(",");
  const current = parseInt(String(req.query.current || "0"), 10) ? 1 : 0;
  const site = await getsite(sitekey);
  if (!site) return null;

  // explicit window from the dialog url, services convert to int offsets internally
  const from = req.query.from ? new Date(String(req.query.from)) : null;
  const to = req.query.to ? new Date(String(req.query.to)) : null;
  const validfrom = from && !isNaN(from.getTime()) ? from : null;
  const validto = validfrom && to && !isNaN(to.getTime()) ? to : null;

  const tplocs = locsparam === "*" ? [] : locs; // throughput uses [] as the wildcard
  const [faults, tp] = await Promise.all([
    queryFaultsWindow(site, mins, locs, current, validfrom, validto),
    withmoves ? queryThroughputWindow(site, mins, tplocs, undefined, validfrom ?? undefined, validto ?? undefined) : Promise.resolve([]),
  ]);

  const moves: Record<string, number> = {};
  for (const r of tp) {
    for (const m of r.metrics) moves[r.location] = (moves[r.location] ?? 0) + m.value;
  }

  return { site, faults, mins, moves };
};

export const registerdetailroutes = (api: Express) => {
  api.get("/faults/export", async (req, res) => {
    const data = await detailrows(req);
    if (!data) { res.status(404).send("unknown site"); return; }
    const { site, faults } = data;
    const header = ["severity", "code", "location", "message", "duration (mins)"].map(csvescape).join(",");
    const lines = faults.map(f => [
      severityLabel(site, f.severity),
      f.id,
      f.location,
      f.message,
      faultDuration(f),
    ].map(csvescape).join(","));
    const csv = [header, ...lines].join("\r\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="faults-${site.key}.csv"`);
    res.send(csv);
  });

  api.get("/api/faults/detail", async (req, res) => {
    const data = await detailrows(req, true);
    if (!data) { res.status(404).json({ error: "unknown site" }); return; }
    const { site, faults, mins, moves } = data;
    res.json({
      site: site.name,
      mins,
      moves,
      faults: faults.map(f => ({
        severity: severityLabel(site, f.severity),
        code: f.id,
        location: f.location,
        message: f.message,
        activeFor: faultDuration(f),
        durationMins: f.durationMins ?? null,
      })),
    });
  });
};