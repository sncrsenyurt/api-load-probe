import { createServer } from "node:http";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function createDemo() {
  let inflight = 0;

  return createServer((req, res) => {
    req.resume();
    const path = (req.url || "/").split("?")[0];
    inflight += 1;
    const seen = inflight;
    let sent = false;

    const finish = (status, body) => {
      if (sent) return;
      sent = true;
      inflight = Math.max(0, inflight - 1);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };

    if (req.method === "GET" && path === "/health") {
      finish(200, { ok: true });
      return;
    }

    if (req.method === "GET" && path === "/search") {
      const wait = Math.max(0, seen - 1) * 40;
      setTimeout(() => finish(200, { q: "boots", inflight: seen }), wait);
      return;
    }

    if (req.method === "POST" && path === "/checkout") {
      if (seen >= 4) finish(503, { error: "busy" });
      else finish(200, { accepted: true });
      return;
    }

    finish(404, { error: "nope" });
  });
}

function startedAsDemo() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fileURLToPath(import.meta.url) === realpathSync(entry);
  } catch {
    return false;
  }
}

if (startedAsDemo()) {
  const port = Number(process.env.PORT || 3000);
  createDemo().listen(port, "127.0.0.1", () => {
    console.log(`demo on ${port}`);
  });
}
