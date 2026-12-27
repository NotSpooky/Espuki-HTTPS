// Servers on this computer that stand for other systems, with certificates of an authority that only the tests have.
// The programs trust it when the variable SSL_CERT_FILE has `authority.certificate`.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createSecureServer } from 'node:https';
import { createServer as createRawServer } from 'node:tls';

const openssl = (folder, ...options) => execFileSync('openssl', options, { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'] });

/** An authority with a certificate for `localhost` and 127.0.0.1, in a folder that goes away with the process. */
export function makeAuthority() {
  const folder = mkdtempSync(join(tmpdir(), 'authority-'));
  process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-384', '-nodes'];
  openssl(folder, 'req', '-x509', ...key, '-keyout', 'root.key', '-out', 'root.pem', '-days', '2', '-subj', '/CN=Authority of the tests', '-addext', 'basicConstraints=critical,CA:TRUE');
  openssl(folder, 'req', ...key, '-keyout', 'server.key', '-out', 'server.csr', '-subj', '/CN=localhost');
  writeFileSync(join(folder, 'names'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\n');
  openssl(folder, 'x509', '-req', '-in', 'server.csr', '-CA', 'root.pem', '-CAkey', 'root.key', '-CAcreateserial', '-out', 'server.pem', '-days', '2', '-extfile', 'names');
  return { certificate: join(folder, 'root.pem'), key: readFileSync(join(folder, 'server.key')), chain: readFileSync(join(folder, 'server.pem')) };
}

const encryption = (authority) => ({ key: authority.key, cert: authority.chain, minVersion: 'TLSv1.3', ciphers: 'TLS_AES_256_GCM_SHA384', ecdhCurve: 'MLKEM1024:X25519MLKEM768' });

/** Starts a server on a free port of 127.0.0.1, and gives its address and how to end it. */
async function listening(server) {
  const sockets = new Set();
  server.on('secureConnection', (socket) => { sockets.add(socket); socket.on('error', () => {}); socket.once('close', () => sockets.delete(socket)); });
  server.on('tlsClientError', () => {});
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return {
    address: `https://localhost:${server.address().port}`,
    stop: () => new Promise((resolve) => { server.close(resolve); for (const socket of sockets) socket.destroy(); }),
  };
}

/** A server for HTTPS. `answer(request, body, bytes)` gives `{ status, headers, body }`, where the body can be an object for JSON. */
export const startStandIn = (authority, answer, options = {}) => listening(createSecureServer({ ...encryption(authority), ...options }, async (request, response) => {
  const parts = [];
  // A client can go away before its whole body is here.
  try { for await (const part of request) parts.push(part); } catch { return; }
  try {
    const { status = 200, headers = {}, body = '' } = await answer(request, Buffer.concat(parts).toString(), Buffer.concat(parts));
    const isJson = typeof body === 'object' && !Buffer.isBuffer(body);
    response.writeHead(status, { ...(isJson ? { 'content-type': 'application/json' } : {}), ...headers }).end(isJson ? JSON.stringify(body) : body);
  } catch (failure) {
    response.writeHead(500).end(String(failure.stack));
  }
}));

/** A server that lets `answer(socket, head)` write whatever it wants after the head of a request arrived. */
export const startRawStandIn = (authority, answer, options = {}) => listening(createRawServer({ ...encryption(authority), ...options }, (socket) => {
  let head = '';
  const hear = (data) => {
    head += data.toString('latin1');
    if (!head.includes('\r\n\r\n')) return;
    socket.off('data', hear);
    socket.resume();
    answer(socket, head);
  };
  socket.on('data', hear);
}));
