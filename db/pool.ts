// db/pool.ts, per-site connection pool cache
import sql from "mssql";
import { SiteConfig } from "../faults.config";

// db/pool.ts
const dbconfigfor = (site: { key: string }): sql.config => ({
  server:   process.env[`${site.key}_db_host`]!,
  database: process.env[`${site.key}_db_name`]!,
  user:     process.env[`${site.key}_db_user`]!,
  password: process.env[`${site.key}_db_pass`]!,
  options: { encrypt: false, trustServerCertificate: true },
});

const pools: Record<string, sql.ConnectionPool> = {};

export const getpool = async (site: { key: string }): Promise<sql.ConnectionPool> => {
  const existing = pools[site.key];
  if (existing && existing.connected) return existing;
  const p = await new sql.ConnectionPool(dbconfigfor(site)).connect();
  pools[site.key] = p;
  return p;
};