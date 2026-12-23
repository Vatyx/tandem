extends RefCounted

const Board = preload("res://board.gd")
const Transport = preload("res://transport.gd")
signal changed
signal disconnected(reason: String)
var link := Transport.new()
var board: Board
var ids: Array[int] = []
var me := 0
var code := ""
var epoch := -1
var ready := false
var ready_count := 0
var live := false
var quick := false
var holds := {}
var pushes := {}
var last_seq := {}
var samples := {}
var seq := 0
const Track = preload("res://cursor_track.gd")
const DIRECT_RATE := 240.0
const RELAY_RATE := 120.0
var clock := 0.0
var timer := 0.0
var world_timer := 0.0
var last_sent := Vector2.INF
var last_motion := 0.0
var push_timer := 0.0
var budget := 24.0
var pending := 0

func _init(model: Board) -> void:
	board = model
	link.packet.connect(receive)
	link.stopped.connect(stop)

func stop(reason := "") -> void:
	link.close()
	ids.clear()
	code = ""
	me = 0
	epoch = -1
	holds.clear()
	last_seq.clear()
	samples.clear()
	pushes.clear()
	pending = 0
	board.reset(3)
	disconnected.emit(reason)

func leader() -> bool:
	return not ids.is_empty() and ids[0]==me

func set_ready() -> void:
	link.send({"t":"ready","value":not ready})

func reset_room() -> void:
	if leader():
		link.send({"t":"reset"})

func roster(m: Dictionary) -> void:
	var previous := ids.duplicate()
	var positions := board.players.duplicate()
	var changed_epoch := epoch!=int(m.epoch)
	me = int(m.id)
	code = m.code
	epoch = int(m.epoch)
	quick = m.quick
	live = m.live
	ready_count = m.ready.size()
	ready = float(me) in m.ready
	ids.clear()
	for id in m.ids:
		ids.append(int(id))
	if changed_epoch:
		board.reset(ids.size())
		pending = 0
		pushes.clear()
		last_sent = Vector2.INF
		last_seq.clear()
		samples.clear()
	else:
		board.players.clear()
		for id in ids:
			var old := previous.find(id)
			board.players.append(positions[old] if old>=0 else Board.SPAWNS[board.players.size()])
	for id in samples.keys():
		if not id in ids:
			samples.erase(id)
			last_seq.erase(id)
			pushes.erase(id)
	board.active = ids.find(me)
	if board.carried>=0 and board.carried<previous.size():
		board.carried = ids.find(previous[board.carried])
	sync_holds(m.holds)
	board.update_gates()
	link.peers(me,ids,quick)
	changed.emit()

func hold_key() -> String:
	if board.toy>=0:
		return "toy:%d"%board.toy
	if board.carried>=0:
		return "player:%d"%ids[board.carried]
	for r in board.ropes.size():
		var i := board.ropes[r].holders.find(board.active)
		if i>=0:
			return "rope:%d:%d"%[r,i]
	return ""

func send_hold() -> void:
	budget -= 1
	pending += 1
	link.send({"t":"hold","key":hold_key(),"epoch":epoch})

func sync_holds(values: Dictionary) -> void:
	holds = values
	if pending==0 and holds.get(str(me),"")!=hold_key():
		board.drop()
	for r in board.ropes.size():
		var rope := board.ropes[r]
		for i in rope.holders.size():
			if rope.holders[i]!=board.active:
				rope.holders[i] = -1
			var owner = holds.find_key("rope:%d:%d"%[r,i])
			if owner!=null and int(owner)!=me:
				rope.holders[i] = ids.find(int(owner))

func move(delta: Vector2) -> void:
	var before := board.players.duplicate()
	var held := hold_key()
	board.move_by(delta)
	if held!=hold_key():
		send_hold()
	for i in ids.size():
		if i==board.active:
			continue
		var d: Vector2 = board.players[i]-before[i]
		if not d.is_zero_approx():
			pushes[ids[i]] = pushes.get(ids[i],Vector2.ZERO)+d

static func xy(v: Vector2) -> Array:
	return [v.x,v.y]

static func valid(p) -> bool:
	return p is Array and p.size()==2 and p[0] is float and p[1] is float and absf(p[0])<=4096 and absf(p[1])<=4096

func flush_pushes() -> void:
	for id in pushes:
		link.send({"t":"push","epoch":epoch,"to":id,"d":xy(pushes[id])})
		budget -= 1
	pushes.clear()
	push_timer = 0.0

func send_frame(force_relay := true) -> void:
	seq = maxi(seq+1,Track.CLOCK_BASE+Time.get_ticks_usec())
	last_sent = board.players[board.active]
	var state := {"t":"pose","seq":seq,"epoch":epoch,"p":xy(last_sent)}
	if board.toy>=0:
		state.item = xy(board.toys[board.toy])
	if link.pose(state,ids.size()-1,force_relay):
		budget -= 1

func send_world() -> void:
	var world := {"t":"world","epoch":epoch,"decks":[],"ropes":[],"toys":[]}
	for toy in board.toys:
		world.toys.append(xy(toy))
	for deck in board.platforms:
		world.decks.append(deck.distance)
	for rope in board.ropes:
		var entry := {"points":[],"broken":rope.broken}
		for point in rope.points:
			entry.points.append(xy(point))
		world.ropes.append(entry)
	link.send(world)

func world_snapshot(m: Dictionary) -> void:
	if m.toys.size()!=board.toys.size() or m.ropes.size()!=board.ropes.size() or m.decks.size()!=board.platforms.size():
		return
	for i in board.toys.size():
		if i!=board.toy and not holds.values().has("toy:%d"%i):
			board.toys[i] = Vector2(m.toys[i][0],m.toys[i][1])
	for i in board.platforms.size():
		var deck := board.platforms[i]
		var length := deck.travel.length()
		if length>0:
			deck.distance = m.decks[i]
			deck.deck.position = deck.start+deck.travel*pingpong(deck.distance,length)/length
	for i in board.ropes.size():
		var rope := board.ropes[i]
		var state: Dictionary = m.ropes[i]
		if state.points.size()!=rope.points.size() or state.broken.size()!=rope.broken.size():
			continue
		for j in rope.points.size():
			if rope.holders[j]!=board.active:
				rope.points[j] = Vector2(state.points[j][0],state.points[j][1])
		rope.broken.assign(state.broken)
	board.update_ropes()
	board.update_gates()

func receive(m: Dictionary) -> void:
	if m.t=="room":
		roster(m)
		return
	if int(m.epoch)!=epoch or not int(m.from) in ids:
		return
	var sender := int(m.from)
	match m.t:
		"hold":
			if sender==me:
				pending = maxi(0,pending-1)
			sync_holds(m.holds)
		"push":
			board.move_by(Vector2(m.d[0],m.d[1]))
		"pose":
			if not valid(m.get("p")) or m.seq<=last_seq.get(sender,-1):
				return
			var pos := Vector2(m.p[0],m.p[1])
			if not samples.has(sender):
				samples[sender] = Track.new()
			samples[sender].push(int(m.seq),pos,clock)
			last_seq[sender] = m.seq
			board.players[ids.find(sender)] = pos
			var key: String = holds.get(str(sender),"")
			if key.begins_with("toy:") and valid(m.get("item")):
				var i := key.substr(4).to_int()
				if i<board.toys.size() and i!=board.toy:
					board.toys[i] = Vector2(m.item[0],m.item[1])
			board.update_gates()
		"world":
			if sender==ids[0]:
				world_snapshot(m)

# Prediction affects presentation only. Never integrate it into the next
# authoritative sample, collision chain, rope simulation or outgoing pose.
func display_position(index: int) -> Vector2:
	var pos := board.players[index]
	if ids.is_empty() or index==board.active or not samples.has(ids[index]):
		return pos
	var sample: Track = samples[ids[index]]
	if sample.points[-1]!=pos:
		return pos
	var delta := sample.shown-pos
	for axis in 2:
		var direction := signf(delta[axis])
		var gap := board.clearance(pos,Board.HALF,axis,direction)
		pos[axis] += direction*minf(absf(delta[axis]),gap)
	return pos

# Draw held objects with the owner's visual displacement while preserving
# authoritative coordinates for the solver and outgoing snapshots.
func held_position(pos: Vector2, holder: int, half: Vector2) -> Vector2:
	if ids.is_empty() or holder<0 or holder==board.active:
		return pos
	var offset := display_position(holder)-board.players[holder]
	for axis in 2:
		var direction := signf(offset[axis])
		var gap := board.clearance(pos,half,axis,direction)
		pos[axis] += direction*minf(absf(offset[axis]),gap)
	return pos

func toy_position(index: int) -> Vector2:
	var owner = holds.find_key("toy:%d"%index)
	if owner==null:
		return board.toys[index]
	return held_position(board.toys[index],ids.find(int(owner)),Vector2.ONE*Board.RADII[index])

func tick(delta: float) -> void:
	clock += delta
	link.poll()
	if ids.is_empty():
		return
	for track in samples.values():
		track.advance(clock,delta)
	if ids.size()<2:
		return
	# Reserve room for 15 shared snapshots/s plus reliable hold messages
	# under the service's 150 packet/s limit. Direct data bypasses it.
	budget = minf(24.0,budget+delta*122.0)
	world_timer += delta
	if leader() and world_timer>=1.0/15:
		world_timer = fmod(world_timer,1.0/15)
		send_world()
	push_timer += delta
	if not pushes.is_empty() and push_timer>=maxf(1.0/60,pushes.size()/75.0) and budget>=pushes.size():
		flush_pushes()
	var direct := link.direct_count()==ids.size()-1
	var interval := 1.0/DIRECT_RATE if direct else 1.0/RELAY_RATE
	timer = minf(timer+delta,0.25)
	if board.players[board.active]!=last_sent:
		last_motion = clock
	elif clock-last_motion>0.12:
		interval = 0.2
	if timer+0.000001>=interval and (direct or budget>=1.0):
		timer = fmod(timer+0.000001,interval)
		send_frame(false)
