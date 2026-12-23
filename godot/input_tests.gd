extends SceneTree

func _initialize() -> void:
	run.call_deferred()

func motion(at: Vector2) -> void:
	var event := InputEventMouseMotion.new()
	event.position = at
	root.push_input(event, true)

func run() -> void:
	var game = preload("res://playground.tscn").instantiate()
	root.add_child(game)
	await process_frame
	motion(Vector2(605,330))
	assert(game.playing and game.board.tip().is_equal_approx(Vector2(605,330)))
	motion(Vector2(605,90))
	assert(game.board.tip().y > 143)
	motion(Vector2(605,160))
	assert(game.board.tip().is_equal_approx(Vector2(605,160)))
	var key := InputEventKey.new()
	key.keycode = KEY_ESCAPE
	key.pressed = true
	root.push_input(key,true)
	motion(Vector2(605,250))
	assert(not game.playing and game.board.tip().is_equal_approx(Vector2(605,160)))
	var click := InputEventMouseButton.new()
	click.button_index = MOUSE_BUTTON_LEFT
	click.position = Vector2(605,250)
	click.pressed = true
	root.push_input(click,true)
	assert(game.playing and game.board.tip().is_equal_approx(Vector2(605,160)))
	await process_frame
	game.change_player(1)
	var saved: Vector2 = game.board.tip()
	game.on_focus_lost()
	motion(Vector2(100,100))
	game.on_focus_returned()
	click.position = Vector2(1150,40)
	root.push_input(click,true)
	motion(click.position)
	assert(game.board.active == 1 and game.board.tip() == saved)
	assert(game.last_warp == saved.round() and game.playing)
	await process_frame
	motion(saved + Vector2(5,0))
	assert(game.board.tip().is_equal_approx(saved + Vector2(5,0)))
	print("Passed focus restoration, stale click and movement after refocus")
	print("Passed movement without clicking, wall contact, reversal, pause and resume")
	quit()
