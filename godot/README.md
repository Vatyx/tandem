# Tandem in Godot

This is a local playground for testing how mouse movement, pushes and grabs feel. It opens directly into a scene with three cursors, four toys and four solid walls. The Electron version remains available separately for multiplayer.

Run **Play Godot.command** on this Mac, or import **project.godot** into Godot 4.8 and press F5. Godot can synchronize script and scene edits when running from the editor.

- Move inside the playground to control the selected cursor immediately. Esc releases your mouse until you click. L resumes at the current position.
- Push another cursor by moving into it. Hold the left mouse button or Space while touching a cursor or pointing at a toy to carry it. Release to drop.
- Tab and Shift+Tab cycle players. Number keys 1–8 select a player.
- Plus and minus change the number of cursors and reset the room. R resets the layout.
- B shows collision bounds. Purple marks pickup areas and pointer tips. Blue shows player and wall contacts. Orange shows toy clearance against walls.

Run the physics checks from this directory with `godot --headless --script tests.gd`.

## Editing the playground

Open level.tscn in Godot’s 2D editor. Save changes and press F5 to run the project. The board loads this scene at startup. Positions are in a 1200 × 700 playfield. Keep rectangles axis-aligned, and leave the spawns and toys defined in board.gd clear of walls.

- Duplicate and resize ColorRect children of Walls to add solid geometry.
- Duplicate Gate under Gates to create a linked pair. Move or resize Plate and Door separately. Set Required Players on the pair. Each cursor center inside the plate counts once. A door waits for players and toys to clear before closing.
- Duplicate Platform under Platforms. Move the parent to set the start. Resize Deck and move End to the destination of the deck’s upper left corner. Speed is in pixels per second. The deck travels back and forth. A cursor rides while its center is on the deck.
- Duplicate Rope under Ropes. Edit its Line2D points to place grips. Snap Ratio is relative to the initial length of each segment. Hold a grip and press Tab to leave that player attached. Release the button, grab a second grip with the next cursor, then pull. Switch back and click and release to drop a parked grip. R repairs all ropes.

Set CURSOR_SCALE in board.gd to change cursor art, tip and collision size together.
