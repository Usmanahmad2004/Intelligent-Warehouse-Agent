// FaultDetail.tsx
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  FluentProvider,
  teamsLightTheme,
  Spinner,
  Text,
  Button,
  Dropdown,
  Option,
} from "@fluentui/react-components";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer, Legend,
} from "recharts";
import { app as teamsApp } from "@microsoft/teams-js";
import html2canvas from "html2canvas";
import jsPDF from "jspdf";

type Row = { location: string; message: string; durationMins: number | null };
type Detail = { site: string; mins: number; faults: Row[]; moves?: Record<string, number> };
type Sortby = "count" | "duration";
type Msg = { message: string; count: number; duration: number };
const trunc = (s:string, n = 24) => (s.length > n ? s.slice(0, n-1) + "...": s);

// brand palette
const brand = {
  darkteal: "#1E3A5F",
  teal: "#2F6FB0",
  yellow: "#F5A524",
  border: "#e0e4e6",
  subtle: "#5b6770",
  tealtint: "#eaf1f8",
} as const;

const cardstyle = {
  borderRadius: "12px",
  border: `1px solid ${brand.border}`,
  background: "#ffffff",
  padding: "14px",
  boxShadow: "0 1px 4px rgba(0,0,0,0.06)",
} as const;

const chartheading = {
  margin: "0 0 4px",
  color: brand.darkteal,
  fontSize: 11,
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  textAlign: "center",
} as const;

// big centered number + small label, same look as the adaptive card stat row
const statbox = (value: string, label: string) => (
  <div style={{ ...cardstyle, textAlign: "center", padding: "14px 8px" }}>
    <div style={{ fontSize: 30, fontWeight: 700, color: brand.darkteal, lineHeight: 1.1 }}>{value}</div>
    <div style={{ fontSize: 11, color: brand.subtle, textTransform: "uppercase", letterSpacing: "0.06em", marginTop: 4 }}>{label}</div>
  </div>
);

const chip = (text: string, emphasis = false) => (
  <span
    style={{
      fontSize: 12,
      fontWeight: 600,
      padding: "3px 10px",
      borderRadius: 999,
      background: emphasis ? brand.yellow : brand.tealtint,
      color: emphasis ? "#000000" : brand.darkteal,
      whiteSpace: "nowrap",
    }}
  >
    {text}
  </span>
);

// one message chart (top 5). keeps both bars, only the selection differs.
const msgchart = (title: string, rows: Msg[]) => (
  <div style={{ ...cardstyle, padding: "10px 8px 12px" }}>
    <h4 style={chartheading}>{title}</h4>

    <ResponsiveContainer width="100%" height={Math.max(230, rows.length * 48)}>
      <BarChart
        layout="vertical"
        data={rows}
        margin={{ top: 24, right: 8, bottom: 24, left: -8 }}
      >
        <CartesianGrid strokeDasharray="3 3" opacity={0.3} horizontal={false} />

        <XAxis
          xAxisId="count"
          type="number"
          orientation="bottom"
          allowDecimals={false}
          tick={{ fill: brand.teal, fontSize: 11 }}
          label={{
            value: "Fault Count",
            position: "insideBottom",
            offset: -10,
            fill: brand.teal,
            fontSize: 12,
          }}
        />

        <XAxis
          xAxisId="dur"
          type="number"
          orientation="top"
          tick={{ fill: brand.darkteal, fontSize: 11 }}
          label={{
            value: "Duration (mins)",
            position: "insideTop",
            offset: -10,
            fill: brand.darkteal,
            fontSize: 12,
          }}
        />

        <YAxis
          type="category"
          dataKey="message"
          width={132}
          tick={{ fontSize: 9 }}
          tickFormatter={v => trunc(String(v), 22)}
        />

        <Tooltip />

        <Legend
          verticalAlign="top"
          align="center"
          height={16}
          iconSize={10}
          wrapperStyle={{
            top: 2,
            fontSize: 11,
            lineHeight: "14px",
          }}
        />

        <Bar
          xAxisId="count"
          dataKey="count"
          name="Fault Count"
          fill={brand.teal}
          radius={[0, 3, 3, 0]}
          isAnimationActive={false}
        />

        <Bar
          xAxisId="dur"
          dataKey="duration"
          name="Duration (mins)"
          fill={brand.darkteal}
          radius={[0, 3, 3, 0]}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  </div>
);
``

const FaultDetail = () => {
  const [data, setData] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sortby, setsortby] = useState<Sortby>("count");
  const [busy, setbusy] = useState(false);
  const [narrow, setnarrow] = useState(typeof window !== "undefined" && window.innerWidth < 640);
  const [params] = useSearchParams();
  // url locs seed the multiselect filter instead of narrowing the query,
  // so a location click lands on the full overview with that location pre-selected
  const urllocs = params.get("locs");
  const [locs, setlocs] = useState<string[]>(urllocs && urllocs !== "*" ? urllocs.split(",") : []);
  const apiparams = new URLSearchParams(params);
  apiparams.set("locs", "*");
  const qs = apiparams.toString();
  // dated queries carry from/to in the url, mins is only the span so it can't anchor the banner
  const windowstart = params.get("from") ? new Date(params.get("from")!) : null;
  const windowend = params.get("to") ? new Date(params.get("to")!) : null;
  const reportref = useRef<HTMLDivElement>(null);

  useEffect(() => {
  teamsApp.initialize().then(() => teamsApp.notifySuccess()).catch(() => {});
}, []);

  useEffect(() => {
    const onresize = () => setnarrow(window.innerWidth < 640);
    window.addEventListener("resize", onresize);
    return () => window.removeEventListener("resize", onresize);
  }, []);

  useEffect(() => {
  fetch(`/api/faults/detail?${qs}`)
    .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then(setData)
    .catch(e => { setErr(e.message); teamsApp.notifyFailure({ reason: "OtherError", message: e.message } as any); });
}, [qs]);

  // full location set for the filter dropdown, independent of the current filter
  const loclist = useMemo(
    () => (data ? [...new Set(data.faults.map(f => f.location || "—"))].sort() : []),
    [data]
  );

  // headline tiles, always the full window (matches the main graph)
  const totals = useMemo(() => {
    const faultcount = data?.faults.length ?? 0;
    const faultmins = Math.round((data?.faults ?? []).reduce((s, f) => s + (Number(f.durationMins) || 0), 0));
    const mv = Math.round(Object.values(data?.moves ?? {}).reduce((a, b) => a + b, 0));
    return { faultcount, faultmins, mv };
  }, [data]);

  // main graph: totals per location across everything (always the full overview)
  const locationtotals = useMemo(() => {
    const m: Record<string, { count: number; duration: number }> = {};
    for (const f of data?.faults ?? []) {
      const k = f.location || "—";
      if (!m[k]) m[k] = { count: 0, duration: 0 };
      m[k].count += 1;
      m[k].duration += Number(f.durationMins) || 0;
    }
    return Object.entries(m)
      .map(([location, v]) => ({ location, faultcount: v.count, duration: Math.round(v.duration * 10) / 10 }))
      .sort((a, b) => (sortby === "duration" ? b.duration - a.duration : b.faultcount - a.faultcount));
  }, [data, sortby]);

  // per-location breakdown: moves + moves per fault, top 5 messages by count and top 5 by duration
  const perlocation = useMemo(() => {
    const groups: Record<string, Row[]> = {};
    for (const f of data?.faults ?? []) {
      const k = f.location || "—";
      if (!groups[k]) groups[k] = [];
      groups[k].push(f);
    }
    return Object.entries(groups)
      .map(([location, faults]) => {
        const m: Record<string, { count: number; duration: number }> = {};
        for (const f of faults) {
          const k = f.message || "—";
          if (!m[k]) m[k] = { count: 0, duration: 0 };
          m[k].count += 1;
          m[k].duration += Number(f.durationMins) || 0;
        }
        const msgs: Msg[] = Object.entries(m).map(([message, v]) => ({
          message,
          count: v.count,
          duration: Math.round(v.duration * 10) / 10,
        }));
        const moves = Math.round((data?.moves ?? {})[location] ?? 0);
        return {
          location,
          total: faults.length,
          totalduration: Math.round(faults.reduce((s, f) => s + (Number(f.durationMins) || 0), 0) * 10) / 10,
          moves,
          mpf: faults.length ? Math.round(moves / faults.length) : null,
          topbycount: [...msgs].sort((a, b) => b.count - a.count).slice(0, 5),
          topbyduration: [...msgs].sort((a, b) => b.duration - a.duration).slice(0, 5),
        };
      })
      .filter(g => (locs.length ? locs.includes(g.location) : true))
      .sort((a, b) => (sortby === "duration" ? b.totalduration - a.totalduration : b.total - a.total));
  }, [data, locs, sortby]);

  // one html2canvas pass, then slice the canvas only at block boundaries so
  // nothing gets cut mid-chart and the export stays fast.
  const exportpdf = async () => {
    const el = reportref.current;
    if (!el) return;
    setbusy(true);
    try {
      const scale = 2;
      const canvas = await html2canvas(el, { scale, backgroundColor: "#ffffff" });

      const pdf = new jsPDF({ unit: "pt", format: "a4" });
      const pw = pdf.internal.pageSize.getWidth();
      const ph = pdf.internal.pageSize.getHeight();
      const margin = 28;
      const cw = pw - margin * 2;                 // content width in pt
      const usable = ph - margin * 2;             // usable height per page in pt
      const pxperpt = canvas.width / cw;          // canvas px per pdf pt
      const usablepx = usable * pxperpt;

      // block tops/bottoms in canvas px, relative to the report container
      const contop = el.getBoundingClientRect().top;
      const bounds = Array.from(el.querySelectorAll<HTMLElement>("[data-pdf-block]")).map(b => {
        const r = b.getBoundingClientRect();
        return { top: (r.top - contop) * scale, bottom: (r.bottom - contop) * scale };
      });

      // pack blocks into page slices, cutting only between blocks
      const pages: { start: number; h: number }[] = [];
      const pushpage = (start: number, end: number) => {
        // split anything taller than a page (rare oversized block) across pages
        for (let s = start; s < end; s += usablepx) {
          pages.push({ start: s, h: Math.min(usablepx, end - s) });
        }
      };
      let pagestart = 0;
      for (const b of bounds) {
        if (b.bottom - pagestart > usablepx && b.top > pagestart) {
          pushpage(pagestart, b.top);
          pagestart = b.top;
        }
      }
      pushpage(pagestart, canvas.height);

      // render each page slice via a cheap 2d crop
      const slice = document.createElement("canvas");
      const ctx = slice.getContext("2d")!;
      pages.forEach((pg, i) => {
        slice.width = canvas.width;
        slice.height = pg.h;
        ctx.clearRect(0, 0, slice.width, slice.height);
        ctx.drawImage(canvas, 0, pg.start, canvas.width, pg.h, 0, 0, canvas.width, pg.h);
        if (i > 0) pdf.addPage();
        pdf.addImage(slice.toDataURL("image/png"), "PNG", margin, margin, cw, pg.h / pxperpt);
      });

      pdf.save(`${data?.site ?? "faults"}-report.pdf`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "export failed");
    } finally {
      setbusy(false);
    }
  };

  const locvalue =
    locs.length === 0 ? "All Locations" : locs.length <= 2 ? locs.join(", ") : `${locs.length} selected`;

  return (
    <FluentProvider theme={teamsLightTheme} style={{ padding: 16, display: "grid", gap: 16 }}>
      {err && <Text>could not load faults: {err}</Text>}
      {!err && !data && <Spinner label="loading" />}
      {data && (
        <>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <Text>Sort by</Text>
            <Dropdown
              style={{ width: 180 }}
              value={sortby === "duration" ? "Duration" : "Fault Count"}
              selectedOptions={[sortby]}
              onOptionSelect={(_, d) => setsortby(d.optionValue as Sortby)}
            >
              <Option value="count">Fault Count</Option>
              <Option value="duration">Duration</Option>
            </Dropdown>
            <Dropdown
              multiselect
              style={{ width: 220 }}
              placeholder="All Locations"
              value={locvalue}
              selectedOptions={locs}
              onOptionSelect={(_, d) => setlocs(d.selectedOptions)}
            >
              {loclist.map(l => (
                <Option key={l} value={l}>{l}</Option>
              ))}
            </Dropdown>
            <Button
              appearance="primary"
              onClick={exportpdf}
              disabled={busy}
              style={{ background: brand.darkteal, borderColor: brand.darkteal }}
            >
              {busy ? "Exporting..." : "Export to PDF"}
            </Button>
            </div>

            {/* LOGO AREA */}
            <img
              src="src/assets/logo.svg"
              alt="Company Logo"
              style={{ height: 48, objectFit: "contain", opacity: 0.9 }}
            />
          </div>

          {/* each [data-pdf-block] is kept intact when the canvas is sliced into pages */}
          <div ref={reportref} style={{ display: "grid", gap: 16, background: "#ffffff" }}>
            {/* banner, same look as the adaptive card header */}
            <div
              data-pdf-block
              style={{
                background: brand.darkteal,
                borderRadius: 12,
                borderBottom: `4px solid ${brand.yellow}`,
                padding: "14px 18px",
              }}
            >
              <div style={{ color: "#ffffff", fontSize: 22, fontWeight: 700 }}>
                {data.site} Fault Summary
              </div>
              <div style={{ color: "rgba(255,255,255,0.85)", fontSize: 13, marginTop: 2 }}>
                {(windowstart ?? new Date(Date.now() - data.mins * 60000)).toLocaleString()} - {(windowend ?? new Date()).toLocaleString()}
              </div>
            </div>

            {/* headline tiles */}
            <div data-pdf-block style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
              {statbox(totals.faultcount.toLocaleString(), totals.faultcount === 1 ? "Fault" : "Faults")}
              {statbox(`${totals.faultmins.toLocaleString()}m`, "Fault Minutes")}
              {statbox(totals.mv.toLocaleString(), "Moves")}
            </div>

            {/* main graph, kept as-is (full overview across all locations) */}
            <div style={cardstyle} data-pdf-block>
              <h3 style={{ ...chartheading, fontSize: 14 }}>Faults by Location</h3>
              <ResponsiveContainer width="100%" height={Math.max(220, locationtotals.length * 44)}>
                <BarChart layout="vertical" data={locationtotals} margin={{ top: narrow ? 40 : 28, right: narrow ? 10 : 120, bottom: 28, left: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.3} horizontal={false} />
                  <XAxis
                    xAxisId="count" type="number" orientation="bottom" allowDecimals={false}
                    tick={{ fill: brand.teal }}
                    label={{ value: "Fault Count", position: "insideBottom", offset: -12, fill: brand.teal }}
                  />
                  <XAxis
                    xAxisId="dur" type="number" orientation="top"
                    tick={{ fill: brand.darkteal }}
                    label={{ value: "Duration (mins)", position: "insideTop", offset: -12, fill: brand.darkteal }}
                  />
                  <YAxis type="category" dataKey="location" width={narrow ? 96 : 140} tick={{ fontSize: narrow ? 10 : 12 }} tickFormatter={v => trunc(String(v), narrow ? 12 : 40)} />
                  <Tooltip />
                  {narrow
                    ? <Legend layout="horizontal" align="center" verticalAlign="top" height={16} wrapperStyle={{ top: 2, fontSize: 11 }} />
                    : <Legend layout="vertical" align="right" verticalAlign="top" wrapperStyle={{ paddingLeft: 12, top: 50 }} />}
                  <Bar xAxisId="count" dataKey="faultcount" name="Fault Count" fill={brand.teal} radius={[0, 3, 3, 0]} isAnimationActive={false} />
                  <Bar xAxisId="dur" dataKey="duration" name="Duration (mins)" fill={brand.darkteal} radius={[0, 3, 3, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* one section per location: header with moves + moves/fault, then top 5 by count | top 5 by duration */}
            {perlocation.map(g => (
              <div key={g.location} style={{ display: "grid", gap: 8 }} data-pdf-block>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <Text size={500} weight="bold" style={{ color: brand.darkteal }}>{g.location}</Text>
                  {chip(`${g.total} fault${g.total === 1 ? "" : "s"} • ${g.totalduration}m`)}
                  {chip(`${g.moves.toLocaleString()} moves`)}
                  {chip(g.mpf === null ? "— moves/fault" : `${g.mpf.toLocaleString()} moves/fault`, true)}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16 }}>
                  {msgchart("Top 5 Faults by Count", g.topbycount)}
                  {msgchart("Top 5 Faults by Duration", g.topbyduration)}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </FluentProvider>
  );
};

export default FaultDetail;