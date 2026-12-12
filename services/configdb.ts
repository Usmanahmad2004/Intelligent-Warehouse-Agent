// services/configdb.ts
// storage for the config system, two backends picked by env:
//   CONFIG_DB_CONN set -> sql server (on-prem or azure, same code)
//   otherwise          -> sqlite file at CONFIG_SQLITE_PATH or ./data/config.db
// everything above this layer (configservice, admin routes) is backend-agnostic

import fs from "fs";
import path from "path";
import mssql from "mssql";

export interface CurrentSite {
  sitekey: string;
  displayname: string;
  enabled: boolean;
  currentversion: number;
  faultsconfig: string;      // json text
  tpconfig: string | null;   // json text
  queries: string;           // json text
  faultscred_enc: string | null;
  tpcred_enc: string | null;
  changedby?: string;
  changedat?: string;
}

export interface VersionBody {
  faultsconfig: any;
  tpconfig?: any;
  queries: any;
  comment?: string | null;
  enabled?: boolean;
}

export interface ListRow {
  sitekey: string; displayname: string; enabled: boolean; currentversion: number;
  updatedat: string; updatedby: string; hasfaultscred: number; hastpcred: number;
}

export interface HistoryRow { action: string; detail: string | null; comment: string | null; actor: string; at: string }

interface Store {
  listsites(): Promise<ListRow[]>;
  current(key: string): Promise<CurrentSite | null>;
  allcurrent(): Promise<CurrentSite[]>;
  create(key: string, name: string, actor: string, body: VersionBody, enabled: boolean): Promise<number>;
  save(key: string, actor: string, body: VersionBody): Promise<number>;
  version(key: string, v: number): Promise<{ faultsconfig: string; tpconfig: string | null; queries: string } | null>;
  setcred(key: string, domain: "faults" | "tp", blob: string, actor: string): Promise<void>;
  getcred(key: string): Promise<{ faults: string | null; tp: string | null }>;
  audit(key: string, action: string, actor: string, detail?: string): Promise<void>;
  history(key: string): Promise<HistoryRow[]>;
}

// ---------------- sqlite backend (zero-install default) ----------------

const sqliteschema = `
create table if not exists sites (
  sitekey text primary key, displayname text not null, enabled integer not null default 1,
  faultscred_enc text, tpcred_enc text, currentversion integer not null default 0,
  updatedat text not null default (datetime('now')), updatedby text not null
);
create table if not exists site_versions (
  versionid integer primary key autoincrement, sitekey text not null, version integer not null,
  faultsconfig text not null, tpconfig text, queries text not null, comment text,
  changedby text not null, changedat text not null default (datetime('now')),
  unique (sitekey, version)
);
create table if not exists site_audit (
  auditid integer primary key autoincrement, sitekey text not null, action text not null,
  detail text, actor text not null, at text not null default (datetime('now'))
);
create index if not exists ix_site_audit_site on site_audit (sitekey, at desc);
`;

function sqlitestore(): Store {
  const Database = require("better-sqlite3");
  const file = process.env.CONFIG_SQLITE_PATH ?? path.join(process.cwd(), "data", "config.db");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.exec(sqliteschema);

  const tocurrent = (r: any): CurrentSite => ({
    sitekey: r.sitekey, displayname: r.displayname, enabled: !!r.enabled, currentversion: r.currentversion,
    faultsconfig: r.faultsconfig, tpconfig: r.tpconfig ?? null, queries: r.queries,
    faultscred_enc: r.faultscred_enc ?? null, tpcred_enc: r.tpcred_enc ?? null,
    changedby: r.changedby, changedat: r.changedat,
  });

  const currentq = `
    select s.*, v.faultsconfig, v.tpconfig, v.queries, v.changedby, v.changedat
    from sites s join site_versions v on v.sitekey = s.sitekey and v.version = s.currentversion`;

  const insertversion = db.prepare(
    "insert into site_versions (sitekey, version, faultsconfig, tpconfig, queries, comment, changedby) values (?, ?, ?, ?, ?, ?, ?)");
  const bumppointer = db.prepare(
    "update sites set currentversion = ?, enabled = coalesce(?, enabled), updatedat = datetime('now'), updatedby = ? where sitekey = ?");

  const savetx = db.transaction((key: string, actor: string, body: VersionBody) => {
    const cur = db.prepare("select currentversion from sites where sitekey = ?").get(key);
    if (!cur) throw new Error("unknown site");
    const v = cur.currentversion + 1;
    insertversion.run(key, v, JSON.stringify(body.faultsconfig), body.tpconfig ? JSON.stringify(body.tpconfig) : null,
      JSON.stringify(body.queries), body.comment ?? null, actor);
    bumppointer.run(v, body.enabled === undefined ? null : (body.enabled ? 1 : 0), actor, key);
    return v;
  });

  const createtx = db.transaction((key: string, name: string, actor: string, body: VersionBody, enabled: boolean) => {
    db.prepare("insert into sites (sitekey, displayname, enabled, currentversion, updatedby) values (?, ?, ?, 1, ?)")
      .run(key, name, enabled ? 1 : 0, actor);
    insertversion.run(key, 1, JSON.stringify(body.faultsconfig), body.tpconfig ? JSON.stringify(body.tpconfig) : null,
      JSON.stringify(body.queries), body.comment ?? "created", actor);
    return 1;
  });

  return {
    async listsites() {
      return db.prepare(`
        select sitekey, displayname, enabled, currentversion, updatedat, updatedby,
               case when faultscred_enc is null then 0 else 1 end as hasfaultscred,
               case when tpcred_enc is null then 0 else 1 end as hastpcred
        from sites order by displayname`).all()
        .map((r: any) => ({ ...r, enabled: !!r.enabled }));
    },
    async current(key) {
      const r = db.prepare(`${currentq} where s.sitekey = ?`).get(key);
      return r ? tocurrent(r) : null;
    },
    async allcurrent() {
      return db.prepare(`${currentq} where s.enabled = 1 order by s.displayname`).all().map(tocurrent);
    },
    async create(key, name, actor, body, enabled) { return createtx(key, name, actor, body, enabled); },
    async save(key, actor, body) { return savetx(key, actor, body); },
    async version(key, v) {
      return db.prepare("select faultsconfig, tpconfig, queries from site_versions where sitekey = ? and version = ?").get(key, v) ?? null;
    },
    async setcred(key, domain, blob, actor) {
      const col = domain === "tp" ? "tpcred_enc" : "faultscred_enc";
      db.prepare(`update sites set ${col} = ?, updatedat = datetime('now'), updatedby = ? where sitekey = ?`).run(blob, actor, key);
    },
    async getcred(key) {
      const r = db.prepare("select faultscred_enc, tpcred_enc from sites where sitekey = ?").get(key);
      return { faults: r?.faultscred_enc ?? null, tp: r?.tpcred_enc ?? null };
    },
    async audit(key, action, actor, detail) {
      db.prepare("insert into site_audit (sitekey, action, detail, actor) values (?, ?, ?, ?)").run(key, action, detail ?? null, actor);
    },
    async history(key) {
      return db.prepare(`
        select 'config_saved' as action, cast(version as text) as detail, comment, changedby as actor, changedat as at
        from site_versions where sitekey = ?
        union all
        select action, detail, null, actor, at from site_audit where sitekey = ?
        order by at desc`).all(key, key);
    },
  };
}

// ---------------- sql server backend (plan A / future) ----------------

function mssqlstore(): Store {
  let pool: mssql.ConnectionPool | null = null;
  const db = async () => pool ?? (pool = await new mssql.ConnectionPool(process.env.CONFIG_DB_CONN!).connect());

  const currentq = `
    select s.sitekey, s.displayname, s.enabled, s.currentversion, s.faultscred_enc, s.tpcred_enc,
           v.faultsconfig, v.tpconfig, v.queries, v.changedby, v.changedat
    from sites s join site_versions v on v.sitekey = s.sitekey and v.version = s.currentversion`;

  const insertsql = "insert into site_versions (sitekey, version, faultsconfig, tpconfig, queries, comment, changedby) values (@k, @v, @fc, @tc, @q, @c, @u)";

  const bindversion = (r: mssql.Request, key: string, v: number, body: VersionBody, actor: string) => r
    .input("k", mssql.VarChar(50), key)
    .input("v", mssql.Int, v)
    .input("fc", mssql.NVarChar(mssql.MAX), JSON.stringify(body.faultsconfig))
    .input("tc", mssql.NVarChar(mssql.MAX), body.tpconfig ? JSON.stringify(body.tpconfig) : null)
    .input("q", mssql.NVarChar(mssql.MAX), JSON.stringify(body.queries))
    .input("c", mssql.NVarChar(400), body.comment ?? null)
    .input("u", mssql.NVarChar(100), actor);

  return {
    async listsites() {
      const rs = await (await db()).request().query(`
        select sitekey, displayname, enabled, currentversion, updatedat, updatedby,
               case when faultscred_enc is null then 0 else 1 end as hasfaultscred,
               case when tpcred_enc is null then 0 else 1 end as hastpcred
        from sites order by displayname`);
      return rs.recordset;
    },
    async current(key) {
      const rs = await (await db()).request().input("k", mssql.VarChar(50), key).query(`${currentq} where s.sitekey = @k`);
      return rs.recordset[0] ?? null;
    },
    async allcurrent() {
      const rs = await (await db()).request().query(`${currentq} where s.enabled = 1 order by s.displayname`);
      return rs.recordset;
    },
    async create(key, name, actor, body, enabled) {
      const tx = new mssql.Transaction(await db());
      await tx.begin();
      try {
        await new mssql.Request(tx)
          .input("k", mssql.VarChar(50), key).input("n", mssql.NVarChar(100), name)
          .input("e", mssql.Bit, enabled ? 1 : 0).input("u", mssql.NVarChar(100), actor)
          .query("insert into sites (sitekey, displayname, enabled, currentversion, updatedby) values (@k, @n, @e, 1, @u)");
        await bindversion(new mssql.Request(tx), key, 1, { ...body, comment: body.comment ?? "created" }, actor).query(insertsql);
        await tx.commit();
        return 1;
      } catch (e) { await tx.rollback(); throw e; }
    },
    async save(key, actor, body) {
      const tx = new mssql.Transaction(await db());
      await tx.begin();
      try {
        const cur = await new mssql.Request(tx).input("k", mssql.VarChar(50), key)
          .query("select currentversion from sites with (updlock, holdlock) where sitekey = @k");
        if (!cur.recordset.length) throw new Error("unknown site");
        const v = cur.recordset[0].currentversion + 1;
        await bindversion(new mssql.Request(tx), key, v, body, actor).query(insertsql);
        await new mssql.Request(tx)
          .input("k", mssql.VarChar(50), key).input("v", mssql.Int, v)
          .input("e", mssql.Bit, body.enabled === undefined ? null : (body.enabled ? 1 : 0))
          .input("u", mssql.NVarChar(100), actor)
          .query("update sites set currentversion = @v, enabled = isnull(@e, enabled), updatedat = sysutcdatetime(), updatedby = @u where sitekey = @k");
        await tx.commit();
        return v;
      } catch (e) { await tx.rollback(); throw e; }
    },
    async version(key, v) {
      const rs = await (await db()).request()
        .input("k", mssql.VarChar(50), key).input("v", mssql.Int, v)
        .query("select faultsconfig, tpconfig, queries from site_versions where sitekey = @k and version = @v");
      return rs.recordset[0] ?? null;
    },
    async setcred(key, domain, blob, actor) {
      const col = domain === "tp" ? "tpcred_enc" : "faultscred_enc";
      await (await db()).request()
        .input("k", mssql.VarChar(50), key).input("b", mssql.NVarChar(mssql.MAX), blob).input("u", mssql.NVarChar(100), actor)
        .query(`update sites set ${col} = @b, updatedat = sysutcdatetime(), updatedby = @u where sitekey = @k`);
    },
    async getcred(key) {
      const rs = await (await db()).request().input("k", mssql.VarChar(50), key)
        .query("select faultscred_enc, tpcred_enc from sites where sitekey = @k");
      const r = rs.recordset[0];
      return { faults: r?.faultscred_enc ?? null, tp: r?.tpcred_enc ?? null };
    },
    async audit(key, action, actor, detail) {
      await (await db()).request()
        .input("k", mssql.VarChar(50), key).input("a", mssql.VarChar(50), action)
        .input("d", mssql.NVarChar(400), detail ?? null).input("u", mssql.NVarChar(100), actor)
        .query("insert into site_audit (sitekey, action, detail, actor) values (@k, @a, @d, @u)");
    },
    async history(key) {
      const rs = await (await db()).request().input("k", mssql.VarChar(50), key).query(`
        select 'config_saved' as action, cast(version as nvarchar(20)) as detail, comment, changedby as actor, changedat as at
        from site_versions where sitekey = @k
        union all
        select action, detail, null, actor, at from site_audit where sitekey = @k
        order by at desc`);
      return rs.recordset;
    },
  };
}

export const store: Store = process.env.CONFIG_DB_CONN ? mssqlstore() : sqlitestore();