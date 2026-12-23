# Tandem

Tandem is a cooperative cursor game for one to eight players. Each player needs **Tandem.app** on an Apple silicon Mac. The app includes the game and its room server. The game only runs in its Mac window.

## Play together

1. Each player opens the app. The host chooses **Create lobby** and shares the six-character code in **Invite friends**.
2. On the same Wi-Fi or Ethernet network, choose **Join lobby** and enter the code. Allow local network access if macOS asks. If automatic discovery fails, paste the full invitation into the same field or enter the host’s IPv4 address and port. Everyone needs the app.
3. Click the playfield to take control. Move around the lobby, bump other players and try dragging a toy or a cursor. The host can choose **Campaign** or a custom course. Everyone marks **Ready** to start.
4. Keep every cursor’s center inside the green exit at the same time. Touching red explains the failure and restarts the level for everyone. Clearing the third course completes the campaign.

Keep the host’s game open. Closing it ends the room. A lost host connection may require guests to rejoin.

## Controls

| Control | Action |
| --- | --- |
| Move the mouse or press WASD | Move and push other cursors |
| Hold left click or Space | Grab a toy under your tip or a cursor beside you. Release to drop |
| Click empty space | Ping the board |
| L or Click to play | Capture the Mac pointer across the whole playfield |
| Esc | Release the pointer and break free if someone is carrying you |
| B | Toggle collision bounds |
| R | Toggle ready in the lobby |
| Tab, Shift+Tab or 1–8 | Switch between locally controlled players |

During capture, the Mac pointer follows the game cursor after pushes, collisions and player switches. The controls over the playfield remain clickable. Switching apps releases the pointer. Use **Customize** for a color, hat and display name. Names and ready states appear in the player list.

To move another cursor, bring the two cursors together, hold the mouse button and pull away. Both cursors still collide with walls and can touch hazards. If an obstacle separates the pair, the grip releases. A toy under the pointer takes priority.

## Test on one Mac

Open **Debug tools** with the bug icon. **Collision bounds** shows blue boxes for cursor contacts and walls, orange circles for wall and hazard checks, purple grab points and toy boundaries, and green and red outlines for exits and hazards. A blue dot marks each cursor’s center. **Cursor coordinates** shows the active player's center in level units. These settings only affect your Mac.

In a lobby you host, use the same panel to add or remove local players. Switch control with Tab or the numbered shortcuts. Use **Ready all local players** to try the full group, or choose a campaign level directly. Local players count toward the eight-player limit. Practice bots leave when another player joins and never need to mark ready.

## Create a level

Draw with **Wall** (W), **Hazard** (H) or **Goal** (G). Use **Select** (V) to move pieces or resize rectangles by their corners. Numbered circles show starting positions. The editor checks space for spawns and the exit. Playtest to verify a safe path exists.

**Save** exports a JSON file. **Load** reopens it. **Play level** starts a solo test immediately or selects the course for a multiplayer lobby. Export a copy to keep your work across systems or if the local port changes.

## Networking

This build targets a shared private IPv4 LAN. Guest Wi-Fi isolation, VPNs and firewalls can interfere. Public internet matchmaking and a hosted TURN relay are not included.

Each Mac runs its own local room service. The app discovers an exact lobby code using UDP on port 41734. Direct invitations use a local network address, normally port 4187. The service exchanges WebRTC connection details. Gameplay travels over data channels between each guest and the host. Each Mac owns its local cursor positions. The host forwards updates and coordinates level changes. Play with people you trust.

The game accepts optional STUN_URLS and TURN_URLS as comma-separated ICE server URLs in the app process environment. TURN_SECRET must match the coturn shared secret if relay URLs are configured. The service supplies short-lived credentials. Configuring these options alone will not make room discovery work over the internet.

## Development

The source folder contains the Swift application, embedded game, editor, networking and automated tests. Run `node --test` from this folder to test. Server tests need temporary local ports.

After each game change, run `./relaunch-mac.command`. It builds the app, checks the signature, loads the game in a hidden window, tests a two-way WebRTC message exchange, then restarts the visible app beside this folder. Restarting ends the current lobby and discards unsaved edits. Building requires Apple's Swift command line tools and a standalone Node.js installation with its license, such as an nvm installation of Node 22. The bundled app needs neither.

The build is signed locally and has not been notarized for distribution.
