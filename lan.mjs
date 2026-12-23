import { randomBytes } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { request } from 'node:http'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'

const GROUP = '239.255.41.73'
const PORT = 41734
const MAX_SIGNAL = 64 * 1024
const code = /^[A-Z0-9]{6}$/
const token = /^[a-f0-9]{32}$/
const nonce = () => randomBytes(16).toString('hex')
const loopback = ip => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)
const privateIP = ip => isIPv4(ip) && /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(ip)
const ipv4 = ip => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0)
const interfaces = () => Object.values(networkInterfaces()).flat().filter(i =>
  i.family === 'IPv4' && !i.internal && privateIP(i.address) && i.netmask !== '0.0.0.0')

// No DNS or redirects. Accept only unicast addresses on a directly connected
// private IPv4 network. Loopback also supports separate app instances on one Mac.
function onLAN(ip, list = interfaces()) {
  if (!privateIP(ip)) return false
  const address = ipv4(ip)
  return list.some(i => {
    const mask = ipv4(i.netmask)
    const host = address & ~mask
    return host !== 0 && host !== ~mask && (address & mask) === (ipv4(i.address) & mask)
  })
}

function target(address) {
  const match = /^([\d.]+):([1-9]\d{3,4})$/.exec(address)
  if (!match) return
  const [, host, port] = match
  if (+port < 1024 || +port > 65535 || (host !== '127.0.0.1' && !onLAN(host))) return
  return { host, port: +port }
}

// Only answer exact room queries. A fresh, per-interface source socket for
// discovery lets the host reply directly even with several apps on one Mac.
function listen(server, hasRoom) {
  const socket = createSocket({ type: 'udp4', reuseAddr: true })
  socket.on('error', () => {}) // Manual address entry still works without UDP.
  socket.on('message', (packet, sender) => {
    if (packet.length > 96 || !server.listening) return
    const match = /^TANDEM1 FIND ([A-Z0-9]{6}) ([0-9a-f]{32})$/.exec(packet.toString())
    if (!match || !hasRoom(match[1]) || sender.port < 1024 || !onLAN(sender.address)) return
    const answer = 'TANDEM1 HERE ' + match[2] + ' ' + server.address().port
    socket.send(answer, sender.port, sender.address, () => {})
  })
  socket.bind(PORT, '0.0.0.0', () => {
    for (const i of interfaces()) {
      try { socket.addMembership(GROUP, i.address) } catch {}
    }
  })
  socket.unref()
  server.once('close', () => { try { socket.close() } catch {} })
}

function discover(room) {
  return new Promise(resolve => {
    const sockets = []
    const challenge = nonce()
    const question = 'TANDEM1 FIND ' + room + ' ' + challenge
    const reply = new RegExp('^TANDEM1 HERE ' + challenge + ' ([0-9]{4,5})$')
    const timeout = setTimeout(() => finish(), 1550)
    function finish(result) {
      clearTimeout(timeout)
      for (const s of sockets) {
        try { s.close() } catch {}
      }
      resolve(result)
    }
    for (const i of interfaces()) {
      const socket = createSocket('udp4')
      sockets.push(socket)
      socket.on('error', () => {})
      socket.on('message', (packet, sender) => {
        if (sender.port !== PORT || packet.length > 80) return
        const match = reply.exec(packet.toString())
        if (!match || !onLAN(sender.address, [i])) return
        const result = target(sender.address + ':' + match[1])
        if (result) finish(result)
      })
      socket.bind(0, i.address, () => {
        try {
          socket.setMulticastTTL(1)
          socket.setMulticastInterface(i.address)
          socket.send(question, PORT, GROUP, () => {})
        } catch {}
        // Some home routers filter multicast but pass subnet broadcasts.
        try {
          socket.setBroadcast(true)
          const end = (ipv4(i.address) | ~ipv4(i.netmask)) >>> 0
          const broadcast = [24,16,8,0].map(bits => (end >>> bits) & 255).join('.')
          if (privateIP(broadcast)) socket.send(question, PORT, broadcast, () => {})
        } catch {}
      })
    }
    if (!sockets.length) finish()
  })
}

// Before issuing a relay URL require a Tandem response to a fresh challenge.
// This is a protocol check, not authentication of another player.
function probe(remote, room) {
  const challenge = nonce()
  const path = '/api/room?room=' + room + '&nonce=' + challenge
  return new Promise(resolve => {
    const req = request({ ...remote, agent: false, path }, response => {
      if (response.statusCode !== 200 || !/^application\/json\b/i.test(response.headers['content-type'])) {
        response.destroy()
        return finish(false)
      }
      let body = ''
      response.on('data', chunk => {
        body += chunk
        if (body.length > 1024) finish(false)
      })
      response.on('error', () => finish(false))
      response.on('end', () => {
        let proof
        try { proof = JSON.parse(body) } catch { return finish(false) }
        finish(proof?.service === 'tandem' && proof.version === 1 &&
          proof.nonce === challenge && proof.room === room && proof.found === true)
      })
    })
    const timer = setTimeout(() => finish(false), 1800)
    function finish(ok) {
      clearTimeout(timer)
      req.destroy()
      resolve(ok)
    }
    req.on('error', () => finish(false))
    req.end()
  })
}

function json(res, status, value) {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(value))
}

// Forward only Tandem's two signaling requests. Rebuild every URL and header
// locally so the launch cookie, other headers and arbitrary paths stay local.
function openEvents(entry, params, res, release) {
  const key = params.get('token')
  if (entry.token || !token.test(key) || params.get('room') !== entry.room || params.get('role') !== 'guest') {
    return res.writeHead(403).end()
  }
  entry.token = key
  clearTimeout(entry.timer)
  const path = '/api/events?' + new URLSearchParams({ room: entry.room, role: 'guest', token: key })
  const stream = request({ ...entry.remote, path, agent: false }, response => {
    clearTimeout(handshake)
    if (response.statusCode !== 200 || !/^text\/event-stream\b/i.test(response.headers['content-type'])) {
      response.destroy()
      return fail()
    }
    entry.live = true
    response.setTimeout(45000, fail)
    response.on('error', fail)
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform' })
    response.pipe(res)
  })
  const handshake = setTimeout(fail, 6000)
  function fail() {
    if (res.destroyed || res.writableEnded) return
    if (!res.headersSent) res.writeHead(502)
    res.end()
  }
  res.once('close', () => {
    clearTimeout(handshake)
    entry.live = false
    release()
    stream.destroy()
  })
  stream.on('error', fail)
  stream.end()
}

function postSignal(entry, req, res) {
  if (!entry.live) return res.writeHead(403).end()
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'])) return res.writeHead(415).end()
  const chunks = []
  let size = 0
  req.on('data', chunk => {
    size += chunk.length
    if (size <= MAX_SIGNAL) chunks.push(chunk)
    else if (!res.writableEnded) res.writeHead(413).end()
  })
  req.on('end', () => {
    if (res.destroyed || res.writableEnded) return
    let msg
    try { msg = JSON.parse(Buffer.concat(chunks)) } catch { return res.writeHead(400).end() }
    if (!entry.live || msg?.room !== entry.room || msg.token !== entry.token ||
        !/^[a-f0-9]{16}$/.test(msg.to) || !['answer','ice'].includes(msg.data?.type)) {
      return res.writeHead(403).end()
    }
    const upstream = request({
      ...entry.remote, agent: false, method: 'POST', path: '/api/signal',
      headers: { 'Content-Type': 'application/json' },
    }, reply => {
      const status = reply.statusCode
      res.writeHead(status === 204 || (status >= 400 && status < 500) ? status : 502).end()
      reply.destroy()
    })
    upstream.on('error', () => {
      if (!res.writableEnded && !res.destroyed) res.writeHead(502).end()
    })
    upstream.setTimeout(6000, () => upstream.destroy(new Error('Signal timeout')))
    res.once('close', () => upstream.destroy())
    upstream.end(JSON.stringify({ room: entry.room, token: entry.token, to: msg.to, data: msg.data }))
  })
}

export function installLAN(server, { hasRoom }) {
  const relays = new Map()
  server.on('listening', () => {
    if (server.address().address === '0.0.0.0') listen(server, hasRoom)
  })

  async function lookup(params, res) {
    const room = params.get('room')
    const address = params.get('address')?.trim()
    if (!code.test(room)) return json(res, 400, { error: 'invalid' })
    const manual = address && target(address)
    if (address && !manual) return json(res, 400, { error: 'invalid' })
    if (hasRoom(room) && (!manual || (manual.port === server.address().port &&
        (loopback(manual.host) || interfaces().some(i => i.address === manual.host))))) {
      return json(res, 200, { prefix: '' })
    }
    const remote = manual || await discover(room)
    if (!remote || !(await probe(remote, room))) return json(res, 404, { error: 'not-found' })
    if (res.destroyed) return
    const tag = nonce()
    const timer = setTimeout(() => relays.delete(tag), 30000).unref()
    relays.set(tag, { room, remote, timer })
    json(res, 200, { prefix: '/api/relay/' + tag })
  }

  // The native launcher's cookie check precedes this handler for local routes.
  function route(req, res, url) {
    const { pathname, searchParams: params } = url
    const local = loopback(req.socket.remoteAddress)
    if (pathname === '/api/room') {
      const room = params.get('room')
      const challenge = params.get('nonce') || ''
      if (!local && !onLAN(req.socket.remoteAddress)) res.writeHead(403).end()
      else if (req.method !== 'GET') res.writeHead(405).end()
      else if (!code.test(room) || (challenge && !token.test(challenge))) json(res, 400, { error: 'invalid' })
      else json(res, 200, { service: 'tandem', version: 1, room, found: hasRoom(room), nonce: challenge })
      return true
    }
    if (pathname !== '/api/lookup' && !pathname.startsWith('/api/relay/')) return false
    if (!local || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host)) {
      res.writeHead(403).end()
    } else if (pathname === '/api/lookup') {
      if (req.method !== 'GET') res.writeHead(405).end()
      else lookup(params, res).catch(() => json(res, 404, { error: 'not-found' }))
    } else {
      const match = /^\/api\/relay\/([0-9a-f]{32})\/api\/(events|signal)$/.exec(pathname)
      const entry = match && relays.get(match[1])
      if (!entry) res.writeHead(404).end()
      else if (match[2] === 'events' && req.method === 'GET') openEvents(entry, params, res, () => relays.delete(match[1]))
      else if (match[2] === 'signal' && req.method === 'POST') postSignal(entry, req, res)
      else res.writeHead(405).end()
    }
    return true
  }
  return { route }
}
