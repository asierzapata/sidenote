// End-to-end test of Sidenote's real web-push path (scheduler -> encryption -> HTTP) against a
// local fake push service that decrypts payloads (RFC 8291 aes128gcm) and verifies VAPID JWTs
// (RFC 8292), the way a real push service and browser would. The Rust tests stub the sender;
// this covers the real one. Run by scripts/verify.sh against its throwaway server.
//
//   node scripts/push-e2e.mjs <base-url> <owner-key> <db-path> [--with-tick]
//
// It rewrites push_subscriptions endpoints in the database directly (the API only accepts
// https), so never point it at a real database. --with-tick also waits 65s for a scheduled
// pass to check nothing is pushed twice.
import http from 'node:http'
import crypto from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const args = process.argv.slice(2)
const withTick = args.includes('--with-tick')
const [base, owner, dbPath] = args.filter((a) => !a.startsWith('--'))
if (!base || !owner || !dbPath) {
  console.error('usage: node scripts/push-e2e.mjs <base-url> <owner-key> <db-path> [--with-tick]')
  process.exit(2)
}
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const b64u = (buf) => Buffer.from(buf).toString('base64url')

async function api(token, method, path, body) {
  const res = await fetch(base + '/api/v1' + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text}`)
  return text ? JSON.parse(text) : null
}
const db = new DatabaseSync(dbPath)
db.exec('PRAGMA busy_timeout = 5000')
const sql = (query, ...params) => db.prepare(query).run(...params)
const rows = (query, ...params) => db.prepare(query).all(...params)

// --- the "browser": a P-256 key pair and auth secret, like PushManager.subscribe() makes
function makeBrowser() {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  return { ecdh, pub: ecdh.getPublicKey(), auth: crypto.randomBytes(16) }
}
const okDevice = makeBrowser()
const goneDevice = makeBrowser()

// --- RFC 8291 decryption, as the browser does it
function decrypt(device, body) {
  const salt = body.subarray(0, 16)
  const rs = body.readUInt32BE(16)
  const idlen = body[20]
  const asPub = body.subarray(21, 21 + idlen)
  const ct = body.subarray(21 + idlen)
  const secret = device.ecdh.computeSecret(asPub)
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), device.pub, asPub])
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, device.auth, keyInfo, 32))
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce)
  d.setAuthTag(ct.subarray(ct.length - 16))
  let pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()])
  let end = pt.length - 1
  while (end >= 0 && pt[end] === 0) end--
  if (pt[end] !== 2) throw new Error('missing last-record delimiter')
  return { rs, json: JSON.parse(pt.subarray(0, end).toString()) }
}

// --- RFC 8292 VAPID check
function verifyVapid(header, expectedPub, audience) {
  const m = /^vapid t=([^,\s]+),\s*k=(\S+)$/.exec(header || '')
  if (!m) throw new Error(`bad Authorization header: ${header}`)
  const [, jwt, k] = m
  if (k !== expectedPub) throw new Error('k= is not the server VAPID public key')
  const [h, p, s] = jwt.split('.')
  const raw = Buffer.from(k, 'base64url')
  const key = crypto.createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)) },
    format: 'jwk',
  })
  const sigOk = crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))
  if (!sigOk) throw new Error('JWT signature invalid')
  const claims = JSON.parse(Buffer.from(p, 'base64url'))
  const now = Date.now() / 1000
  if (claims.aud !== audience) throw new Error(`aud ${claims.aud} != ${audience}`)
  if (!(claims.exp > now && claims.exp <= now + 24 * 3600)) throw new Error(`exp out of range: ${claims.exp}`)
  if (!claims.sub) throw new Error('missing sub')
  return claims
}

// --- fake push service
const received = []
const service = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    received.push({ path: req.url, headers: req.headers, body })
    if (req.url === '/gone') { res.writeHead(410); res.end(); return }
    res.writeHead(201); res.end()
  })
})
await new Promise((r) => service.listen(0, '127.0.0.1', r))
const svcOrigin = `http://127.0.0.1:${service.address().port}`

try {
  // Let any urgent entries filed before this run (e.g. by the seed) be claimed first: they
  // were marked pushed with no devices to send to, and must not count here.
  await sleep(500)

  // 1. Subscribe two devices through the real API, exactly as the web app does.
  const { public_key: vapidPub } = await api(owner, 'GET', '/push/vapid-key')
  check('VAPID public key is a 65-byte P-256 point', Buffer.from(vapidPub, 'base64url').length === 65)
  const subOk = await api(owner, 'POST', '/push/subscriptions', {
    endpoint: 'https://push.invalid/ok', p256dh: b64u(okDevice.pub), auth: b64u(okDevice.auth), user_agent: 'test ok',
  })
  const subGone = await api(owner, 'POST', '/push/subscriptions', {
    endpoint: 'https://push.invalid/gone', p256dh: b64u(goneDevice.pub), auth: b64u(goneDevice.auth), user_agent: 'test gone',
  })
  check('API accepts browser-shaped subscriptions', !!subOk.id && !!subGone.id)
  // The API only takes https endpoints; point them at the local fake service instead.
  sql('UPDATE push_subscriptions SET endpoint = ? WHERE id = ?', `${svcOrigin}/ok`, subOk.id)
  sql('UPDATE push_subscriptions SET endpoint = ? WHERE id = ?', `${svcOrigin}/gone`, subGone.id)

  // 2. An agent files a normal entry: no push.
  const { token } = await api(owner, 'POST', '/agents', { name: 'push-e2e' })
  await api(token, 'POST', '/entries', { kind: 'report', key: 'push-e2e-normal', title: 'Just FYI', attention: 'normal' })
  await sleep(1500)
  check('normal entry sends no push', received.length === 0, `${received.length} requests`)

  // 3. An agent files an urgent entry: pushed immediately (scheduler is woken).
  const t0 = Date.now()
  const urgent = await api(token, 'POST', '/entries', {
    kind: 'report', key: 'push-e2e-checkout', title: 'Checkout is down', body: '## Errors\n\n5xx rate at 40% since 09:12', attention: 'urgent',
  })
  for (let i = 0; i < 50 && received.length < 2; i++) await sleep(100)
  check('urgent entry pushes to both devices within 5s', received.length === 2, `${received.length} requests after ${Date.now() - t0}ms`)

  const okReq = received.find((r) => r.path === '/ok')
  if (okReq) {
    const h = okReq.headers
    check('Content-Encoding: aes128gcm', h['content-encoding'] === 'aes128gcm', h['content-encoding'])
    check('TTL is 12 hours', h.ttl === '43200', `TTL=${h.ttl}`)
    check('urgent push is sent with Urgency: high', h.urgency === 'high', `Urgency=${h.urgency}`)
    try {
      const claims = verifyVapid(h.authorization, vapidPub, 'http://127.0.0.1') // aud is scheme://host; real push services use :443
      check('VAPID JWT valid (signature, aud, exp, sub)', true, `sub=${claims.sub}`)
    } catch (e) { check('VAPID JWT valid (signature, aud, exp, sub)', false, e.message) }
    try {
      const { json } = decrypt(okDevice, okReq.body)
      check('payload decrypts with the browser key', true, JSON.stringify(json))
      check('payload has entry_id/level/title/body/url for sw.js',
        json.entry_id === urgent.id && json.level === 'urgent' && json.title === 'Checkout is down' &&
        json.body === 'push-e2e: Errors' && json.url === `/entries/${urgent.id}`)
    } catch (e) { check('payload decrypts with the browser key', false, e.message) }
  }

  await sleep(300)
  const subs = rows('SELECT p.id, d.last_ok_at FROM push_subscriptions p JOIN destinations d ON d.id = p.id')
  check('410 subscription is removed', !subs.some((s) => s.id === subGone.id))
  check('delivered subscription gets last_ok_at', !!subs.find((s) => s.id === subOk.id)?.last_ok_at)

  // 4. A plain re-post of the same urgent key doesn't push again (by design); reraise does.
  const plain = received.length
  await api(token, 'POST', '/entries', { kind: 'report', key: 'push-e2e-checkout', title: 'Checkout still down', attention: 'urgent' })
  await sleep(1500)
  check('plain re-post of a still-urgent key does not push again', received.length === plain, `${received.length - plain} new`)
  const before = received.length
  await api(token, 'POST', '/entries', { kind: 'report', key: 'push-e2e-checkout', title: 'Checkout down again', attention: 'urgent', reraise: true })
  for (let i = 0; i < 50 && received.length === before; i++) await sleep(100)
  check('re-raised urgent entry pushes again (once, to the one live device)', received.length === before + 1, `${received.length - before} new`)

  // 5. Device levels: the live device switches to All, a third device to Off (do not disturb).
  await api(owner, 'PATCH', `/push/subscriptions/${subOk.id}`, { level: 'all' })
  const offDevice = makeBrowser()
  const subOff = await api(owner, 'POST', '/push/subscriptions', {
    endpoint: 'https://push.invalid/off', p256dh: b64u(offDevice.pub), auth: b64u(offDevice.auth), user_agent: 'test off',
  })
  sql('UPDATE push_subscriptions SET endpoint = ? WHERE id = ?', `${svcOrigin}/off`, subOff.id)
  await api(owner, 'PATCH', `/push/subscriptions/${subOff.id}`, { level: 'off' })

  const n0 = received.length
  await api(token, 'POST', '/entries', { kind: 'report', key: 'push-e2e-all', title: 'Nightly backup done', attention: 'normal' })
  for (let i = 0; i < 50 && received.length === n0; i++) await sleep(100)
  await sleep(500)
  const normalPushes = received.slice(n0)
  check('agent normal entry reaches the All device only', normalPushes.length === 1 && normalPushes[0].path === '/ok',
    normalPushes.map((r) => r.path).join(',') || 'none')
  if (normalPushes[0]) {
    check('normal push is sent with Urgency: normal', normalPushes[0].headers.urgency === 'normal', `Urgency=${normalPushes[0].headers.urgency}`)
    try {
      check('normal payload says level normal', decrypt(okDevice, normalPushes[0].body).json.level === 'normal')
    } catch (e) { check('normal payload says level normal', false, e.message) }
  }
  const n1 = received.length
  await api(token, 'POST', '/entries', { kind: 'report', key: 'push-e2e-off', title: 'Queue backed up', attention: 'urgent' })
  for (let i = 0; i < 50 && received.length === n1; i++) await sleep(100)
  await sleep(500)
  check('an Off device gets no push, not even urgent', !received.slice(n1).some((r) => r.path === '/off') && received.length === n1 + 1,
    received.slice(n1).map((r) => r.path).join(',') || 'none')

  // 6. Optionally wait for a full scheduler interval: nothing is pushed twice.
  if (withTick) {
    const settled = received.length
    console.log('…waiting 65s for a scheduled tick')
    await sleep(65_000)
    check('no duplicate pushes on the next scheduled tick', received.length === settled, `${received.length - settled} extra`)
  }
} catch (e) {
  check('test ran without errors', false, e.stack)
} finally {
  service.close()
  db.close()
}
const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
