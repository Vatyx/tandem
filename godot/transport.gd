extends RefCounted

signal packet(data: Dictionary)
signal stopped(reason: String)

var socket: WebSocketPeer
var hello: Dictionary
var deadline := 0
var links := {}
var channels := {}
var online := false
var last_keyframe := 0
var endpoint := ""
var retry_at := 0

func start(url: String, action: String, code: String) -> void:
	close()
	endpoint = url
	retry_at = 0
	hello = {"t":action,"code":code,"version":1}
	deadline = Time.get_ticks_msec()+95000
	open_socket()

func open_socket() -> void:
	socket = WebSocketPeer.new()
	socket.inbound_buffer_size = 1024*1024
	socket.max_queued_packets = 512
	if socket.connect_to_url(endpoint) != OK:
		fail("Unable to connect. Check the server address.")

func remove_peer(id: int) -> void:
	if channels.has(id):
		channels[id].close()
		channels.erase(id)
	if links.has(id):
		links[id].close()
		links.erase(id)

func close() -> void:
	for id in links.keys():
		remove_peer(id)
	if socket:
		socket.close()
	socket = null
	online = false

func fail(reason: String) -> void:
	close()
	stopped.emit(reason)

func send(data: Dictionary) -> void:
	if socket and socket.get_ready_state()==WebSocketPeer.STATE_OPEN:
		if socket.send_text(JSON.stringify(data)) != OK:
			fail("Room connection interrupted.")

func signal_peer(data: Dictionary,id: int) -> void:
	send({"t":"signal","to":id,"data":JSON.stringify(data)})

func describe(kind: String, description: String, id: int) -> void:
	if links.has(id):
		links[id].set_local_description(kind,description)
		signal_peer({"kind":kind,"sdp":description},id)

func candidate(mid: String, index: int, value: String, id: int) -> void:
	signal_peer({"kind":"ice","mid":mid,"index":index,"value":value},id)

func peers(me: int, ids: Array, quick: bool) -> void:
	for id in links.keys():
		if not id in ids:
			remove_peer(id)
	if quick or OS.get_environment("TANDEM_RELAY_ONLY")=="1" or not ClassDB.class_exists("WebRTCPeerConnectionExtension"):
		return
	if not Engine.has_singleton("WebRTC") and not FileAccess.file_exists("res://addons/webrtc_native/webrtc_native.gdextension"):
		return
	for id in ids:
		if id==me or links.has(id):
			continue
		var peer := WebRTCPeerConnection.new()
		if not peer or peer.initialize({"iceServers":[{"urls":["stun:stun.l.google.com:19302"]}]})!=OK:
			continue
		peer.session_description_created.connect(describe.bind(id))
		peer.ice_candidate_created.connect(candidate.bind(id))
		var channel := peer.create_data_channel("cursor",{"negotiated":true,"id":1,"ordered":false,"maxRetransmits":0})
		if not channel:
			peer.close()
			continue
		links[id] = peer
		channels[id] = channel
		if me < id:
			peer.create_offer()

func accept_signal(id: int, raw: String) -> void:
	if not links.has(id):
		return
	var data = JSON.parse_string(raw)
	if not data is Dictionary:
		return
	var kind = data.get("kind")
	if kind in ["offer","answer"] and data.get("sdp") is String:
		links[id].set_remote_description(kind,data.sdp)
	elif kind=="ice" and data.get("mid") is String and data.get("index") is float and data.get("value") is String:
		links[id].add_ice_candidate(data.mid,int(data.index),data.value)

func direct_count() -> int:
	var count := 0
	for channel in channels.values():
		if channel.get_ready_state()==WebRTCDataChannel.STATE_OPEN:
			count += 1
	return count

func pose(data: Dictionary, count: int, force_relay: bool) -> bool:
	var direct := []
	var encoded := JSON.stringify(data).to_utf8_buffer()
	for id in channels:
		var channel: WebRTCDataChannel = channels[id]
		if channel.get_ready_state()==WebRTCDataChannel.STATE_OPEN and channel.put_packet(encoded)==OK:
			direct.append(id)
	# Periodic relay keyframes cover a stalled or half-open data channel.
	var now := Time.get_ticks_msec()
	if force_relay or now-last_keyframe>=500:
		last_keyframe = now
		direct.clear()
	if direct.size()<count:
		data.direct = direct
		if not force_relay and socket and socket.get_current_outbound_buffered_amount()>8192:
			return false
		send(data)
		return true
	return false

func poll() -> void:
	if not socket:
		return
	if not online and Time.get_ticks_msec()>deadline:
		fail("Timed out connecting to the room server.")
		return
	if retry_at>0:
		if Time.get_ticks_msec()<retry_at:
			return
		retry_at = 0
		open_socket()
		if not socket:
			return
	socket.poll()
	match socket.get_ready_state():
		WebSocketPeer.STATE_CLOSED:
			# A sleeping service can reject the upgrade while it starts.
			# Never replay a create request once it has reached the server.
			if not online and not hello.is_empty() and endpoint.begins_with("wss://"):
				retry_at = Time.get_ticks_msec()+1500
				return
			fail("Server unavailable or disconnected. Try again.")
			return
		WebSocketPeer.STATE_OPEN:
			if not hello.is_empty():
				socket.set_no_delay(true)
				send(hello)
				hello = {}
			while socket and socket.get_available_packet_count():
				var m = JSON.parse_string(socket.get_packet().get_string_from_utf8())
				if not m is Dictionary:
					continue
				match m.get("t"):
					"error":
						fail(m.reason)
						return
					"signal":
						accept_signal(int(m.from),m.data)
					"room":
						online = true
						packet.emit(m)
					_:
						packet.emit(m)
	for id in links.keys():
		var peer: WebRTCPeerConnection = links[id]
		peer.poll()
		var channel: WebRTCDataChannel = channels[id]
		if channel.get_ready_state()!=WebRTCDataChannel.STATE_OPEN:
			continue
		channel.poll()
		while channel.get_available_packet_count():
			var bytes := channel.get_packet()
			if bytes.size()>512:
				continue
			var m = JSON.parse_string(bytes.get_string_from_utf8())
			if m is Dictionary and m.get("t")=="pose" and m.get("epoch") is float and m.get("seq") is float:
				m.from = id
				packet.emit(m)
