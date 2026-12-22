const http = require("http");
const fs = require("fs");
const path = require("path");
const mqtt = require("mqtt");

const PORT = Number(process.env.PORT) || 3000;
const PUSH_TOKEN = (process.env.PUSH_TOKEN || "").trim();
const MQTT_URL = (process.env.MQTT_URL || "").trim();
const MQTT_USER = (process.env.MQTT_USER || "").trim();
const MQTT_PASS = (process.env.MQTT_PASS || "").trim();
const STALE_MS = 30000;

const htmlPath = path.join(__dirname, "public", "index.html");
const indexHtml = fs.readFileSync(htmlPath, "utf8");

let latest = null;
let lastUpdateAt = 0;
let mqttConnected = false;

function isValidNum(v, max) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max;
}

if (MQTT_URL) {
  const opts = { reconnectPeriod: 3000, connectTimeout: 10000 };
  if (MQTT_USER) opts.username = MQTT_USER;
  if (MQTT_PASS) opts.password = MQTT_PASS;
  const client = mqtt.connect(MQTT_URL, opts);

  client.on("connect", () => {
    mqttConnected = true;
    console.log("MQTT connected:", MQTT_URL);
    client.subscribe([
      "vutc/weather/wind",
      "vutc/weather/status",
      "vutc/NHOM-TEST-01/telemetry/TTT-VUTC-01",
    ], { qos: 0 });
  });
  client.on("close", () => { mqttConnected = false; });
  client.on("offline", () => { mqttConnected = false; });
  client.on("error", (err) => { console.error("MQTT error:", err.message); });

  client.on("message", (topic, payload) => {
    const text = payload.toString("utf8").trim();
    if (topic === "vutc/weather/status") {
      if (text === "offline") lastUpdateAt = 0;
      return;
    }
    if (topic === "vutc/weather/wind" || topic === "vutc/NHOM-TEST-01/telemetry/TTT-VUTC-01") {
      try {
        const d = JSON.parse(text);
        const speedVal = d.data && d.data.Wind_Speed !== undefined ? d.data.Wind_Speed : d.speed_ms;
        const dirVal = d.data && d.data.Wind_Direction !== undefined ? d.data.Wind_Direction : d.direction_deg;
        const speed = isValidNum(speedVal, 45) ? Math.round(speedVal * 10) : null;
        const direction = isValidNum(dirVal, 360) ? Math.round(dirVal) : null;
        latest = {
          speed,
          direction,
          ip: d.source || "esp32-s3",
          rssi: 0,
          uptime: Number.isFinite(d.uptime_ms) ? Math.floor(d.uptime_ms / 1000) : 0,
          mqtt: true,
        };
        lastUpdateAt = Date.now();
      } catch {
        // ignore invalid json
      }
    }
  });
}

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
    const fresh = latest && Date.now() - lastUpdateAt <= STALE_MS;
    if (!fresh) {
      return sendJson(res, 503, {
        error: "offline",
        ip: latest ? latest.ip : "",
        rssi: 0,
        uptime: latest ? latest.uptime : 0,
        mqtt: mqttConnected,
        ports: [{ value: null }, { value: null }],
      });
    }
    return sendJson(res, 200, {
      ip: latest.ip,
      rssi: latest.rssi,
      uptime: latest.uptime,
      mqtt: mqttConnected || latest.mqtt,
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
        lastUpdateAt = Date.now();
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
