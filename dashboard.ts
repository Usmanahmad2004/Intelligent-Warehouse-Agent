import sql from "mssql";
import { getsite } from "./services/configservice";



export async function getdashboarddata(
  getpool: any,
  sitekey: string,
  days = 7,
  top = 15,
  filters: { from?: string; to?: string; location?: string; severity?: string; machine?: string; message?: string } = {}
) {
  const site = await getsite(sitekey);
  if (!site) throw new Error(`unknown site: ${sitekey}`);

  // explicit from/to wins, otherwise fall back to last `days` days
  // each bound is independent; a missing one falls back to the last-`days` window
  let from: Date, to: Date;
  if (filters.to) {
    to = new Date(filters.to + "T00:00:00");
    to.setDate(to.getDate() + 1); // inclusive of the whole end day
  } else {
    to = new Date();
  }
  if (filters.from) {
    from = new Date(filters.from + "T00:00:00");
  } else {
    from = new Date();
    from.setDate(from.getDate() - days);
  }
  const location = filters.location || null;
  const severity = filters.severity || null;
  const machine = filters.machine || null;
  const message = filters.message || null;

  const bind = (r: any) => r
    .input("from", sql.DateTime, from)
    .input("to", sql.DateTime, to)
    .input("location", sql.NVarChar, location)
    .input("severity", sql.NVarChar, severity)
    .input("machine", sql.NVarChar, machine)
    .input("message", sql.NVarChar, message)
    .input("top", sql.Int, top);

  const pool = await getpool(site);
  const [trend, topmachines, topmessages] = await Promise.all([
    bind(pool.request()).query(site.faultquery[1]),
    bind(pool.request()).query(site.faultquery[2]),
    bind(pool.request()).query(site.faultquery[3]),
  ]);
  return {
    site: site.key, from, to, location, severity, machine, message,
    trend: trend.recordset,
    topmachines: topmachines.recordset,
    topmessages: topmessages.recordset,
  };
}

export async function getsiteoptions(sitekey: string) {
  const site = await getsite(sitekey);
  if (!site) throw new Error(`unknown site: ${sitekey}`);
  const dashboards = (site.dashboards ?? []).filter((d: any) => d?.url);
  return {
    locations: site.locations ?? [],
    severityLabels: site.severityLabels ?? [],
    embedurl: site.embedurl ?? null,
    dashboards: dashboards.length ? dashboards : (site.embedurl ? [{ title: "Faults", url: site.embedurl }] : []),
  };
}

export function registerdashboardroutes(app: { get: Function }, getpool: any) {
  app.get("/api/dashboard", async (req: any, res: any) => {
    try {
      const site = String(req.query.site ?? "");
      const days = Number(req.query.days ?? 7);
      const top = Number(req.query.top ?? 15);
      const filters = {
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
        location: req.query.location ? String(req.query.location) : undefined,
        severity: req.query.severity ? String(req.query.severity) : undefined,
        machine: req.query.machine ? String(req.query.machine) : undefined,
        message: req.query.message ? String(req.query.message) : undefined,
      };
      res.json(await getdashboarddata(getpool, site, days, top, filters));
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.get("/api/faults/options", async (req: any, res: any) => {
    try {
      const site = String(req.query.site ?? "");
      res.json(await getsiteoptions(site));
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });
}