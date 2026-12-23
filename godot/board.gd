extends RefCounted

# Coordinates are in the playfield, with each cursor measured from its center.
const SIZE := Vector2(1200, 700)
const CURSOR_SCALE := 0.75
const HALF := Vector2(20, 25) * CURSOR_SCALE
const TIP := Vector2(-19, -23) * CURSOR_SCALE
const SPAWNS := [Vector2(573,350), Vector2(746,308), Vector2(430,435),
	Vector2(681,477), Vector2(484,221), Vector2(590,228), Vector2(842,450), Vector2(360,292)]
const TOYS := [Vector2(213,187), Vector2(988,185), Vector2(221,521), Vector2(979,519)]
const RADII := [50.0, 45.0, 45.0, 48.0]

class Gate:
	var plate: Rect2
	var door: Rect2
	var required: int
	var count := 0
	var opened := false

class Platform:
	var deck: Rect2
	var start: Vector2
	var travel: Vector2
	var speed: float
	var distance := 0.0

const Cord = preload("res://cord.gd")
var ropes: Array[Cord] = []
var gates: Array[Gate] = []
var platforms: Array[Platform] = []
var walls: Array[Rect2] = []
var fixed_count := 0
var players: Array[Vector2] = []
var toys: Array[Vector2] = []
var active := 0
var carried := -1
var toy := -1
var offset := Vector2.ZERO

func _init(count := 3) -> void:
	var layout := preload("res://level.tscn").instantiate()
	load_layout(layout)
	layout.free()
	reset(count)

func piece_rect(piece: ColorRect) -> Rect2:
	return piece.get_global_transform() * Rect2(Vector2.ZERO, piece.size)

func load_layout(layout: Node2D) -> void:
	ropes.clear()
	for line in layout.get_node("Ropes").get_children():
		ropes.append(Cord.new(line))
	walls.clear()
	gates.clear()
	platforms.clear()
	for wall in layout.get_node("Walls").get_children():
		walls.append(piece_rect(wall))
	fixed_count = walls.size()
	for pair in layout.get_node("Gates").get_children():
		var gate := Gate.new()
		gate.plate = piece_rect(pair.get_node("Plate"))
		gate.door = piece_rect(pair.get_node("Door"))
		gate.required = pair.required_players
		gates.append(gate)
	for piece in layout.get_node("Platforms").get_children():
		var platform := Platform.new()
		platform.deck = piece_rect(piece.get_node("Deck"))
		platform.start = platform.deck.position
		platform.travel = piece.get_node("End").global_position - platform.start
		platform.speed = piece.speed
		platforms.append(platform)

func doorway_occupied(door: Rect2) -> bool:
	for rope in ropes:
		if rope.occupies(door):
			return true
	for pos in players:
		if door.intersects(Rect2(pos-HALF,HALF*2)):
			return true
	for i in toys.size():
		var extent: Vector2 = Vector2.ONE * RADII[i]
		if door.intersects(Rect2(toys[i]-extent,extent*2)):
			return true
	return false

func update_gates() -> void:
	walls.resize(fixed_count)
	for gate in gates:
		gate.count = 0
		for pos in players:
			if gate.plate.has_point(pos):
				gate.count += 1
		gate.opened = gate.count >= gate.required or doorway_occupied(gate.door)
		if not gate.opened:
			walls.append(gate.door)

func advance(seconds: float) -> void:
	for platform in platforms:
		var length := platform.travel.length()
		if is_zero_approx(length):
			continue
		platform.distance = fposmod(platform.distance + seconds * platform.speed, length * 2)
		var target := platform.start + platform.travel * (pingpong(platform.distance,length)/length)
		var delta := target - platform.deck.position
		var steps := maxi(1,ceili(delta.length()/6.0))
		for step in steps:
			var riders: Array[int] = []
			for i in players.size():
				if platform.deck.has_point(players[i]) and i != carried:
					riders.append(i)
			var moving_grip := false
			for rope in ropes:
				for i in rope.points.size():
					if rope.holders[i] < 0 and platform.deck.has_point(rope.points[i]):
						rope.points[i] += delta/steps
						moving_grip = true
			platform.deck.position += delta/steps
			if riders.is_empty():
				if moving_grip:
					update_ropes()
				continue
			if active in riders and carried >= 0:
				riders.append(carried)
			move_axis(0,delta.x/steps,riders)
			move_axis(1,delta.y/steps,riders)
			update_toy()
			update_gates()
			update_ropes()
		platform.deck.position = target
	update_ropes()
	update_gates()

func update_ropes() -> void:
	for rope in ropes:
		rope.solve(self)

func holding_rope(player: int) -> bool:
	for rope in ropes:
		if player in rope.holders:
			return true
	return false

func reset(count := 0) -> void:
	drop()
	if count == 0:
		count = players.size()
	for rope in ropes:
		rope.reset()
	players.assign(SPAWNS.slice(0, clampi(count,1,8)))
	toys.assign(TOYS)
	active = 0
	for platform in platforms:
		platform.distance = 0
		platform.deck.position = platform.start
	update_gates()

func switch(index: int) -> void:
	# Leave parked players attached so one mouse can tension both ends.
	carried = -1
	toy = -1
	active = posmod(index, players.size())

func tip() -> Vector2:
	return players[active] + TIP

func drop() -> void:
	for rope in ropes:
		var grip := rope.holders.find(active)
		if grip >= 0:
			rope.holders[grip] = -1
	carried = -1
	toy = -1

func grab() -> void:
	drop()
	for rope in ropes:
		for i in rope.points.size():
			var point := rope.points[i]
			if rope.holders[i] == -1 and tip().distance_to(point) <= Cord.RADIUS + 8 and clear_path(tip(),point):
				rope.holders[i] = active
				update_ropes()
				return
	for i in range(toys.size()-1,-1,-1):
		if tip().distance_to(toys[i]) <= RADII[i] and clear_path(tip(), toys[i]):
			toy = i
			offset = toys[i] - tip()
			return
	# The other cursor's center is deliberately unreachable while pushing.
	# Let either side of a touching pair initiate a grab.
	var best := INF
	for i in players.size():
		if i == active:
			continue
		var gap := (players[active]-players[i]).abs() - HALF*2
		var distance := tip().distance_to(players[i])
		if gap.x <= 10 and gap.y <= 10 and distance < best and clear_path(players[active],players[i]):
			best = distance
			carried = i

func clear_path(a: Vector2,b: Vector2) -> bool:
	for wall in walls:
		var slab := AABB(Vector3(wall.position.x,wall.position.y,-1),Vector3(wall.size.x,wall.size.y,2))
		if slab.intersects_segment(Vector3(a.x,a.y,0),Vector3(b.x,b.y,0)) != null:
			return false
	return true

func move_by(delta: Vector2) -> void:
	if delta.is_zero_approx() or not delta.is_finite():
		return
	# Split diagonal flicks so they cannot cut through a corner. Each axis
	# consumes just this input sample. No movement accumulates at a wall.
	var steps := clampi(ceili(delta.length()/6.0),1,384)
	var piece := delta/steps
	for i in steps:
		move_axis(0,piece.x)
		move_axis(1,piece.y)
		update_toy()
		update_gates()
		update_ropes()

func update_toy() -> void:
	if toy != -1:
		var target := tip() + offset
		for axis in 2:
			var d := target[axis]-toys[toy][axis]
			var limit := clearance(toys[toy],Vector2.ONE*RADII[toy],axis,signf(d))
			toys[toy][axis] += signf(d)*minf(absf(d),limit)
		if toys[toy].distance_to(target) > 24:
			drop()
func clearance(p: Vector2, half_size: Vector2, axis: int, direction: float) -> float:
	var side := 1-axis
	var limit := (SIZE[axis]-p[axis] if direction>0 else p[axis])-half_size[axis]
	for wall in walls:
		if p[side]+half_size[side] <= wall.position[side] or p[side]-half_size[side] >= wall.end[side]:
			continue
		var d := wall.position[axis]-p[axis] if direction>0 else p[axis]-wall.end[axis]
		if d >= 0:
			limit = minf(limit, d-half_size[axis])
	return maxf(0,limit)

func move_axis(axis: int, amount: float, riders: Array[int] = []) -> void:
	if is_zero_approx(amount):
		return
	var direction := signf(amount)
	var side := 1-axis
	var travel := absf(amount)
	# Compute the distance each cursor can move before reaching the next
	# cursor. A pinned chain constrains the entire push without oscillation.
	var gap := PackedFloat32Array()
	gap.resize(players.size())
	gap.fill(INF)
	if riders.is_empty():
		gap[active] = 0
		if carried >= 0:
			gap[carried] = 0
	else:
		for rider in riders:
			gap[rider] = 0
	for pass_index in players.size():
		var changed := false
		for i in players.size():
			if gap[i] >= travel:
				continue
			travel = minf(travel, gap[i]+clearance(players[i],HALF,axis,direction))
			for j in players.size():
				if gap[j] <= gap[i]:
					continue
				var separation := players[j]-players[i]
				if separation[axis]*direction <= 0 or absf(separation[side]) >= HALF[side]*2-0.0001:
					continue
				var distance := gap[i]+maxf(0,separation[axis]*direction-HALF[axis]*2)
				if distance < gap[j]:
					gap[j] = distance
					changed = true
		if not changed:
			break
	for i in players.size():
		if gap[i]<travel:
			players[i][axis] += (travel-gap[i])*direction
