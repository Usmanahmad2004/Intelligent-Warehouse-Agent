// parseQuery.ts
const model = "openrouter/free";

export interface parseQuery {
  intent: "faults" | "throughput" | "overview" | "rca" | "other";
  site: string | null;
  minutes: number | null;
  from: Date | null;
  to: Date | null;
  metric: string | null;
  locations: string[];
}


export const parseQuery = async (
  text: string,
  sitekeys: string[],
  metrickeys: string[],
  locationkeys: string[]
): Promise<parseQuery> => {
  const openrouterkey = process.env.OPENROUTER_API_KEY;
  const tz = "america/new_york";
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date());
  const g = (t: string) => p.find(v => v.type === t)!.value;
  const x = Number(g("hour")) * 60 + Number(g("minute"));
  const yr = g("year");
  const today = `${yr}-${g("month")}-${g("day")}`;
  const yd = new Date(`${today}T12:00:00`);
  yd.setDate(yd.getDate() - 1);
  const yday = `${yd.getFullYear()}-${String(yd.getMonth() + 1).padStart(2, "0")}-${String(yd.getDate()).padStart(2, "0")}`;

  const systemprompt = `Output one JSON object, no prose or fences. All 7 fields always present: null when unknown, [] when no locations.
{"intent":"faults"|"throughput"|"overview"|"rca"|"other","site":str|null,"minutes":int|null,"from":str|null,"to":str|null,"metric":str|null,"locations":str[]}

now: ${g("weekday")} ${today} ${g("hour")}:${g("minute")} ${tz}
sites: ${sitekeys.join("|")}
metrics: ${metrickeys.join("|")}
locations: ${locationkeys.join("|")}

intent
faults: faults/alarms/errors/issues/downtime/broken, or what is active/faulted/happening now
throughput: throughput/rates/volume/units/cases/pallets/picks/packs/ships/receipts
overview: both, or overview/status/summary/"how is X doing"
rca: why something is or isnt happening ("why is throughput down", "whats causing the slowdown")
other: greeting/thanks/help/small talk. A bare site, window, or location with no verb is a follow up: other, but still fill slots.

site: exact slug, fuzzy on spelling/spacing/case (northfeild -> northfield). Never guess.
minutes: relative window in whole minutes, ending now. last hour -> 60, last day/past 24h -> 1440, today -> ${x}, this week -> 10080. now/current/active are state, not a window -> null.
from,to: ISO 8601 UTC, only for calendar dates the user names, explicit or resolvable from now. july 10th -> "${yr}-07-10T00:00:00Z" to "${yr}-07-10T23:59:59Z". yesterday -> "${yday}T00:00:00Z" to "${yday}T23:59:59Z". Never output a date the user did not name. Mutually exclusive with minutes, fill one and leave the other null.
metric: exact slug, only when intent is throughput or overview. Generic throughput with no metric -> null.
locations: exact strings for every named area, zone, line, dock, or station. depal, delayering -> Depalletizing; palletiser -> Palletizing. Unrecognized -> omit.

faults in northfield last hour
{"intent":"faults","site":"northfield","minutes":60,"from":null,"to":null,"metric":null,"locations":[]}
faults in the dms last day
{"intent":"faults","site":null,"minutes":1440,"from":null,"to":null,"metric":null,"locations":["DMS"]}
whats actively happening in the dms at riverside
{"intent":"faults","site":"riverside","minutes":null,"from":null,"to":null,"metric":null,"locations":["DMS"]}
throughput at riverside depal on july 10th
{"intent":"throughput","site":"riverside","minutes":null,"from":"${yr}-07-10T00:00:00Z","to":"${yr}-07-10T23:59:59Z","metric":null,"locations":["Depalletizing"]}
pallets in depal and palletizing last 2 hours
{"intent":"throughput","site":null,"minutes":120,"from":null,"to":null,"metric":"pallets","locations":["Depalletizing","Palletizing"]}
how is riverside doing today
{"intent":"overview","site":"riverside","minutes":${x},"from":null,"to":null,"metric":null,"locations":[]}
why havent we been closing loads in riverside today
{"intent":"rca","site":"riverside","minutes":${x},"from":null,"to":null,"metric":null,"locations":[]}
what about last 30 mins
{"intent":"other","site":null,"minutes":30,"from":null,"to":null,"metric":null,"locations":[]}`;

  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(60000),
      headers: {
        "Authorization": `Bearer ${openrouterkey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemprompt },
          { role: "user", content: text },
        ],
      }),
    });
    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content ?? "{}";
    const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
    const mins = Number(parsed.minutes);

    const localdate = (s: unknown, endofday = false): Date | null => {
      if (typeof s !== "string" || !s.trim()) return null;
      const naive = s.trim().replace(/Z$/i, "").replace(/[+-]\d{2}:?\d{2}$/, "");
      const dateonly = /^\d{4}-\d{2}-\d{2}$/.test(naive);
      const d = new Date(dateonly ? `${naive}T00:00:00` : naive);
      if (isNaN(d.getTime())) return null;
      if (dateonly && endofday) d.setDate(d.getDate() + 1); // "to the 12th" means through the 12th
      return d;
    };

    // absolute dates only allowed when the text actually names one, otherwise hallucinated
    const saysdate = /\d|yester|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|monday|tuesday|wednesday|thursday|friday|saturday|sunday/i.test(text);

    const from =
    saysdate && parsed.from && !isNaN(Date.parse(parsed.from))
    ? localdate(parsed.from)
    : null;

    const to =
    saysdate && parsed.to && !isNaN(Date.parse(parsed.to))
    ? localdate(parsed.to, true)
    : null;

    const intent =
      parsed.intent === "faults" ? "faults" :
      parsed.intent === "throughput" ? "throughput" :
      parsed.intent === "overview" ? "overview" :
      parsed.intent === "rca" ? "rca" : "other";

    // accept an array, a bare string, or the old singular "location" field,
    // then snap every entry onto the exact valid string and drop the rest
    const rawlocs: string[] =
      Array.isArray(parsed.locations) ? parsed.locations :
      typeof parsed.locations === "string" ? [parsed.locations] :
      typeof parsed.location === "string" ? [parsed.location] : [];

    const locations = [...new Set(
      rawlocs
        .filter((l): l is string => typeof l === "string")
        .map(l => locationkeys.find(k => k.toLowerCase() === l.trim().toLowerCase()))
        .filter((l): l is string => !!l)
    )];

    return {
  intent,
  site:
    typeof parsed.site === "string" &&
    sitekeys.includes(parsed.site)
      ? parsed.site
      : null,

  minutes: from || to ? null : Number.isFinite(mins) && mins > 0 ? mins : null,

  from,
  to,

  metric:
    metrickeys.some(m => text.toLowerCase().includes(m)) &&
    typeof parsed.metric === "string" &&
    metrickeys.includes(parsed.metric)
      ? parsed.metric
      : null,

  locations,
};
  } catch (err: any) {
    console.error("[parse] failed:", err.message);
    return {
  intent: "other",
  site: null,
  minutes: null,
  from: null,
  to: null,
  metric: null,
  locations: [],
};
  }
};