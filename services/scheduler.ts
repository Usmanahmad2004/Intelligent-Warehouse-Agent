// services/scheduler.ts, one timer for everyone, sends each interval sub its window summary when due
import { app } from "../bot";
import { sites, notifyWhenEmpty } from "../faults.config";
import { getSubs, saveSubs } from "./subscriptions";
import { queryFaultsWindow } from "./faults";
import { buildSummaryCard, cardMessage } from "../bot/cards";

const tick = async () => {
  const now = Date.now();
  const subs = getSubs();
  let changed = false;

  for (const sub of subs) {
    if (sub.interval === 0) continue;                            // instant, handled at ingest
    if (now - sub.lastSummary < sub.interval * 60000) continue;  // not due yet

    try {
      const site = sites[sub.site];
      const faults = await queryFaultsWindow(site, sub.interval, sub.locations);
      if (faults.length || notifyWhenEmpty) {
        const card = buildSummaryCard(site, faults, sub.interval, sub.locations);
        await app.send(sub.conv, cardMessage(card) as any);
      }
      sub.lastSummary = now;
      changed = true;
    } catch (err: any) {
      console.error("summary failed for", sub.conv, err.message);
    }
  }
  if (changed) saveSubs(subs);
};

export const startscheduler = () => {
  setInterval(() => { tick().catch(() => {}); }, 60000);
};