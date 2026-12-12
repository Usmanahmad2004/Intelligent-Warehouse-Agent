// routes/admin.ts
// admin api behind the settings tab, mount with app.use("/api/admin", adminrouter)
// storage via configdb (sqlite or sql server), credentials encrypted via cryptovault
import { Router, Request, Response, NextFunction } from "express";
import sql from "mssql";
import jwt from "jsonwebtoken";
import jwksClient from "jwks-rsa";
import { store } from "../services/configdb";
import { encrypt } from "../services/cryptovault";
import { refreshconfig, resolvecred } from "../services/configservice";

const admins = (process.env.ADMIN_UPNS ?? "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);

// ---------------- auth: validate the teams sso token, then check the allowlist ----------------
// jwt validation needs no azure access, the signing keys are a public endpoint

const jwks = jwksClient({ jwksUri: `https://login.microsoftonline.com/${process.env.AAD_TENANT_ID}/discovery/v2.0/keys` });

function getkey(
  header: jwt.JwtHeader,
  callback: jwt.SigningKeyCallback
) {
  jwks.getSigningKey(header.kid!, (err, key) => {
    callback(err, key?.getPublicKey());
  });
}
function requireadmin(req: Request & { actor?: string }, res: Response, next: NextFunction) {
  // local dev only, lets you build the ui before sso is configured. NEVER set in prod
  if (process.env.ADMIN_DEV_BYPASS === "1") { req.actor = "dev-bypass"; return next(); }

  const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  if (!token) return res.status(401).json({ error: "missing token" });
  // teams sso tokens carry aud = client id OR aud = api://{domain}/{client id}, accept both
 
const audiences = [
  process.env.AAD_CLIENT_ID,
  process.env.ADMIN_CLIENT_ID,
].filter((x): x is string => !!x);

if (!audiences.length) return res.status(500).json({ error: "AAD_CLIENT_ID not configured" });

jwt.verify(
  token,
  getkey,
  {
    audience: audiences as [string, ...string[]],
    issuer: `https://login.microsoftonline.com/${process.env.AAD_TENANT_ID}/v2.0`,
  },
  (err: jwt.VerifyErrors | null, decoded: any) => {
    if (err) return res.status(401).json({ error: "invalid token" });
    const upn = (decoded.preferred_username ?? decoded.upn ?? "").toLowerCase();
    if (!admins.includes(upn)) return res.status(403).json({ error: "not an admin" });
    req.actor = upn;
    next();
  }
);
}

// ---------------- query validation ----------------
// superset of every param the runtime ever binds. sp_describe_first_result_set runs
// on the WAREHOUSE sql server, parses the batch, and returns the output columns
// WITHOUT executing it
const paramsuperset =
  "@minsback int, @minsto int, @from datetime, @to datetime, @top int, " +
  "@location nvarchar(100), @severity nvarchar(50), @machine nvarchar(200), " +
  "@message nvarchar(400), @current bit";

const knowncontracts: Record<string, string[]> = {
  base: ["id", "name", "location", "severity", "activetime", "message"],
  throughput: ["hourbucket", "location", "line", "metric", "qty"],
};

async function validatequery(pool: sql.ConnectionPool, label: string, text: string) {
  try {
    const r = await pool.request()
      .input("tsql", sql.NVarChar(sql.MAX), text)
      .input("params", sql.NVarChar(sql.MAX), paramsuperset)
      .execute("sp_describe_first_result_set");
    const cols = r.recordset.map((c: any) => String(c.name ?? "").toLowerCase());
    const expected = knowncontracts[label];
    const missing = expected ? expected.filter(c => !cols.includes(c)) : [];
    return { label, ok: missing.length === 0, cols, missing };
  } catch (e: any) {
    return { label, ok: false, cols: [], missing: [], error: e?.message ?? String(e) };
  }
}

// ---------------- scaffold for new sites ----------------

const scaffold = () => ({
  faultsconfig: {
    fieldMap: {
      id: ["faultCode", "fault_code", "code", "id"],
      name: ["fault", "faultName", "name"],
      location: ["area", "location", "operatingArea", "operating_area", "zone"],
      severity: ["severity", "sev", "priority"],
      activeTime: ["activeTime", "active_time", "timestamp", "startTime"],
      message: ["message", "msg", "description"],
    },
    locations: [], severityLabels: [], teamByLocation: {}, defaultTeam: "Maintenance",
  },
  tpconfig: { system: "", metrics: [], aliases: {}, locations: [] },
  queries: {
    faults: [{ label: "base", sql: "-- select id, name, location, severity, activetime, message ..." }],
    throughput: null,
  },
});

// ---------------- routes ----------------

export const adminrouter = Router();
adminrouter.use(requireadmin as any);

adminrouter.get("/sites", async (_req, res) => {
  res.json(await store.listsites());
});

adminrouter.get("/sites/:key", async (req, res) => {
  const r = await store.current(req.params.key);
  if (!r) return res.status(404).json({ error: "unknown site" });
  res.json({
    sitekey: r.sitekey, displayname: r.displayname, enabled: r.enabled,
    version: r.currentversion, changedby: r.changedby, changedat: r.changedat,
    faultsconfig: JSON.parse(r.faultsconfig),
    tpconfig: r.tpconfig ? JSON.parse(r.tpconfig) : null,
    queries: JSON.parse(r.queries),
  });
});

adminrouter.post("/sites", async (req: any, res) => {
  const { sitekey, displayname } = req.body;
  if (!/^[a-z0-9_]{2,50}$/.test(sitekey ?? "")) return res.status(400).json({ error: "sitekey must be lowercase letters, numbers, underscores" });
  try {
    await store.create(sitekey, displayname, req.actor, scaffold(), false); // disabled until configured
    await store.audit(sitekey, "created", req.actor, displayname);
    await refreshconfig(true);
    res.json({ sitekey, version: 1 });
  } catch (e: any) {
    res.status(400).json({ error: e?.message ?? String(e) });
  }
});

adminrouter.put("/sites/:key", async (req: any, res) => {
  try {
    const v = await store.save(req.params.key, req.actor, req.body);
    await refreshconfig(true);
    res.json({ version: v });
  } catch (e: any) {
    res.status(400).json({ error: e?.message ?? String(e) });
  }
});

// rollback = copy an old snapshot forward as a NEW version, history stays linear
adminrouter.post("/sites/:key/rollback", async (req: any, res) => {
  const old = await store.version(req.params.key, Number(req.body.version));
  if (!old) return res.status(404).json({ error: "version not found" });
  try {
    const v = await store.save(req.params.key, req.actor, {
      faultsconfig: JSON.parse(old.faultsconfig),
      tpconfig: old.tpconfig ? JSON.parse(old.tpconfig) : null,
      queries: JSON.parse(old.queries),
      comment: `rollback to v${req.body.version}`,
    });
    await store.audit(req.params.key, "rollback", req.actor, `to v${req.body.version}, now v${v}`);
    await refreshconfig(true);
    res.json({ version: v });
  } catch (e: any) {
    res.status(400).json({ error: e?.message ?? String(e) });
  }
});

// credential write, encrypted at rest, never echoed back
adminrouter.put("/sites/:key/credential", async (req: any, res) => {
  const { domain, connstring } = req.body; // domain: 'faults' | 'tp'
  if (domain !== "faults" && domain !== "tp") return res.status(400).json({ error: "domain must be faults or tp" });
  if (!connstring) return res.status(400).json({ error: "connstring required" });
  await store.setcred(req.params.key, domain, encrypt(connstring), req.actor);
  await store.audit(req.params.key, "credential_set", req.actor, domain);
  await refreshconfig(true);
  res.json({ ok: true });
});

// test connection + validate queries, accepts a candidate connstring so the
// tab can test BEFORE saving a credential
adminrouter.post("/sites/:key/test", async (req: any, res) => {
  const { domain = "faults", connstring } = req.body;
  let testpool: sql.ConnectionPool | null = null;
  const checks: any[] = [];
  try {
    const conn = connstring ?? await resolvecred(req.params.key, domain);
    testpool = await new sql.ConnectionPool(conn).connect();
    await testpool.request().query("select 1 as ok");
    checks.push({ label: "connection", ok: true });

    const r = await store.current(req.params.key);
    if (r) {
      const q = JSON.parse(r.queries);
      if (domain === "faults") {
        for (const item of q.faults ?? []) checks.push(await validatequery(testpool, item.label, item.sql));
      } else if (q.throughput) {
        checks.push(await validatequery(testpool, "throughput", q.throughput));
      }
    }
    await store.audit(req.params.key, "test_run", req.actor, `${domain}: ${checks.every(c => c.ok) ? "pass" : "fail"}`);
    res.json({ ok: checks.every(c => c.ok), checks });
  } catch (e: any) {
    res.json({ ok: false, checks: [...checks, { label: "connection", ok: false, error: e?.message ?? String(e) }] });
  } finally {
    testpool?.close().catch(() => {});
  }
});

adminrouter.get("/sites/:key/history", async (req, res) => {
  res.json(await store.history(req.params.key));
});