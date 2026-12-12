create table dbo.site_audit (
    auditid int identity(1,1) primary key,
    sitekey varchar(50)   not null,
    action  varchar(50)   not null,  -- created | config_saved | rollback | credential_set | enabled | disabled | test_run
    detail  nvarchar(400) null,
    actor   nvarchar(100) not null,
    at      datetime2     not null default sysutcdatetime()
);
go
 
create index ix_site_audit_site on dbo.site_audit (sitekey, at desc);
go