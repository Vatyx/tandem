extends SceneTree

const Board = preload("res://board.gd")
const Session = preload("res://session.gd")
var a := Session.new(Board.new())
var b := Session.new(Board.new())
var elapsed := 0.0
var stage := 0

func _initialize() -> void:
	var local := Session.new(Board.new())
	local.ids.assign([1,2])
	local.me = 1
	local.epoch = 4
	local.board.reset(2)
	var pose := {"t":"pose","from":2,"epoch":4,"seq":1,"p":[420.0,350.0]}
	local.receive(pose)
	pose.seq = 2
	pose.p = [430.0,350.0]
	local.receive(pose)
	local.tick(1.0/60)
	local.tick(1.0/60)
	assert(local.display_position(1).x>420 and local.display_position(1).x<430)
	for frame in 3:
		local.tick(1.0/60)
	assert(local.display_position(1).x > 430.0)
	assert(local.board.players[1].x==430.0)
	pose.seq = 3
	pose.p = [409.75,355.5]
	local.receive(pose)
	assert(local.board.players[1]==Vector2(409.75,355.5))
	assert(local.display_position(0)==local.board.players[0])
	for frame in 20:
		local.tick(1.0/60)
	assert(local.display_position(1)==Vector2(409.75,355.5))
	pose.seq = 1
	pose.p = [480.0,365.0]
	local.receive(pose)
	assert(local.board.players[1]==Vector2(409.75,355.5))
	print("PASS prediction, exact correction and rejection of stale samples")
	for client in [a,b]:
		client.disconnected.connect(func(reason): printerr(reason); quit(1))
		client.link.start("ws://127.0.0.1:8787/play","quick","")

func _process(delta: float) -> bool:
	elapsed += delta
	a.tick(delta)
	b.tick(delta)
	if elapsed>8:
		printerr("Timeout at step ",stage," ",a.holds," ",b.holds)
		quit(1)
	match stage:
		0:
			if a.ids.size()==2 and b.ids.size()==2:
				assert(a.code==b.code and a.quick and b.quick)
				a.set_ready()
				b.set_ready()
				stage += 1
		1:
			if a.live and b.live:
				var player := b.board.active
				b.board.players[player] = b.board.toys[0]-Board.TIP
				b.board.grab()
				assert(b.board.toy==0)
				b.send_hold()
				stage += 1
		2:
			if a.holds.has(str(b.me)):
				b.move(Vector2(25,0))
				stage += 1
		3:
			if a.board.toys[0].is_equal_approx(b.board.toys[0]):
				assert(a.board.toys[0].x>235)
				b.board.drop()
				b.send_hold()
				stage += 1
		4:
			if a.holds.is_empty() and b.holds.is_empty():
				var player := a.board.active
				a.board.players[player] = a.board.ropes[0].points[1]-Board.TIP
				a.board.grab()
				a.send_hold()
				stage += 1
		5:
			if b.board.ropes[0].holders[1]==a.board.active:
				a.board.players[a.board.active] = Vector2(560,460)
				b.board.players[b.board.active] = Vector2(620,460)
				stage += 1
		6:
			if a.board.gates[0].opened and b.board.gates[0].opened:
				a.pushes[b.me] = Vector2(8,0)
				stage += 1
		7:
			if b.board.players[b.board.active].x>627:
				print("PASS Quick Match, readiness, shared toy, grip, pressure door and push")
				a.link.close()
				b.link.close()
				quit()
	return false
