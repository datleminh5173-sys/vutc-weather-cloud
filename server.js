const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT) || 3000;
const PUSH_TOKEN = (process.env.PUSH_TOKEN || "").trim();
const STALE_MS = 6000;

const htmlPath = path.join(__dirname, "public", "index.html");
const indexHtml = fs.readFileSync(htmlPath, "utf8");

let latest = null;
let lastPushAt = 0;

function sendJson(res, code, data) {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(data));
}

function isValidInt(v, min, max) {
  return Number.isInteger(v) && v >= min && v <= max;
}

const server = http.createServer((req, res) => {
  const url = (req.url || "/").split("?")[0];

  if (req.method === "GET" && url === "/health") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("ok");
  }

  if (req.method === "GET" && (url === "/" || url === "/index.html")) {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    return res.end(indexHtml);
  }

  if (req.method === "GET" && url === "/api/wind") {
    const fresh = latest && Date.now() - lastPushAt <= STALE_MS;
    if (!fresh) {
      return sendJson(res, 503, {
        error: "offline",
        ip: latest ? latest.ip : "",
        rssi: latest ? latest.rssi : 0,
        uptime: latest ? latest.uptime : 0,
        mqtt: false,
        ports: [{ value: null }, { value: null }],
      });
    }
    return sendJson(res, 200, {
      ip: latest.ip,
      rssi: latest.rssi,
      uptime: latest.uptime,
      mqtt: latest.mqtt,
      ports: [{ value: latest.speed }, { value: latest.direction }],
    });
  }

  if (req.method === "POST" && url === "/api/push") {
    if (PUSH_TOKEN) {
      const auth = (req.headers.authorization || "").trim();
      if (auth !== `Bearer ${PUSH_TOKEN}`) {
        return sendJson(res, 401, { error: "unauthorized" });
      }
    }
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 2048) req.destroy();
    });
    req.on("end", () => {
      try {
        const d = JSON.parse(body || "{}");
        latest = {
          speed: isValidInt(d.speed, 0, 450) ? d.speed : null,
          direction: isValidInt(d.direction, 0, 360) ? d.direction : null,
          ip: typeof d.ip === "string" ? d.ip.slice(0, 45) : "",
          rssi: Number.isFinite(d.rssi) ? Math.round(d.rssi) : 0,
          uptime: Number.isFinite(d.uptime) ? Math.max(0, Math.round(d.uptime)) : 0,
          mqtt: Boolean(d.mqtt),
        };
        lastPushAt = Date.now();
        return sendJson(res, 200, { ok: true });
      } catch {
        return sendJson(res, 400, { error: "invalid_json" });
      }
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`VUTC Weather Cloud listening on port ${PORT}`);
});
