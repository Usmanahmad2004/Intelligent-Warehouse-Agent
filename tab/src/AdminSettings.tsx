// src/AdminSettings.tsx
// settings page for the dashboard tab, talks to /api/admin
// brand constants below should match the ones in FaultDashboard.tsx
import { useEffect, useState } from "react";
import {
  Button, Input, Textarea, Switch, Checkbox, Field, TabList, Tab,
  Spinner, Badge, Dialog, DialogSurface, DialogTitle, DialogBody,
  DialogContent, DialogActions, Divider, Text,
} from "@fluentui/react-components";
import Editor from "@monaco-editor/react";
import { app as teamsapp, authentication } from "@microsoft/teams-js";
import logo from "./assets/logo-white.svg";

const brand = { teal: "#1E3A5F", yellow: "#F5A524", bg: "#f5f6f7", card: "#ffffff", line: "#e1e5e8", subtle: "#5b6b73" };

const banner: React.CSSProperties = { background: brand.teal, borderBottom: `3px solid ${brand.yellow}`, padding: "14px 20px", display: "flex", justifyContent: "space-between", alignItems: "center" };
const cardstyle: React.CSSProperties = { background: brand.card, border: `1px solid ${brand.line}`, borderRadius: 8, padding: 16, marginBottom: 14 };
const sectiontitle: React.CSSProperties = { fontSize: 13, fontWeight: 600, color: brand.subtle, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 10 };

// ---------------- api ----------------

let cachedtoken: string | null = null;
async function authheader(): Promise<Record<string, string>> {
  try {
    if (!cachedtoken) {
      await teamsapp.initialize();
      cachedtoken = await authentication.getAuthToken();
    }
    return { Authorization: `Bearer ${cachedtoken}` };
  } catch {
    return {}; // outside teams (local dev), the api will 401
  }
}

async function api(path: string, init?: RequestInit) {
  const headers = { "Content-Type": "application/json", ...(await authheader()), ...(init?.headers ?? {}) };
  const res = await fetch(`/api/admin${path}`, { ...init, headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `${res.status} ${res.statusText}`);
  return body;
}

// ---------------- types ----------------

interface SiteRow { sitekey: string; displayname: string; enabled: boolean; currentversion: number; updatedat: string; updatedby: string; hasfaultscred: number; hastpcred: number }
interface FaultQuery { label: string; sql: string }
interface Detail {
  sitekey: string; displayname: string; enabled: boolean; version: number; changedby?: string; changedat?: string;
faultsconfig: { fieldMap: Record<string, string[]>; locations: string[]; severityLabels: string[]; teamByLocation: Record<string, string>; defaultTeam: string; embedurl?: string | null; dashboards?: { title: string; url: string }[] | null };
  tpconfig: { system: string; metrics: string[]; aliases: Record<string, string>; locations: string[] } | null;
  queries: { faults: FaultQuery[]; throughput: string | null };
}
interface Check { label: string; ok: boolean; cols?: string[]; missing?: string[]; error?: string }
interface HistoryRow { action: string; detail: string | null; comment: string | null; actor: string; at: string }

const metricoptions = ["cases", "pallets", "trays"];

// old configs only had embedurl; treat it as one dashboard called Faults
const dashlist = (f: Detail["faultsconfig"]) =>
  f.dashboards ?? (f.embedurl ? [{ title: "Faults", url: f.embedurl }] : []);

// ---------------- component ----------------

export default function AdminSettings() {
  const [list, setlist] = useState<SiteRow[] | null>(null);
  const [selected, setselected] = useState<string | null>(null);
  const [detail, setdetail] = useState<Detail | null>(null);
  const [tab, settab] = useState<string>("general");
  const [qidx, setqidx] = useState(0);
  const [dirty, setdirty] = useState(false);
  const [comment, setcomment] = useState("");
  const [busy, setbusy] = useState(false);
  const [msg, setmsg] = useState<{ ok: boolean; text: string } | null>(null);

  // raw text mirrors of list/json fields so typing doesn't fight the parser
  const [faultlocsraw, setfaultlocsraw] = useState("");
  const [tplocsraw, settplocsraw] = useState("");
  const [sevraw, setsevraw] = useState("");
  const [fieldmapjson, setfieldmapjson] = useState("");
  const [aliasesjson, setaliasesjson] = useState("");

  const [creds, setcreds] = useState<Record<string, string>>({ faults: "", tp: "" });
  const [tests, settests] = useState<Record<string, { ok: boolean; checks: Check[] } | null>>({ faults: null, tp: null });
  const [history, sethistory] = useState<HistoryRow[] | null>(null);

  const [adding, setadding] = useState(false);
  const [newkey, setnewkey] = useState("");
  const [newname, setnewname] = useState("");

  const flash = (ok: boolean, text: string) => { setmsg({ ok, text }); setTimeout(() => setmsg(null), 6000); };

  const loadlist = async () => {
    try { setlist(await api("/sites")); }
    catch (e: any) { setlist([]); flash(false, e.message); }
  };
  useEffect(() => { loadlist(); }, []);

  const loadsite = async (key: string) => {
    setselected(key); setdetail(null); sethistory(null);
    settests({ faults: null, tp: null }); setcreds({ faults: "", tp: "" });
    setdirty(false); setcomment(""); setqidx(0); settab("general");
    try {
      const d: Detail = await api(`/sites/${key}`);
      setdetail(d);
      setfaultlocsraw(d.faultsconfig.locations.join("\n"));
      settplocsraw((d.tpconfig?.locations ?? []).join("\n"));
      setsevraw((d.faultsconfig.severityLabels ?? []).join("\n"));
      setfieldmapjson(JSON.stringify(d.faultsconfig.fieldMap, null, 2));
      setaliasesjson(JSON.stringify(d.tpconfig?.aliases ?? {}, null, 2));
    } catch (e: any) { flash(false, e.message); }
  };

  const edit = (fn: (d: Detail) => void) => {
    setdetail(d => { if (!d) return d; const c = structuredClone(d); fn(c); return c; });
    setdirty(true);
  };
  const marktext = (setter: (v: string) => void) => (v: string) => { setter(v); setdirty(true); };

  const splitlines = (raw: string) => raw.split("\n").map(s => s.trim()).filter(Boolean);

  const save = async () => {
    if (!detail) return;
    let fieldmap: any, aliases: any;
    try { fieldmap = JSON.parse(fieldmapjson); } catch { flash(false, "Field map isn't valid JSON. Fix it under Locations > Advanced."); return; }
    try { aliases = JSON.parse(aliasesjson); } catch { flash(false, "Aliases isn't valid JSON. Fix it under Locations > Advanced."); return; }
    const body = {
      faultsconfig: { ...detail.faultsconfig, fieldMap: fieldmap, locations: splitlines(faultlocsraw), severityLabels: splitlines(sevraw) },
      tpconfig: detail.tpconfig ? { ...detail.tpconfig, aliases, locations: splitlines(tplocsraw) } : null,
      queries: detail.queries,
      enabled: detail.enabled,
      comment: comment || null,
    };
    setbusy(true);
    try {
      const r = await api(`/sites/${detail.sitekey}`, { method: "PUT", body: JSON.stringify(body) });
      flash(true, `Saved as version ${r.version}.`);
      setdirty(false); setcomment("");
      await loadlist(); await loadsite(detail.sitekey);
    } catch (e: any) { flash(false, e.message); }
    finally { setbusy(false); }
  };

  const createsite = async () => {
    setbusy(true);
    try {
      await api("/sites", { method: "POST", body: JSON.stringify({ sitekey: newkey, displayname: newname }) });
      setadding(false); setnewkey(""); setnewname("");
      await loadlist(); await loadsite(newkey);
      flash(true, "Site created. It stays disabled until you turn it on and save.");
    } catch (e: any) { flash(false, e.message); }
    finally { setbusy(false); }
  };

  const runtest = async (domain: "faults" | "tp") => {
    if (!detail) return;
    settests(t => ({ ...t, [domain]: null })); setbusy(true);
    try {
      const r = await api(`/sites/${detail.sitekey}/test`, {
        method: "POST",
        body: JSON.stringify({ domain, connstring: creds[domain] || undefined }),
      });
      settests(t => ({ ...t, [domain]: r }));
    } catch (e: any) { flash(false, e.message); }
    finally { setbusy(false); }
  };

  const savecred = async (domain: "faults" | "tp") => {
    if (!detail || !creds[domain]) { flash(false, "Paste a connection string first."); return; }
    setbusy(true);
    try {
      await api(`/sites/${detail.sitekey}/credential`, { method: "PUT", body: JSON.stringify({ domain, connstring: creds[domain] }) });
      setcreds(c => ({ ...c, [domain]: "" }));
      flash(true, `${domain === "tp" ? "Throughput" : "Faults"} credential saved to the vault.`);
      await loadlist();
    } catch (e: any) { flash(false, e.message); }
    finally { setbusy(false); }
  };

  const loadhistory = async () => {
    if (!detail) return;
    try { sethistory(await api(`/sites/${detail.sitekey}/history`)); }
    catch (e: any) { flash(false, e.message); }
  };

  const rollback = async (version: string) => {
    if (!detail) return;
    if (!window.confirm(`Restore version ${version}? This creates a new version with that content.`)) return;
    setbusy(true);
    try {
      const r = await api(`/sites/${detail.sitekey}/rollback`, { method: "POST", body: JSON.stringify({ version: Number(version) }) });
      flash(true, `Restored version ${version} as version ${r.version}.`);
      await loadlist(); await loadsite(detail.sitekey); settab("history");
      await loadhistory();
    } catch (e: any) { flash(false, e.message); }
    finally { setbusy(false); }
  };

  const fc = detail?.faultsconfig;
  const tc = detail?.tpconfig;
  const q = detail?.queries;
  const dashes = fc ? dashlist(fc) : [];
  const configtab = tab === "general" || tab === "locations" || tab === "queries";

  return (
    <div style={{ background: brand.bg, minHeight: "100vh", fontFamily: "Segoe UI, sans-serif" }}>
      <div style={banner}>
        <div>
          <div style={{ fontSize: 20, fontWeight: 700, color: "#fff" }}>Site Settings</div>
          <div style={{ fontSize: 12, color: "#D6E0EC" }}>Add sites, edit queries, manage credentials. Every save is versioned.</div>
        </div>
        <img src={logo} alt="Warehouse Agent" style={{ height: 48 }} />
      </div>

      {msg && (
        <div style={{ padding: "8px 20px", background: msg.ok ? "#e6f4ea" : "#fdecea", color: msg.ok ? "#1e6b3a" : "#a4262c", fontSize: 13 }}>
          {msg.text}
        </div>
      )}

      <div style={{ display: "flex", gap: 16, padding: 20, alignItems: "flex-start" }}>
        {/* site list */}
        <div style={{ ...cardstyle, width: 260, flexShrink: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <span style={sectiontitle}>Sites</span>
            <Button size="small" appearance="primary" onClick={() => setadding(true)}>Add site</Button>
          </div>
          {!list && <Spinner size="tiny" />}
          {list?.length === 0 && <Text size={200}>No sites yet. Add your first site.</Text>}
          {list?.map(s => (
            <div key={s.sitekey} onClick={() => loadsite(s.sitekey)}
              style={{ padding: "8px 10px", borderRadius: 6, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center",
                background: selected === s.sitekey ? "#eaf1f8" : "transparent" }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{s.displayname}</div>
                <div style={{ fontSize: 11, color: brand.subtle }}>v{s.currentversion} by {s.updatedby}</div>
              </div>
              <Badge appearance="tint" color={s.enabled ? "success" : "subtle"}>{s.enabled ? "on" : "off"}</Badge>
            </div>
          ))}
        </div>

        {/* editor pane */}
        <div style={{ flexGrow: 1, minWidth: 0 }}>
          {!selected && <div style={cardstyle}><Text>Select a site to edit, or add a new one.</Text></div>}
          {selected && !detail && <div style={cardstyle}><Spinner label="Loading site" /></div>}
          {detail && fc && q && (
            <>
              <div style={{ ...cardstyle, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                  <span style={{ fontSize: 17, fontWeight: 700 }}>{detail.displayname}</span>
                  <Badge appearance="outline">v{detail.version}</Badge>
                  <Switch checked={detail.enabled} label={detail.enabled ? "Enabled" : "Disabled"}
                    onChange={(_, d) => edit(x => { x.enabled = d.checked; })} />
                </div>
                <TabList selectedValue={tab} onTabSelect={(_, d) => { settab(String(d.value)); if (d.value === "history") loadhistory(); }}>
                  <Tab value="general">General</Tab>
                  <Tab value="locations">Locations</Tab>
                  <Tab value="queries">Queries</Tab>
                  <Tab value="credentials">Credentials</Tab>
                  <Tab value="history">History</Tab>
                </TabList>
              </div>

              {tab === "general" && (
                <div style={cardstyle}>
                  <div style={sectiontitle}>General</div>
                  <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
                    <Field label="Display name"><Input value={detail.displayname} onChange={(_, d) => edit(x => { x.displayname = d.value; })} /></Field>
                    <Field label="Site key"><Input value={detail.sitekey} disabled /></Field>
                  </div>
                  <Divider style={{ margin: "16px 0" }} />
                  <div style={sectiontitle}>Power BI dashboards</div>
                  <Text size={200} style={{ color: brand.subtle, display: "block", marginBottom: 8 }}>
                    Each row shows as a tab on the fault dashboard. Get the link from Power BI service: File &gt; Embed report &gt; Website or portal.
                  </Text>
                  {dashes.map((dsh, i) => (
                    <div key={i} style={{ display: "flex", gap: 8, alignItems: "flex-end", marginBottom: 8 }}>
                      <Field label="Title">
                        <Input value={dsh.title} placeholder="Faults" style={{ width: 160 }}
                          onChange={(_, d) => edit(x => { const l = dashlist(x.faultsconfig); l[i] = { ...l[i], title: d.value }; x.faultsconfig.dashboards = l; })} />
                      </Field>
                      <Field label="Embed URL" style={{ flexGrow: 1 }}>
                        <Input value={dsh.url} placeholder="https://app.powerbi.com/reportEmbed?reportId=..."
                          onChange={(_, d) => edit(x => { const l = dashlist(x.faultsconfig); l[i] = { ...l[i], url: d.value }; x.faultsconfig.dashboards = l; })} />
                      </Field>
                      <Button appearance="subtle" onClick={() => edit(x => { const l = dashlist(x.faultsconfig); l.splice(i, 1); x.faultsconfig.dashboards = l; })}>Remove</Button>
                    </div>
                  ))}
                  <Button size="small" onClick={() => edit(x => { x.faultsconfig.dashboards = [...dashlist(x.faultsconfig), { title: "", url: "" }]; })}>Add dashboard</Button>
                  <Divider style={{ margin: "16px 0" }} />
                  <div style={sectiontitle}>Throughput</div>
                  <Switch checked={!!tc} label="This site reports throughput"
                    onChange={(_, d) => edit(x => {
                      if (d.checked) { x.tpconfig = x.tpconfig ?? { system: "", metrics: [], aliases: {}, locations: [] }; x.queries.throughput = x.queries.throughput ?? "-- select hourbucket, location, line, metric, qty ..."; }
                      else { x.tpconfig = null; x.queries.throughput = null; }
                    })} />
                  {tc && (
                    <div style={{ display: "flex", gap: 24, marginTop: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
                      <Field label="System"><Input value={tc.system} placeholder="e.g. Retail Warehouse" onChange={(_, d) => edit(x => { x.tpconfig!.system = d.value; })} /></Field>
                      <Field label="Metrics">
                        <div style={{ display: "flex", gap: 8 }}>
                          {metricoptions.map(m => (
                            <Checkbox key={m} label={m} checked={tc.metrics.includes(m)}
                              onChange={(_, d) => edit(x => {
                                x.tpconfig!.metrics = d.checked ? [...x.tpconfig!.metrics, m] : x.tpconfig!.metrics.filter(v => v !== m);
                              })} />
                          ))}
                        </div>
                      </Field>
                    </div>
                  )}
                </div>
              )}

              {tab === "locations" && (
                <div style={cardstyle}>
                  <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
                    <Field label="Fault locations (one per line, must match what the fault query emits)">
                      <Textarea value={faultlocsraw} rows={10} style={{ minWidth: 260 }} onChange={(_, d) => marktext(setfaultlocsraw)(d.value)} />
                    </Field>
                    {tc && (
                      <Field label="Throughput locations (one per line)">
                        <Textarea value={tplocsraw} rows={10} style={{ minWidth: 260 }} onChange={(_, d) => marktext(settplocsraw)(d.value)} />
                      </Field>
                    )}
                    <Field label="Severity labels (one per line)">
                      <Textarea value={sevraw} rows={10} style={{ minWidth: 180 }} onChange={(_, d) => marktext(setsevraw)(d.value)} />
                    </Field>
                  </div>
                  <Divider style={{ margin: "16px 0" }} />
                  
                 
                  <Button size="small" onClick={() => edit(x => { x.faultsconfig.teamByLocation = { ...x.faultsconfig.teamByLocation, "": "" }; })}>Add routing rule</Button>
                  <Divider style={{ margin: "16px 0" }} />
                  <div style={sectiontitle}>Advanced (JSON)</div>
                  <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
                    <Field label="Field map (payload field candidates per canonical field)">
                      <Textarea value={fieldmapjson} rows={10} style={{ minWidth: 320, fontFamily: "monospace" }} onChange={(_, d) => marktext(setfieldmapjson)(d.value)} />
                    </Field>
                    {tc && (
                      <Field label="Metric aliases (raw sql column to canonical metric)">
                        <Textarea value={aliasesjson} rows={10} style={{ minWidth: 260, fontFamily: "monospace" }} onChange={(_, d) => marktext(setaliasesjson)(d.value)} />
                      </Field>
                    )}
                  </div>
                </div>
              )}

              {tab === "queries" && (
                <div style={cardstyle}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                    {q.faults.map((fq, i) => (
                      <Button key={i} size="small" appearance={qidx === i ? "primary" : "secondary"} onClick={() => setqidx(i)}>{fq.label || `query ${i}`}</Button>
                    ))}
                    {q.throughput !== null && (
                      <Button size="small" appearance={qidx === -1 ? "primary" : "secondary"} onClick={() => setqidx(-1)}>throughput</Button>
                    )}
                    <Button size="small" appearance="subtle" onClick={() => { edit(x => { x.queries.faults.push({ label: `query ${x.queries.faults.length}`, sql: "-- new query" }); }); setqidx(q.faults.length); }}>+ Add fault query</Button>
                  </div>
                  {qidx >= 0 && q.faults[qidx] && (
                    <>
                      <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginBottom: 8 }}>
                        <Field label="Label"><Input value={q.faults[qidx].label} onChange={(_, d) => edit(x => { x.queries.faults[qidx].label = d.value; })} /></Field>
                        <Button appearance="subtle" onClick={() => { edit(x => { x.queries.faults.splice(qidx, 1); }); setqidx(0); }}>Delete query</Button>
                        <Text size={200} style={{ color: brand.subtle }}>Params available: @minsback @minsto @from @to @top @location @severity @machine @message @current</Text>
                      </div>
                      <Editor height="380px" defaultLanguage="sql" path={`${detail.sitekey}-faults-${qidx}`} value={q.faults[qidx].sql}
                        onChange={v => edit(x => { x.queries.faults[qidx].sql = v ?? ""; })}
                        options={{ minimap: { enabled: false }, fontSize: 13, wordWrap: "on", scrollBeyondLastLine: false }} />
                    </>
                  )}
                  {qidx === -1 && q.throughput !== null && (
                    <>
                      <Text size={200} style={{ color: brand.subtle }}>Must emit: hourbucket, location, line, metric, qty. Use Test connection to check without running it.</Text>
                      <Editor height="380px" defaultLanguage="sql" path={`${detail.sitekey}-tp`} value={q.throughput}
                        onChange={v => edit(x => { x.queries.throughput = v ?? ""; })}
                        options={{ minimap: { enabled: false }, fontSize: 13, wordWrap: "on", scrollBeyondLastLine: false }} />
                    </>
                  )}
                </div>
              )}

              {tab === "credentials" && (["faults", "tp"] as const).map(domain => (
                (domain === "faults" || tc) && (
                  <div key={domain} style={cardstyle}>
                    <div style={sectiontitle}>{domain === "faults" ? "Faults database" : "Throughput database"}</div>
                    <Text size={200} style={{ color: brand.subtle, display: "block", marginBottom: 8 }}>
                      Credentials are stored in Key Vault and never shown again. Leave blank and press Test connection to test the saved one.
                      {domain === "tp" ? " Leave unset to reuse the faults credential." : ""}
                    </Text>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <Input type="password" value={creds[domain]} placeholder="Server=...;Database=...;User Id=...;Password=...;" style={{ flexGrow: 1 }}
                        onChange={(_, d) => setcreds(c => ({ ...c, [domain]: d.value }))} />
                      <Button onClick={() => runtest(domain)} disabled={busy}>Test connection</Button>
                      <Button appearance="primary" onClick={() => savecred(domain)} disabled={busy || !creds[domain]}>Save credential</Button>
                    </div>
                    {tests[domain] && (
                      <div style={{ marginTop: 10 }}>
                        {tests[domain]!.checks.map((c, i) => (
                          <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", padding: "4px 0", fontSize: 13 }}>
                            <Badge appearance="filled" color={c.ok ? "success" : "danger"}>{c.ok ? "pass" : "fail"}</Badge>
                            <span style={{ fontWeight: 600 }}>{c.label}</span>
                            {c.missing?.length ? <span style={{ color: "#a4262c" }}>missing columns: {c.missing.join(", ")}</span> : null}
                            {c.error ? <span style={{ color: "#a4262c" }}>{c.error}</span> : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              ))}

              {tab === "history" && (
                <div style={cardstyle}>
                  <div style={sectiontitle}>Changelog</div>
                  {!history && <Spinner size="tiny" />}
                  {history?.map((h, i) => (
                    <div key={i} style={{ display: "flex", gap: 10, alignItems: "center", padding: "6px 0", borderBottom: `1px solid ${brand.line}`, fontSize: 13 }}>
                      <span style={{ color: brand.subtle, width: 150 }}>{new Date(h.at).toLocaleString()}</span>
                      <Badge appearance="tint">{h.action}</Badge>
                      <span style={{ flexGrow: 1 }}>
                        {h.action === "config_saved" ? `v${h.detail}` : h.detail}
                        {h.comment ? ` , ${h.comment}` : ""}
                        {` , by ${h.actor}`}
                      </span>
                      {h.action === "config_saved" && Number(h.detail) !== detail.version && (
                        <Button size="small" onClick={() => rollback(h.detail!)}>Restore this version</Button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {configtab && (
                <div style={{ ...cardstyle, display: "flex", gap: 10, alignItems: "center", position: "sticky", bottom: 12 }}>
                  <Input value={comment} placeholder="What changed? (shows in the changelog)" style={{ flexGrow: 1 }} onChange={(_, d) => setcomment(d.value)} />
                  <Button appearance="primary" disabled={!dirty || busy} onClick={save}>{busy ? "Saving..." : "Save changes"}</Button>
                  {dirty && <Text size={200} style={{ color: brand.subtle }}>Unsaved changes</Text>}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <Dialog open={adding} onOpenChange={(_, d) => setadding(d.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Add site</DialogTitle>
            <DialogContent>
              <Field label="Site key (lowercase, no spaces, permanent)" hint="e.g. gateway">
                <Input value={newkey} onChange={(_, d) => setnewkey(d.value.toLowerCase())} />
              </Field>
              <Field label="Display name" style={{ marginTop: 8 }}>
                <Input value={newname} onChange={(_, d) => setnewname(d.value)} />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setadding(false)}>Cancel</Button>
              <Button appearance="primary" disabled={!/^[a-z0-9_]{2,50}$/.test(newkey) || !newname || busy} onClick={createsite}>Create site</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}