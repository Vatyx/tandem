import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHmac, randomBytes } from 'node:crypto'
import { get } from 'node:http'
import { createServer } from '../server.mjs'

const cookie = 'tandem_native=' + 'f'.repeat(32)
const localFetch = (url, opts={}) => fetch(url,{...opts,headers:{...opts.headers,cookie}})

// Exercise the real HTTP interface with independent streams on an ephemeral port.
async function start(t, env = {}) {
  const server = createServer({...env,TANDEM_NATIVE_TOKEN:"f".repeat(32)})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const controllers = []
  t.after(() => {
    for (const controller of controllers) controller.abort()
    server.close()
    server.closeAllConnections()
  })
  async function connect(role, room = 'ROOM42', token = randomBytes(16).toString('hex')) {
    const controller = new AbortController()
    controllers.push(controller)
    const query = new URLSearchParams({ role, room, token })
    const response = await localFetch(base + '/api/events?' + query, { signal: controller.signal })
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /^text\/event-stream/)
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    async function next() {
      while (true) {
        while (!buffer.includes('\n\n')) {
          const { done, value } = await reader.read()
          assert.equal(done, false, 'Unexpected end of event stream')
          buffer += value
        }
        const end = buffer.indexOf('\n\n')
        const frame = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (frame.startsWith('data: ')) return JSON.parse(frame.slice(6))
      }
    }
    const first = await next()
    return { token, first, id: first.id, next, close: () => controller.abort() }
  }
  async function signal(token, to, data, room = 'ROOM42') {
    const res = await localFetch(base + '/api/signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ room, token, to, data }),
    })
    return res.status
  }
  return { base, connect, signal }
}

test('SDP and ICE stay between the host and the addressed guest', { timeout: 5000 }, async t => {
  const { connect, signal } = await start(t)
  const host = await connect('host')
  assert.deepEqual(host.first, { type: 'ready', id: host.id, host: host.id })
  const a = await connect('guest')
  const b = await connect('guest')
  assert.notEqual(a.id, b.id)
  for (const guest of [a, b]) {
    assert.deepEqual(guest.first, { type: 'ready', id: guest.id, host: host.id })
    assert.deepEqual(await host.next(), { type: 'join', id: guest.id })
  }
  const offer = { type: 'offer', sdp: 'v=0\r\n...' }
  assert.equal(await signal(host.token, b.id, offer), 204)
  assert.deepEqual(await b.next(), { type: 'signal', from: host.id, data: offer })
  const candidate = { type: 'ice', candidate: { candidate: 'candidate:42' } }
  assert.equal(await signal(b.token, host.id, candidate), 204)
  assert.deepEqual(await host.next(), { type: 'signal', from: b.id, data: candidate })
  assert.equal(await signal(a.token, b.id, offer), 403)
  assert.equal(await signal(a.token, a.id, offer), 403)
  assert.equal(await signal('invalid', host.id, offer), 401)
  assert.equal(await signal(a.token, host.id, offer, 'OTHER1'), 404)
  assert.equal(await signal(a.token, host.id, 'a'.repeat(65536)), 413)
  b.close()
  assert.deepEqual(await host.next(), { type: 'leave', id: b.id })
  assert.equal(await signal(host.token, b.id, offer), 404)
  host.close()
  assert.deepEqual(await a.next(), { type: 'closed' })
  assert.equal((await connect('host')).first.type, 'ready')
})

test('rooms reject invalid requests and allow seven guests plus the host', { timeout: 5000 }, async t => {
  const { connect } = await start(t)
  const error = code => ({ type: 'error', code })
  assert.deepEqual((await connect('guest')).first, error('not-found'))
  assert.deepEqual((await connect('host', 'short')).first, error('invalid'))
  assert.deepEqual((await connect('host', 'ROOM42', 'short')).first, error('invalid'))
  assert.deepEqual((await connect('invalid')).first, error('invalid'))
  const host = await connect('host')
  assert.deepEqual((await connect('guest', 'ROOM42', host.token)).first, error('invalid'))
  assert.deepEqual((await connect('host')).first, error('taken'))
  const guests = []
  for (let i = 0; i < 7; i++) {
    const guest = await connect('guest')
    guests.push(guest)
    assert.equal(guest.first.type, 'ready')
    assert.deepEqual(await host.next(), { type: 'join', id: guest.id })
  }
  assert.deepEqual((await connect('guest')).first, error('full'))
  guests[0].close()
  assert.deepEqual(await host.next(), { type: 'leave', id: guests[0].id })
  assert.equal((await connect('guest')).first.type, 'ready')
})

test('LAN links reflect the listening port and files outside public are unavailable', async t => {
  const { base } = await start(t)
  for (const path of ['/', '/main.mjs', '/api/info', '/api/lookup?room=ABC123', '/api/events?role=host']) {
    assert.equal((await fetch(base + path)).status, 403)
  }
  const info = await (await localFetch(base + '/api/info')).json()
  assert.ok(Array.isArray(info.urls))
  for (const url of info.urls) {
    assert.equal(new URL(url).port, new URL(base).port)
    assert.equal(url, new URL(url).origin)
  }
  async function infoFor(host, status = 200) {
    const req = get(base + '/api/info', { headers: { Host: host, cookie } })
    const [response] = await once(req, 'response')
    assert.equal(response.statusCode, status)
    if(status===403) return response.resume()
    let body = ''
    for await (const chunk of response) body += chunk
    return JSON.parse(body)
  }
  for (const host of ['localhost:4173', '[::1]:4173', '127.0.0.1']) {
    assert.deepEqual(await infoFor(host), info)
  }
  for (const host of ['game.example.org', '127.0.0.1.example.org', 'localhost.example.org:443', '192.168.1.2:4173']) {
    await infoFor(host,403)
  }
  assert.equal((await localFetch(base + '/api/info', { headers: { Origin: 'https://other.invalid' } })).status, 403)
  const script = await localFetch(base + '/peers.mjs')
  assert.equal(script.status, 200)
  assert.match(script.headers.get('content-type'), /^text\/javascript/)
  assert.ok((await script.text()).length > 0)
  for (const path of ['/server.mjs', '/..%2fserver.mjs', '/%2e%2e%5cserver.mjs', '/test/server.test.mjs']) {
    assert.equal((await localFetch(base + path)).status, 404)
  }
})

test('ICE settings are validated before opening the server', () => {
  for (const STUN_URLS of [
    'https://example.org', 'turn:example.org', 'stun:host,', 'stun:host:0',
    'stun:host:65536', 'stun:999.3.4.5', 'stun:host?transport=tcp', 'stun:[:::]',
  ]) {
    assert.throws(() => createServer({ STUN_URLS }), /STUN_URLS/)
  }
  for (const TURN_URLS of [
    'stun:host', 'turn:user:pass@host', 'turns:host?transport=udp', 'turn:host?transport=bad',
    'turn:host/relay', 'turn:-host', 'turn:foo..bar',
  ]) {
    assert.throws(() => createServer({ TURN_URLS, TURN_SECRET: 'secret' }), /TURN_URLS/)
  }
  assert.throws(() => createServer({ TURN_URLS: 'turn:host' }), /TURN_SECRET/)
  assert.throws(() => createServer({ TURN_SECRET: 'secret' }), /TURN_URLS/)
})

test('STUN can be configured without a relay', { timeout: 5000 }, async t => {
  const { connect } = await start(t, { STUN_URLS: 'stun:example.org:3478, stun:[2001:db8::1]' })
  const host = await connect('host')
  const guest = await connect('guest')
  for (const message of [host.first, guest.first, await host.next()]) {
    assert.deepEqual(message.iceServers, [{ urls: ['stun:example.org:3478', 'stun:[2001:db8::1]'] }])
  }
})

test('TURN credentials refresh on every join for both sides of the connection', { timeout: 5000 }, async t => {
  const TURN_SECRET = 'test-secret-never-forwarded'
  const urls = ['turn:example.org:3478?transport=udp', 'turns:example.org:5349?transport=tcp']
  const { connect } = await start(t, {
    STUN_URLS: 'stun:example.org', TURN_URLS: urls.join(', '), TURN_SECRET,
  })
  let now = Math.floor(Date.now() / 1000)
  t.mock.method(Date, 'now', () => now * 1000)
  const names = new Set()
  function verify(message) {
    assert.equal(JSON.stringify(message).includes(TURN_SECRET), false)
    const [stun, turn] = message.iceServers
    assert.deepEqual(stun, { urls: ['stun:example.org'] })
    assert.deepEqual(turn.urls, urls)
    assert.equal(Number(turn.username.split(':')[0]), now + 3600)
    assert.equal(names.has(turn.username), false)
    names.add(turn.username)
    const expected = createHmac('sha1', TURN_SECRET).update(turn.username).digest('base64')
    assert.equal(turn.credential, expected)
  }
  const host = await connect('host')
  verify(host.first)
  now += 7200
  for (let i = 0; i < 2; i++) {
    const guest = await connect('guest')
    verify(guest.first)
    verify(await host.next())
  }
})
