// configs/riverside_faults.config.ts
// everything specific to riverside, schema + locations + routing
import type { SiteConfig } from "../../faults.config";

export const riverside: SiteConfig = {
  key: "riverside",
  name: "Riverside",

  fieldMap: {
    id:         ["faultCode", "fault_code", "code", "id"],
    name:       ["fault", "faultName", "name"],
    location:   ["area", "location", "operatingArea", "operating_area", "zone"],
    severity:   ["severity", "sev", "priority"],
    activeTime: ["activeTime", "active_time", "timestamp", "startTime"],
    message:    ["message", "msg", "description"],
  },

  locations: [
    "Inbound",
    "ASRS",
    "Delayering",
    "Sorter",
    "DMS",
    "Palletizers",
    "P&H",
    "Shipping",
  ],

  severityLabels:  [
    "",
    "",
    ],

  teamByLocation: {
    Receiving: "Maintenance",
    ASRS: "Controls",
    Shipping: "Maintenance",
  },
  defaultTeam: "Maintenance",
  faultquery: [`
        select al.Area id, al.Source name, CASE
   -- PACK AND HOLD
   WHEN al.relatedvalue01 IN ('ASRS_Buffer', 'ASRS_Buffer_SRM10', 'ASRS_Buffer_SRM9') THEN 'P&H'
   -- HIGHBAY
   WHEN al.relatedvalue01 IN ('ASRS_Highbay', 'ASRS_Highbay_SRM01', 'ASRS_Highbay_SRM2', 'ASRS_Highbay_SRM3', 'ASRS_Highbay_SRM4', 'ASRS_Highbay_SRM5', 'ASRS_Highbay_SRM6', 'ASRS_Highbay_SRM7', 'ASRS_Highbay_SRM8') THEN 'Highbay'
   -- SHIPPING
   WHEN al.relatedvalue01 IN ('ASRS_Highbay_ASRS_Buffer', 'Shipping_Level_1', 'Shipping_Level_1_DMS_Outbound_Level_2', 'Shipping_Level_1_RP23', 'Shipping_Level_1_RP25', 'Shipping_Level_1_RP27', 'Shipping_Level_1_RP29', 'Shipping_Level_1_Shipping_Level_3', 'Shipping_Level_3', 'Shipping_Level_3_RP42', 'Shipping_Level_3_RP43', 'Shipping_Level_3_RP44', 'Shipping_Level_3_RP45', 'Shipping_Level_3_RP46', 'Shipping_Level_3_RP47', 'Shipping_Level_3_RP48', 'Shipping_Level_3_RP49') THEN 'Shipping'
   -- ETL
   WHEN al.relatedvalue01 IN ('Delayer_and_Traying_EmptyTrayStack', 'Delayer_and_Traying_Lift231', 'Delayer_and_Traying_Lift232', 'Delayer_and_Traying_Lift331', 'Delayer_and_Traying_Lift332', 'Delayer_and_Traying_Lift333', 'Delayer_and_Traying_Lift334', 'DMS_Outbound_Level_2_EmptyTray', 'DMS_Outbound_Level_4_EmptyTray') THEN 'ETL'
   -- PALLETIZING
   WHEN al.relatedvalue01 IN ('DMS_Outbound_Level_2_DT22', 'DMS_Outbound_Level_2_DT23', 'DMS_Outbound_Level_2_DT24', 'DMS_Outbound_Level_2_DT25', 'DMS_Outbound_Level_2_DT26', 'DMS_Outbound_Level_2_DT27', 'DMS_Outbound_Level_2_DT28', 'DMS_Outbound_Level_2_DT29', 'DMS_Outbound_Level_2_RP22', 'DMS_Outbound_Level_2_RP23', 'DMS_Outbound_Level_2_RP24', 'DMS_Outbound_Level_2_RP25', 'DMS_Outbound_Level_2_RP26', 'DMS_Outbound_Level_2_RP27', 'DMS_Outbound_Level_2_RP28', 'DMS_Outbound_Level_2_RP29', 'DMS_Outbound_Level_4', 'DMS_Outbound_Level_4_DT42', 'DMS_Outbound_Level_4_DT43', 'DMS_Outbound_Level_4_DT44', 'DMS_Outbound_Level_4_DT45', 'DMS_Outbound_Level_4_DT46', 'DMS_Outbound_Level_4_DT47', 'DMS_Outbound_Level_4_DT48', 'DMS_Outbound_Level_4_DT49', 'DMS_Outbound_Level_4_RP42', 'DMS_Outbound_Level_4_RP43', 'DMS_Outbound_Level_4_RP44', 'DMS_Outbound_Level_4_RP45', 'DMS_Outbound_Level_4_RP46', 'DMS_Outbound_Level_4_RP47', 'DMS_Outbound_Level_4_RP48', 'DMS_Outbound_Level_4_RP49') THEN 'Palletizing'
   -- DMS
   WHEN al.relatedvalue01 IN ('DMS2', 'DMS3', 'DMS4', 'DMS5', 'DMS6', 'DMS7', 'DMS8', 'DMS9') THEN 'DMS'
   -- DEPALLETIZING
   WHEN al.relatedvalue01 = 'Goods_Inbound_Delayer_and_Traying' AND al.Message LIKE '%ADP%' THEN 'Depalletizing'
   WHEN al.relatedvalue01 = 'Goods_Inbound_Delayer_and_Traying' AND al.Message LIKE '%MDP%' THEN 'Depalletizing'
   WHEN al.relatedvalue01 = 'Delayer_and_Traying' THEN 'Depalletizing'
   -- INBOUND
   WHEN al.relatedvalue01 = 'Goods_Inbound' AND al.Message NOT LIKE '%ADP%' AND al.Message NOT LIKE '%MDP%' THEN 'Inbound'
   -- ROUTING
   WHEN al.relatedvalue01 = 'Routing' THEN 'Sorter'
   ELSE 'Other'
END AS location, al.Severity severity, al.ActiveTime activetime, 
ltrim(stuff(al.message, 1, charindex(' ', al.message + ' '), '')) as message,
cast(datediff(second, al.activetime, coalesce(clr.eventtime, getdate())) as float)/60.0 as durationMins
from Alarmlog al
outer apply (
    select top 1 c.eventtime
    from Alarmlog c
    where c.activetime = al.activetime
      and c.message = al.message
      and c.conditionactive = 0
    order by c.eventtime asc
) clr
where 
  (@location is null or ( CASE
   -- PACK AND HOLD
   WHEN al.relatedvalue01 IN ('ASRS_Buffer', 'ASRS_Buffer_SRM10', 'ASRS_Buffer_SRM9') THEN 'P&H'
   -- HIGHBAY
   WHEN al.relatedvalue01 IN ('ASRS_Highbay', 'ASRS_Highbay_SRM01', 'ASRS_Highbay_SRM2', 'ASRS_Highbay_SRM3', 'ASRS_Highbay_SRM4', 'ASRS_Highbay_SRM5', 'ASRS_Highbay_SRM6', 'ASRS_Highbay_SRM7', 'ASRS_Highbay_SRM8') THEN 'Highbay'
   -- SHIPPING
   WHEN al.relatedvalue01 IN ('ASRS_Highbay_ASRS_Buffer', 'Shipping_Level_1', 'Shipping_Level_1_DMS_Outbound_Level_2', 'Shipping_Level_1_RP23', 'Shipping_Level_1_RP25', 'Shipping_Level_1_RP27', 'Shipping_Level_1_RP29', 'Shipping_Level_1_Shipping_Level_3', 'Shipping_Level_3', 'Shipping_Level_3_RP42', 'Shipping_Level_3_RP43', 'Shipping_Level_3_RP44', 'Shipping_Level_3_RP45', 'Shipping_Level_3_RP46', 'Shipping_Level_3_RP47', 'Shipping_Level_3_RP48', 'Shipping_Level_3_RP49') THEN 'Shipping'
   -- ETL
   WHEN al.relatedvalue01 IN ('Delayer_and_Traying_EmptyTrayStack', 'Delayer_and_Traying_Lift231', 'Delayer_and_Traying_Lift232', 'Delayer_and_Traying_Lift331', 'Delayer_and_Traying_Lift332', 'Delayer_and_Traying_Lift333', 'Delayer_and_Traying_Lift334', 'DMS_Outbound_Level_2_EmptyTray', 'DMS_Outbound_Level_4_EmptyTray') THEN 'ETL'
   -- PALLETIZING
   WHEN al.relatedvalue01 IN ('DMS_Outbound_Level_2_DT22', 'DMS_Outbound_Level_2_DT23', 'DMS_Outbound_Level_2_DT24', 'DMS_Outbound_Level_2_DT25', 'DMS_Outbound_Level_2_DT26', 'DMS_Outbound_Level_2_DT27', 'DMS_Outbound_Level_2_DT28', 'DMS_Outbound_Level_2_DT29', 'DMS_Outbound_Level_2_RP22', 'DMS_Outbound_Level_2_RP23', 'DMS_Outbound_Level_2_RP24', 'DMS_Outbound_Level_2_RP25', 'DMS_Outbound_Level_2_RP26', 'DMS_Outbound_Level_2_RP27', 'DMS_Outbound_Level_2_RP28', 'DMS_Outbound_Level_2_RP29', 'DMS_Outbound_Level_4', 'DMS_Outbound_Level_4_DT42', 'DMS_Outbound_Level_4_DT43', 'DMS_Outbound_Level_4_DT44', 'DMS_Outbound_Level_4_DT45', 'DMS_Outbound_Level_4_DT46', 'DMS_Outbound_Level_4_DT47', 'DMS_Outbound_Level_4_DT48', 'DMS_Outbound_Level_4_DT49', 'DMS_Outbound_Level_4_RP42', 'DMS_Outbound_Level_4_RP43', 'DMS_Outbound_Level_4_RP44', 'DMS_Outbound_Level_4_RP45', 'DMS_Outbound_Level_4_RP46', 'DMS_Outbound_Level_4_RP47', 'DMS_Outbound_Level_4_RP48', 'DMS_Outbound_Level_4_RP49') THEN 'Palletizing'
   -- DMS
   WHEN al.relatedvalue01 IN ('DMS2', 'DMS3', 'DMS4', 'DMS5', 'DMS6', 'DMS7', 'DMS8', 'DMS9') THEN 'DMS'
   -- DEPALLETIZING
   WHEN al.relatedvalue01 = 'Goods_Inbound_Delayer_and_Traying' AND al.Message LIKE '%ADP%' THEN 'Depalletizing'
   WHEN al.relatedvalue01 = 'Goods_Inbound_Delayer_and_Traying' AND al.Message LIKE '%MDP%' THEN 'Depalletizing'
   WHEN al.relatedvalue01 = 'Delayer_and_Traying' THEN 'Depalletizing'
   -- INBOUND
   WHEN al.relatedvalue01 = 'Goods_Inbound' AND al.Message NOT LIKE '%ADP%' AND al.Message NOT LIKE '%MDP%' THEN 'Inbound'
   -- ROUTING
   WHEN al.relatedvalue01 = 'Routing' THEN 'Sorter' else 'Other' end) = @location)
  and al.severity > 450 and al.severity < 700
  and al.conditionactive = 1
  and al.message not like '%Maintenance%'
  and clr.eventtime > al.activetime
  and al.activetime >= dateadd(minute, -@minsback, getdate())
  and al.activetime <  dateadd(minute, -@minsto, getdate())
      `,
     `
  with paired as (
    select
      cast(al.activetime as date) as faultdate,
      cast(datediff(second, al.activetime, coalesce(clr.eventtime, getdate())) as float)/60 as durationmins
    from Alarmlog al
    outer apply (
      select top 1 c.eventtime
      from Alarmlog c
      where c.activetime = al.activetime
        and c.message = al.message
        and c.conditionactive = 0
      order by c.eventtime asc
    ) clr
    where al.activetime >= @from and al.activetime < @to
      and al.conditionactive = 1
      and al.severity > 450 and al.severity < 700
      and al.message not like '%Maintenance%'
      and clr.eventtime > al.activetime
      and (@location is null or al.relatedvalue01 = @location)
      and (@severity is null or al.severity = @severity)
      and (@machine is null or (case when al.source like 'U%' then al.relatedvalue15
                                     when al.source like 'RP%' then left(al.source, 4)
                                     when charindex('_', al.source) > 0 then left(al.source, charindex('_', al.source) - 1)
                                     when charindex('.', al.source) > 0 then left(al.source, charindex('.', al.source) - 1)
                                     else al.source end) = @machine)
      and (@message is null or al.message = @message)
  )
  select faultdate,
         count(*) as faultcount,
         round(sum(durationmins), 1) as durationminutes
  from paired
  group by faultdate
  order by faultdate
`
    ,
     `
  with paired as (
    select
      (case when al.source like 'U%' then al.relatedvalue15
            when al.source like 'RP%' then left(al.source, 4)
            when charindex('_', al.source) > 0 then left(al.source, charindex('_', al.source) - 1)
            when charindex('.', al.source) > 0 then left(al.source, charindex('.', al.source) - 1)
            else al.source end) as name,
      cast(datediff(second, al.activetime, coalesce(clr.eventtime, getdate())) as float)/60 as durationmins
    from Alarmlog al
    outer apply (
      select top 1 c.eventtime
      from Alarmlog c
      where c.activetime = al.activetime
        and c.message = al.message
        and c.conditionactive = 0
      order by c.eventtime asc
    ) clr
    where al.activetime >= @from and al.activetime < @to
      and al.conditionactive = 1
      and al.severity > 450 and al.severity < 700
      and al.message not like '%Maintenance%'
      and clr.eventtime > al.activetime
      and (@location is null or al.relatedvalue01 = @location)
      and (@severity is null or al.severity = @severity)
  )
  select top (@top)
         name,
         count(*) as faultcount,
         round(sum(durationmins), 1) as durationminutes
  from paired
  group by name
  order by durationminutes desc
`
    
    ,
`
  with paired as (
    select
      al.message as name,
      cast(datediff(second, al.activetime, coalesce(clr.eventtime, getdate())) as float)/60 as durationmins
    from Alarmlog al
    outer apply (
      select top 1 c.eventtime
      from Alarmlog c
      where c.activetime = al.activetime
        and c.message = al.message
        and c.conditionactive = 0
      order by c.eventtime asc
    ) clr
    where al.activetime >= @from and al.activetime < @to
      and al.conditionactive = 1
      and al.severity > 450 and al.severity < 700
      and al.message not like '%Maintenance%'
      and clr.eventtime > al.activetime
      and (@location is null or al.relatedvalue01 = @location)
      and (@severity is null or al.severity = @severity)
      and (@machine is null or (case when al.source like 'U%' then al.relatedvalue15
                                     when al.source like 'RP%' then left(al.source, 4)
                                     when charindex('_', al.source) > 0 then left(al.source, charindex('_', al.source) - 1)
                                     when charindex('.', al.source) > 0 then left(al.source, charindex('.', al.source) - 1)
                                     else al.source end) = @machine)
  )
  select top (@top)
         name,
         count(*) as faultcount,
         round(sum(durationmins), 1) as durationminutes
  from paired
  group by name
  order by durationminutes desc
`
    ,
    `
        select al.Area id, al.Source name, CASE
   -- PACK AND HOLD
   WHEN al.relatedvalue01 IN ('ASRS_Buffer', 'ASRS_Buffer_SRM10', 'ASRS_Buffer_SRM9') THEN 'P&H'
   -- HIGHBAY
   WHEN al.relatedvalue01 IN ('ASRS_Highbay', 'ASRS_Highbay_SRM01', 'ASRS_Highbay_SRM2', 'ASRS_Highbay_SRM3', 'ASRS_Highbay_SRM4', 'ASRS_Highbay_SRM5', 'ASRS_Highbay_SRM6', 'ASRS_Highbay_SRM7', 'ASRS_Highbay_SRM8') THEN 'Highbay'
   -- SHIPPING
   WHEN al.relatedvalue01 IN ('ASRS_Highbay_ASRS_Buffer', 'Shipping_Level_1', 'Shipping_Level_1_DMS_Outbound_Level_2', 'Shipping_Level_1_RP23', 'Shipping_Level_1_RP25', 'Shipping_Level_1_RP27', 'Shipping_Level_1_RP29', 'Shipping_Level_1_Shipping_Level_3', 'Shipping_Level_3', 'Shipping_Level_3_RP42', 'Shipping_Level_3_RP43', 'Shipping_Level_3_RP44', 'Shipping_Level_3_RP45', 'Shipping_Level_3_RP46', 'Shipping_Level_3_RP47', 'Shipping_Level_3_RP48', 'Shipping_Level_3_RP49') THEN 'Shipping'
   -- ETL
   WHEN al.relatedvalue01 IN ('Delayer_and_Traying_EmptyTrayStack', 'Delayer_and_Traying_Lift231', 'Delayer_and_Traying_Lift232', 'Delayer_and_Traying_Lift331', 'Delayer_and_Traying_Lift332', 'Delayer_and_Traying_Lift333', 'Delayer_and_Traying_Lift334', 'DMS_Outbound_Level_2_EmptyTray', 'DMS_Outbound_Level_4_EmptyTray') THEN 'ETL'
   -- PALLETIZING
   WHEN al.relatedvalue01 IN ('DMS_Outbound_Level_2_DT22', 'DMS_Outbound_Level_2_DT23', 'DMS_Outbound_Level_2_DT24', 'DMS_Outbound_Level_2_DT25', 'DMS_Outbound_Level_2_DT26', 'DMS_Outbound_Level_2_DT27', 'DMS_Outbound_Level_2_DT28', 'DMS_Outbound_Level_2_DT29', 'DMS_Outbound_Level_2_RP22', 'DMS_Outbound_Level_2_RP23', 'DMS_Outbound_Level_2_RP24', 'DMS_Outbound_Level_2_RP25', 'DMS_Outbound_Level_2_RP26', 'DMS_Outbound_Level_2_RP27', 'DMS_Outbound_Level_2_RP28', 'DMS_Outbound_Level_2_RP29', 'DMS_Outbound_Level_4', 'DMS_Outbound_Level_4_DT42', 'DMS_Outbound_Level_4_DT43', 'DMS_Outbound_Level_4_DT44', 'DMS_Outbound_Level_4_DT45', 'DMS_Outbound_Level_4_DT46', 'DMS_Outbound_Level_4_DT47', 'DMS_Outbound_Level_4_DT48', 'DMS_Outbound_Level_4_DT49', 'DMS_Outbound_Level_4_RP42', 'DMS_Outbound_Level_4_RP43', 'DMS_Outbound_Level_4_RP44', 'DMS_Outbound_Level_4_RP45', 'DMS_Outbound_Level_4_RP46', 'DMS_Outbound_Level_4_RP47', 'DMS_Outbound_Level_4_RP48', 'DMS_Outbound_Level_4_RP49') THEN 'Palletizing'
   -- DMS
   WHEN al.relatedvalue01 IN ('DMS2', 'DMS3', 'DMS4', 'DMS5', 'DMS6', 'DMS7', 'DMS8', 'DMS9') THEN 'DMS'
   -- DEPALLETIZING
   WHEN al.relatedvalue01 = 'Goods_Inbound_Delayer_and_Traying' AND al.Message LIKE '%ADP%' THEN 'Depalletizing'
   WHEN al.relatedvalue01 = 'Goods_Inbound_Delayer_and_Traying' AND al.Message LIKE '%MDP%' THEN 'Depalletizing'
   WHEN al.relatedvalue01 = 'Delayer_and_Traying' THEN 'Depalletizing'
   -- INBOUND
   WHEN al.relatedvalue01 = 'Goods_Inbound' AND al.Message NOT LIKE '%ADP%' AND al.Message NOT LIKE '%MDP%' THEN 'Inbound'
   -- ROUTING
   WHEN al.relatedvalue01 = 'Routing' THEN 'Routing'
   -- SYSTEM STATUS: STARVED BLOCKED
   WHEN al.relatedvalue01 = 'Starved_Blocked' AND (al.Message LIKE '%3RD FLOOR ETL TRUNKLINE%' OR al.Message LIKE '%Lift 3%') THEN 'ETL'
   WHEN al.relatedvalue01 = 'Starved_Blocked' AND (al.Message LIKE '%DT%' OR al.Message LIKE '%RP%') THEN 'Palletizing'
   WHEN al.relatedvalue01 = 'Starved_Blocked' AND (al.Message LIKE '%SRM09%' OR al.Message LIKE '%SRM10%') THEN 'P&H'
   WHEN al.relatedvalue01 = 'Starved_Blocked' AND al.Message LIKE '%SRM%' AND (al.Message NOT LIKE '%SRM09%' OR al.Message NOT LIKE '%SRM10%') THEN 'Highbay'
   WHEN al.relatedvalue01 = 'Starved_Blocked' AND al.Message LIKE '%TAKEAWAY%' THEN 'Routing'
   WHEN al.relatedvalue01 = 'Starved_Blocked' AND (al.Message LIKE '%TOPPY%' OR al.Message LIKE '%INBOUND%' OR al.Message LIKE '%NP99%' OR al.Message LIKE '%PCTA%') THEN 'Inbound'
   WHEN al.relatedvalue01 = 'Starved_Blocked' AND (al.Message LIKE '%TRAYING%' OR al.Message LIKE '%PCDE%') THEN 'Depalletizing'
   WHEN (al.relatedvalue01 IS NULL OR al.relatedvalue01 = '') AND al.Message LIKE '%DT%' THEN 'Palletizing'
   WHEN al.relatedvalue01 = 'Starved_Blocked' AND (al.Message LIKE '%SHIPPING%' OR al.Message LIKE '%OUTBOUND%') THEN 'Shipping'
   ELSE 'Other'
END AS location , al.Severity severity, al.ActiveTime activetime, al.message message
        from Alarmlog al
        where al.conditionactive = 1
        AND NOT EXISTS(
          SELECT 1
          from Alarmlog cleared
          where cleared.activetime = al.activetime
                and cleared.relatedvalue01 = al.relatedvalue01
                and cleared.message = al.message
                and cleared.conditionactive = 0
        
        )

    
      `
    
    
  ],
};