// faults.config.ts
// shared types, the global bits, and the registry of every site
// to add a warehouse drop a new file in configs/ and register it below

import { northfield } from "./configs/northfield/northfield_faults.config";
import { riverside } from "./configs/riverside/riverside_faults.config";

// canonical fault shape the rest of the app works with
// raw keeps the original payload around for the future ai assistant
export interface Fault {
  id: string
  name: string
  location: string
  severity: string
  activeTime: string
  durationMins?: number;
  message: string
  raw: Record<string, any>
}

// everything that can differ per warehouse lives in a SiteConfig
export interface SiteConfig {
  key: string        // stable id sent by the poller and stored on subs
  name: string       // shown in the site picker
  fieldMap: Record<string, string[]>
  locations: string[]
  severityLabels: string[]
  teamByLocation: Record<string, string>
  defaultTeam: string
  faultquery: string[]
  embedurl?: string | null;
  dashboards?: { title: string; url: string }[] | null;
}

// register each site here, key is what the poller sends and what subs store
export const sites: Record<string, SiteConfig> = {
  [northfield.key]: northfield,
  [riverside.key]: riverside,
};

// order here is the order sites show in the picker
export const siteList: SiteConfig[] = [northfield, riverside];

// summary intervals shared across sites, 0 = instant
// if a site ever needs its own cadence move this into SiteConfig
export const intervals = [
  { label: "Instant",       minutes: 0 },
  { label: "Every 30 min",  minutes: 30 },
  { label: "Every hour",    minutes: 60 },
  { label: "Every 6 hours", minutes: 360 },
];

// send a summary even when a window had zero faults
export const notifyWhenEmpty = true;

// keep faults in memory at least as long as the longest interval plus headroom
export const retentionMinutes = Math.max(...intervals.map(i => i.minutes), 60) + 60;

export const pick = (raw: Record<string, any>, keys: string[]): string => {
  for (const k of keys) {
    if (raw[k] !== undefined && raw[k] !== null) return String(raw[k]);
  }
  return "";
};

export const resolveSite = (raw: Record<string, any>, siteKey?: string): SiteConfig | undefined => {
  const key = siteKey || pick(raw, ["site", "siteKey", "warehouse", "facility"]);
  return sites[key];
};