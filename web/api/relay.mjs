// Vercel serverless function: the same relayer as relayer/server.mjs, served at /api/relay next to the game.
// Set RELAYER_PRIVATE_KEY (and optionally SEPOLIA_RPC_URL) in the Vercel project's environment variables.
import { createRelayer } from "../relayer/core.mjs";

let relayer;

export default async function handler(req, res) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
  if (req.method === "OPTIONS") return res.status(204).end();
  try {
    relayer ??= createRelayer();
    if (req.method === "GET") return res.status(200).json(await relayer.info());
    if (req.method !== "POST") return res.status(405).json({ error: "method" });
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body;
    const r = await relayer.relay(body);
    return res.status(r.status).json(r.body);
  } catch (e) {
    return res.status(500).json({ error: String(e?.message || e) });
  }
}
