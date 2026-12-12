// bot/handlers.ts, every bot event: welcome, dialog, commands, nlp fallback
import { stripMentionsText } from "@microsoft/teams.api";
import { app } from "./index";
import { parseQuery } from "../parseQuery";
import { getpool, snapshot, refreshconfig } from "../services/configservice";
import { getSubs, saveSubs, saveSubscription } from "../services/subscriptions";
import { getdefaultsite, setdefaultsite, cleardefaultsite } from "../services/defaults";
import { queryFaultsWindow, ingestFault, currentqueryindex } from "../services/faults";
import { queryThroughputWindow } from "../services/tp";
import { gatherfacts, runrca, formatfallback } from "../services/rca";
import { throughputmetrics } from "../tp.config";
import { cardMessage, welcomeText, buildFaultCard, buildSummaryCard, buildSiteCard, buildSubscribeCard, buildThroughputCard, buildOverviewCard, buildActiveFaultsCard, activemins, openurlcard } from "./cards";
import { makeDummyFault, makeDummyRaw, resolveTestSite } from "./testing";




// which metrics each location actually emits, so we reject impossible combos
// like highbay+cases before hitting sql instead of returning an empty window
const locationmetrics: Record<string, string[]> = {
  Inbound: ["cases", "pallets"],
  Highbay: ["pallets"],
  Depalletizing: ["cases", "pallets"],
  ETL: ["trays"],
  Sorter: ["trays"],
  Palletizing: ["cases", "pallets"],
  "P&H": ["pallets"],
  Shipping: ["pallets"],
};

// snap requested locations onto a valid list, case-insensitive, report the first unknown
const snaplocations = (requested: string[], valid: string[]) => {
  const good: string[] = [];
  let bad: string | null = null;
  for (const r of requested) {
    const hit = valid.find(v => v.toLowerCase() === r.toLowerCase());
    if (hit) { if (!good.includes(hit)) good.push(hit); }
    else if (!bad) bad = r;
  }
  return { good, bad };
};

// site picker for /default, same shape as the /subscribe step 1 card but submits setDefault.
// lives here so cards.ts stays untouched, move it over if it needs the shared shell/header
const defaultsitecard = (sites: Record<string, any>, current: string | null) => ({
  type: "AdaptiveCard",
  $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
  version: "1.5",
  body: [
    { type: "TextBlock", text: "Default site", weight: "Bolder", size: "Medium" },
    {
      type: "TextBlock", wrap: true,
      text: current
        ? `this chat is pinned to ${sites[current]?.name ?? current}. pick another to change it, or type \`/default clear\`.`
        : "pick the site this chat should assume when a question doesn't name one.",
    },
  ],
  actions: Object.values(sites).map((s: any) => ({
    type: "Action.Submit",
    title: s.name,
    data: { action: "setDefault", site: s.key },
  })),
});

// first requested location that never emits the metric, undefined when all fine
const metricclash = (locs: string[], metric: string) =>
  locs.find(l => !(locationmetrics[l] ?? []).includes(metric));

// parser dates arrive as Date | null. explicit dates override the relative window,
// minsback derived from the span so card labels stay right. a "to" with no "from"
// has no anchor so it's ignored, invalid dates fall back to the relative window
const resolvewindow = (from: Date | null, to: Date | null, fallbackmins: number) => {
  const f = from ? new Date(from) : null; // clones a Date, parses a string that snuck past the types
  const t = to ? new Date(to) : null;
  const validfrom = f && !isNaN(f.getTime()) ? f : null;
  const validto = validfrom && t && !isNaN(t.getTime()) ? t : null;
  const minsback = validfrom
    ? Math.max(1, Math.round(((validto ?? new Date()).getTime() - validfrom.getTime()) / 60000))
    : fallbackmins;
  return { validfrom, validto, minsback };
};

// last query per conversation, lets follow ups omit site or time
interface LastQuery {
  site: string | null;
  minutes: number | null;
  from?: Date | null;
  to?: Date | null;
  metric: string | null;
  locations: string[];
  current: number;
  pending: boolean;
  pendingIntent: "faults" | "throughput" | "overview" | "rca" | null;
}

const lastquery: Record<string, LastQuery> = {};

// typing keepalive: teams drops the indicator after ~5s, so re-send until cleared
const starttyping = (ctx: any) => {
  const ping = () => { ctx.send({ type: "typing" }).catch(() => {}); };
  ping();
  const interval = setInterval(ping, 3000);
  return () => clearInterval(interval);
};

export const registerhandlers = () => {
  console.log("[handlers] registerhandlers() called");
  (app as any).on("conversationUpdate", async (ctx: any) => {
    const act = ctx.activity;
    const botId = act?.recipient?.id;
    const added = act?.membersAdded || [];
    if (botId && added.some((m: any) => m.id === botId)) {
      await ctx.send(welcomeText);
    }

  });

  app.on("dialog.open", ({ activity }) => {
    const data = (activity as any).value?.data ?? {}
    if (data.opendialogtype !== "faultdetails") return;

    const tabbase = "https://warehouse-tab-5173.usw3.devtunnels.ms"; // fallback for local dev, not for production
    const publicbase =  "https://warehouse-tab-5173.usw3.devtunnels.ms";               // browser button url
    const range = data.from ? `&from=${encodeURIComponent(data.from)}&to=${encodeURIComponent(data.to ?? "")}` : "";
    const qs = `site=${encodeURIComponent(data.site)}&mins=${encodeURIComponent(data.mins)}&locs=${encodeURIComponent(data.locs ?? "*")}&current=${encodeURIComponent(data.current ?? 0)}${range}`;
    const url = `${tabbase}/faults-detail?${qs}`;
    const publicurl = `${publicbase}/faults-detail?${qs}`;

    // only treat as mobile when the click itself reports a mobile client. anything else (desktop,
    // or no clientInfo on the invoke) falls through to the tab dialog, so pc is never misrouted.
    const platform = ((activity as any).entities ?? []).find((e: any) => e.type === "clientInfo")?.platform || "";
    console.log("[dialog] platform", platform);
    if (/android|ios|ipad/i.test(platform)) {
      return {
        task: {
          type: "continue",
          value: {
            title: "Fault details",
            width: "small",
            height: "small",
            card: { contentType: "application/vnd.microsoft.card.adaptive", content: openurlcard(publicurl) },
          },
        },
      };
    }

    // desktop: host the detail page inside the dialog itself. for the devtunnel url to render
    // here (not just localhost) the tunnel needs anonymous access, the tunnel host must be in
    // manifest validDomains, and the devtunnel interstitial needs one click-through per machine
    return {
      task: {
        type: "continue",
        value: {
          title: "Fault details",
          width: "large",
          height: "large",
          url,
          fallbackUrl: publicurl,
        },
      },
    };
  });

  app.on("message", async (ctx) => {

    const stoptyping = starttyping(ctx);

    try {
    console.log("[msg] Handler Fired");
    const submitted = (ctx.activity as any).value;
    const conv = ctx.activity.conversation.id;

    // db-backed registries, loaded once per message (5 min cache behind it).
    // everything below reads these, so this must stay ABOVE all the blocks
    const { sites, throughputsites, alllocations } = await snapshot();

    // per-conversation default site, the last fallback everywhere below
    const defkey = getdefaultsite(conv);

    // step 1 done, they picked a site, show the location + frequency card
    if (submitted?.action === "pickSite") {
      const site = sites[String(submitted.site || "")];
      if (!site) { await ctx.send("Unknown site. Type `/subscribe` to try again."); return; }
      const current = getSubs().find(s => s.conv === conv);
      await ctx.send(cardMessage(buildSubscribeCard(site, current)) as any);
      return;
    }

    // step 2 done, save the subscription
    if (submitted?.action === "saveSub") {
      const site = sites[String(submitted.site || "")];
      if (!site) { await ctx.send("Unknown site. Type `/subscribe` to try again."); return; }
      const loc = String(submitted.location || "").trim();
      const locs = loc ? [loc] : ["*"];
      const interval = parseInt(String(submitted.interval ?? "0"), 10) || 0;

      saveSubscription(conv, site.key, locs, interval);

      const scope = locs.includes("*") ? "all locations" : locs[0];
      const freq = interval === 0 ? "instant alerts" : `a summary every ${interval} min`;
      await ctx.send(`Subscribed to ${site.name}, ${scope}, ${freq}.`);
      return;
    }

    // /default step 2, pin this conversation to a site
    if (submitted?.action === "setDefault") {
      const site = sites[String(submitted.site || "")];
      if (!site) { await ctx.send("Unknown site. Type `/default` to try again."); return; }
      setdefaultsite(conv, site.key);
      delete lastquery[conv]; // otherwise a site the thread already latched onto keeps winning
      await ctx.send(`Default site set to ${site.name}. Questions that don't name a site will use it.`);
      return;
    }

    // the acknowledge / assign / view trend buttons on a fault card
    if (submitted?.action) {
      await ctx.send(`Got it, ${submitted.action} on ${submitted.faultCode}.`);
      return;
    }

    const text = stripMentionsText(ctx.activity).trim();

    if (text === "/subscribe") {
      const current = getSubs().find(s => s.conv === conv);
      await ctx.send(cardMessage(buildSiteCard(current)) as any);
      return;
    }

    // /default shows the picker, /default <site> sets it outright, /default clear removes it
    if (text === "/default" || text.startsWith("/default ")) {
      const arg = text.slice("/default".length).trim().toLowerCase();

      if (!arg) { await ctx.send(cardMessage(defaultsitecard(sites, defkey)) as any); return; }

      if (arg === "clear" || arg === "off" || arg === "none") {
        cleardefaultsite(conv);
        await ctx.send("Default site cleared, questions need a site name again.");
        return;
      }

      const site = sites[arg];
      if (!site) { await ctx.send(`pick a site: ${Object.keys(sites).join(", ")}`); return; }
      setdefaultsite(conv, site.key);
      delete lastquery[conv];
      await ctx.send(`Default site set to ${site.name}. Questions that don't name a site will use it.`);
      return;
    }

    if (text === "/unsubscribe") {
      saveSubs(getSubs().filter(s => s.conv !== conv));
      await ctx.send("Unsubscribed.");
      return;
    }

    if (text === "/status") {
      const defname = defkey ? (sites[defkey]?.name ?? defkey) : "not set";
      const sub = getSubs().find(s => s.conv === conv);
      if (!sub) { await ctx.send(`Default site: ${defname}. Not subscribed, type \`/subscribe\`.`); return; }
      const site = sites[sub.site];
      const siteName = site ? site.name : sub.site;
      const scope = sub.locations.includes("*") ? "all locations" : sub.locations.join(", ");
      const freq = sub.interval === 0 ? "instant" : `every ${sub.interval} min`;
      await ctx.send(`Default site: ${defname}. Subscribed to ${siteName}, ${scope}, ${freq}.`);
      return;
    }

    if (text === "/help" || text === "/start") {
      await ctx.send(welcomeText);
      return;
    }

    // force a reload after saving in the settings tab, skips the 5 min cache
    if (text === "/refreshconfig" || text.toLowerCase() === "refresh config") {
      await refreshconfig(true);
      const fresh = await snapshot();
      await ctx.send(`config reloaded: ${Object.keys(fresh.sites).join(", ") || "no enabled sites"}`);
      return;
    }

     // /tp <site> [metric] [locations...] [hours], args after the site are order independent
    if (text.startsWith("/tp")) {
      const args = text.split(" ").slice(1).map(a => a.trim().toLowerCase()).filter(Boolean);
      const named = sites[args[0]];
      const site = named ?? (defkey ? sites[defkey] : undefined);
      // only skip the first arg when it really was the site, otherwise it's a metric or hours
      const rest = named ? args.slice(1) : args;
      if (!site || !throughputsites[site.key]) {
        await ctx.send(`pick a site: ${Object.keys(throughputsites).join(", ")}`);
        return;
      }

      const tp = throughputsites[site.key];
      let metric: any, hours = 2;
      const locs: string[] = [];

      for (const arg of rest) {
        const n = Number(arg);
        if (n > 0) { hours = n; continue; }
        if (arg in throughputmetrics) {
          if (!tp.metrics.includes(arg as any)) { await ctx.send(`${site.name} has no "${arg}"`); return; }
          metric = arg;
          continue;
        }
        const loc = tp.locations.find(l => l.toLowerCase() === arg);
        if (loc) { if (!locs.includes(loc)) locs.push(loc); continue; }
        await ctx.send(`unknown arg "${arg}"`);
        return;
      }

      // reject location+metric combos the location never emits, before the sql round trip
      const clash = metric ? metricclash(locs, metric) : undefined;
      if (clash) {
        await ctx.send(`${clash} doesn't track ${metric}. it tracks: ${(locationmetrics[clash] ?? []).join(", ")}`);
        return;
      }

      const minsback = hours * 60;
      const rows = await queryThroughputWindow(site, minsback, locs, metric);
      await ctx.send(cardMessage(buildThroughputCard(site, rows, minsback, locs, metric)) as any);
      return;
    }

    // test commands, optional site arg like "/testfault riverside"
    if (text.startsWith("/testfault")) {
      const site = resolveTestSite(text.slice("/testfault".length), conv);
      await ctx.send(cardMessage(buildFaultCard(site, makeDummyFault(site, 0))) as any);
      return;
    }

    if (text.startsWith("/testsummary")) {
      const site = resolveTestSite(text.slice("/testsummary".length), conv);
      const faults = [0, 1, 2, 3].map(i => makeDummyFault(site, i));
      await ctx.send(cardMessage(buildSummaryCard(site, faults, 60, ["*"])) as any);
      return;
    }

    // pushes a dummy through the real pipeline, reaches instant subscribers of that site
    if (text.startsWith("/testingest")) {
      const site = resolveTestSite(text.slice("/testingest".length), conv);
      await ingestFault(makeDummyRaw(site, 0), site.key);
      await ctx.send(`Pushed a dummy fault for ${site.name} through ingest.`);
      return;
    }

    if (text === "/dbping") {
      // one ping per site db: faults always, tp when the site reports throughput
      for (const site of Object.values(sites)) {
        try {
          const p = await getpool(site.key, "faults");
          await p.request().query("select 1 as ok");
          await ctx.send(`${site.key} faults: db connected`);
        } catch (err: any) {
          await ctx.send(`${site.key} faults: db connection failed: ${err.message}`);
        }

        if (throughputsites[site.key]) {
          try {
            const p = await getpool(site.key, "tp");
            await p.request().query("select 1 as ok");
            await ctx.send(`${site.key} tp: db connected`);
          } catch (err: any) {
            await ctx.send(`${site.key} tp: db connection failed: ${err.message}`);
          }
        }
      }
      return;
    }

    if (text.startsWith("/fault")) {
      const current = text.toLowerCase().includes("current") ? 1 : 0;
      const arg = text.split(" ").slice(1).join(" ").trim().toLowerCase().replace("current", "").trim();
      const site = sites[arg] ?? (defkey ? sites[defkey] : undefined);
      if (!site) {
        await ctx.send(`pick a site: ${Object.keys(sites).join(", ")}`);
        return;
      }
      const faults = await queryFaultsWindow(site, 1440, ["*"], current);
      const card = buildSummaryCard(site, faults, 1440, ["*"], current);
      await ctx.send(cardMessage(card) as any);
      return;
    }

    // parser needs every addressable location: throughput areas plus whatever the fault sql can emit
    const parsed = await parseQuery(text, Object.keys(sites), Object.keys(throughputmetrics), alllocations);

    console.log("[parse]", JSON.stringify(parsed), "| msg:", text);

    const prev: LastQuery = lastquery[conv] ?? {
      site: null,
      minutes: null,
      metric: null,
      locations: [],
      current: 0,
      pending: false,
      pendingIntent: null,
    };


    const lower = text.trim().toLowerCase();
    // "right now" phrasing in all its forms, plus present-tense stoppage language
    const nowish =
      /\b(current|currently|right now|now|at the moment|as of now|as we speak|live|active|actively|happening|going on|stopping)\b/.test(lower) ||
      /\b(is|are)\s+(down|stopped|offline|faulted|stuck)\b/.test(lower) ||
      /\b(isn'?t|aren'?t|not)\s+(running|moving|working)\b/.test(lower);
    // freshest time expression wins here too: an explicit window or date clears currentness,
    // otherwise follow ups ("riverside", "what about dms") inherit it from the last question
    const cur = (parsed.minutes != null || parsed.from) ? 0 : nowish ? 1 : prev.current ?? 0;
    // rescue layer: catch what the flaky free model misses so the advertised examples always work
    const namedsite = Object.keys(sites).find(k => lower === k || lower.includes(k)) ?? null;
    // with a default set the rescue layer no longer needs a site name in the message
    const sitehint = namedsite ?? defkey;
    const looksfaulty = lower.includes("fault") || lower.includes("issue") || lower.includes("error") || lower.includes("active") || lower.includes("happening");
    const looksoverview = lower.includes("overview") || (looksfaulty && lower.includes("throughput"));
    const looksrca = lower.startsWith("why ") || lower.includes("what's causing") || lower.includes("whats causing") || lower.includes("what is causing") || lower.includes("root cause");

    const wantsrca =
      parsed.intent === "rca" ||
      prev.pendingIntent === "rca" ||
      looksrca;

    const wantsoverview =
      !wantsrca && (
        parsed.intent === "overview" ||
        prev.pendingIntent === "overview" ||
        (sitehint !== null && looksoverview)
      );

    const wantsThroughput =
      !wantsrca && !wantsoverview && (
        parsed.intent === "throughput" ||
        prev.pendingIntent === "throughput"
      );

    const wantsfaults =
      !wantsrca && !wantsoverview && !wantsThroughput && (
        parsed.intent === "faults" ||
        prev.pending ||
        (sitehint !== null && looksfaulty) ||
        (namedsite !== null && lower === namedsite)
      );

    const other = !wantsrca && !wantsoverview && !wantsThroughput && !wantsfaults;


if (wantsrca) {
  const sitekey = parsed.site ?? namedsite ?? prev.site ?? defkey;
  const minutes = parsed.minutes ?? (parsed.from ? null : prev.minutes);
  const from    = parsed.from ?? (parsed.minutes != null ? null : prev.from ?? null);
  const to      = parsed.to ?? (parsed.minutes != null ? null : prev.to ?? null);
  const locs = parsed.locations.length ? parsed.locations : (prev.pending ? prev.locations : []);
  const site = sitekey ? sites[sitekey] : undefined;
  if (!site) {
    lastquery[conv] = {
      site: null, minutes, from, to, metric: null, locations: locs,
      current: cur, pending: true, pendingIntent: "rca",
    };
    await ctx.send(`which site? pick one: ${Object.keys(sites).join(", ")}`);
    return;
  }

  const tp = throughputsites[site.key];
  // scope the rca to the asked-about location so DMS doesn't get buried by the top-5 sort.
  // unknowns are ignored (not errored), "aisle 9" degrades to whole-site
  const validlocs = [...new Set([...(site.locations ?? []), ...(tp?.locations ?? [])])];
  const { good } = snaplocations(locs, validlocs);

  // "why" questions are almost always about today, so default a day when no window given
  const { validfrom, validto, minsback } = resolvewindow(from, to, minutes ?? 1440);

  lastquery[conv] = {
    site: site.key, minutes, from: validfrom, to: validto,
    metric: null, locations: good,
    current: cur, pending: false, pendingIntent: null,
  };

  const facts = await gatherfacts(site, tp, minsback, cur, validfrom, validto, good.length ? good : ["*"]);
  const analysis = await runrca(facts, text);
  await ctx.send(analysis ?? formatfallback(facts));
  return;
}

if (wantsoverview) {
  const sitekey  = parsed.site ?? namedsite ?? prev.site ?? defkey;
  const minutes  = parsed.minutes ?? (parsed.from ? null : prev.minutes);
  const from     = parsed.from ?? (parsed.minutes != null ? null : prev.from ?? null);
  const to       = parsed.to ?? (parsed.minutes != null ? null : prev.to ?? null);
  const metric   = parsed.metric ?? prev.metric;
  const locs     = parsed.locations.length ? parsed.locations : (prev.pending ? prev.locations : []);

  const site = sitekey ? sites[sitekey] : undefined;
  if (!site) {
    lastquery[conv] = {
      site: null, minutes, from, to, metric, locations: locs,
      current: cur, pending: true, pendingIntent: "overview",
    };
    await ctx.send(`which site? pick one: ${Object.keys(sites).join(", ")}`);
    return;
  }

  const tp = throughputsites[site.key];

  // overview locations can be fault-only (DMS) or tp-only, so validate against the union
  const validlocs = [...new Set([...(site.locations ?? []), ...(tp?.locations ?? [])])];
  const { good, bad } = snaplocations(locs, validlocs);
  if (bad) { await ctx.send(`unknown location "${bad}" at ${site.name}`); return; }

  let usablemetric: any = undefined;
  if (metric) {
    if (!tp || !tp.metrics.includes(metric as any)) {
      await ctx.send(`${site.name} has no "${metric}"`);
      return;
    }
    usablemetric = metric;
  }

  // only tp locations can clash, a fault-only location just shows no throughput
  const clash = usablemetric ? metricclash(good.filter(l => tp.locations.includes(l)), usablemetric) : undefined;
  if (clash) {
    await ctx.send(`${clash} doesn't track ${usablemetric}. it tracks: ${(locationmetrics[clash] ?? []).join(", ")}`);
    return;
  }

  const { validfrom, validto, minsback } = resolvewindow(from, to, minutes ?? 1440); // overview defaults to a day so fault counts mean something
  lastquery[conv] = {
    site: site.key, minutes, from: validfrom, to: validto,
    metric: usablemetric ?? null, locations: good,
    current: cur, pending: false, pendingIntent: null,
  };

  const [faults, tprows] = await Promise.all([
    queryFaultsWindow(site, minsback, good.length ? good : ["*"], cur, validfrom, validto),
    tp ? queryThroughputWindow(site, minsback, good, usablemetric, validfrom ?? undefined, validto ?? undefined) : Promise.resolve([]),
  ]);

  await ctx.send(cardMessage(buildOverviewCard(site, faults, tprows, minsback, good, validfrom, validto)) as any);
  return;
}


if (wantsThroughput) {
  const sitekey  = parsed.site ?? namedsite ?? prev.site ?? defkey;
  const minutes  = parsed.minutes ?? (parsed.from ? null : prev.minutes);
  const from     = parsed.from ?? (parsed.minutes != null ? null : prev.from ?? null);
  const to       = parsed.to ?? (parsed.minutes != null ? null : prev.to ?? null);
  const metric   = parsed.metric ?? prev.metric;
  const locs     = parsed.locations.length ? parsed.locations : (prev.pending ? prev.locations : []);

  const site = sitekey ? sites[sitekey] : undefined;

  // site must exist AND support throughput
  if (!site || !throughputsites[site.key]) {
    lastquery[conv] = {
      site: null, minutes, from, to, metric, locations: locs,
      current: cur, pending: true, pendingIntent: "throughput",
    };
    await ctx.send(`which site? pick one: ${Object.keys(throughputsites).join(", ")}`);
    return;
  }

  const tp = throughputsites[site.key];

  // validate metric against this site (same rule as /tp)
  let usableMetric: any = undefined;
  if (metric) {
    if (!tp.metrics.includes(metric as any)) {
      await ctx.send(`${site.name} has no "${metric}"`);
      return;
    }
    usableMetric = metric;
  }

  // validate every requested location against this site (case-insensitive, like /tp)
  const { good, bad } = snaplocations(locs, tp.locations);
  if (bad) { await ctx.send(`unknown location "${bad}" at ${site.name}`); return; }

  // reject location+metric combos the location never emits, before the sql round trip
  const clash = usableMetric ? metricclash(good, usableMetric) : undefined;
  if (clash) {
    await ctx.send(`${clash} doesn't track ${usableMetric}. it tracks: ${(locationmetrics[clash] ?? []).join(", ")}`);
    return;
  }

  const { validfrom, validto, minsback } = resolvewindow(from, to, minutes ?? 120); // default 2h, matching /tp hours = 2
  lastquery[conv] = {
    site: site.key, minutes, from: validfrom, to: validto,
    metric: usableMetric ?? null, locations: good,
    current: cur, pending: false, pendingIntent: null,
  };

  const rows = await queryThroughputWindow(site, minsback, good, usableMetric, validfrom ?? undefined, validto ?? undefined);
  await ctx.send(cardMessage(buildThroughputCard(site, rows, minsback, good, usableMetric, validfrom, validto)) as any);
  return;
}

    if (wantsfaults) {
      const sitekey = parsed.site ?? namedsite ?? prev.site ?? defkey;
      // freshest time expression wins: new explicit dates drop a stale relative window and vice versa
      const minutes = parsed.minutes ?? (parsed.from ? null : prev.minutes);
      const from    = parsed.from ?? (parsed.minutes != null ? null : prev.from ?? null);
      const to      = parsed.to ?? (parsed.minutes != null ? null : prev.to ?? null);
      const locs    = parsed.locations.length ? parsed.locations : (prev.pending ? prev.locations : []);

      const site = sitekey ? sites[sitekey] : undefined;
      if (!site) {

        lastquery[conv] = {
          site: null,
          minutes,
          from,
          to,
          metric: null,
          locations: locs,
          current: cur,          // so "riverside" as a follow-up keeps the active-now intent
          pending: true,
          pendingIntent: "faults",   // so the follow-up routes back to faults, not throughput
        };
        await ctx.send(`which site? pick one: ${Object.keys(sites).join(", ")}`);
        return;

      }

      // fault locations come from the site config, must list every CASE output the sql can emit
      const { good, bad } = snaplocations(locs, site.locations ?? []);
      if (bad) { await ctx.send(`unknown location "${bad}" at ${site.name}`); return; }

      // explicit dates override the relative window, minsback derived so card labels stay right
      const { validfrom, validto, minsback } = resolvewindow(from, to, minutes ?? 1440);

      const uselocs = good.length ? good : ["*"];
      lastquery[conv] = {
        site: site.key,
        minutes,
        from: validfrom,
        to: validto,
        metric: null,
        locations: good,
        current: cur,
        pending: false,
        pendingIntent: null,
      };

      // active-now path: run the "current active" query and answer plainly instead of aggregating.
      // one fault is a sentence, several become the live list card with inline expand
      if (cur) {
        const faults = await queryFaultsWindow(site, minsback, uselocs, 1, validfrom, validto, currentqueryindex);
        const scope = good.length ? ` in ${good.join(", ")}` : "";
        if (!faults.length) {
          await ctx.send(`no active faults at ${site.name}${scope} right now.`);
          return;
        }
        if (faults.length === 1) {
          const f = faults[0];
          const mins = Math.round(activemins(f));
          await ctx.send(`currently ${f.location || site.name} has the fault "${f.message || f.name}" that has been active for ${mins} mins.`);
          return;
        }
        await ctx.send(cardMessage(buildActiveFaultsCard(site, faults, good)) as any);
        return;
      }

      const faults = await queryFaultsWindow(site, minsback, uselocs, cur, validfrom, validto);
      const card = buildSummaryCard(site, faults, minsback, uselocs, cur, validfrom, validto);
      await ctx.send(cardMessage(card) as any);
      return;
    }

    if(other){
    await ctx.send("I can show you faults, throughput, or a combined overview by site and time window. Try \"faults in northfield in the last hour\" or \"how is riverside doing today\", or type /help.");
    }
 } catch (err: any) {
  console.error("[msg] threw:", err);
  await ctx.send(`bot error: ${err.message}`);
} finally {
  stoptyping();
}

});
console.log("[handlers] registerhandlers() END");
};