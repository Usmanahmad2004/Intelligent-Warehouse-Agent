// bot/testing.ts, dummy faults + site resolution for the /test commands
import { Fault, SiteConfig, sites, siteList } from "../faults.config";
import { getSubs } from "../services/subscriptions";

// build a fake fault for testing card rendering, picks a real location for the site
export const makeDummyFault = (site: SiteConfig, i = 0): Fault => ({
  id: `TEST-${1000 + i}`,
  name: `Test Fault ${i + 1}`,
  location: site.locations[i % site.locations.length] || "—",
  severity: String((i % 3) + 1),
  activeTime: new Date(Date.now() - (i + 1) * 7 * 60000).toISOString(),
  message: "dummy fault for testing",
  raw: {},
});

// raw shaped payload for pushing a dummy through the real ingest path
export const makeDummyRaw = (site: SiteConfig, i = 0): Record<string, any> => ({
  site: site.key,
  faultCode: `TEST-${1000 + i}`,
  fault: `Test Fault ${i + 1}`,
  area: site.locations[i % site.locations.length] || "",
  severity: String((i % 3) + 1),
  activeTime: new Date(Date.now() - (i + 1) * 7 * 60000).toISOString(),
  message: "dummy fault for testing",
});

// which site a /test command should use, from an arg, your sub, or the first site
export const resolveTestSite = (arg: string, conv: string): SiteConfig => {
  const a = arg.trim().toLowerCase();
  if (a) {
    if (sites[a]) return sites[a];
    const byName = siteList.find(s => s.name.toLowerCase() === a);
    if (byName) return byName;
  }
  const sub = getSubs().find(s => s.conv === conv);
  if (sub && sites[sub.site]) return sites[sub.site];
  return siteList[0];
};