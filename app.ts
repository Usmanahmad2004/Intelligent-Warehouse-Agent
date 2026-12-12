// app.ts, composition only: wire the pieces, start the servers, nothing else
import express from "express";
import { app } from "./bot";
import { registerhandlers } from "./bot/handlers";
import { registerdashboardroutes } from "./dashboard";
import { registerdetailroutes } from "./routes/detail";
import { getpool, refreshconfig } from "./services/configservice";  
import { adminrouter } from "./routes/admin";
import { startscheduler } from "./services/scheduler";

registerhandlers();
refreshconfig(true).catch(e => console.error("[config] preload failed", e));
const dashboardapi = express();
dashboardapi.use(express.json());             
dashboardapi.use("/api/admin", adminrouter);
console.log("[admin] routes mounted on dashboard api");
registerdashboardroutes(dashboardapi, getpool);
registerdetailroutes(dashboardapi);
dashboardapi.listen(3980, () => console.log("dashboard api on 3980"));

startscheduler();


// re-exports so anything importing these from app keeps working (poller webhook, index.ts, etc)
export { ingestFault, ingestFaults, sendFaultAlert, sendFaultBatchAlert, getRecentFaults } from "./services/faults";
export default app;