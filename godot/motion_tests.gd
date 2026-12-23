extends SceneTree
const Track = preload("res://cursor_track.gd")
var failed := false

func check(ok: bool, msg: String) -> void:
	if not ok:
		printerr(msg)
		failed = true

func measure(rate: int, render: int, jitter_ms: int) -> float:
	var track := Track.new()
	var rng := RandomNumberGenerator.new()
	rng.seed = 321
	var arrivals := []
	var speed := 300.0
	for i in range(rate*3+1):
		var stamp := float(i)/rate
		var delay := 0.025+rng.randf_range(0,jitter_ms/1000.0)
		if jitter_ms and i%37==9:
			delay += 0.035
		arrivals.append([stamp+delay,stamp])
	arrivals.sort()
	var latest := -1.0
	var prev := 0.0
	var deviation := 0.0
	var frames := 0
	var dt := 1.0/render
	var max_lag := 0.0
	var error := 0.0
	var old_error := 0.0
	var legacy := 0.0
	var arrival := 0.0
	for frame in range(render*4):
		var now := frame*dt
		while not arrivals.is_empty() and arrivals[0][0]<=now:
			var packet: Array = arrivals.pop_front()
			if packet[1]<=latest:
				continue
			latest = packet[1]
			arrival = now
			track.push(Track.CLOCK_BASE+roundi(latest*1e6),Vector2(latest*speed,0),now)
		if latest<0:
			continue
		track.advance(now,dt)
		var current := track.shown.x
		var old := speed*(latest+minf(now-arrival,0.05))
		if now>0.35 and now<2.95:
			var change := current-prev
			deviation += pow(change-speed*dt,2)
			old_error += pow(old-legacy-speed*dt,2)
			frames += 1
			max_lag = maxf(max_lag,now-0.025-current/speed)
			error = maxf(error,absf(change-speed*dt))
		prev = current
		legacy = old
	var rms := sqrt(deviation/frames)
	print("send ",rate," render ",render," jitter ",jitter_ms,"ms: RMS step error ",snappedf(rms,0.001),"px, old ",snappedf(sqrt(old_error/frames),0.001),", peak ",snappedf(error,0.01),"px, max extra lag ",roundi(max_lag*1000),"ms")
	check(is_equal_approx(prev,900.0),"Prediction must settle")
	check(max_lag<0.060,"Excess visual delay")
	check(track.times.size()<=Track.MAX_HISTORY,"History bounded")
	if jitter_ms>0:
		check(deviation<old_error*0.35,"Jitter reduction")
	return rms

func _initialize() -> void:
	for hz in [60,120,144]:
		measure(30,hz,20)
		measure(60,hz,16)
		measure(120,hz,16)
		measure(240,hz,0)
	quit(1 if failed else 0)
