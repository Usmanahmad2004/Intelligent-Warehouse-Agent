// configs/northfield_tp.config.ts
// everything specific to northfield throughput
// to retarget this site you only touch this file
import type { ThroughputSite } from "../../tp.config";

export const northfield: ThroughputSite = {
  key: "northfield",
  dbkey: "",
  name: "Northfield",
  system: "CPG Automation",

  // cpg moves pallets, no cases here
  metrics: ["pallets"],

  // raw column from the query -> canonical metric key
  aliases: {
    // TODO map raw northfield columns
    // rawpallets: "pallets",
  },

  locations: [

  ],

  // contract: one row per location, columns: location + raw metric columns
  // location values MUST match what the fault query emits (EVENT_CATEGORY values)
  // params: @from datetime, @to datetime, @location nvarchar (null = all)
  sql: `
    -- TODO northfield pallet throughput
    -- shape:
    --   select <location expr> as location, count(*) as rawpallets
    --   from <movement table>
    --   where <time> >= @from and <time> < @to
    --     and (@location is null or <location expr> = @location)
    --   group by <location expr>
    select cast(null as nvarchar(50)) as location, 0 as rawpallets where 1 = 0
  `,
};