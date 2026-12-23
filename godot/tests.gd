extends SceneTree
const Board = preload("res://board.gd")
var failures := 0

func check(ok: bool, what: String) -> void:
	if not ok:
		failures += 1
		printerr(what)

func _initialize() -> void:
	rope_collisions()
	var room := Board.new()
	var rope := room.ropes[0]
	room.players[0] = Vector2(535,260)-Board.TIP
	room.grab()
	check(not room.holding_rope(0),"Only knots can be grabbed")
	room.move_by(Vector2(-45,0))
	room.grab()
	room.switch(1)
	room.players[1] = rope.points[2]-Board.TIP
	room.grab()
	check(rope.holders == [-1,0,1,-1],"Two independent grips")
	room.move_by(Vector2(30,0))
	check(not rope.broken[1] and rope.tension(1)>0,"Elastic stretch")
	room.move_by(Vector2(40,0))
	check(rope.broken == [false,true,false],"Only stretched segment snaps")
	room.drop()
	check(rope.holders == [-1,0,-1,-1],"Independent release")
	room.reset()
	check(not rope.broken.has(true) and rope.points == rope.initial,"Reset repairs rope")
	var gate := room.gates[0]
	room.players.assign([Vector2(560,460),Vector2(620,350),Vector2(800,520)])
	room.update_gates()
	room.switch(2)
	room.move_by(Vector2(250,0))
	check(not gate.opened and room.players[2].x == 864,"One player cannot open door")
	room.switch(1)
	room.move_by(Vector2(0,110))
	check(gate.opened and gate.count == 2,"Two players open door")
	room.switch(2)
	room.move_by(Vector2(35,0))
	room.switch(1)
	room.move_by(Vector2(0,-110))
	check(gate.opened,"Do not crush player")
	room.switch(2)
	room.move_by(Vector2(100,0))
	check(not gate.opened and absf(room.players[2].x-999)<0.01,"Door closes after crossing")
	room.toys[0] = gate.door.get_center()
	room.update_gates()
	check(gate.opened,"Do not crush toy")
	room.reset()
	room.players.assign([Vector2(100,310),Vector2(155,310),Vector2(500,340)])
	room.advance(0.5)
	check(room.players == [Vector2(100,355),Vector2(155,355),Vector2(500,340)],"Carry riders only")
	room.move_by(Vector2(-65,0))
	room.advance(0.5)
	check(room.players[0].y == 355 and room.players[1].y == 400,"Step off platform")
	room.advance(4.5)
	check(room.players[1].y < 310+10,"Platform reverses")
	var b := Board.new()
	b.players.assign([Vector2(380,320),Vector2(420,320),Vector2(480,320)])
	b.move_by(Vector2(700,0))
	check(absf(b.players[2].x-864)<0.01, "Flick stops at wall")
	check(absf(b.players[0].x-804)<0.01, "Chain behind wall")
	b.move_by(Vector2(-1,0))
	check(absf(b.players[0].x-803)<0.01, "Reverse immediately")
	b.players.assign([Vector2(600,400),Vector2(618,350)])
	b.move_by(Vector2(0,-90))
	check(absf(b.players[1].y-272.5)<0.01, "Push from below")
	b.grab()
	check(b.carried==1,"Grab cursor")
	b.move_by(Vector2(-15,50))
	check(absf(b.players[1].y-322.5)<0.01,"Drag cursor")
	b.drop()
	b.move_by(Vector2(0,20))
	check(absf(b.players[1].y-322.5)<0.01,"Release cursor")
	b.reset(1)
	b.move_by(b.toys[0]-b.tip())
	b.grab()
	check(b.toy==0,"Grab star")
	b.move_by(Vector2(20,0))
	check(absf(b.toys[0].x-233)<0.01,"Drag star")
	b.drop()
	b.move_by(Vector2(38,0))
	check(absf(b.toys[0].x-233)<0.01,"Drop star")
	check(not b.clear_path(Vector2(270,330),Vector2(334,330)),"Walls block grabs")
	b.reset(8)
	var rng := RandomNumberGenerator.new()
	rng.seed = 42
	for step in 2000:
		if step%35==0:
			b.switch(rng.randi_range(0,7))
		if step%11==0:
			b.grab()
		b.move_by(Vector2(rng.randf_range(-80,80),rng.randf_range(-80,80)))
		for i in b.players.size():
			var body := Rect2(b.players[i]-Board.HALF,Board.HALF*2).grow(-0.005)
			check(Rect2(Vector2.ZERO,Board.SIZE).encloses(body),"Boundary")
			for wall in b.walls:
				check(not wall.intersects(body),"Wall")
			for j in i:
				check(not body.intersects(Rect2(b.players[j]-Board.HALF,Board.HALF*2)),"Contact")
		if failures>10:
			break
	print("Tandem physics checks complete. Failures = ",failures)
	quit(1 if failures else 0)

func rope_collisions() -> void:
	var board := Board.new()
	var rope := board.ropes[0]
	board.players.clear()
	board.toys.clear()
	var wall := Rect2(523,240,24,100)
	board.walls.assign([wall])
	board.update_ropes()
	check(rope.paths[1].size() == 4,"Wrap both wall corners")
	check(rope.tension(1)>0,"Corner detour contributes to stretch")
	for j in range(1,rope.paths[1].size()):
		check(not rope.crosses(rope.paths[1][j-1],rope.paths[1][j],wall.grow(3)),"Strand clears wall")
	rope.points[1] = Vector2(490,210)
	rope.points[2] = Vector2(580,210)
	board.update_ropes()
	check(rope.paths[1].size()==2,"Unwrap when clear")
	rope.reset()
	board.walls.clear()
	board.players.assign([Vector2(535,260)])
	board.update_ropes()
	check(rope.paths[1].size()>2,"Wrap a cursor")
	board.players.clear()
	rope.reset()
	rope.points[1] = Vector2(470,260)
	rope.points[2] = Vector2(600,260)
	board.toys.assign([Vector2(535,215)])
	board.update_ropes()
	check(rope.paths[1].size()>2,"Wrap a toy")
	board.toys.clear()
	rope.reset()
	board.walls.assign([Rect2(523,205,24,115)])
	board.update_ropes()
	check(rope.broken[1],"Snap from routed length even with nearby ends")
	board.reset()
	var gate := board.gates[0]
	gate.door = wall
	gate.opened = true
	board.update_gates()
	check(gate.opened,"Rope holds door open")
	rope.points[1].y = 210
	rope.points[2].y = 210
	board.update_ropes()
	board.update_gates()
	check(not gate.opened,"Door shuts when rope clears")

	rope.reset()
	board.toys.clear()
	board.players.assign([Vector2(463,260)])
	board.walls.assign([Rect2(502,200,30,120)])
	board.players[0].x += 6
	board.update_ropes()
	check(not board.walls[0].grow(11.99).has_point(rope.points[1]),"Pinched knot stays outside wall")
	check(rope.points[1].x <= 490,"Knot stays on original side")
	check(not Rect2(board.players[0]-Board.HALF,2*Board.HALF).grow(11.99).has_point(rope.points[1]),"Pinched knot slides off cursor")
