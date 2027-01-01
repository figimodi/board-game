// Server locale per provare il multigiocatore senza AWS:  node server-locale.mjs  (porta 8787, archivio in memoria)
import { createServer } from "node:http";
import { creaHandler } from "./handler.mjs";
import { creaStoreMemoria } from "./store-memoria.mjs";

const h = creaHandler(creaStoreMemoria());
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, OPTIONS" };
createServer(async (req, res) => {
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  let body = ""; for await (const c of req) body += c;
  const r = await h({ body, isBase64Encoded: false });
  res.writeHead(r.statusCode, { ...r.headers, ...cors }); res.end(r.body);
}).listen(Number(process.env.PORT || 8787), () => console.log("Server locale su http://localhost:" + (process.env.PORT || 8787)));
