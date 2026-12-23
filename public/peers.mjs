// Only SDP and ICE go through the room server. The host opens one reliable
// WebRTC data channel to each guest and the game exchanges JSON over it.
const noop = () => {}

export function connect({
  room, role, iceServers, prefix = '',
  onReady = noop, onConnecting = noop, onPeer = noop,
  onData = noop, onLeave = noop, onError = noop,
}) {
  const hosting = role === 'host'
  const peers = new Map()
  const api = { send, broadcast, close }
  let token, events, startupTimer, closed = false

  function send(id, object) {
    const peer = peers.get(id)
    if (!peer?.open || peer.channel.readyState !== 'open') return false
    try {
      peer.channel.send(JSON.stringify(object))
      return true
    } catch {
      return false
    }
  }

  function broadcast(object) {
    let ok = true
    for (const [id, peer] of peers) {
      if (peer.open && !send(id, object)) ok = false
    }
    return ok
  }

  function remove(peer, notify) {
    peers.delete(peer.id)
    clearTimeout(peer.timer)
    clearTimeout(peer.grace)
    peer.abort.abort()
    peer.channel?.close()
    peer.pc.close()
    if (notify && peer.open) onLeave(peer.id)
  }

  function shutdown(code, id) {
    if (closed) return
    closed = true
    clearTimeout(startupTimer)
    events?.close()
    for (const peer of peers.values()) remove(peer, Boolean(code))
    if (code) onError(code, id)
  }

  function close() {
    shutdown()
  }

  function startPeer(id, servers) {
    if (closed || peers.has(id)) return
    let pc
    try {
      pc = new RTCPeerConnection({ iceServers: iceServers ?? servers ?? [] })
    } catch {
      shutdown('unsupported')
      return
    }
    const peer = {
      id, pc, open: false, abort: new AbortController(),
      incoming: Promise.resolve(), outgoing: Promise.resolve(),
    }
    peers.set(id, peer)
    const active = () => peers.get(id) === peer
    function drop(failed) {
      if (!active()) return
      if (!hosting) {
        shutdown(failed ? 'failed' : 'closed', failed ? id : undefined)
        return
      }
      remove(peer, true)
      if (failed) onError('failed', id)
    }
    const fail = () => drop(true)
    peer.timer = setTimeout(fail, 20000)

    // Serialize POSTs per connection. An ICE candidate must never overtake
    // its description, even when the browser gathers it immediately.
    function signal(data) {
      peer.outgoing = peer.outgoing.then(async () => {
        if (!active()) return
        const result = await fetch(prefix + '/api/signal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ room, token, to: id, data }),
          signal: peer.abort.signal,
        })
        if (!result.ok) fail()
      }).catch(fail)
    }

    let earlyIce = []
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate || !active()) return
      const message = { type: 'ice', candidate: candidate.toJSON() }
      if (earlyIce) earlyIce.push(message)
      else signal(message)
    }
    async function describe(description) {
      await pc.setLocalDescription(description)
      if (!active()) return
      signal(description)
      for (const candidate of earlyIce) signal(candidate)
      earlyIce = null
    }

    // Process inbound messages in order too. setRemoteDescription is async.
    peer.receive = data => {
      peer.incoming = peer.incoming.then(async () => {
        if (!active()) return
        if (data.type === 'ice') {
          await pc.addIceCandidate(data.candidate)
        } else if (!pc.remoteDescription && data.type === (hosting ? 'answer' : 'offer')) {
          await pc.setRemoteDescription(data)
          if (!hosting && active()) await describe(await pc.createAnswer())
        }
      }).catch(fail)
    }

    function useChannel(channel) {
      if (!active() || peer.channel || channel.label !== 'tandem') {
        channel.close()
        return
      }
      peer.channel = channel
      channel.onopen = () => {
        if (!active() || peer.open) return
        clearTimeout(peer.timer)
        peer.open = true
        onPeer(id)
      }
      channel.onmessage = ({ data }) => {
        if (!active() || typeof data !== 'string' || data.length > 65536) return
        let message
        try { message = JSON.parse(data) } catch { return }
        if (message && typeof message === 'object') onData(id, message)
      }
      channel.onclose = () => drop(false)
      channel.onerror = fail
      if (channel.readyState === 'open') channel.onopen()
    }

    pc.onconnectionstatechange = () => {
      if (!active()) return
      clearTimeout(peer.grace)
      if (pc.connectionState === 'failed') fail()
      else if (pc.connectionState === 'closed') drop(false)
      else if (pc.connectionState === 'disconnected') peer.grace = setTimeout(fail, 8000)
    }

    onConnecting(id)
    if (!active()) return
    if (hosting) {
      try {
        useChannel(pc.createDataChannel('tandem', { ordered: true }))
        pc.createOffer().then(describe).catch(fail)
      } catch { fail() }
    } else {
      pc.ondatachannel = event => useChannel(event.channel)
    }
  }

  if (!globalThis.RTCPeerConnection || !globalThis.EventSource || !globalThis.crypto?.getRandomValues) {
    queueMicrotask(() => shutdown('unsupported'))
    return api
  }
  token = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('')
  const params = new URLSearchParams({ room, role, token })
  events = new EventSource(prefix + '/api/events?' + params)
  startupTimer = setTimeout(() => shutdown('offline'), 12000)
  // A fresh SSE session would have a new identity. Never auto-reconnect it
  // while the game still believes it owns the old cursor.
  events.onerror = () => shutdown('offline')
  events.onmessage = ({ data }) => {
    if (closed) return
    let event
    try { event = JSON.parse(data) } catch { return }
    switch (event.type) {
      case 'ready':
        clearTimeout(startupTimer)
        onReady(event.id, event.host)
        if (!hosting) startPeer(event.host, event.iceServers)
        break
      case 'join':
        if (hosting) startPeer(event.id, event.iceServers)
        break
      case 'signal':
        peers.get(event.from)?.receive(event.data)
        break
      case 'leave': {
        const peer = peers.get(event.id)
        if (peer) remove(peer, true)
        break
      }
      case 'closed':
        shutdown('closed')
        break
      case 'error':
        shutdown(event.code || 'invalid')
        break
    }
  }
  return api
}
