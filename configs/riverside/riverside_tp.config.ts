// configs/riverside_tp.config.ts
// everything specific to riverside throughput
import type { ThroughputSite } from "../../tp.config";

export const riverside: ThroughputSite = {
  key: "riverside",
  dbkey: "riverside_tp",
  name: "Riverside",
  system: "Retail Warehouse",

  // retail moves both
  metrics: ["cases", "pallets", "trays"],

  aliases: {
    cases: "cases",
    pallets: "pallets",
    trays: "trays"
    // TODO map raw riverside columns
    // rawcases:   "cases",
    // rawpallets: "pallets",
  },
  
  locations: [
    "Inbound",
    "ASRS",
    "Highbay",
    "Depalletizing",
    "ETL",
    "Sorter",
    "DMS",
    "Palletizing",
    "P&H",
    "Shipping",
  ],
  
  
  // contract: one row per location, columns: location, rawcases, rawpallets
  // reuse the shared location CASE from riverside_faults.config so labels
  // match the fault data exactly
  // params: @from datetime, @to datetime, @location nvarchar (null = all)
  sql: `
  /* ===========================================================
   UNIFIED THROUGHPUT QUERY (Teams bot)
   Output: Date, HourBucket, Location, Line, Metric, Qty
   Locations: Locations: Inbound, Highbay, Depalletizing, ETL, Sorter,
              Palletizing, P&H, Shipping, DMS
   Metric: 'cases' | 'pallets' | 'trays'
   Params:
       @minsback int            how far back from getdate()
       @location nvarchar(50)   null = all locations
   Notes:
     - the window is computed server side, same as queryFaultsWindow.
       passing js Dates as sql.DateTime serializes them to UTC and
       silently matches nothing against a local-time CDATE column
     - @cutoff is pushed into every branch, that is what keeps the
       scans cheap (the old unified query had NO date filter)
     - @location is applied once at the outer select, the label is a
       constant per branch so pushing it down buys nothing
     - minute granularity dropped, hourly buckets only
     - one aggregation at the end instead of per-block GROUP BYs
   =========================================================== */
declare @cutoff datetime = dateadd(minute, -@minsback, getdate());

WITH Events AS
(
    ------------------ HIGHBAY: Cranes 1-8 (PS/DS folded into Line) ------------------
    SELECT
        mt.CDATE AS EventTime,
        'Highbay' AS Location,
        'Crane_' + SUBSTRING(mtd.LOC_ID, 5, 2) + '_' + SUBSTRING(mtd.LOC_ID, 11, 2) AS Line,
        'pallets' AS Metric,
        1 AS Qty
    FROM wms.MFC_MM_TRACE_DETAIL mtd
    INNER JOIN wms.APP_MM_TRACE mt ON mtd.TRACE_ID = mt.PK
    WHERE mt.CDATE >= @cutoff
      AND mt.OPERATION_ID = 'TUMI'
      AND SUBSTRING(mt.USER_DATA, 15, 14) LIKE '%ULAI0_C_11_S_1%'
      AND mtd.LOC_ID NOT LIKE 'ULAI09%'

    UNION ALL

    ------------------ INBOUND: Induction ------------------
    SELECT
        mt.CDATE,
        'Inbound',
        CASE
            WHEN mt.USER_DATA LIKE 'PCTA01IS01%' THEN 'Toppy 1'
            WHEN mt.USER_DATA LIKE 'PCTA01IS03%' THEN 'Toppy 3'
            WHEN mt.USER_DATA LIKE 'PCTA01IS04%' THEN 'Shorty-40'
            ELSE ''
        END,
        'pallets',
        1
    FROM wms.MFC_MM_TRACE_DETAIL mtd
    INNER JOIN wms.APP_MM_TRACE mt ON mtd.TRACE_ID = mt.PK
    WHERE mt.CDATE >= @cutoff
      AND mt.OPERATION_ID = 'TUMI'
      AND mtd.UNIT_ID NOT LIKE 'UF%'
      AND (
            (mt.USER_DATA LIKE 'PCTA01IS01%' AND mtd.LOC_ID = 'PCTA01IS01' AND mtd.LOC_ID_D = 'PCTA01EX01')
         OR (mt.USER_DATA LIKE 'PCTA01IS03%' AND mtd.LOC_ID = 'PCTA01IS03' AND mtd.LOC_ID_D = 'PCTA01EX03')
         OR (mt.USER_DATA LIKE 'PCTA01IS04%' AND mtd.LOC_ID = 'PCTA01CC02')
      )

    UNION ALL

    ------------------ INBOUND: Pallet IB to Freezer ------------------
    SELECT
        mt.CDATE,
        'Inbound',
        CASE SUBSTRING(mt.USER_DATA, 15, 10)
            WHEN 'PCTA02AS01' THEN 'IB-door 8'
            ELSE 'IB-door 4'
        END,
        'pallets',
        1
    FROM wms.MFC_MM_TRACE_DETAIL mtd
    INNER JOIN wms.APP_MM_TRACE mt ON mtd.TRACE_ID = mt.PK
    WHERE mt.CDATE >= @cutoff
      AND mt.OPERATION_ID = 'TUMI'
      AND SUBSTRING(mt.USER_DATA, 15, 10) IN ('PCTA02AS01', 'PCTA02AS02')

    UNION ALL

    ------------------ INBOUND: Pallet OB to ambient / Riantics ------------------
    -- LEFT JOIN kept on purpose: WHERE only touches mt, converting to INNER
    -- (or removing mtd) could change counts if a trace has 0 or >1 detail rows
    SELECT
        mt.CDATE,
        'Inbound',
        CASE
            WHEN SUBSTRING(mt.USER_DATA, 15, 10) = 'PCTA02WS01' THEN 'OB-door 1'
            WHEN SUBSTRING(mt.USER_DATA, 15, 10) = 'PCTA02WS02' THEN 'OB-door 4'
            WHEN SUBSTRING(mt.USER_DATA, 15, 10) = 'PCDE01WS01' THEN 'Riantics 1'
            WHEN SUBSTRING(mt.USER_DATA, 15, 10) = 'PCDE02WS01' THEN 'Riantics 2'
            WHEN SUBSTRING(mt.USER_DATA, 15, 10) = 'PCDE03WS01' THEN 'Riantics 3'
            WHEN SUBSTRING(mt.USER_DATA, 15, 10) = 'PCDE04WS01' THEN 'Riantics 4'
            WHEN SUBSTRING(mt.USER_DATA, 15, 10) = 'PCDE05WS01' THEN 'Riantics 5'
            WHEN SUBSTRING(mt.USER_DATA, 15, 10) = 'PCDE06WS01' THEN 'Riantics 6'
            WHEN SUBSTRING(mt.USER_DATA, 15, 10) = 'PCDE07WS01' THEN 'Riantics 7'
            WHEN SUBSTRING(mt.USER_DATA, 15, 10) = 'PCTA01NP99' THEN 'NP99'
            WHEN SUBSTRING(mt.USER_DATA, 15, 10) LIKE 'PCTA01ES0%'
                 THEN 'Stacker' + RIGHT(SUBSTRING(mt.USER_DATA, 15, 10), 1)
            ELSE ''
        END,
        'pallets',
        1
    FROM wms.APP_MM_TRACE mt
    LEFT JOIN wms.MFC_MM_TRACE_DETAIL mtd ON mtd.TRACE_ID = mt.PK
    WHERE mt.CDATE >= @cutoff
      AND mt.OPERATION_ID = 'TURP'
      AND (
            SUBSTRING(mt.USER_DATA, 15, 10) IN ('PCTA02WS01', 'PCTA02WS02')
         OR mt.USER_DATA LIKE 'UL%PCDE0_WS01%'
         OR mt.USER_DATA LIKE 'UL%PCTA01NP99%'
         OR mt.USER_DATA LIKE '%PCTA01ES0%'
      )
      AND SUBSTRING(mt.USER_DATA, 15, 10) NOT LIKE 'PCTA01CC0%'

    UNION ALL

    ------------------ ETL: Empty Tray Palletizer / Delayer ------------------
    SELECT
        mt.CDATE,
        'ETL',
        CASE mtd.LOC_ID
            WHEN 'MSAI02CL01DS20' THEN 'DS22'
            WHEN 'MSAI02CL02DS30' THEN 'DS42'
            WHEN 'MSAI03CL01DS20' THEN 'DS23'
            WHEN 'MSAI03CL02DS30' THEN 'DS43'
            WHEN 'MSAI04CL01DS20' THEN 'DS24'
            WHEN 'MSAI04CL02DS30' THEN 'DS44'
            WHEN 'MSAI05CL01DS20' THEN 'DS25'
            WHEN 'MSAI05CL02DS30' THEN 'DS45'
            WHEN 'MSAI06CL01DS20' THEN 'DS26'
            WHEN 'MSAI06CL02DS30' THEN 'DS46'
            WHEN 'MSAI07CL01DS20' THEN 'DS27'
            WHEN 'MSAI07CL02DS30' THEN 'DS47'
            WHEN 'MSAI08CL01DS20' THEN 'DS28'
            WHEN 'MSAI08CL02DS30' THEN 'DS48'
            WHEN 'MSAI09CL01DS20' THEN 'DS29'
            WHEN 'MSAI09CL02DS30' THEN 'DS49'
            WHEN 'MSAI02CL01DS30' THEN 'DSETL2'
            WHEN 'MSAI05CL01DS30' THEN 'DSETL5'
            WHEN 'MSAI08CL01DS30' THEN 'DSETL8'
            WHEN 'CCDE01TR01' THEN 'DE01'
            WHEN 'CCDE02TR01' THEN 'DE02'
            WHEN 'CCDE03TR01' THEN 'DE03'
            WHEN 'CCDE04TR01' THEN 'DE04'
            WHEN 'CCDE05TR01' THEN 'DE05'
            WHEN 'CCDE06TR01' THEN 'DE06'
            WHEN 'CCDE07TR01' THEN 'DE07'
            ELSE ''
        END,
        'trays',
        1
    FROM wms.MFC_MM_TRACE_DETAIL mtd
    INNER JOIN wms.APP_MM_TRACE mt ON mtd.TRACE_ID = mt.PK
    WHERE mt.CDATE >= @cutoff
      AND mt.OPERATION_ID = 'TURP'
      AND (
            mtd.LOC_ID LIKE 'MSAI%02DS30%'
         OR mtd.LOC_ID LIKE 'MSAI%01DS20%'
         OR mtd.LOC_ID LIKE 'MSAI%01DS30%'
         OR mtd.LOC_ID LIKE '%CCDE0%TR01%'
      )

    UNION ALL

    ------------------ SORTER: Tray Sorter ------------------
    SELECT
        mt.CDATE,
        'Sorter',
        'Sorter',
        'trays',
        1
    FROM wms.MFC_MM_TRACE_DETAIL mtd
    INNER JOIN wms.APP_MM_TRACE mt ON mtd.TRACE_ID = mt.PK
    WHERE mt.CDATE >= @cutoff
      AND mt.OPERATION_ID = 'TUMI'
      AND mtd.LOC_ID = 'CCTA02DP10'

    UNION ALL

    ------------------ P&H: Crane 9/10 (PS/DS folded into Line) ------------------
    SELECT
        mt.CDATE,
        'P&H',
        CASE WHEN mtd.LOC_ID LIKE 'ULAI09%' THEN 'Crane_9' ELSE 'Crane_10' END
        + '_' +
        CASE
            WHEN mtd.LOC_ID LIKE '%PS%' THEN 'PS'
            WHEN mtd.LOC_ID LIKE '%DS%' THEN 'DS'
            ELSE 'Unknown'
        END,
        'pallets',
        1
    FROM wms.MFC_MM_TRACE_DETAIL mtd
    INNER JOIN wms.APP_MM_TRACE mt ON mtd.TRACE_ID = mt.PK
    WHERE mt.CDATE >= @cutoff
      AND (mtd.LOC_ID LIKE 'ULAI09%' OR mtd.LOC_ID LIKE 'ULAI10%')
      AND mt.OPERATION_ID IN ('TUMI', 'TULL')
      AND (
            mtd.LOC_ID_D LIKE 'UL%11'
         OR mtd.LOC_ID_D IN ('PCTA02NP11', 'PCTA02NP10')
      )

    UNION ALL

    ------------------ SHIPPING: Shipping Pallet TP ------------------
    SELECT
        mt.CDATE,
        'Shipping',
        CASE SUBSTRING(mt.USER_DATA, 15, 10)
            WHEN 'PCTA03NP12' THEN 'Spur_1'
            WHEN 'PCTA03NP22' THEN 'Spur_2'
            WHEN 'PCTA03NP32' THEN 'Spur_3'
            WHEN 'PCTA03NP10' THEN 'Reject'
            ELSE 'Unknown'
        END,
        'pallets',
        1
    FROM wms.MFC_MM_TRACE_DETAIL mtd
    INNER JOIN wms.APP_MM_TRACE mt ON mtd.TRACE_ID = mt.PK
    WHERE mt.CDATE >= @cutoff
      AND mt.OPERATION_ID = 'TURP'
      AND SUBSTRING(mt.USER_DATA, 15, 10) LIKE 'PCTA03NP%'

    UNION ALL

    ------------------ DEPALLETIZING: cases + pallets (one scan) ------------------
    SELECT
        cpp.START_TIME,
        'Depalletizing',
        SUBSTRING(cpp.PICKER_ID, 3, 4),
        m.Metric,
        m.Qty
    FROM wms.COR_PCK_PICK cpp
    CROSS APPLY (VALUES
        ('cases',   cpp.QUANTITY_PICKED),
        ('pallets', CASE WHEN cpp.SOURCE_LOAD_UNIT_ID <> '0' THEN 1 ELSE 0 END)
    ) m(Metric, Qty)
    WHERE cpp.[ZONE] = 'DePAl'
      AND cpp.STATUS = 'complete'
      AND cpp.START_TIME >= @cutoff

    UNION ALL

    ------------------ PALLETIZING: cases picked (PA lines) ------------------
    -- NOTE: the join to COR_PCK_PICK_ORDER was removed (it filtered nothing
    -- and was never referenced). Validate counts once, re-add if they drift.
    SELECT
        p.END_TIME,
        'Palletizing',
        p.PICKER_ID,
        'cases',
        p.QUANTITY_PICKED
    FROM wms.COR_PCK_PICK p
    INNER JOIN wms.cor_pck_pick_container pc ON pc.pk = p.pick_container
    WHERE p.STATUS = 'Complete'
      AND pc.STATUS IN ('CONFIRMED', 'Complete')
      AND p.PICKER_ID LIKE 'PA%'
      AND p.END_TIME >= @cutoff

    UNION ALL

    ------------------ PALLETIZING: pallets built (TUMI at LU01) ------------------
    -- If counts look low, widen the filter to: amt.USER_DATA LIKE '%CCPA__LU01%'
    SELECT
        amt.CDATE,
        'Palletizing',
        SUBSTRING(amt.USER_DATA, 17, 4),
        'pallets',
        1
    FROM wms.APP_MM_TRACE amt
    WHERE amt.CDATE >= @cutoff
      AND amt.OPERATION_ID = 'TUMI'
      AND SUBSTRING(amt.USER_DATA, 15, 10) LIKE 'CCPA__LU01'
    
      UNION ALL

    ------------------ DMS: Shuttle (cases or trays, 1:1) ------------------
    SELECT
        amt.CDATE,
        'DMS',
        'Shuttle',
        'cases',
        1
    FROM wms.APP_MM_TRACE amt
    WHERE amt.CDATE >= @cutoff
      AND amt.OPERATION_ID = 'TUNO'
      AND SUBSTRING(amt.USER_DATA, 25, 2) LIKE '%SH%'
)
SELECT
    DATEADD(HOUR, DATEDIFF(HOUR, 0, EventTime), 0) AS hourbucket,
    Location AS location,
    Line     AS line,
    Metric   AS metric,
    SUM(Qty) AS qty
FROM Events
WHERE (@location IS NULL OR Location = @location)
  and EventTime >= dateadd(minute, -@minsback, getdate())
  and EventTime <  dateadd(minute, -@minsto, getdate())
GROUP BY
    DATEADD(HOUR, DATEDIFF(HOUR, 0, EventTime), 0),
    Location,
    Line,
    Metric
ORDER BY HourBucket, Location, Line, Metric;
  `,
};