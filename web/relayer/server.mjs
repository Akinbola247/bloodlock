// Local / self-hosted relayer:   cd web && RELAYER_PRIVATE_KEY=0x… npm run relayer
// (or put RELAYER_PRIVATE_KEY=… in web/relayer/.env — git-ignored). Listens on :8787; the Vite dev server
// proxies /api/relay to it, and a deployed frontend can point VITE_RELAYER_URL at it.
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRelayer } from "./core.mjs";

const envFile = fileURLToPath(new URL(".env", import.meta.url));
if (existsSync(envFile))
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }

const relayer = createRelayer();
const port = Number(process.env.PORT || 8787);

const send = (res, status, body) => {
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
  });
  res.end(JSON.stringify(body));
};

createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") return send(res, 204, {});
    if (!req.url?.startsWith("/api/relay")) return send(res, 404, { error: "not found" });
    if (req.method === "GET") return send(res, 200, await relayer.info());
    if (req.method !== "POST") return send(res, 405, { error: "method" });
    let raw = "";
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 200_000) return send(res, 413, { error: "too large" });
    }
    const r = await relayer.relay(JSON.parse(raw || "{}"));
    if (r.status !== 200) console.warn("refused", r.status, r.body.error);
    else console.info("relayed", r.body.hash);
    send(res, r.status, r.body);
  } catch (e) {
    console.error(e);
    send(res, 500, { error: String(e?.message || e) });
  }
}).listen(port, () => console.info(`BLOODLOCK relayer ${relayer.address} on http://localhost:${port}/api/relay`));
