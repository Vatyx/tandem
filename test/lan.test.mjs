import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import http, { createServer as httpServer } from 'node:http'
import os from 'node:os'
import dgram from 'node:dgram'
import { syncBuiltinESMExports } from 'node:module'
import { createServer } from '../server.mjs'
import { installLAN } from '../lan.mjs'

const room = 'TAN123'
const cookie = 'tandem_native=' + 'f'.repeat(32)
const hostToken = '1'.repeat(32), guestToken = '2'.repeat(32)
const local = (path, opts = {}) => fetch(path, { ...opts, headers: { cookie, ...opts.headers } })
const post = (base, message) => local(base + '/api/signal', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(message),
})

async function start(t, server = createServer({ TANDEM_NATIVE_TOKEN: 'f'.repeat(32) })) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = '127.0.0.1:' + server.address().port
  return { base: 'http://' + address, address }
}

async function events(t, base, role, token) {
  const ctrl = new AbortController()
  t.after(() => ctrl.abort())
  const params = new URLSearchParams({ room, role, token })
  const stream = await local(base + '/api/events?' + params, { signal: ctrl.signal })
  assert.equal(stream.status, 200)
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  async function next() {
    while (!buffer.includes('\n\n')) {
      const { value, done } = await reader.read()
      assert.equal(done, false)
      buffer += value
    }
    const end = buffer.indexOf('\n\n')
    const message = JSON.parse(buffer.slice(6, end))
    buffer = buffer.slice(end + 2)
    return message
  }
  const first = await next()
  assert.equal(first.type, 'ready')
  return { id: first.id, next, close: () => ctrl.abort() }
}

test('two local app servers exchange a WebRTC offer and answer via a guest-only relay', { timeout: 5000 }, async t => {
  const hostServer = createServer({ TANDEM_NATIVE_TOKEN: 'f'.repeat(32) })
  const forwarded = []
  hostServer.on('request', req => {
    if (!req.url.includes('role=host') && !req.url.startsWith('/api/lookup')) {
      forwarded.push({ path: req.url, headers: req.headers })
    }
  })
  const host = await start(t, hostServer)
  const guest = await start(t)
  const owner = await events(t, host.base, 'host', hostToken)
  const lookup = '/api/lookup?room=' + room
  assert.deepEqual(await (await local(host.base + lookup)).json(), { prefix: '' })
  assert.deepEqual(await (await local(host.base + lookup + '&address=' + host.address)).json(), { prefix: '' })
  const url = guest.base + lookup + '&address=' + host.address
  assert.equal((await fetch(url)).status, 403)
  const { prefix } = await (await local(url)).json()
  assert.match(prefix, /^\/api\/relay\/[a-f0-9]{32}$/)
  const relay = guest.base + prefix
  const guestURL = relay + '/api/events?room=' + room + '&role=guest&token=' + guestToken
  assert.equal((await fetch(guestURL)).status, 403)
  assert.equal((await local(guestURL.replace('guest', 'host'))).status, 403)
  assert.equal((await local(guestURL.replace(room, 'OTHER1'))).status, 403)
  assert.equal((await local(relay + '/api/info')).status, 404)
  const peer = await events(t, relay, 'guest', guestToken)
  assert.deepEqual(await owner.next(), { type: 'join', id: peer.id })
  assert.equal((await local(guestURL)).status, 403)

  const answer = { room, token: guestToken, to: owner.id, data: { type: 'answer', sdp: 'guest' } }
  assert.equal((await post(relay, { ...answer, room: 'OTHER1' })).status, 403)
  assert.equal((await post(relay, { ...answer, token: hostToken })).status, 403)
  assert.equal((await post(relay, { ...answer, data: {type: 'offer'} })).status, 403)
  assert.equal((await post(relay, { ...answer, data: {type: 'ice', candidate: 'x'.repeat(65536)} })).status, 413)
  assert.equal((await post(relay, answer)).status, 204)
  assert.deepEqual(await owner.next(), { type: 'signal', from: peer.id, data: answer.data })
  assert.equal(forwarded.length, 3)
  for (const { headers } of forwarded) {
    assert.equal(headers.cookie, undefined)
    assert.equal(headers.origin, undefined)
    assert.equal(headers.host, host.address)
  }
  const offer = { room, token: hostToken, to: peer.id, data: { type: 'offer', sdp: 'host' } }
  assert.equal((await post(host.base, offer)).status, 204)
  assert.deepEqual(await peer.next(), { type: 'signal', from: owner.id, data: offer.data })
  peer.close()
  assert.deepEqual(await owner.next(), { type: 'leave', id: peer.id })
  assert.equal((await post(relay, answer)).status, 404)
})

test('lookup rejects unsafe addresses, invalid room codes and missing rooms', { timeout: 5000 }, async t => {
  const guest = await start(t)
  const host = await start(t)
  const lookup = guest.base + '/api/lookup?room=' + room + '&address='
  for (const address of ['203.0.113.7:4187', 'localhost:4187', '127.0.0.1:80', '127.0.0.1:99999',
    '127.0.0.1:4187/other', 'http://127.0.0.1:4187', '127.0.0.1:4187@host.invalid']) {
    assert.equal((await local(lookup + encodeURIComponent(address))).status, 400)
  }
  assert.equal((await local(guest.base + '/api/lookup?room=short')).status, 400)
  assert.equal((await local(lookup + host.address)).status, 404)
  const result = await (await fetch(host.base + '/api/room?room=' + room)).json()
  assert.equal(result.found, false)
  assert.equal(result.room, room)
})

test('a redirect or stale probe response cannot authorize a relay', { timeout: 5000 }, async t => {
  const guest = await start(t)
  let hits = 0
  const mock = await start(t, httpServer((req, res) => {
    hits++
    if (hits === 1) return res.writeHead(302, { Location: '/redirected' }).end()
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ service: 'tandem', version: 1, room, found: true, nonce: 'stale' }))
  }))
  const url = guest.base + '/api/lookup?room=' + room + '&address=' + mock.address
  assert.equal((await local(url)).status, 404)
  assert.equal((await local(url)).status, 404)
  assert.equal(hits, 2)
})

// Exercise both discovery paths without broadcasting any test room codes
// or opening UDP sockets on the developer's network.
test('code discovery works via multicast and subnet broadcast with different server ports', async t => {
  const guestIP = '192.168.21.10', hostIP = '192.168.21.11'
  const sockets = new Map()
  let destination = '239.255.41.73'
  t.mock.method(os, 'networkInterfaces', () => ({
    en0: [{ family: 'IPv4', address: guestIP, netmask: '255.255.255.0', internal: false }],
  }))
  t.mock.method(dgram, 'createSocket', () => {
    const socket = new EventEmitter()
    let port
    socket.bind = (p, ip, ready) => {
      port = p || 53423
      sockets.set(port, socket)
      ready()
    }
    socket.close = () => sockets.delete(port)
    socket.unref = socket.addMembership = socket.setMulticastTTL =
      socket.setMulticastInterface = socket.setBroadcast = () => {}
    socket.send = (packet, to, ip) => {
      if (ip !== destination && ip !== guestIP) return
      const address = ip === guestIP ? hostIP : guestIP
      queueMicrotask(() => sockets.get(to)?.emit('message', Buffer.from(packet), { port, address }))
    }
    return socket
  })
  t.mock.method(http, 'request', (options, receive) => {
    assert.equal(options.host, hostIP)
    assert.equal(options.port, 42986)
    const req = new EventEmitter()
    req.destroy = () => {}
    req.end = () => {
      const url = new URL(options.path, 'http://localhost')
      const reply = new EventEmitter()
      reply.headers = { 'content-type': 'application/json' }
      reply.statusCode = 200
      receive(reply)
      reply.emit('data', JSON.stringify({
        service: 'tandem', version: 1, room, found: true, nonce: url.searchParams.get('nonce'),
      }))
      reply.emit('end')
    }
    return req
  })
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  const host = new EventEmitter()
  host.address = () => ({ address: '0.0.0.0', port: 42986 })
  host.listening = true
  installLAN(host, {hasRoom: key => key === room})
  host.emit('listening')
  const { route } = installLAN(new EventEmitter(), { hasRoom: () => false })
  const req = { method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:4187' } }
  const url = new URL('http://127.0.0.1:4187/api/lookup?room=' + room)
  for (destination of ['239.255.41.73', '192.168.21.255']) {
    const result = await new Promise(resolve => {
      route(req, { writeHead() {}, end: body => resolve(JSON.parse(body)) }, url)
    })
    assert.match(result.prefix, /^\/api\/relay\/[0-9a-f]{32}$/)
    assert.equal(sockets.size, 1)
  }
  host.emit('close')
  assert.equal(sockets.size, 0)
})
