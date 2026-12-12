create table dbo.sites (
    sitekey        varchar(50)   not null primary key,
    displayname    nvarchar(100) not null,
    enabled        bit           not null default 1,
    faultscredref  varchar(200)  null,  -- key vault secret NAME, never the credential
    tpcredref      varchar(200)  null,  -- null = reuse faultscredref
    currentversion int           not null default 0,
    updatedat      datetime2     not null default sysutcdatetime(),
    updatedby      nvarchar(100) not null
);
go