// The client for HTTPS against servers of this computer: node tests/https.mjs <program of tests/https.espuki>
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { makeAuthority, startRawStandIn, startStandIn } from './tools/stand_in.mjs';

const program = process.argv[2];
const authority = makeAuthority();

/** Sends a request with the client and gives what it saw: `{ answered }` or `{ problem }`. */
const ask = (order, environment = { SSL_CERT_FILE: authority.certificate }) => new Promise((resolve, reject) => {
  const whole = { method: 'GET', headers: [], form: null, json: null, user: null, token: null, file: null, parts: null, milliseconds: 5000, bytes: 10_000_000, certificates: null, isPublic: false, ...order };
  const child = spawn(program, [JSON.stringify(whole)], { env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  const [out, err] = [[], []];
  child.stdout.on('data', (data) => out.push(data));
  child.stderr.on('data', (data) => err.push(data));
  child.on('close', (status) => { status === 0 ? resolve(JSON.parse(Buffer.concat(out).toString())) : reject(new Error(Buffer.concat(err).toString())); });
});

/** What the client says about an answer that a server writes byte for byte. `write` gets the connection, or is the whole answer. */
async function askRaw(write, order = {}) {
  const server = await startRawStandIn(authority, typeof write === 'function' ? write : (socket) => socket.end(Buffer.from(write, 'latin1')));
  try {
    return await ask({ url: `${server.address}/secret-path?key=secret-word`, ...order });
  } finally {
    await server.stop();
  }
}

test('should send requests that a server reads as they were meant', async () => {
  const seen = [];
  const server = await startStandIn(authority, (request, body) => { seen.push({ method: request.method, url: request.url, headers: request.headers, body }); return { body: { isRight: true } }; });
  try {
    const url = `${server.address}/a%20b/?page=2&word=ñ#part`.replace('ñ', '%C3%B1');
    const { answered } = await ask({ url, headers: [{ name: 'Accept', value: 'application/json' }], token: 'the-token' });
    assert.equal(answered.status, 200);
    assert.equal(answered.body, '{"isRight":true}');
    assert.equal(answered.headers.find(({ name }) => name === 'content-type').value, 'application/json');
    assert.equal(seen[0].url, '/a%20b/?page=2&word=%C3%B1');
    assert.equal(seen[0].headers.host, server.address.slice('https://'.length));
    assert.equal(seen[0].headers.accept, 'application/json');
    assert.equal(seen[0].headers.authorization, 'Bearer the-token');
    assert.equal(seen[0].headers['content-length'], undefined);
    const fields = [{ name: 'code', value: 'a+b/c=&%' }, { name: 'long name', value: 'ñ 😀\r\n' }];
    await ask({ method: 'POST', url: server.address, form: fields, user: 'and:secret' });
    assert.deepEqual([...new URLSearchParams(seen[1].body)], fields.map(({ name, value }) => [name, value]));
    assert.equal(seen[1].headers['content-type'], 'application/x-www-form-urlencoded');
    assert.equal(Buffer.from(seen[1].headers.authorization.slice('Basic '.length), 'base64').toString(), 'the name:and:secret');
    assert.equal(seen[1].url, '/');
    await ask({ method: 'PUT', url: server.address, json: 'one "text" ñ' });
    assert.equal(JSON.parse(seen[2].body), 'one "text" ñ');
  } finally {
    await server.stop();
  }
});

test('should send a file while it reads it, and say when the file or the server stops too soon', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'https-'));
  const path = join(folder, 'large');
  const content = randomBytes(5_000_001);
  writeFileSync(path, content);
  const seen = [];
  const server = await startStandIn(authority, async (request, body, bytes) => { seen.push([request.headers['content-length'], request.headers['content-type'], bytes]); return { body: 'fine' }; });
  try {
    for (const size of [5_000_001, 70_000, 65_536, 1, 0]) {
      seen.length = 0;
      const { answered } = await ask({ method: 'PUT', url: server.address, file: { path, size } });
      assert.equal(answered.body, 'fine');
      assert.deepEqual(seen[0].slice(0, 2), [String(size), 'application/pdf']);
      assert(seen[0][2].equals(content.subarray(0, size)), `${size}`);
    }
    const { problem } = await ask({ method: 'PUT', url: server.address, file: { path, size: 5_000_011 } });
    assert.match(problem.message, /has no answer: the file of the request ended 10 bytes too soon$/);
    assert.match((await ask({ method: 'PUT', url: server.address, file: { path: join(folder, 'none'), size: 1 } })).problem.message, /No such file/);
  } finally {
    await server.stop();
  }
  // A server that refuses the request answers before it has the whole body, and closes.
  const refused = await askRaw((socket) => { socket.write('HTTP/1.1 403 Forbidden\r\ncontent-length: 2\r\n\r\nno'); setTimeout(() => socket.end(), 300); }, { method: 'PUT', file: { path, size: 5_000_001 } });
  assert.deepEqual([refused.answered?.status, refused.answered?.body], [403, 'no'], JSON.stringify(refused));
  rmSync(folder, { recursive: true });
});

test('should send a form with texts and files that Node reads as they were meant', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'https-'));
  const path = join(folder, 'large');
  const content = randomBytes(3_000_000);
  writeFileSync(path, content);
  let seen;
  const server = await startStandIn(authority, async (request, body, bytes) => {
    assert.equal(Number(request.headers['content-length']), bytes.length);
    seen = [...await new Response(bytes, { headers: { 'content-type': request.headers['content-type'] } }).formData()];
    return { body: 'fine' };
  });
  const text = (name, value) => ({ name, text: value, path: '', size: 0, fileName: '' });
  const file = (name, size, fileName) => ({ name, text: null, path, size, fileName });
  try {
    const { answered } = await ask({ method: 'POST', url: server.address, parts: [text('purpose', 'ocr'), file('file', 3_000_000, 'Célula "A".pdf'), text('odd "name"', '--0123\r\n--x ñ\r\n'), file('empty', 0, 'x\r\ny')] });
    assert.equal(answered?.body, 'fine', JSON.stringify(answered));
    assert.deepEqual(seen.map(([name]) => name), ['purpose', 'file', 'odd "name"', 'empty']);
    assert.deepEqual([seen[0][1], seen[2][1]], ['ocr', '--0123\r\n--x ñ\r\n']);
    assert.deepEqual([seen[1][1].name, seen[1][1].type, seen[3][1].name, seen[3][1].size], ['Célula "A".pdf', 'application/pdf', 'x\r\ny', 0]);
    assert(Buffer.from(await seen[1][1].arrayBuffer()).equals(content));
  } finally {
    await server.stop();
    rmSync(folder, { recursive: true });
  }
});

test('should read every form of an answer, however it arrives', async () => {
  const chunked = 'HTTP/1.1 200 OK\r\nTransfer-Encoding: Chunked\r\nX-Odd:\t a: b \r\n\r\n5;name="x"\r\nhello\r\n00000C\r\n, two\r\nlines\r\n0\r\nChecksum: x\r\n\r\n';
  const expected = { status: 200, headers: [{ name: 'transfer-encoding', value: 'Chunked' }, { name: 'x-odd', value: 'a: b' }], body: 'hello, two\r\nlines', warning: null };
  assert.deepEqual((await askRaw(chunked)).answered, expected);
  // One byte after another.
  assert.deepEqual((await askRaw(async (socket) => { socket.setNoDelay(true); for (const byte of Buffer.from(chunked)) { socket.write(Buffer.from([byte])); await pause(1); } })).answered, expected);
  const until = await askRaw('HTTP/1.0 404 Not Found\r\nServer: old\r\n\r\nno length');
  assert.deepEqual([until.answered.status, until.answered.body], [404, 'no length']);
  // The connection can stay open after an answer with a length, and more bytes do not belong to it.
  const sized = await askRaw((socket) => { socket.write('HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 201 Created\r\nContent-Length: 4\r\ncontent-length: 4\r\n\r\nfourmore'); });
  assert.deepEqual([sized.answered.status, sized.answered.body], [201, 'four']);
  const empty = await askRaw((socket) => { socket.write('HTTP/1.1 204 No Content\r\n\r\n'); });
  assert.deepEqual([empty.answered.status, empty.answered.body], [204, '']);
  const head = await askRaw((socket) => { socket.write('HTTP/1.1 200 OK\nContent-Length: 1000\n\n'); }, { method: 'HEAD' });
  assert.deepEqual([head.answered.status, head.answered.body], [200, '']);
});

test('should give large answers whole, and refuse the ones over the limit before they arrive', async () => {
  const large = randomBytes(6_000_000);
  const server = await startStandIn(authority, (request) => ({ body: large, headers: request.url === '/sized' ? { 'content-length': large.length } : { 'transfer-encoding': 'chunked' } }));
  try {
    for (const path of ['/sized', '/pieces']) {
      const started = performance.now();
      const { answered } = await ask({ url: server.address + path });
      assert(Buffer.from(answered.body, 'latin1').equals(large), path);
      assert(performance.now() - started < 4000, `${path} took ${performance.now() - started} ms`);
      const { problem } = await ask({ url: server.address + path, bytes: 5_999_999 });
      assert.match(problem.message, /its answer has more than 5999999 bytes/);
      assert.equal(problem.isTemporary, false);
    }
  } finally {
    await server.stop();
  }
  const { problem } = await askRaw((socket) => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); socket.write(Buffer.alloc(2000)); }, { bytes: 1000 });
  assert.match(problem.message, /more than 1000 bytes/);
});

test('should refuse what has not the form of an answer, and show nothing of the request', async () => {
  const answers = {
    'hello': /ended before its answer/,
    'SSH-2.0-OpenSSH\r\n\r\n': /does not start as one of HTTP/,
    'HTTP/1.1 20 OK\r\n\r\n': /does not start as one of HTTP/,
    'HTTP/1.1 200 OK\r\nno colon\r\n\r\n': /a header of its answer has no name/,
    'HTTP/1.1 200 OK\r\nA: 1\r\n folded\r\n\r\n': /a header of its answer has no name/,
    'HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nshort': /in the middle of its answer/,
    'HTTP/1.1 200 OK\r\nContent-Length: -1\r\n\r\n': /the length of its answer is not a number/,
    'HTTP/1.1 200 OK\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nab': /its answer has two lengths/,
    'HTTP/1.1 200 OK\r\nContent-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n': /do not say how long/,
    'HTTP/1.1 200 OK\r\nTransfer-Encoding: gzip, chunked\r\n\r\n0\r\n\r\n': /do not say how long/,
    'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nxyz\r\n': /the size of a piece of its answer is not a number/,
    'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nffffffffffffffffffff\r\n': /the size of a piece of its answer is not a number/,
    'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nabc\r\n': /longer than its size/,
    'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n': /in the middle of its answer/,
    [`HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n${'0'.repeat(5000)}`]: /between the pieces of its answer is too long/,
    [`HTTP/1.1 200 OK\r\nA: ${'a'.repeat(70_000)}`]: /too many headers/,
  };
  for (const [answer, expected] of Object.entries(answers)) {
    const { problem } = await askRaw(answer, { headers: [{ name: 'x-key', value: 'secret-word' }], token: 'secret-word' });
    assert(problem, `This was an answer: ${answer.slice(0, 80)}`);
    assert.match(problem.message, expected, answer.slice(0, 80));
    assert.match(problem.message, /^The request to localhost:\d+ has no answer/);
    assert(!problem.message.includes('secret'), problem.message);
    assert.equal(problem.isTemporary, false);
  }
});

test('should give up when a server does not answer in time', async () => {
  const started = performance.now();
  // It sends a byte every now and then, so only the time of the whole request can end it.
  const { problem } = await askRaw(async (socket) => { for (let turn = 0; turn < 40 && !socket.destroyed; turn += 1) { socket.write('H'); await pause(100); } }, { milliseconds: 500 });
  assert.match(problem.message, /did not answer within 500 milliseconds/);
  assert.equal(problem.isTemporary, true);
  assert(performance.now() - started < 3000);
});

test('should only talk with a server that proves who it is, with the encryption that the rules ask for', async () => {
  const server = await startStandIn(authority, () => ({ body: 'reached' }));
  const others = await Promise.all([{ minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: undefined, ecdhCurve: 'auto' }, { ecdhCurve: 'X25519' }, { ciphers: 'TLS_AES_128_GCM_SHA256' }].map((options) => startStandIn(authority, () => ({ body: 'reached' }), options)));
  try {
    assert.equal((await ask({ url: server.address })).answered.body, 'reached');
    assert.equal((await ask({ url: server.address.replace('localhost', '127.0.0.1') })).answered.body, 'reached');
    // Nobody signed the certificate of another authority.
    const unknown = await ask({ url: server.address }, { SSL_CERT_FILE: makeAuthority().certificate });
    assert.match(unknown.problem.message, /^The request to localhost:\d+ has no answer: The system refused/);
    for (const other of others) assert(!('answered' in await ask({ url: other.address })));
  } finally {
    await Promise.all([server, ...others].map(({ stop }) => stop()));
  }
  const { problem } = await ask({ url: server.address });
  assert.equal(problem.isTemporary, true);
});

test('should say when the keys of a connection are weaker than the best ones', async () => {
  for (const [ecdhCurve, warning] of [['MLKEM1024', null], ['X25519MLKEM768', /^The keys come from X25519MLKEM768 and not from ML-KEM-1024\./]]) {
    const server = await startStandIn(authority, () => ({ body: 'reached' }), { ecdhCurve });
    const { answered } = await ask({ url: server.address, isPublic: true });
    await server.stop();
    if (warning) assert.match(answered.warning, warning); else assert.equal(answered.warning, null);
  }
});

test('should refuse a server that only has weaker keys, and name the words of the language that allow them, when the code does not say that it is a public site', async () => {
  const server = await startStandIn(authority, () => ({ body: 'reached' }), { ecdhCurve: 'X25519MLKEM768' });
  try {
    const { problem } = await ask({ url: server.address });
    assert.match(problem.message, /ML-KEM-1024/);
    assert.match(problem.message, /even with x25519mlkem768/);
  } finally {
    await server.stop();
  }
});

test('should encrypt a connection as the caller says, for the host that the caller names', async () => {
  const server = await startStandIn(authority, () => ({ body: 'reached' }));
  try {
    // The authority only counts for the encryption of the caller, and nothing else trusts it.
    const { answered } = await ask({ url: server.address, certificates: authority.certificate }, {});
    assert.equal(answered.body, 'reached');
    assert.match((await ask({ url: server.address }, {})).problem.message, /has no answer: The system refused/);
    const other = makeAuthority();
    assert.match((await ask({ url: server.address, certificates: other.certificate })).problem.message, /has no answer: The system refused/);
  } finally {
    await server.stop();
  }
});

test('should stop at an address or a header that nobody should send', async () => {
  for (const url of ['http://localhost/', 'https://', 'https://user:word@localhost/', 'https://localhost:0/', 'https://localhost:99999/', 'https://local host/', 'https://localhost/a b', 'https://localhost/\r\nx: y', 'https://localhost/ñ']) {
    await assert.rejects(ask({ url }), /The address of a request has the form/, url);
  }
  await assert.rejects(ask({ url: 'https://localhost/', headers: [{ name: 'x', value: 'a\r\ny: z' }] }), /without line breaks/);
  await assert.rejects(ask({ url: 'https://localhost/', headers: [{ name: 'x y', value: 'a' }] }), /The name of a header/);
});
