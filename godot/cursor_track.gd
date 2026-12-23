extends RefCounted

# seq doubles as a monotonic microsecond timestamp. The relay already
# preserves this field. Legacy builds have small 30 Hz sequence numbers.
const CLOCK_BASE := 1_000_000_000_000
const MAX_AHEAD := 0.022
const MAX_HISTORY := 32
var times: Array[float] = []
var points: Array[Vector2] = []
var period := 1.0/60.0
var jitter := 0.0
var last_arrival := 0.0
var playhead := 0.0
var offset := 0.0
var shown := Vector2.ZERO
var correction := Vector2.ZERO
var last_target := Vector2.ZERO
var predicted := false
var fresh := false

func push(seq: int, point: Vector2, now: float) -> void:
	var stamp := (seq-CLOCK_BASE)/1e6 if seq>=CLOCK_BASE else seq/30.0
	var transit := now-stamp
	var gap := stamp-times[-1] if not times.is_empty() else INF
	if gap>0.25 or gap<=0 or now-last_arrival>0.35 or point.distance_squared_to(points[-1])>90000:
		times.clear()
		points.clear()
		offset = transit
		playhead = stamp-period*0.7
		shown = point
		last_target = point
		correction = Vector2.ZERO
		predicted = false
		fresh = true
	else:
		if gap<0.08:
			period = lerpf(period,clampf(gap,0.004,0.05),0.12)
			var variation := absf((now-last_arrival)-gap)
			jitter = lerpf(jitter,minf(variation,0.05),0.12)
		# The lowest transit time estimates the two clocks' offset without
		# requiring synchronized clocks. Allow slow drift and path changes.
		offset = minf(transit,offset+gap*0.018)
	times.append(stamp)
	points.append(point)
	last_arrival = now
	if times.size()>MAX_HISTORY:
		times.pop_front()
		points.pop_front()

func target() -> Vector2:
	while times.size()>2 and times[1]<=playhead:
		times.pop_front()
		points.pop_front()
	if times.size()<2 or playhead<=times[0]:
		return points[0]
	var duration := times[1]-times[0]
	if playhead<=times[1]:
		return points[0].lerp(points[1],(playhead-times[0])/duration)
	var ahead := playhead-times[1]
	var velocity := ((points[1]-points[0])/duration).limit_length(2400)
	# Predict briefly if packets are late, then settle exactly at the
	# owner's last position even if their connection has stalled.
	var lead := minf(ahead,MAX_AHEAD)*(1.0-smoothstep(MAX_AHEAD,0.100,ahead))
	return points[1]+velocity*lead

func advance(now: float, delta: float) -> void:
	if times.is_empty():
		return
	var delay := clampf(0.65*period+1.6*jitter,0.005,0.045)
	var desired := now-offset-delay
	if fresh:
		fresh = false
	elif absf(desired-playhead)>0.15:
		playhead = desired
	else:
		# Chase the delay gradually. Never rewind or jump on packet bursts.
		var drift := desired-(playhead+delta)
		playhead += delta*(1.0+clampf(drift*10.0,-0.12,0.12))
	var next := target()
	if predicted and last_arrival==now and times.size()>1:
		# Dampen the residual of a missed prediction, not normal motion.
		var previous_time := playhead-delta
		var weight := clampf((previous_time-times[0])/(times[1]-times[0]),0,1)
		var previous := points[0].lerp(points[1],weight)
		if previous_time>=times[0] and previous_time<=times[1]:
			correction += last_target-previous
	predicted = playhead>times[-1]
	correction = correction.limit_length(35)*exp(-delta/0.014)
	if correction.length_squared()<0.0025:
		correction = Vector2.ZERO
	shown = next+correction
	last_target = next
