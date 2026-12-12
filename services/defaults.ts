// services/defaults.ts, per-conversation default site.

import fs from "fs";
import path from "path";

const file = process.env.defaults_file ?? path.resolve(process.cwd(), "defaults.json");

let cache: Record<string, string> | null = null;

const load = (): Record<string, string> => {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { cache = {}; }
  return cache!;
};

const save = () => {
  try { fs.writeFileSync(file, JSON.stringify(cache ?? {}, null, 2)); }
  catch (err: any) { console.error("[defaults] save failed:", err.message); }
};

export const getdefaultsite = (conv: string): string | null => load()[conv] ?? null;

export const setdefaultsite = (conv: string, sitekey: string) => {
  load()[conv] = sitekey;
  save();
};

export const cleardefaultsite = (conv: string) => {
  delete load()[conv];
  save();
};