extends Node2D

const Board = preload("res://board.gd")
const ARROW = preload("res://art/arrow.svg")
const HAND = preload("res://art/hand.svg")
const LOGO = preload("res://art/mark.svg")
const TOYS = [preload("res://art/star.svg"),preload("res://art/heart.svg"),
	preload("res://art/block.svg"),preload("res://art/ring.svg")]
const HATS = [null,preload("res://art/beanie.svg"),preload("res://art/sprout.svg"),preload("res://art/crown.svg")]
const COLORS = [Color("7358e6"),Color("f56557"),Color("18af89"),Color("3484e6"),
	Color("e8a321"),Color("e855ae"),Color("83b532"),Color("f0843c")]
const INK := Color("232939")
const MUTED := Color("5c687f")
const ACTIONS := [Rect2(871,22,126,36),Rect2(1007,22,84,36),Rect2(1101,22,76,36)]

var board := Board.new()
const Session = preload("res://session.gd")
const Lobby = preload("res://lobby.gd")
const ENDPOINT := "wss://tandem-vatyx.onrender.com/play"
const MENU := Rect2(25,20,145,42)
const INVITE := Rect2(184,22,188,36)
const READY := Rect2(389,22,162,36)
var net := Session.new(board)
var lobby := Lobby.new()
var copied_until := 0
var bounds := false
var playing := false
var paused := false
var restore_pending := false
var restoring := false
var unfocused := false
var font: Font
var bold: Font
var last_warp := Vector2.INF

func _ready() -> void:
	font = ThemeDB.fallback_font
	var strong := FontVariation.new()
	strong.base_font = font
	strong.variation_embolden = 0.45
	bold = strong
	get_window().title = "Tandem · Godot playground"
	get_window().min_size = Vector2i(720,420)
	Input.use_accumulated_input = false
	get_window().focus_exited.connect(on_focus_lost)
	get_window().focus_entered.connect(on_focus_returned)
	get_window().size_changed.connect(unlock)
	get_window().mouse_exited.connect(unlock)
	add_child(lobby)
	lobby.selected.connect(select_mode)
	net.changed.connect(refresh_room)
	net.disconnected.connect(show_menu)
	if DisplayServer.get_name()=="headless" or "--local" in OS.get_cmdline_user_args():
		lobby.hide()

func select_mode(mode: String, code: String) -> void:
	if mode=="local":
		net.link.close()
		lobby.hide()
		paused = false
		restore_pending = false
		queue_redraw()
		return
	var endpoint := OS.get_environment("TANDEM_SERVER")
	net.link.start(ENDPOINT if endpoint.is_empty() else endpoint,mode,code)

func show_menu(reason := "") -> void:
	unlock()
	lobby.show()
	lobby.set_pending(false,reason)
	paused = true
	restore_pending = false

func refresh_room() -> void:
	if lobby.visible:
		lobby.hide()
		paused = false
		restore_pointer()
	elif playing:
		align_mouse()
	queue_redraw()

func _process(delta: float) -> void:
	if not net.link.socket:
		return
	var before := board.tip()
	net.tick(delta)
	if playing and before!=board.tip():
		align_mouse()
	queue_redraw()

func grab_item() -> void:
	board.grab()
	if net.me:
		net.send_hold()

func drop_item() -> void:
	var held := net.me!=0 and net.hold_key()!=""
	if held:
		net.send_frame()
	board.drop()
	if held:
		net.send_hold()

func _exit_tree() -> void:
	net.link.close()
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE

func on_focus_lost() -> void:
	unfocused = true
	restore_pending = true
	unlock()

func on_focus_returned() -> void:
	unfocused = false
	if restore_pending and not paused and not lobby.visible:
		restore_pointer()

func restore_pointer() -> void:
	restore_pending = false
	restoring = true
	capture()
	align_mouse()
	# Discard input queued at the old desktop position during activation.
	await get_tree().process_frame
	restoring = false

func unlock() -> void:
	restore_pending = restore_pending or playing
	drop_item()
	playing = false
	last_warp = Vector2.INF
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	queue_redraw()

func align_mouse() -> void:
	if playing:
		last_warp = board.tip().round()
		get_viewport().warp_mouse(last_warp)

func capture() -> void:
	paused = false
	playing = true
	Input.mouse_mode = Input.MOUSE_MODE_HIDDEN
	queue_redraw()

func follow_pointer(at: Vector2) -> void:
	if not playing:
		capture()
	var echo := at.distance_squared_to(last_warp) < 0.6
	last_warp = Vector2.INF
	if echo:
		return
	if net.me:
		net.move(at-board.tip())
	else:
		board.move_by(at - board.tip())
	if at.distance_squared_to(board.tip()) > 0.6:
		align_mouse()
	queue_redraw()

func change_player(index: int) -> void:
	if net.me:
		return
	board.switch(index)
	if playing:
		align_mouse()
	queue_redraw()

func reset(count := 0) -> void:
	if net.me:
		if count==0:
			net.reset_room()
		return
	board.reset(count)
	align_mouse()
	queue_redraw()

func _input(event: InputEvent) -> void:
	if lobby.visible:
		if event is InputEventKey and event.pressed and event.keycode==KEY_ESCAPE:
			net.stop()
		return
	if unfocused or (restoring and event is InputEventMouse):
		return
	if restore_pending:
		if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
			restore_pointer()
			return
		if event is InputEventMouseMotion and not paused and get_window().has_focus():
			restore_pointer()
			return
	if event is InputEventKey and event.pressed and not event.echo:
		match event.keycode:
			KEY_M:
				net.stop()
			KEY_ENTER:
				if net.me and not net.live:
					net.set_ready()
			KEY_ESCAPE:
				paused = true
				unlock()
			KEY_B:
				bounds = not bounds
			KEY_R:
				reset()
			KEY_L:
				if playing:
					paused = true
					unlock()
				else:
					restore_pointer()
			KEY_TAB:
				change_player(board.active + (-1 if event.shift_pressed else 1))
			KEY_EQUAL,KEY_PLUS,KEY_KP_ADD:
				reset(board.players.size()+1)
			KEY_MINUS,KEY_KP_SUBTRACT:
				reset(board.players.size()-1)
			KEY_SPACE:
				if playing:
					grab_item()
			_:
				if event.keycode >= KEY_1 and event.keycode < KEY_1+board.players.size():
					change_player(event.keycode-KEY_1)
		queue_redraw()
	elif event is InputEventKey and event.keycode == KEY_SPACE and not event.pressed:
		drop_item()
		queue_redraw()
	elif event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT:
		if not event.pressed:
			drop_item()
		else:
			if MENU.has_point(event.position):
				net.stop()
				return
			if net.me and INVITE.has_point(event.position):
				DisplayServer.clipboard_set(net.code)
				copied_until = Time.get_ticks_msec()+1800
				return
			if net.me and READY.has_point(event.position) and not net.live:
				net.set_ready()
				return
			for i in ACTIONS.size():
				if ACTIONS[i].has_point(event.position):
					match i:
						0: change_player(board.active+1)
						1: bounds = not bounds
						2: reset()
					queue_redraw()
					return
			if not playing:
				follow_pointer(event.position)
			grab_item()
		queue_redraw()
	elif event is InputEventMouseMotion and not paused:
		if get_window().has_focus() or DisplayServer.get_name() == "headless":
			follow_pointer(event.position)

func label(text: String, at: Vector2, size: int, color: Color, heavy := false) -> void:
	draw_string(bold if heavy else font,at,text,HORIZONTAL_ALIGNMENT_LEFT,-1,size,color)

func button(rect: Rect2, text: String, selected := false) -> void:
	var style := StyleBoxFlat.new()
	style.bg_color = Color("e6defe") if selected else Color("e4e9f2")
	style.set_corner_radius_all(8)
	draw_style_box(style,rect)
	draw_string(font,rect.position+Vector2(0,23),text,HORIZONTAL_ALIGNMENT_CENTER,rect.size.x,14,INK)

func sprite(image: Texture2D, at: Vector2, scale_factor: float, tint := Color.WHITE, angle := 0.0) -> void:
	draw_set_transform(at,angle,Vector2.ONE*scale_factor)
	draw_texture_rect(image,Rect2(-60,-60,120,120),false,tint)
	draw_set_transform(Vector2.ZERO)

func player(i: int) -> void:
	var pos := net.display_position(i)
	var holding := board.holding_rope(i) or (i == board.active and (board.toy>=0 or board.carried>=0))
	if net.me and str(net.ids[i]) in net.holds:
		holding = true
	if holding:
		sprite(HAND,pos+Board.TIP+Vector2(8,8)*Board.CURSOR_SCALE,Board.CURSOR_SCALE,COLORS[i])
	else:
		sprite(ARROW,pos,Board.CURSOR_SCALE,COLORS[i])
	if i%4 != 0:
		sprite(HATS[i%4],pos+Vector2(-13,-15 if not holding else -31)*Board.CURSOR_SCALE,Board.CURSOR_SCALE*0.91,Color.WHITE,-0.36)
	if bounds:
		draw_rect(Rect2(pos-Board.HALF,Board.HALF*2),Color("1365ce"),false,1.8)
		draw_circle(pos+Board.TIP,3,Color("8127da"))

func _physics_process(delta: float) -> void:
	if lobby.visible or (not net.me and (unfocused or paused or restoring)) or (board.platforms.is_empty() and board.ropes.is_empty()):
		return
	var before := board.tip()
	board.advance(delta)
	if playing and before != board.tip() and last_warp != board.tip().round():
		align_mouse()
	queue_redraw()

func draw_mechanisms() -> void:
	for deck in board.platforms:
		var sky := Color("397ec5")
		var center := deck.start + deck.deck.size/2
		draw_dashed_line(center,center + deck.travel,sky,2,6)
		draw_rect(deck.deck,Color("baddff"))
		draw_rect(deck.deck,sky,false,2)
		for direction in [-1,1]:
			var axis: Vector2 = deck.travel.normalized()*direction
			var point := deck.deck.get_center()+axis*13
			draw_line(point,point-axis*7+axis.orthogonal()*7,sky,3)
			draw_line(point,point-axis*7-axis.orthogonal()*7,sky,3)
	for i in board.gates.size():
		var gate := board.gates[i]
		var tint := Color("13976f") if gate.opened else Color("df8917")
		var key := String.chr(65+i)
		draw_rect(gate.plate,Color("b9efd8") if gate.opened else Color("ffe6ae"))
		draw_rect(gate.plate,tint,false,3)
		label("%s   %d / %d players" % [key,gate.count,gate.required],gate.plate.position+Vector2(5,-10),15,INK,true)
		if gate.opened:
			draw_rect(gate.door,Color("ceefdf"))
			draw_rect(gate.door,tint,false,2)
		else:
			draw_rect(gate.door,tint)
		label(key,gate.door.get_center()+Vector2(-6,6),17,INK,true)
		if bounds and not gate.opened:
			draw_rect(gate.door,Color("1365ce"),false,2)

func draw_ropes() -> void:
	for rope in board.ropes:
		var grips := rope.points.duplicate()
		if net.me:
			for i in grips.size():
				grips[i] = net.held_position(grips[i],rope.holders[i],Vector2.ONE*Board.Cord.RADIUS)
		for i in rope.rest.size():
			var a := grips[i]
			var b := grips[i+1]
			if rope.broken[i]:
				draw_circle(a,14,Color("dc4848"),false,2)
				draw_circle(b,14,Color("dc4848"),false,2)
				continue
			var tint := Color("a26134").lerp(Color("ed3544"),clampf(rope.tension(i),0,1))
			var path := rope.paths[i]
			if path.size()<2:
				continue
			if a!=path[0] or b!=path[-1]:
				path = path.duplicate()
				if board.clear_path(a,path[1]):
					path[0] = a
				if board.clear_path(b,path[-2]):
					path[-1] = b
			draw_polyline(path,tint,Board.Cord.WIDTH,true)
		for i in rope.points.size():
			var at := grips[i]
			var holder := rope.holders[i]
			draw_circle(at,Board.Cord.RADIUS,COLORS[holder] if holder >= 0 else Color("a26134"))
			draw_circle(at,6,Color.WHITE)
			if bounds:
				draw_circle(at,Board.Cord.RADIUS,Color("8127da"),false,2)

func _draw() -> void:
	draw_texture_rect(LOGO,Rect2(25,26,34,28),false)
	label("Tandem",Vector2(67,48),24,INK,true)
	if net.me:
		button(INVITE,"Copied!" if Time.get_ticks_msec()<copied_until else "Copy code   "+net.code)
		var status := "Ready" if not net.ready else "Unready"
		button(READY,"Playing" if net.live else "%s   %d / %d"%[status,net.ready_count,net.ids.size()],net.ready)
		var route := "Relay" if net.link.direct_count()==0 else "%d direct"%net.link.direct_count()
		if net.ids.size()==1:
			route = "Finding players…" if net.quick else "Waiting for friends…"
		label(route,Vector2(573,46),15,MUTED)
	else:
		label("Playground",Vector2(184,46),16,MUTED)
	button(ACTIONS[0],"   Cursor %d / %d" % [board.active+1,board.players.size()])
	draw_circle(Vector2(890,40),6,COLORS[board.active])
	button(ACTIONS[1],"Bounds",bounds)
	button(ACTIONS[2],"Reset" if not net.me or net.leader() else "Guest")
	draw_mechanisms()
	for index in board.fixed_count:
		var wall := board.walls[index]
		draw_rect(wall,Color("77849a"))
		if bounds:
			draw_rect(wall,Color("1365ce"),false,2)
	for i in TOYS.size():
		sprite(TOYS[i],net.toy_position(i),1,Color.WHITE,[-0.2,0.16,-0.12,0.0][i])
		if bounds:
			draw_circle(board.toys[i],Board.RADII[i],Color("8127da"),false,2)
			draw_rect(Rect2(board.toys[i]-Vector2.ONE*Board.RADII[i],Vector2.ONE*Board.RADII[i]*2),Color("d74a00"),false,1)
	draw_ropes()
	var hint := "Esc  Release mouse" if playing else ("Click to resume" if paused else "Move to play")
	label(hint,Vector2(26,671),16,COLORS[0],true)
	if net.me:
		label("Hold to grab     Enter  Ready     B  Bounds     M  Leave room",Vector2(302,671),15,MUTED)
	else:
		label("Hold to grab     Tab  Switch     + / −  Players     B  Bounds     M  Menu",Vector2(302,671),15,MUTED)
	for i in board.players.size():
		if i != board.active:
			player(i)
	player(board.active)
