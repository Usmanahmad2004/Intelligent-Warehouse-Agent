create table dbo.site_versions (
    versionid    int identity(1,1) primary key,
    sitekey      varchar(50)   not null references dbo.sites(sitekey),
    version      int           not null,
    faultsconfig nvarchar(max) not null,  -- json: fieldMap, locations, severityLabels, teamByLocation, defaultTeam
    tpconfig     nvarchar(max) null,      -- json: system, metrics, aliases, locations
    queries      nvarchar(max) not null,  -- json: { faults: [{label, sql}], throughput: sql | null }
    comment      nvarchar(400) null,
    changedby    nvarchar(100) not null,
    changedat    datetime2     not null default sysutcdatetime(),
    constraint uq_site_version unique (sitekey, version),
    constraint ck_faultsconfig_json check (isjson(faultsconfig) = 1),
    constraint ck_tpconfig_json check (tpconfig is null or isjson(tpconfig) = 1),
    constraint ck_queries_json check (isjson(queries) = 1)
);
go