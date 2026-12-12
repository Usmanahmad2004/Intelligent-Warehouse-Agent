// index.ts
import "dotenv/config";
import dotenv from "dotenv"


dotenv.config({ path : "env/.env.local.user"});
dotenv.config({ path : "env/.env.local"});


import express, { Request, Response } from "express";
import { timingSafeEqual } from "crypto";
import app, { sendFaultAlert, sendFaultBatchAlert } from "./app";



const server = express();
server.use(express.json());


const safeEq = (a: string, b: string) => {
const ab = Buffer.from(a);
const bb = Buffer.from(b);
return ab.length === bb.length && timingSafeEqual(ab, bb);
};

const checkAuth = (req: Request, res: Response): boolean => {
const secret = (process.env.FAULT_WEBHOOK_SECRET || "").trim();
const expected = `Bearer ${secret}`;
if (!secret || !safeEq(req.headers.authorization || "", expected)) {
res.status(401).json({ error: "Unauthorized" });
return false;
}
return true;
};

server.post("/api/fault", async (req: Request, res: Response) => {
if (!checkAuth(req, res)) return;
try {
const result = await sendFaultAlert(req.body);
res.json({ ok: true, ...result });
} catch (err: any) {
res.status(500).json({ error: err.message });
}
});

server.post("/api/fault-batch", async (req: Request, res: Response) => {
if (!checkAuth(req, res)) return;
try {
const faults = Array.isArray(req.body?.faults) ? req.body.faults : [];
const result = await sendFaultBatchAlert(faults);
res.json({ ok: true, ...(result ?? {}) });
} catch (err: any) {
res.status(500).json({ error: err.message });
}
});



const BOT_PORT = Number(process.env.PORT || 3978);
const WEBHOOK_PORT = Number(process.env.WEBHOOK_PORT || 3979);

server.listen(WEBHOOK_PORT, () => {
console.log(`Webhook listening on :${WEBHOOK_PORT}`);
});

app.start(BOT_PORT);