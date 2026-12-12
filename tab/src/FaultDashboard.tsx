import { useEffect, useState } from "react";
import { Dropdown, Option, Spinner, TabList, Tab } from "@fluentui/react-components";

const sites = [
  { key: "riverside", text: "Riverside" },
  { key: "northfield", text: "Northfield" },
];

// brand palette, same constants as FaultDetail
const brand = {
  darkteal: "#1E3A5F",
  yellow: "#F5A524",
  border: "#e0e4e6",
  subtle: "#5b6770",
} as const;

interface Dash { title: string; url: string }

export default function FaultDashboard() {
  const [site, setsite] = useState(sites[0].key);
  const [dashboards, setdashboards] = useState<Dash[]>([]);
  const [dash, setdash] = useState(0);
  const [loading, setloading] = useState(true);

  const sitetext = sites.find((s) => s.key === site)?.text ?? site;
  const current = dashboards[dash] ?? null;

  useEffect(() => {
    let cancelled = false;
    setloading(true);
    setdashboards([]);
    setdash(0);
    fetch(`/api/faults/options?site=${site}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        const list: Dash[] = (d.dashboards ?? []).filter((x: Dash) => x?.url);
        if (!list.length && d.embedurl) list.push({ title: "Faults", url: d.embedurl }); // configs from before dashboards existed
        setdashboards(list);
      })
      .catch((e) => console.error("options fetch failed", e))
      .finally(() => { if (!cancelled) setloading(false); });
    return () => { cancelled = true; };
  }, [site]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 20, height: "100vh", boxSizing: "border-box" }}>

      {/* HEADER WITH LOGO */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <Dropdown
          style={{ width: 200 }}
          value={sitetext}
          selectedOptions={[site]}
          onOptionSelect={(_, d) => setsite(d.optionValue as string)}
        >
          {sites.map((s) => (
            <Option key={s.key} value={s.key}>{s.text}</Option>
          ))}
        </Dropdown>

        <img
          src="src/assets/logo.svg"
          alt="Company Logo"
          style={{ height: 48, objectFit: "contain", opacity: 0.9 }}
        />
      </div>

      {/* BANNER, same look as the detail page */}
      <div
        style={{
          background: brand.darkteal,
          borderRadius: 12,
          borderBottom: `4px solid ${brand.yellow}`,
          padding: "14px 18px",
        }}
      >
        <div style={{ color: "#ffffff", fontSize: 22, fontWeight: 700 }}>
          {sitetext} {current?.title ? `${current.title} ` : "Fault "}Dashboard
        </div>
      </div>

      {/* DASHBOARD TABS */}
      {!loading && dashboards.length > 1 && (
        <TabList selectedValue={dash} onTabSelect={(_, d) => setdash(Number(d.value))}>
          {dashboards.map((x, i) => (
            <Tab key={i} value={i}>{x.title || `Dashboard ${i + 1}`}</Tab>
          ))}
        </TabList>
      )}

      {/* EMBEDDED REPORT */}
      {loading ? (
        <Spinner label="loading report..." />
      ) : current ? (
        <iframe
          key={current.url}
          title={`${sitetext} ${current.title || "report"}`}
          src={current.url}
          allowFullScreen
          style={{
            flexGrow: 1,
            width: "100%",
            border: `1px solid ${brand.border}`,
            borderRadius: 12,
            background: "#ffffff",
          }}
        />
      ) : (
        <div style={{ color: brand.subtle, fontSize: 14 }}>
          No dashboards configured for {sitetext}. Add one under Settings, General tab.
        </div>
      )}
    </div>
  );
}