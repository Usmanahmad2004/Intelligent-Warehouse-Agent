// configs/northfield_faults.config.ts
// everything specific to blue mount, schema + locations + routing
// to retarget this site you only touch this file
import type { SiteConfig } from "../../faults.config";

export const northfield: SiteConfig = {
  key: "northfield",
  name: "Northfield",

  // map our umbrella fields to whatever northfield's payload calls them
  // first candidate that exists in the payload wins
  fieldMap: {
    id:         ["faultCode", "fault_code", "code", "id"],
    name:       ["fault", "faultName", "name"],
    location:   ["area", "location", "operatingArea", "operating_area", "zone"],
    severity:   ["severity", "sev", "priority"],
    activeTime: ["activeTime", "active_time", "timestamp", "startTime"],
    message:    ["message", "msg", "description"],
  },

  // locations people can subscribe to at this site
   locations: [
    "Software",
    "Pallet Conveyor",
    "Shipping",
  ],

  // optional, raw severity value to a friendlier label, leave out to show raw
  severityLabels: 
    // "1": "Critical",
    [
    "WARN",
    "ERROR",
    ]
  ,

  // which team owns which location, falls back to defaultTeam
   // which team owns which location, falls back to defaultTeam
  teamByLocation: {
    Palletizing: "Maintenance",
    Conveyor: "Maintenance",
    Sorter: "Maintenance",
  },
  defaultTeam: "Maintenance",

  faultquery: [ 
    
      //BASE FAULTS INDEX 0
      `
        select e.EVENT_KEY id, e.ORIGIN name, e.EVENT_CATEGORY location, e.SEVERITY severity, e.OCCURRENCE_DATE activetime, e.TRANSLATED_MESSAGE  message
        from EVENTLOG e
        where e.OCCURRENCE_DATE >= dateadd(minute, -@minsback, getdate())
        --and e.SEVERITY = 'ERROR'
      `,
    
      //FAULT TRENDS INDEX 1
    `
        select
          cast(e.CREATE_DATE as date) faultdate,
          count(*) as faultcount,
          cast(sum(datediff(second, e.CREATE_DATE, isnull(e.CLEAR_DATE, getdate()))) / 60.0 as decimal(10,1)) as durationminutes
        from EVENTLOG e
        where e.CREATE_DATE >= @from and e.CREATE_DATE < @to
          and (@location is null or e.EVENT_CATEGORY = @location)
          and (@severity is null or e.SEVERITY = @severity)
          and (@machine is null or e.ORIGIN = @machine)
          and (@message is null or e.TRANSLATED_MESSAGE = @message)
        group by cast(e.CREATE_DATE as date)
        order by faultdate
    `,
    



      //TOP FAULTERS INDEX 2
`
      
select top (@top)
  e.ORIGIN as name,
  count(*) as faultcount,
  cast(sum(datediff(second, e.CREATE_DATE, isnull(e.CLEAR_DATE, getdate()))) / 60.0 as decimal(10,1)) as durationminutes
from EVENTLOG e
where e.CREATE_DATE >= @from and e.CREATE_DATE < @to
  and (@location is null or e.EVENT_CATEGORY = @location)
  and (@severity is null or e.SEVERITY = @severity)
group by e.ORIGIN
order by faultcount desc`,

`
      
select top (@top)
  e.TRANSLATED_MESSAGE as name,
  count(*) as faultcount,
  cast(sum(datediff(second, e.CREATE_DATE, isnull(e.CLEAR_DATE, getdate()))) / 60.0 as decimal(10,1)) as durationminutes
from EVENTLOG e
where e.CREATE_DATE >= @from and e.CREATE_DATE < @to
  and (@location is null or e.EVENT_CATEGORY = @location)
  and (@severity is null or e.SEVERITY = @severity)
group by e.TRANSLATED_MESSAGE
order by faultcount desc`,


        ] , 
};