extends Control

signal selected(mode: String, code: String)
const INK := Color("232939")
const PURPLE := Color("694ed7")
var entry := LineEdit.new()
var message: Label
var buttons: Array[Button] = []
var pending := false

func panel(color: Color, radius: int) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = color
	style.set_corner_radius_all(radius)
	return style

func text_line(value: String, y: int, size_px: int, tint := INK) -> Label:
	var line := Label.new()
	line.text = value
	line.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	line.position = Vector2(0,y)
	line.size.x = 1200
	line.add_theme_font_size_override("font_size",size_px)
	line.add_theme_color_override("font_color",tint)
	add_child(line)
	return line

func action(title: String, mode: String, rect: Rect2, primary := false) -> void:
	var button := Button.new()
	button.text = title
	button.position = rect.position
	button.size = rect.size
	button.add_theme_font_size_override("font_size",18)
	for state in ["normal","hover","pressed","focus","disabled"]:
		var color := PURPLE if primary else Color("e8ecf6")
		if state=="hover" or state=="focus":
			color = color.darkened(0.08)
		button.add_theme_stylebox_override(state,panel(color,10))
		button.add_theme_color_override("font_"+state+"_color",Color.WHITE if primary else INK)
	button.add_theme_color_override("font_color",Color.WHITE if primary else INK)
	button.pressed.connect(select_mode.bind(mode))
	add_child(button)
	if mode!="local":
		buttons.append(button)

func _ready() -> void:
	size = Vector2(1200,700)
	var bg := ColorRect.new()
	bg.size = size
	bg.color = Color("f4f6fa")
	add_child(bg)
	var card := Panel.new()
	card.position = Vector2(345,70)
	card.size = Vector2(510,560)
	card.add_theme_stylebox_override("panel",panel(Color.WHITE,24))
	add_child(card)
	text_line("Tandem",108,62)
	text_line("A co-op playground for 1–8 cursors",200,18,Color("59647b"))
	action("Create lobby","create",Rect2(400,260,400,54),true)
	entry.position = Vector2(400,326)
	entry.size = Vector2(248,52)
	entry.placeholder_text = "Room code"
	entry.max_length = 8
	entry.alignment = HORIZONTAL_ALIGNMENT_CENTER
	entry.add_theme_font_size_override("font_size",20)
	entry.add_theme_color_override("font_color",INK)
	entry.add_theme_color_override("caret_color",PURPLE)
	entry.add_theme_color_override("font_placeholder_color",Color("59647b"))
	entry.add_theme_stylebox_override("normal",panel(Color("f2f4f9"),10))
	entry.text_submitted.connect(func(_value): select_mode("join"))
	add_child(entry)
	action("Join lobby","join",Rect2(660,326,140,52))
	action("Quick match","quick",Rect2(400,390,400,52))
	action("Local playground","local",Rect2(400,454,400,52))
	message = text_line("",528,15,PURPLE)
	text_line("Private rooms try direct connections. Share codes with friends.",574,13,Color("59647b"))

func select_mode(mode: String) -> void:
	var code := entry.text.strip_edges().to_upper()
	if mode=="join" and code.length()!=6:
		message.text = "Enter the six-character code from your friend."
		return
	if mode!="local":
		if pending:
			return
		set_pending(true,"Connecting… A sleeping server may take about a minute.")
	selected.emit(mode,code)

func set_pending(value: bool, status: String) -> void:
	pending = value
	message.text = status
	entry.editable = not value
	for button in buttons:
		button.disabled = value
