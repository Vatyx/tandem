# Tandem in Godot

The menu offers private rooms, Quick Match and offline play. Online rooms share one playground. Press Enter to toggle ready and M to leave. All players can move before the round starts. When all players are ready the scene resets. Quick Match needs at least two players. The oldest connected player can reset the scene.

Run **Play Godot.command** on this Mac, or import **project.godot** into Godot 4.8 and press F5. Godot can synchronize script and scene edits when running from the editor.

- Move inside the playground to control the selected cursor immediately. Esc releases your mouse until you click. L resumes at the current position.
- Push another cursor by moving into it. Hold the left mouse button or Space while touching a cursor or pointing at a toy to carry it. Release to drop.
- In local play, Tab and Shift+Tab cycle players. Number keys 1–8 select a player.
- In local play, plus and minus change the number of cursors and reset the room. R resets the layout.
- B shows collision bounds. Purple marks pickup areas and pointer tips. Blue shows player and wall contacts. Orange shows toy clearance against walls.

Run the physics checks from this directory with `godot --headless --script tests.gd`.

## Editing the playground

Open level.tscn in Godot’s 2D editor. Save changes and press F5 to run the project. The board loads this scene at startup. Positions are in a 1200 × 700 playfield. Keep rectangles axis-aligned, and leave the spawns and toys defined in board.gd clear of walls.

- Duplicate and resize ColorRect children of Walls to add solid geometry.
- Duplicate Gate under Gates to create a linked pair. Move or resize Plate and Door separately. Set Required Players on the pair. Each cursor center inside the plate counts once. A door waits for players and toys to clear before closing.
- Duplicate Platform under Platforms. Move the parent to set the start. Resize Deck and move End to the destination of the deck’s upper left corner. Speed is in pixels per second. The deck travels back and forth. A cursor rides while its center is on the deck.
- Duplicate Rope under Ropes. Edit its Line2D points to place grips. Snap Ratio is relative to the initial length of each segment. Hold a grip and press Tab to leave that player attached. Release the button, grab a second grip with the next cursor, then pull. Switch back and click and release to drop a parked grip. R repairs all ropes.

Set CURSOR_SCALE in board.gd to change cursor art, tip and collision size together.

## Multiplayer

The client connects to `wss://tandem-vatyx.onrender.com/play`. Override with `TANDEM_SERVER` to point at another room server. The Node service in [relay](../relay/) runs as one instance with in-memory rooms. A restart ends open rooms. Render is configured for manual deployment of the relay directory on the free plan. The start command is `HOST=0.0.0.0 node server.mjs`. Health checks use `/health`.

Each player owns one cursor. Local collision and movement run immediately. While moving, the client sends up to 240 positions per second over direct channels or 120 through the relay, limited by frame rate and traffic. Stationary cursors reduce to five updates per second. Receivers immediately apply the newest owner position to the board. For rendering only, a short adaptive buffer uses sender timestamps to interpolate between updates, predicting up to 22 ms ahead during gaps. Run `godot --headless --path godot --script motion_tests.gd` for a simulated timing test. Old sequence numbers are ignored. Prediction never feeds into physics. The relay orders pickup claims and forwards pushes. The oldest participant shares platform timing, rope state and toy positions. The next participant takes over on departure. Clients are trusted, so play with friends for cooperative testing.

Private rooms use the Godot WebRTC extension when installed. Direct cursor packets use an unordered data channel with periodic relay updates. Private rooms fall back to WebSockets without the extension. Quick Match stays on WebSockets. To test relay only, set `TANDEM_RELAY_ONLY=1`.

## Build and test

- Install Godot 4.8 and its matching desktop export templates. Set `GODOT` to the absolute Godot executable path. From the repository root run `scripts/build-godot.sh` on macOS. It fetches the pinned WebRTC extension if missing, verifies its checksum, and emits release archives and checksums in `dist/godot`.
- With Node 22, run `npm ci --prefix relay`, `npm test --prefix relay` and `node relay/server.mjs`. The default address is `ws://127.0.0.1:8787/play`.
- In another terminal run `scripts/test-rooms.sh`. Set `EXPECT_DIRECT=1` to require WebRTC. Pass a WebSocket URL as the first argument to test a deployed service.
- After importing the Godot project, run `godot --headless --path godot --script sync_tests.gd` with the local server running. Repeat with `input_tests.gd` and `tests.gd` for offline regression checks.

The desktop game uses [Godot Engine](https://godotengine.org/license/) and [Godot WebRTC](https://github.com/godotengine/webrtc-native). The archives include WebRTC dependency licenses.
