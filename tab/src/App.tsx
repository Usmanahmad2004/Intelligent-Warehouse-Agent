import { BrowserRouter, Routes, Route } from "react-router-dom";
import { FluentProvider, teamsLightTheme } from "@fluentui/react-components";
import FaultDashboard from "./FaultDashboard";
import FaultDetail from "./FaultDetail";
import Settings from "./AdminSettings";

export default function App() {
  return (
    <FluentProvider theme={teamsLightTheme} style={{ minHeight: "100vh" }}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<FaultDashboard />} />
          <Route path="/faults-detail" element={<FaultDetail />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </BrowserRouter>
    </FluentProvider>
  );
}