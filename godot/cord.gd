extends RefCounted

const RADIUS := 12.0
var initial: PackedVector2Array
var points: PackedVector2Array
var holders: Array[int] = []
var rest: Array[float] = []
var broken: Array[bool] = []
var snap_ratio: float

func _init(line: Line2D) -> void:
	initial = line.get_global_transform() * line.points
	snap_ratio = line.get("snap_ratio")
	holders.resize(initial.size())
	for i in range(1,initial.size()):
		rest.append(maxf(1,initial[i-1].distance_to(initial[i])))
	broken.resize(rest.size())
	reset()

func reset() -> void:
	points = initial.duplicate()
	holders.fill(-1)
	broken.fill(false)
	paths.clear()
	for i in rest.size():
		paths.append(PackedVector2Array([points[i],points[i+1]]))

const WIDTH := 6.0
const PAD := WIDTH / 2.0
var paths: Array[PackedVector2Array] = []
var solids: Array[Rect2] = []
var arena: Rect2

static func crosses(a: Vector2, b: Vector2, rect: Rect2) -> bool:
	if maxf(a.x,b.x) <= rect.position.x or minf(a.x,b.x) >= rect.end.x or maxf(a.y,b.y) <= rect.position.y or minf(a.y,b.y) >= rect.end.y:
		return false
	# Separating axis normal to the strand, in addition to the box axes.
	var n := (b-a).orthogonal()
	return absf(n.dot(rect.get_center()-a)) < n.abs().dot(rect.size)*0.5

func occupies(rect: Rect2) -> bool:
	for point in points:
		if rect.grow(RADIUS-0.01).has_point(point):
			return true
	for path in paths:
		for j in range(1,path.size()):
			if crosses(path[j-1],path[j],rect.grow(PAD-0.01)):
				return true
	return false

func visible(a: Vector2,b: Vector2) -> bool:
	for box in solids:
		if crosses(a,b,box):
			return false
	return true

# Search only corners reachable before the strand would break. A clear
# span needs no graph. Keep existing bends until the rope clears them.
func route(a: Vector2,b: Vector2,previous: PackedVector2Array,limit: float) -> PackedVector2Array:
	if visible(a,b):
		return PackedVector2Array([a,b])
	if previous.size() > 2:
		var kept := previous.duplicate()
		kept[0] = a
		kept[-1] = b
		var j := 1
		while j < kept.size()-1:
			if visible(kept[j-1],kept[j+1]):
				kept.remove_at(j)
			else:
				j += 1
		var valid := true
		for k in range(1,kept.size()):
			if not visible(kept[k-1],kept[k]):
				valid = false
				break
		if valid:
			# A moving obstacle can leave a bend behind in empty space.
			# Retain only pivots still on a solid corner.
			for k in range(1,kept.size()-1):
				var supported := false
				for box in solids:
					if box.grow(0.1).has_point(kept[k]):
						supported = true
						break
				if not supported:
					valid = false
					break
		if valid:
			return kept
	var nodes := PackedVector2Array([a,b])
	for box in solids:
		var r := box.grow(0.05)
		for corner: Vector2 in [r.position,Vector2(r.end.x,r.position.y),r.end,Vector2(r.position.x,r.end.y)]:
			if arena.has_point(corner) and a.distance_to(corner)+b.distance_to(corner) < limit:
				nodes.append(corner)
	var cost := PackedFloat32Array()
	cost.resize(nodes.size())
	cost.fill(INF)
	cost[0] = 0
	var parent := PackedInt32Array()
	parent.resize(nodes.size())
	var visited := PackedByteArray()
	visited.resize(nodes.size())
	for step in nodes.size():
		var best := limit
		var current := -1
		for j in nodes.size():
			if visited[j]:
				continue
			var score := cost[j]+nodes[j].distance_to(b)
			if score < best:
				current = j
				best = score
		if current < 0:
			break
		if current == 1:
			var result := PackedVector2Array([b])
			while current != 0:
				current = parent[current]
				result.append(nodes[current])
			result.reverse()
			return result
		visited[current] = 1
		for j in range(1,nodes.size()):
			if visited[j]:
				continue
			var distance := cost[current]+nodes[current].distance_to(nodes[j])
			if distance < cost[j] and visible(nodes[current],nodes[j]):
				cost[j] = distance
				parent[j] = current
	return PackedVector2Array()

func length_of(i: int) -> float:
	var distance := 0.0
	var path := paths[i]
	for j in range(1,path.size()):
		distance += path[j-1].distance_to(path[j])
	return distance

func tension(i: int) -> float:
	return (length_of(i)/rest[i]-1.0)/(snap_ratio-1.0)

func fit_grip(at: Vector2, owner: int, player_start: int) -> Vector2:
	var bounds := arena.grow(PAD-RADIUS)
	var original := at
	at = at.clamp(bounds.position,bounds.end)
	for pass_index in 4:
		var overlap := false
		for j in solids.size():
			if owner >= 0 and j == player_start+owner:
				continue
			var box := solids[j].grow(RADIUS-PAD)
			var offset := at-box.get_center()
			var depth := box.size*0.5-offset.abs()
			if depth.x <= 0 or depth.y <= 0:
				continue
			overlap = true
			var axis := 0 if depth.x < depth.y else 1
			at[axis] = box.end[axis] if offset[axis]>=0 else box.position[axis]
		at = at.clamp(bounds.position,bounds.end)
		if not overlap:
			return at
	# A grip pinched between two objects may oscillate between their faces.
	# Slide to the closest clear face instead of pushing through a wall.
	var best := INF
	var result := at
	for j in solids.size():
		if owner >= 0 and j == player_start+owner:
			continue
		var box := solids[j].grow(RADIUS-PAD)
		if not box.grow(RADIUS).has_point(original):
			continue
		for axis in 2:
			for side: Vector2 in [box.position,box.end]:
				var candidate := original.clamp(bounds.position,bounds.end)
				candidate[axis] = side[axis]
				var distance := candidate.distance_squared_to(original)
				if distance >= best or candidate != candidate.clamp(bounds.position,bounds.end):
					continue
				var clear := true
				for k in solids.size():
					if owner >= 0 and k == player_start+owner:
						continue
					if solids[k].grow(RADIUS-PAD-0.01).has_point(candidate) or (k<player_start and crosses(original,candidate,solids[k]) and not solids[k].has_point(original)):
						clear = false
						break
				if clear:
					best = distance
					result = candidate
	return result

func solve(board) -> void:
	arena = Rect2(Vector2.ZERO,board.SIZE).grow(-PAD)
	solids.clear()
	for wall in board.walls:
		solids.append(wall.grow(PAD))
	for i in board.toys.size():
		var half: Vector2 = Vector2.ONE*board.RADII[i]
		solids.append(Rect2(board.toys[i]-half,half*2).grow(PAD))
	var player_start := solids.size()
	for player in board.players:
		solids.append(Rect2(player-board.HALF,board.HALF*2).grow(PAD))
	# Apply last step's tension before routing. Both strands sharing a
	# grip must use its final position for collision and break checks.
	for i in rest.size():
		if broken[i]:
			continue
		var path := paths[i]
		var pull := minf(6.0,(length_of(i)-rest[i])*0.42)
		if pull <= 0:
			continue
		if holders[i] < 0:
			points[i] = points[i].move_toward(path[1],pull)
		if holders[i+1] < 0:
			points[i+1] = points[i+1].move_toward(path[-2],pull)
	for i in points.size():
		var target := points[i]
		if holders[i] >= 0:
			target = board.players[holders[i]] + board.TIP
		points[i] = fit_grip(target,holders[i],player_start)
	for i in rest.size():
		if broken[i]:
			continue
		# The two holding hands must allow the line to reach their own tips.
		solids.resize(player_start)
		for j in board.players.size():
			if j != holders[i] and j != holders[i+1]:
				solids.append(Rect2(board.players[j]-board.HALF,board.HALF*2).grow(PAD))
		var path := route(points[i],points[i+1],paths[i],rest[i]*snap_ratio)
		paths[i] = path
		if path.is_empty() or tension(i) >= 1.0:
			broken[i] = true
			paths[i] = PackedVector2Array()
			continue
