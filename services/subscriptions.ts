// services/subscriptions.ts, subscription shape + storage access
import { storage } from "../bot";

// a subscription is one conversation locked to a site + locations + cadence
export interface Subscription {
  conv: string          // conversation/channel id we send to
  site: string          // site key from faults.config
  locations: string[]   // within the site, ["*"] = all
  interval: number      // minutes, 0 = instant
  lastSummary: number   // epoch ms of the last summary we sent
}

const SUBS_KEY = "subscriptions";
export const getSubs = (): Subscription[] => (storage.get(SUBS_KEY) as Subscription[]) || [];
export const saveSubs = (s: Subscription[]) => storage.set(SUBS_KEY, s);

// does a subscription care about this location
export const matchesLocation = (sub: Subscription, loc: string): boolean =>
  sub.locations.includes("*") || sub.locations.includes(loc);

// upsert the subscription for a conversation, one site per conversation
export const saveSubscription = (conv: string, site: string, locs: string[], interval: number) => {
  const subs = getSubs();
  const clean = locs.includes("*") ? ["*"] : locs;
  const existing = subs.find(s => s.conv === conv);
  if (existing) {
    existing.site = site;
    existing.locations = clean;
    existing.interval = interval;
    existing.lastSummary = Date.now();
  } else {
    subs.push({ conv, site, locations: clean, interval, lastSummary: Date.now() });
  }
  saveSubs(subs);
};