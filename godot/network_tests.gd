extends SceneTree
const Board = preload("res://board.gd")
const Session = preload("res://session.gd")
var board := Board.new()
var net := Session.new(board)
var role := ""
var time := 0.0
var started := false
var direct := false
var received := false
var live_time := 0.0
var sent := false
var arrivals := 0
var reported := false

func count_pose(packet: Dictionary) -> void:
	if packet.t=="pose" and live_time>0.5 and live_time<=2.5:
		arrivals += 1

func _initialize() -> void:
	net.link.packet.connect(count_pose)
	var args := OS.get_cmdline_user_args()
	role = args[0]
	net.disconnected.connect(func(reason): printerr(reason); quit(1))
	net.link.start(args[1],role,args[2] if args.size()>2 else "")

func _process(delta: float) -> bool:
	time += delta
	net.tick(delta)
	if time>100:
		printerr("TIMEOUT ",role," ",net.ids," ",net.live)
		quit(1)
	if net.ids.is_empty():
		return false
	if not started:
		print("CODE ",net.code)
		started = true
	if net.ids.size()==2 and not sent:
		net.set_ready()
		sent = true
	if net.live:
		live_time += delta
		if net.link.direct_count()>0 and not direct:
			direct = true
			print("DIRECT")
		if live_time>0.5 and live_time<2.6:
			net.move(Vector2(0,sin(live_time*9)*delta*60))
		if live_time>2.5 and not reported:
			print("Active cursor packets per second ",arrivals/2.0)
			reported = true
		if role=="create":
			if live_time<0.5:
				net.move(Vector2(90*delta,0))
			if net.last_seq.size()>0 and net.ids.size()==2 and board.players[1].y>365 and live_time>4:
				if OS.get_environment("EXPECT_DIRECT")=="1" and not direct:
					printerr("Missing P2P")
					quit(1)
				else:
					print("PASS host received guest")
					net.link.close()
					quit()
		else:
			if live_time<0.5:
				net.move(Vector2(0,160*delta))
			if net.ids.size()==2 and board.players[0].x>610:
				received = true
			if net.ids.size()==1 and received and net.leader():
				print("PASS client received host and took over")
				net.link.close()
				quit()
	return false
