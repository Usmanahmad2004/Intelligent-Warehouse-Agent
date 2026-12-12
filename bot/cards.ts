// bot/cards.ts, every adaptive card the bot sends
import { Fault, SiteConfig, siteList, intervals } from "../faults.config";
import { severityLabel, teamForLocation, faultDuration } from "./format";
import { Subscription } from "../services/subscriptions";
import type { ThroughputRow, MetricKey } from "../tp.config";

export const cardMessage = (card: any) => ({
  type: "message",
  attachments: [
    { contentType: "application/vnd.microsoft.card.adaptive", content: card },
  ],
});

export const welcomeText = [
  "**Warehouse Assistant**",
  "",
  "I report faults and throughput across your sites, on demand or on a schedule.",
  "",
  "**Just ask**",
  "- \"faults in riverside in the last hour\"",
  "- \"current faults in northfield\"",
  "- \"pallets in highbay today\"",
  "- \"how is riverside doing\" for a combined overview",
  "",
  "I remember your last question, so follow-ups can leave out the site or the time window.",
  "",
  "**Commands**",
  "- `/fault <site>` - fault summary, add `current` for active only",
  "- `/tp <site> [metric] [location] [hours]` - throughput, args in any order",
  "- `/subscribe` - pick a site, then locations and frequency",
  "- `/unsubscribe` - stop alerts in this chat",
  "- `/status` - show your current subscription",
  "- `/dbping` - check database connectivity",
  "- `/help` - show this message",
  "",
  "Fault summaries open a detail view with charts, filters, and CSV export.",
  "",
  "Try \"faults in riverside today\" or `/subscribe` to get started.",
].join("\n");

// shared building blocks, every card uses the same header banner / stat / table cell
const shell = (body: any[], actions?: any[]): any => ({
  type: "AdaptiveCard",
  $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
  version: "1.5",
  body,
  ...(actions && actions.length ? { actions } : {}),
});

const header = (title: string, subtitle: string) => ({
  type: "Container",
  style: "accent",
  bleed: true,
  items: [
    { type: "TextBlock", text: title, size: "Large", weight: "Bolder", color: "Light", wrap: true },
    { type: "TextBlock", text: subtitle, spacing: "None", color: "Light", wrap: true },
  ],
});

const stat = (value: string, label: string, color: string) => ({
  type: "Column",
  items: [
    { type: "TextBlock", text: value, size: "ExtraLarge", weight: "Bolder", color, horizontalAlignment: "Center" },
    { type: "TextBlock", text: label, horizontalAlignment: "Center", isSubtle: true },
  ],
});

const statrow = (columns: any[]) => ({ type: "ColumnSet", spacing: "Medium", columns });

const cell = (width: number, text: string, opts: any = {}) => ({
  type: "Column",
  width,
  items: [{ type: "TextBlock", text, wrap: true, ...opts }],
});

const fmtduration = (mins: number) => {
  if (mins < 60) return `${Math.round(mins)} Mins`;
  if (mins < 1440) return `${(mins / 60).toFixed(1)} Hours`;
  if (mins === 1440) return "Day";
  return `${(mins / 1440).toFixed(1)} Days`;
};

// m/d, plus time only when it isn't midnight so whole-day ranges stay clean
const fmtdate = (d: Date) => {
  const day = `${d.getMonth() + 1}/${d.getDate()}`;
  return d.getHours() || d.getMinutes() ? `${day} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}` : day;
};

// explicit range beats the relative label, null when no dates so callers keep their own fallback
const rangelabel = (from?: Date | null, to?: Date | null) =>
  from ? `${fmtdate(from)} to ${fmtdate(to ?? new Date())}` : null;

const faultcolor = (n: number) => (n >= 20 ? "Attention" : n >= 5 ? "Warning" : "Good");

// minutes a fault has been active so far, durationMins from the query wins, activeTime is the fallback
export const activemins = (f: Fault): number => {
  if (Number.isFinite(f.durationMins as any)) return Number(f.durationMins);
  if (f.activeTime) {
    const t = Date.parse(f.activeTime);
    if (!isNaN(t)) return Math.max(0, (Date.now() - t) / 60000);
  }
  return 0;
};

// bottom button and tappable table rows both open the faultdetails dialog,
// from/to ride along as iso strings so the tab queries the same window
const detailsaction = (sitekey: string, mins: number, locs: string[], current = 0, from?: Date | null, to?: Date | null) => ({
  type: "Action.Submit",
  title: "Expand Details",
  style: "positive",
  data: {
    msteams: { type: "task/fetch" },
    opendialogtype: "faultdetails",
    site: sitekey,
    mins,
    locs: locs.length ? locs.join(",") : "*",
    current,
    ...(from ? { from: from.toISOString(), to: (to ?? new Date()).toISOString() } : {}),
  },
});

const detailselect = (sitekey: string, mins: number, loc: string, current = 0, from?: Date | null, to?: Date | null) => ({
  type: "Action.Submit",
  tooltip: `Open ${loc} details`,
  data: {
    msteams: { type: "task/fetch" },
    opendialogtype: "faultdetails",
    site: sitekey,
    mins,
    locs: loc,
    current,
    ...(from ? { from: from.toISOString(), to: (to ?? new Date()).toISOString() } : {}),
  },
});

export const buildFaultCard = (site: SiteConfig, f: Fault) => shell(
  [
    header(`${severityLabel(site, f.severity)} Severity Fault`, site.name),
    { type: "TextBlock", text: f.name, weight: "Bolder", size: "Medium", wrap: true, spacing: "Medium" },
    {
      type: "Container",
      style: "emphasis",
      spacing: "Medium",
      items: [
        {
          type: "FactSet",
          facts: [
            { title: "Location:", value: f.location || "—" },
            { title: "Duration (mins):", value: faultDuration(f) },
            { title: "Severity:", value: severityLabel(site, f.severity) },
            { title: "Fault Code:", value: f.id || "—" },
            { title: "Fault Message:", value: f.message || "—" },
          ],
        },
      ],
    },
    { type: "TextBlock", text: `**Suggested Team:** ${teamForLocation(site, f.location)}`, wrap: true, spacing: "Medium" },
    { type: "TextBlock", text: "**How to Solve:**", wrap: true, spacing: "Medium" },
  ],
  [
    { type: "Action.Submit", title: "Acknowledge", data: { action: "acknowledge", site: site.key, faultCode: f.id } },
    { type: "Action.Submit", title: "Assign",      data: { action: "assign",      site: site.key, faultCode: f.id } },
    { type: "Action.Submit", title: "View Trend",  data: { action: "viewTrend",   site: site.key, faultCode: f.id } },
    detailsaction(site.key, 1440, f.location ? [f.location] : ["*"]),
  ],
);

export const buildSummaryCard = (site: SiteConfig, faults: Fault[], windowMins: number, locs: string[], current = 0, from?: Date | null, to?: Date | null) => {
  const scope = locs.includes("*") ? "All Locations" : locs.join(", ");

  const byLocation: Record<string, Fault[]> = {};
  for (const f of faults) (byLocation[f.location || "—"] ||= []).push(f);

  const totalmins = Math.round(faults.reduce((a, f) => a + (f.durationMins ?? 0), 0));
  const loccount = Object.keys(byLocation).length;

  const body: any[] = [
    header(`${site.name} Fault Summary`, `${rangelabel(from, to) ?? `Last ${fmtduration(windowMins)}`} • ${scope}`),
    statrow([
      stat(faults.length.toLocaleString(), faults.length === 1 ? "Fault" : "Faults", faults.length ? "Attention" : "Good"),
      ...(loccount === 1 ? [] : [stat(String(loccount), "Locations", "Accent")]),
      stat(`${totalmins.toLocaleString()} m`, "Fault Minutes", "Warning"),
    ]),
  ];

  const entries = Object.entries(byLocation).sort((a, b) => b[1].length - a[1].length);

  if (entries.length) {
    body.push({
      type: "ColumnSet",
      spacing: "Medium",
      columns: [
        cell(3, "Location", { weight: "Bolder", isSubtle: true }),
        cell(2, "Faults", { weight: "Bolder", isSubtle: true, horizontalAlignment: "Right" }),
      ],
    });
    for (const [loc, fs] of entries) {
      const mins = Math.round(fs.reduce((a, f) => a + (f.durationMins ?? 0), 0));
      const tappable = loc !== "—";
      body.push({
        type: "ColumnSet",
        separator: true,
        spacing: "Small",
        ...(tappable ? { selectAction: detailselect(site.key, windowMins, loc, current, from, to) } : {}),
        columns: [
          cell(3, loc, { weight: "Bolder", ...(tappable ? { color: "Accent" } : {}) }),
          cell(2, `${fs.length} • ${mins} m`, { weight: "Bolder", color: faultcolor(fs.length), horizontalAlignment: "Right" }),
        ],
      });
    }
  } else {
    body.push({ type: "TextBlock", text: "No new faults in this window.", color: "Good", wrap: true, spacing: "Medium" });
  }

  const actions = faults.length ? [detailsaction(site.key, windowMins, locs, current, from, to)] : undefined;

  return shell(body, actions);
};

// live list for "what's active right now" questions. no per-location aggregation, every active
// fault is its own row (message, location, time active). the expand/collapse buttons live in the
// body as ActionSets, not in card actions, because only body elements have ids to toggle
export const buildActiveFaultsCard = (site: SiteConfig, faults: Fault[], locs: string[] = []) => {
  const scope = locs.length && !locs.includes("*") ? locs.join(", ") : "All Locations";
  const sorted = [...faults].sort((a, b) => activemins(a) - activemins(b));
  const shown = sorted.slice(0, 25); // keep the card under teams size limits
  const totalmins = Math.round(sorted.reduce((a, f) => a + activemins(f), 0));

  // both buttons flip the rows and each other, so the label always matches the next action
  const toggletargets = ["activefaultrows", "expandbtn", "collapsebtn"];

  const rows: any[] = [
    {
      type: "ColumnSet",
      columns: [
        cell(2, "Name", { weight: "Bolder", isSubtle: true }),
        cell(3, "Fault", { weight: "Bolder", isSubtle: true }),
        cell(2, "Location", { weight: "Bolder", isSubtle: true }),
        cell(2, "Active", { weight: "Bolder", isSubtle: true, horizontalAlignment: "Right" }),
      ],
    },
    ...shown.map(f => ({
      type: "ColumnSet",
      separator: true,
      spacing: "Small",
      columns: [
        cell(2, f.name || "—", {}),
        cell(3, f.message || "—", { isSubtle: true }),
        cell(2, f.location || "—", { isSubtle: true }),
        cell(2, fmtduration(activemins(f)), { weight: "Bolder", color: "Warning", horizontalAlignment: "Right" }),
      ],
    })),
    ...(sorted.length > shown.length
      ? [{ type: "TextBlock", text: `and ${sorted.length - shown.length} more...`, isSubtle: true, spacing: "Small" }]
      : []),
  ];

  const body: any[] = [
    header(`${site.name} Active Faults`, `Right Now • ${scope}`),
    statrow([
      stat(String(faults.length), faults.length === 1 ? "Active Fault" : "Active Faults", faults.length ? "Attention" : "Good"),
      stat(`${totalmins.toLocaleString()} m`, "Active Minutes", "Warning"),
    ]),
    {
      type: "Container",
      id: "activefaultrows",
      isVisible: false,
      spacing: "Medium",
      items: rows,
    },
  ];

  if (faults.length) {
    body.push(
      {
        type: "ActionSet",
        id: "expandbtn",
        spacing: "Medium",
        actions: [{ type: "Action.ToggleVisibility", title: "Expand Details", style: "positive", targetElements: toggletargets }],
      },
      {
        type: "ActionSet",
        id: "collapsebtn",
        isVisible: false,
        spacing: "Medium",
        actions: [{ type: "Action.ToggleVisibility", title: "Collapse", targetElements: toggletargets }],
      },
    );
  }

  return shell(body);
};

// step 1, pick the site
export const buildSiteCard = (current?: Subscription) => shell(
  [
    header("Subscribe to Fault Alerts", "Pick a site to continue"),
    {
      type: "Input.ChoiceSet",
      id: "site",
      label: "Site",
      style: "expanded",
      spacing: "Medium",
      value: current ? current.site : siteList[0].key,
      choices: siteList.map(s => ({ title: s.name, value: s.key })),
    },
  ],
  [
    { type: "Action.Submit", title: "Next", data: { action: "pickSite" } },
  ],
);

// step 2, pick locations + frequency for the chosen site
export const buildSubscribeCard = (site: SiteConfig, current?: Subscription) => {
  const sameSite = !!current && current.site === site.key;
  const locValue = sameSite ? (current!.locations.includes("*") ? "*" : (current!.locations[0] || "")) : "";
  const intervalValue = sameSite ? String(current!.interval) : "0";

  return shell(
    [
      header(`Subscribe to ${site.name}`, "Leave location blank to get all locations"),
      {
        type: "Input.ChoiceSet",
        id: "location",
        label: "Location",
        style: "expanded",
        spacing: "Medium",
        value: locValue,
        choices: [
          { title: "All locations", value: "*" },
          ...site.locations.map(l => ({ title: l, value: l })),
        ],
      },
      {
        type: "Input.ChoiceSet",
        id: "interval",
        label: "Frequency",
        style: "compact",
        value: intervalValue,
        choices: intervals.map(i => ({ title: i.label, value: String(i.minutes) })),
      },
    ],
    [
      { type: "Action.Submit", title: "Save", data: { action: "saveSub", site: site.key } },
    ],
  );
};

export const buildThroughputCard = (
  site: SiteConfig,
  rows: ThroughputRow[],
  minsback: number,
  locations: string[] = [],
  metric?: MetricKey,
  from?: Date | null,
  to?: Date | null,
) => {
  const window = minsback >= 60 ? `${Math.round(minsback / 60)}h` : `${minsback} m`;
  const scope = locations.length ? locations.join(", ") : "All Locations";

  const inlocations = [...new Set(rows.map(r => r.location))];
  const totalmoves = rows.flatMap(r => r.metrics).reduce((a,  m) => a +  m.value, 0);

  const body: any[] = [
    header(`${site.name} Throughput`, `${rangelabel(from, to) ?? `Last ${window}`} • ${scope}${metric ? ` • ${metric}` : ""}`),
    statrow([
      stat(totalmoves.toLocaleString(), "Moves", "Accent"),
      ...(inlocations.length === 1 ? [] : [stat(String(inlocations.length), "Locations", "Accent")]),
    ]),
  ];

  for (const loc of inlocations) {
    const inloc = rows.filter(r => r.location === loc);
    const total = inloc
      .flatMap(r => r.metrics)
      .reduce((acc,  m) => {
        acc[ m.key] = (acc[ m.key] ?? 0) +  m.value;
        return acc;
      }, {} as Record<string, number>);

    const tappable = loc !== "—";
    body.push(
      {
        type: "ColumnSet",
        separator: true,
        spacing: "Medium",
        ...(tappable ? { selectAction: detailselect(site.key, minsback, loc, 0, from, to) } : {}),
        columns: [
          cell(2, loc, { weight: "Bolder", ...(tappable ? { color: "Accent" } : {}) }),
          cell(3, Object.entries(total).map(([k, v]) => `${v.toLocaleString()} ${k}`).join(" • "), { isSubtle: true, size: "Small", horizontalAlignment: "Right" }),
        ],
      },
      {
        type: "FactSet",
        spacing: "Small",
        facts: inloc.map(r => ({
          title: `${r.line}:`,
          value: r.metrics.map( m => `${ m.value.toLocaleString()} ${ m.unit}`).join(" · "),
        })),
      },
    );
  }

  if (rows.length === 0) {
    body.push({ type: "TextBlock", text: "No throughput in this window.", wrap: true, spacing: "Medium" });
  }

  const actions = rows.length ? [detailsaction(site.key, minsback, locations, 0, from, to)] : undefined;

  return shell(body, actions);
};

export const buildOverviewCard = (
  site: SiteConfig,
  faults: Fault[],
  rows: ThroughputRow[],
  windowMins: number,
  locations: string[] = [],
  from?: Date | null,
  to?: Date | null,
) => {
  const scope = locations.length ? locations.join(", ") : "All Locations";

  const faultcount: Record<string, number> = {};
  const faultduration: Record<string, number> = {};
  for (const f of faults) {
    const loc = f.location || "—";
    faultcount[loc] = (faultcount[loc] ?? 0) + 1;
    faultduration[loc] = (faultduration[loc] ?? 0) + (f.durationMins ?? 0);
  }

  const tptotals: Record<string, Record<string, number>> = {};
  for (const r of rows) {
    const t = (tptotals[r.location] ||= {});
    for (const m of r.metrics) t[ m.unit] = (t[ m.unit] ?? 0) + m.value;
  }

  const alllocs = [...new Set([...Object.keys(tptotals), ...Object.keys(faultcount)])]
    .sort((a, b) => (faultcount[b] ?? 0) - (faultcount[a] ?? 0) || a.localeCompare(b));

  const totalfaultmins = Math.round(Object.values(faultduration).reduce((a, b) => a + b, 0));
  const totalthroughput = rows.flatMap(r => r.metrics).reduce((a, b) => a + b.value, 0);

  const body: any[] = [
    header(`${site.name} Overview`, `${rangelabel(from, to) ?? `Last ${fmtduration(windowMins)}`} • ${scope}`),
    statrow([
      stat(faults.length.toLocaleString(), "Total Faults", "Attention"),
      stat(totalfaultmins.toLocaleString(), "Fault Minutes", "Warning"),
      stat(totalthroughput.toLocaleString(), "Moves", "Accent"),
    ]),
    {
      type: "ColumnSet",
      spacing: "Medium",
      columns: [
        cell(2, "Location", { weight: "Bolder", isSubtle: true }),
        cell(3, "Throughput", { weight: "Bolder", isSubtle: true }),
        cell(2, "Faults", { weight: "Bolder", isSubtle: true, horizontalAlignment: "Right" }),
      ],
    },
  ];

  for (const loc of alllocs) {
    const tpline = tptotals[loc]
      ? Object.entries(tptotals[loc]).map(([u, v]) => `${v.toLocaleString()} ${u}`).join(" • ")
      : "—";
    const count = faultcount[loc] ?? 0;
    const mins = Math.round(faultduration[loc] ?? 0);

    const tappable = loc !== "—";
    body.push({
      type: "ColumnSet",
      separator: true,
      spacing: "Small",
      ...(tappable ? { selectAction: detailselect(site.key, windowMins, loc, 0, from, to) } : {}),
      columns: [
        cell(2, loc, { weight: "Bolder", ...(tappable ? { color: "Accent" } : {}) }),
        cell(3, tpline, { size: "Small" }),
        cell(2, `${count} • ${mins} m`, { weight: "Bolder", color: faultcolor(count), horizontalAlignment: "Right" }),
      ],
    });
  }

  const actions = faults.length || rows.length ? [detailsaction(site.key, windowMins, locations, 0, from, to)] : undefined;

  return shell(body, actions);
};
// mobile-only helper: task/fetch can't open the system browser, so the mobile branch of the
// faultdetails dialog returns this one-button card instead. version 1.2 to render on teams mobile.
export const openurlcard = (url: string) => ({
  type: "AdaptiveCard",
  $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
  version: "1.2",
  body: [{ type: "TextBlock", text: "Open the full fault details in your browser.", wrap: true }],
  actions: [{ type: "Action.OpenUrl", title: "Open in Browser", url }],
});