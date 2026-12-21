// Allow-listing forward proxy (HTTP absolute-URI and CONNECT). ALLOW = comma list of host names (exact or *.suffix).
// Every decision is appended to LOG_FILE (jsonl, on a volume, survives a restart); GET :3129 returns the whole file as a JSON array.
// Robustness: one broken connection must never take the process down (a client RST after a denied CONNECT used to crash it).
import http from 'node:http'; import net from 'node:net'; import fs from 'node:fs';
const ALLOW = (process.env.ALLOW || '').split(',').map((s) => s.trim()).filter(Boolean);
const LOG_FILE = process.env.LOG_FILE || '/egress-log/decisions.jsonl';
const ok = (h) => ALLOW.some((a) => a === h || (a.startsWith('*.') && h.endsWith(a.slice(1))));
const record = (e) => { try { fs.appendFileSync(LOG_FILE, JSON.stringify({ at: Date.now(), ...e }) + '\n'); } catch { /* log dir missing: keep serving */ } };
const readLog = () => { try { return fs.readFileSync(LOG_FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const quiet = (s) => { s.on('error', () => {}); return s; };   // every socket: errors are routine (RST, EPIPE, timeouts)
process.on('uncaughtException', (e) => console.error('[egress-proxy] uncaught (kept running):', e?.code || e?.message));
process.on('unhandledRejection', (e) => console.error('[egress-proxy] unhandled rejection (kept running):', e));
const IDLE_MS = 15 * 60_000;

const proxy = http.createServer((req, res) => {
  quiet(req); quiet(res); quiet(req.socket);
  // tallyroll: a platform's health probe (Flect GETs /healthz on the service's port).
  if (req.url === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok\n'); }
  let u; try { u = new URL(req.url); } catch { res.writeHead(400).end(); return; }
  const allowed = ok(u.hostname); record({ kind: 'http', host: u.hostname, allowed });
  if (!allowed) { res.writeHead(403, { 'content-type': 'text/plain' }); return res.end(`egress denied: ${u.hostname}\n`); }
  const up = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method: req.method, headers: req.headers }, (r) => { quiet(r); res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on('error', () => { try { res.headersSent ? res.destroy() : res.writeHead(502).end(); } catch {} });
  res.on('close', () => up.destroy()); req.pipe(up);
});
proxy.on('error', (e) => console.error('[egress-proxy] server error:', e.code));
proxy.on('clientError', (_e, sock) => { try { sock.destroy(); } catch {} });
proxy.on('connect', (req, sock, head) => {
  quiet(sock); sock.setTimeout(IDLE_MS, () => sock.destroy());
  const [host, port] = req.url.split(':'); const allowed = ok(host); record({ kind: 'connect', host, allowed });
  if (!allowed) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
  const up = quiet(net.connect(Number(port) || 443, host, () => { sock.write('HTTP/1.1 200 Connection Established\r\n\r\n'); if (head?.length) up.write(head); up.pipe(sock); sock.pipe(up); }));
  up.setTimeout(IDLE_MS, () => up.destroy());
  up.on('error', () => { if (!sock.destroyed) sock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); });
  up.on('close', () => sock.destroy()); sock.on('close', () => up.destroy());
});
proxy.listen(3128, '0.0.0.0', () => console.log('[egress-proxy] 3128, allow:', ALLOW.join(' '), '| log:', LOG_FILE));
const logSrv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify(readLog())); });
logSrv.on('error', () => {}); logSrv.listen(3129, '0.0.0.0');
