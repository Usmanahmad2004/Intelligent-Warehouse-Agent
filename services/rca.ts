// services/rca.ts
import { queryFaultsWindow, currentqueryindex } from "./faults";
import { queryThroughputWindow } from "./tp";

const model = "openrouter/free";

export type rcafacts = {
  site: string;
  windowmins: number;
  current: boolean;
  faults: { location: string; count: number; totalmins: number; topmessage: string }[];
  throughput: { location: string; metric: string; qty: number }[];
};


const faultdur = (f: any): number => {
  if (Number.isFinite(f?.durationMins)) return f.durationMins;
  return 0;
};

export async function gatherfacts(
  site: any,
  tp: any,
  minsback: number,
  current: number,
  validfrom?: Date | null,
  validto?: Date | null,
  locations: string[] = ["*"]
): Promise<rcafacts> {
  const tplocs = locations.includes("*") ? [] : locations;
  const [faultrows, tputrows] = await Promise.all([
    queryFaultsWindow(site, minsback, locations, current, validfrom ?? undefined, validto ?? undefined, current ? currentqueryindex : 0),
    tp
      ? queryThroughputWindow(site, minsback, tplocs, undefined, validfrom ?? undefined, validto ?? undefined)
      : Promise.resolve([] as any[]),
  ]);

  const bylocation = new Map<string, { count: number; totalmins: number; msgs: Map<string, number> }>();
  for (const f of faultrows as any[]) {
    const loc = f.location ?? "unknown";
    const e = bylocation.get(loc) ?? { count: 0, totalmins: 0, msgs: new Map() };
    e.count++;
    e.totalmins += faultdur(f);
    const msg = f.message ?? f.text ?? "unknown fault";
    e.msgs.set(msg, (e.msgs.get(msg) ?? 0) + 1);
    bylocation.set(loc, e);
  }

  const faults = [...bylocation.entries()]
    .map(([location, e]) => ({
      location,
      count: e.count,
      totalmins: Math.round(e.totalmins),
      topmessage: [...e.msgs.entries()].sort((a, b) => b[1] - a[1])[0][0],
    }))
    .sort((a, b) => b.totalmins - a.totalmins || b.count - a.count)
    .slice(0, 5); // top offenders only, keeps the llm call small

  // collapse tp rows to one qty per location+metric so the model sees totals, not hour buckets
  const tputagg = new Map<string, number>();
  for (const r of tputrows as any[]) {
    for (const m of r.metrics ?? []) {
      const k = `${r.location}|${m.key}`;
      tputagg.set(k, (tputagg.get(k) ?? 0) + (Number(m.value) || 0));
    }
  }
  const throughput = [...tputagg.entries()].map(([k, Qty]) => {
    const [location, metric] = k.split("|");
    return { location, metric, qty: Qty  };
  });

  for (const fl of faults as any[]) {
  fl.tput = throughput.filter(t => t.location === fl.location);
}

  return { site: site.name ?? site.key, windowmins: minsback, current: current === 1, faults, throughput };
}

export async function runrca(facts: rcafacts, question: string): Promise<string | null> {
  const openrouterkey = process.env.OPENROUTER_API_KEY;

const framing = facts.current
  ? `The facts are faults that are ACTIVE RIGHT NOW. Answer in the present tense, treat "totalmins" as how long each fault has been active so far, and never describe this as a historical window. If there are no faults, say nothing is currently faulted there and the stoppage likely has another cause.`
  : `The facts cover a historical window of ${facts.windowmins} minutes.`;

const systemprompt = `You analyze warehouse operations data. ${framing} Using only the facts below, write 2-4 plain sentences answering the user's question about why output is reduced. You must include: the worst location by fault minutes, its fault count and total fault minutes, its most common fault message quoted verbatim from "topmessage", and that location's throughput numbers if the facts contain a throughput entry for it. If other locations also have significant fault time, mention the next worst in one clause. If faults are minimal, say so and note the slowdown likely has another cause. Write like a shift supervisor, plainly and directly, and phrase throughput as "moved <qty> <metric>" using only numbers present in the facts. If a location has no throughput entry, do not report a throughput number for it and never write 0; just leave it out. Never invent numbers not present in the facts. No markdown, no bullet points, no headers.

Facts:
${JSON.stringify(facts)}`;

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
        messages: [
          { role: "system", content: systemprompt },
          { role: "user", content: question },
        ],
      }),
    });
    const data = await res.json();
    const out = String(data?.choices?.[0]?.message?.content ?? "").trim();
    return out || null;
  } catch (err: any) {
    console.error("[rca] llm failed:", err.message);
    return null;
  }
}

// deterministic answer when the llm is down, same facts, no prose
export function formatfallback(f: rcafacts): string {
  const hrs = Math.round((f.windowmins / 60) * 10) / 10;
  const lines: string[] = [f.current ? `${f.site}, active now:` : `${f.site}, last ${hrs}h:`];
  if (!f.faults.length) {
    lines.push(f.current
      ? "nothing currently faulted, the stoppage likely has another cause."
      : "no faults recorded in this window, the slowdown likely has another cause.");
  } else {
    for (const x of f.faults) {
      lines.push(`${x.location}: ${x.count} faults, ${x.totalmins} min total, mostly "${x.topmessage}"`);
    }
  }
  if (f.throughput.length) {
    lines.push(`throughput: ${f.throughput.map(t => `${t.location} ${t.qty} ${t.metric}`).join(", ")}`);
  }
  return lines.join("\n");
}