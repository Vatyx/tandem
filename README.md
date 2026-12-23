# Tandem

[Download the Godot playtest](https://tandem-vatyx.onrender.com/) for macOS or Windows x64. Extract the whole archive and open Tandem. No Godot installation is required. The Mac app is ad hoc signed and unnotarized. The Windows app is unsigned.

**Create lobby** gives you a six-character code. Click **Copy code** to share it with friends, then have them choose **Join lobby**. Private rooms try peer-to-peer cursor updates, which can share network addresses with other members. **Quick match** joins an open public lobby using the relay. Both support up to eight people. The free server can take about a minute to wake up.

Move while you wait. Press Enter to ready up. When everyone is ready the shared playground resets and starts. Press M to return to the menu. Choose **Local playground** for offline play with switchable cursors.

See the [Godot project guide](godot/README.md) for controls, networking, level editing, tests and release builds.

## Legacy Electron prototype

The following instructions apply only to the older LAN version. Its rooms are separate from Godot rooms.

Tandem is a cooperative cursor game for one to eight players. Each player needs the Electron desktop app. The app bundles its own room service. On Apple silicon Macs, open **Tandem.app**. On 64-bit Windows PCs, extract the entire ZIP and open **Tandem.exe** from the extracted folder. Keep its supporting files together.

## Play together

1. Each player opens the app. The host chooses **Create lobby** and shares the six-character code in **Invite friends**.
2. On the same Wi-Fi or Ethernet network, choose **Join lobby** and enter the code. Allow local network access if prompted. If automatic discovery fails, paste the full invitation into the same field or enter the host’s IPv4 address and port. Everyone needs the app.
3. Click the playfield to take control. Move around the lobby, bump other players and try dragging a toy or a cursor. The host can choose **Campaign** or a custom course. Everyone marks **Ready** to start.
4. Keep every cursor’s center inside the green exit at the same time. Touching red explains the failure and restarts the level for everyone. Clearing the third course completes the campaign.

Keep the host’s game open. Closing it ends the room. A lost host connection may require guests to rejoin.

## Controls

| Control | Action |
| --- | --- |
| Move the mouse or press WASD | Move and push other cursors |
| Hold left click or Space | Grab a toy under your tip or a cursor beside you. Release to drop |
| Click empty space | Ping the board |
| L or Click to play | Capture the system pointer across the whole playfield |
| Esc | Release the pointer and break free if someone is carrying you |
| B | Toggle collision bounds |
| R | Toggle ready in the lobby |
| Tab, Shift+Tab or 1–8 | Switch between locally controlled players |

During capture, the system pointer follows the game cursor after pushes, collisions and player switches. The controls over the playfield remain clickable. Switching apps releases the pointer. Use **Customize** for a color, hat and display name. Names and ready states appear in the player list.

To move another cursor, bring the two cursors together, hold the mouse button and pull away. Both cursors still collide with walls and can touch hazards. If an obstacle separates the pair, the grip releases. A toy under the pointer takes priority.

## Test on one computer

Open **Debug tools** with the bug icon. **Collision bounds** shows blue boxes for cursor contacts and walls, orange circles for wall and hazard checks, purple grab points and toy boundaries, and green and red outlines for exits and hazards. A blue dot marks each cursor’s center. **Cursor coordinates** shows the active player's center in level units. These settings only affect your computer.

In a lobby you host, use the same panel to add or remove local players. Switch control with Tab or the numbered shortcuts. Use **Ready all local players** to try the full group, or choose a campaign level directly. Local players count toward the eight-player limit. Practice bots leave when another player joins and never need to mark ready.

## Create a level

Draw with **Wall** (W), **Hazard** (H) or **Goal** (G). Use **Select** (V) to move pieces or resize rectangles by their corners. Numbered circles show starting positions. The editor checks space for spawns and the exit. Playtest to verify a safe path exists.

**Save** exports a JSON file. **Load** reopens it. **Play level** starts a solo test immediately or selects the course for a multiplayer lobby. Export a copy to keep your work across systems or if the local port changes.

## Networking

This build targets a shared private IPv4 LAN. Guest Wi-Fi isolation, VPNs and firewalls can interfere. Public internet matchmaking and a hosted TURN relay are not included.

Each computer runs its own local room service. The app discovers an exact lobby code using UDP on port 41734. Direct invitations use a local network address, normally port 4187. The service exchanges WebRTC connection details. Gameplay travels over data channels between each guest and the host. Each computer owns its local cursor positions. The host forwards updates and coordinates level changes. Play with people you trust.

The game accepts optional STUN_URLS and TURN_URLS as comma-separated ICE server URLs in the app process environment. TURN_SECRET must match the coturn shared secret if relay URLs are configured. The service supplies short-lived credentials. Configuring these options alone will not make room discovery work over the internet.

## Development

The app uses JavaScript, HTML, CSS and SVG. Electron runs the room service in the main process. A sandboxed renderer talks to the main process through a small preload bridge. Koffi calls CoreGraphics on macOS and User32 on Windows to align the system pointer with the game.

Use Node.js 22.12 or newer and npm. Run `npm ci` and `npm start` to run the development app. Run `npm test` for the test suite. Server tests need temporary local ports.

### Hot reload

Development mode watches `public/`. Styles, rendering, physics and cursor behavior can update while a room stays open. Changes to the main input handlers, HTML, campaign definitions or network transport reload the game at the main menu. Finish editing and close any dialog to let pending updates apply. Changes to the Electron shell, preload bridge, server or the development loader require a restart.

On macOS, `./relaunch-mac.command` rebuilds and verifies the application, runs a local WebRTC check, then opens the adjacent app in development mode. Restarting closes the current lobby and discards unsaved edits. Normal launches use bundled files without a watcher.

### Packaging

Run `npm run build:mac` on a Mac for the Apple silicon app. Run `npm run build:win` when a Windows x64 ZIP is needed. Both commands write to `dist/`. The Mac app is signed locally and has not been notarized. The Windows build is unsigned.
