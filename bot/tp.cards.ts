// bot/throughput.cards.ts, adaptive cards the bot sends for throughput
import { ThroughputResult } from "../tp.config";

export const buildThroughputCard = (r: ThroughputResult) => ({
  type: "AdaptiveCard",
  $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
  version: "1.5",
  body: [
    {
      type: "TextBlock",
      text: `${r.name} Throughput`,
      weight: "Bolder",
      size: "Large",
      wrap: true,
    },
    {
      type: "TextBlock",
      text: `${r.system} · ${r.window.from.toLocaleString()} to ${r.window.to.toLocaleString()}${r.window.location ? ` · ${r.window.location}` : ""}`,
      isSubtle: true,
      spacing: "None",
      wrap: true,
    },
    {
      type: "FactSet",
      spacing: "Medium",
      facts: r.totals.map(m => ({
        title: `${m.label}:`,
        value: m.unit ? `${m.value.toLocaleString()} ${m.unit}` : m.value.toLocaleString(),
      })),
    },
  ],
  actions: [
    { type: "Action.Submit", title: "View Trend", data: { action: "viewThroughputTrend", site: r.slug } },
  ],
});