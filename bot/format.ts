// bot/format.ts, small display helpers shared by cards and the detail routes
import { Fault, SiteConfig } from "../faults.config";

export const severityLabel = (site: SiteConfig, s: string): string => s ? (site.severityLabels[Number(s)] || s) : "—";
export const teamForLocation = (site: SiteConfig, loc: string): string => site.teamByLocation[loc] || site.defaultTeam;

export const durationMinsText = (mins: number | null | undefined): string => {
  if (mins == null || isNaN(mins)) return "—";
  const m = Math.max(0, Math.round(mins));
  if (m < 60) return `${m} min`;
  const hrs = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${hrs}h ${rem}m` : `${hrs}h`;
};

export const activeForText = (activeTime: string): string => {
  const t = new Date(activeTime).getTime();
  if (!t) return "—";
  return durationMinsText((Date.now() - t) / 60000);
};

// query[0] rows carry durationMins (accurate span); live/active-now rows fall back to now - activeTime
export const faultDuration = (f: Fault): string =>
  f.durationMins != null ? durationMinsText(f.durationMins) : activeForText(f.activeTime);

export const csvescape = (s: string) => `"${String(s ?? "").replace(/"/g, '""')}"`;