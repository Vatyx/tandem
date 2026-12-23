import AppKit
import CoreGraphics
import WebKit
import UniformTypeIdentifiers
import Darwin

// Treat incoming app links as data. They cannot navigate the web view or
// supply JavaScript. A bare code asks the game to discover the LAN host.
struct Invite {
    let code: String
    let address: String

    init?(_ url: URL) {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "tandem", parts.host?.lowercased() == "join",
              parts.user == nil, parts.password == nil, parts.port == nil, parts.fragment == nil,
              parts.percentEncodedPath.range(of: "^/[A-Z0-9]{6}$", options: .regularExpression) != nil
        else { return nil }
        code = String(parts.percentEncodedPath.dropFirst())
        guard let query = parts.queryItems else { address = ""; return }
        guard query.count == 1, query[0].name == "address", let value = query[0].value else { return nil }
        let pair = value.split(separator: ":", omittingEmptySubsequences: false)
        var ipv4 = in_addr()
        guard pair.count == 2, let port = UInt16(pair[1]), port > 0, String(port) == pair[1],
              !value.utf8.contains(0), inet_pton(AF_INET, String(pair[0]), &ipv4) == 1 else { return nil }
        address = value
    }
}

// This window can only display the game started by its own child process.
// Never allow a remote web page to use the cursor bridge.
struct GameOrigin {
    let url: URL
    let port: Int

    init?(_ input: String) {
        guard let url = URL(string: input), let port = url.port,
              (1024...65535).contains(port),
              input == "http://127.0.0.1:\(port)/" else { return nil }
        self.url = url
        self.port = port
    }

    func accepts(_ target: URL?) -> Bool {
        guard let target else { return false }
        return target.scheme == "http" && target.host == "127.0.0.1" && target.port == port
            && target.user == nil && target.password == nil && target.path == "/"
    }

    func accepts(_ frame: WKFrameInfo) -> Bool {
        let source = frame.securityOrigin
        return frame.isMainFrame && source.protocol == "http" && source.host == "127.0.0.1"
            && source.port == port
    }

    func sessionCookie(_ token: String) -> HTTPCookie? {
        let header = "tandem_native=\(token); Path=/; HttpOnly; SameSite=Strict"
        return HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: url)
            .first { $0.isHTTPOnly && $0.name == "tandem_native" && $0.value == token }
    }

    func isLevelFile(_ target: URL?) -> Bool {
        target?.absoluteString.hasPrefix("blob:" + url.absoluteString) == true
    }
}

// DOM coordinates are in CSS pixels with the origin at the top left. With
// page zoom fixed at 1 these are AppKit points, including on Retina displays.
struct BoardTarget {
    let tip: CGPoint
    let board: CGRect

    init?(_ data: [String: Any], viewport: CGRect, flipped: Bool) {
        func number(_ key: String) -> CGFloat? {
            guard let n = data[key] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                  n.doubleValue.isFinite, abs(n.doubleValue) < 100_000 else { return nil }
            return CGFloat(n.doubleValue)
        }
        guard let x = number("x"), let y = number("y"),
              let left = number("left"), let top = number("top"),
              let width = number("width"), let height = number("height"),
              width >= 100, height >= 55, width <= viewport.width + 2,
              height <= viewport.height + 2 else { return nil }

        let rect = CGRect(x: viewport.minX + left,
                          y: flipped ? viewport.minY + top : viewport.maxY - top - height,
                          width: width, height: height)
        let visible = rect.intersection(viewport)
        guard visible.width > 32 && visible.height > 32 else { return nil }
        board = visible
        tip = CGPoint(x: viewport.minX + x, y: flipped ? viewport.minY + y : viewport.maxY - y)
    }

    // Use the nearest visible part of the board, even if it straddles two
    // differently scaled displays or extends beyond the edge of a screen.
    static func visiblePoint(_ point: CGPoint, in rect: CGRect, screens: [CGRect]) -> CGPoint? {
        var best: CGPoint?
        var distance = CGFloat.infinity
        for screen in screens {
            let area = rect.intersection(screen)
            guard area.width > 6, area.height > 6 else { continue }
            let x = min(max(point.x, area.minX + 2), area.maxX - 2)
            let y = min(max(point.y, area.minY + 2), area.maxY - 2)
            let delta = hypot(x - point.x, y - point.y)
            if delta < distance {
                distance = delta
                best = CGPoint(x: x, y: y)
            }
        }
        return best
    }
}

// Inspect only events sent to this app's own game window. Motion and button
// input continue through normal WebKit events. No system event tap is used.
final class GameWindow: NSWindow {
    var handleEvent: ((NSEvent) -> Bool)?
    override func sendEvent(_ event: NSEvent) {
        if handleEvent?(event) != true { super.sendEvent(event) }
    }
}

final class Tandem: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler,
                    WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let checking = CommandLine.arguments.contains("--check-startup")
    private let child = Process()
    private let input = Pipe()
    private let output = Pipe()
    private let token = UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
    private var received = Data()
    private var signals: [DispatchSourceSignal] = []
    private var stopping = false
    private var pendingInvite: Invite?
    private var pageReady = false
    private var origin: GameOrigin!
    private var window: GameWindow!
    private var web: WKWebView!
    private var captured = false
    private var gestureUntil: TimeInterval = 0
    private var saves: [ObjectIdentifier: (temporary: URL, destination: URL)] = [:]

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMenu()
        guard let resources = Bundle.main.resourceURL, let executable = Bundle.main.executableURL else {
            return fail("The app’s game files are missing.")
        }
        child.executableURL = executable.deletingLastPathComponent().appendingPathComponent("node")
        child.arguments = ["native-server.mjs"]
        child.currentDirectoryURL = resources
        var environment = ProcessInfo.processInfo.environment
        environment.removeValue(forKey: "NODE_OPTIONS")
        environment.removeValue(forKey: "NODE_PATH")
        environment["TANDEM_NATIVE_TOKEN"] = token
        child.environment = environment
        child.standardInput = input
        child.standardOutput = output
        // Keep stdin open until the window closes. Its EOF also stops the
        // server if this process exits without running its normal cleanup.
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            if chunk.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async { self?.receive(chunk) }
        }
        child.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async { self?.fail("The local game service stopped. Please reopen Tandem.") }
        }
        do { try child.run() }
        catch { return fail(error.localizedDescription) }
        for sig in [SIGTERM, SIGINT, SIGHUP] {
            signal(sig, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
            source.setEventHandler { NSApp.terminate(nil) }
            source.resume()
            signals.append(source)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in
            if self?.pageReady == false { self?.fail("Tandem did not finish loading its game files.") }
        }
    }

    private func stopServer() {
        guard !stopping else { return }
        stopping = true
        release(notify: false)
        output.fileHandleForReading.readabilityHandler = nil
        if child.isRunning { child.terminate() }
        try? input.fileHandleForWriting.close()
    }

    private func fail(_ message: String) {
        guard !stopping else { return }
        stopServer()
        if checking {
            FileHandle.standardError.write(Data((message + "\n").utf8))
            exit(1)
        }
        let alert = NSAlert()
        alert.messageText = "Tandem couldn’t run"
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
    }

    private func receive(_ chunk: Data) {
        guard !stopping, origin == nil, child.isRunning else { return }
        received.append(chunk)
        guard received.count <= 128 else { return fail("Unexpected local service response.") }
        guard let end = received.firstIndex(of: 10) else { return }
        guard let line = String(data: received[..<end], encoding: .utf8),
              let local = GameOrigin(line), let cookie = local.sessionCookie(token) else {
            return fail("The game could not verify its local connection.")
        }
        origin = local
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.userContentController.add(self, name: "tandem")
        web = WKWebView(frame: .zero, configuration: configuration)
        web.allowsMagnification = false
        web.navigationDelegate = self
        web.uiDelegate = self
        let screen = NSScreen.main?.visibleFrame.size ?? CGSize(width: 1280, height: 800)
        let size = CGSize(width: min(1360, screen.width * 0.94), height: min(900, screen.height * 0.90))
        window = GameWindow(contentRect: CGRect(origin: .zero, size: size),
                            styleMask: [.titled, .closable, .miniaturizable, .resizable],
                            backing: .buffered, defer: false)
        window.contentMinSize = CGSize(width: 640, height: 440)
        window.isReleasedWhenClosed = false
        window.title = "Tandem"
        window.acceptsMouseMovedEvents = true
        window.contentView = web
        window.delegate = self
        window.handleEvent = { [weak self] event in self?.event(event) ?? false }
        window.center()
        if !checking {
            window.makeKeyAndOrderFront(nil)
            window.makeFirstResponder(web)
            if #available(macOS 14, *) { NSApp.activate() }
            else { NSApp.activate(ignoringOtherApps: true) }
        }
        configuration.websiteDataStore.httpCookieStore.setCookie(cookie) { [weak self] in
            guard let self, !self.stopping, self.child.isRunning else { return }
            self.web.load(URLRequest(url: local.url))
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard !stopping, let invite = urls.compactMap(Invite.init).first else { return }
        pendingInvite = invite
        if let window {
            release()
            window.deminiaturize(nil)
            window.makeKeyAndOrderFront(nil)
        }
        deliverInvite()
    }

    private func deliverInvite() {
        guard pageReady, !stopping, origin.accepts(web.url), let invite = pendingInvite,
              let data = try? JSONEncoder().encode([invite.code, invite.address]),
              let args = String(data: data, encoding: .utf8) else { return }
        pendingInvite = nil
        web.evaluateJavaScript("window.tandemJoin?.(...\(args))", completionHandler: nil)
    }

    private func installMenu() {
        let bar = NSMenu()
        let app = NSMenu()
        app.addItem(withTitle: "Quit Tandem", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = NSMenu(title: "File")
        file.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = NSMenu(title: "Edit")
        for (title, selector, key) in [("Undo", "undo:", "z"), ("Cut", "cut:", "x"),
                                       ("Copy", "copy:", "c"), ("Paste", "paste:", "v"),
                                       ("Select All", "selectAll:", "a")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(selector), keyEquivalent: key)
        }
        for menu in [app, file, edit] {
            let item = NSMenuItem()
            bar.addItem(item)
            item.submenu = menu
        }
        NSApp.mainMenu = bar
    }

    private var foreground: Bool {
        pageReady && !stopping && NSApp.isActive && window.isKeyWindow && window.isVisible && window.isOnActiveSpace
            && window.occlusionState.contains(.visible) && !window.isMiniaturized
            && window.attachedSheet == nil && !window.inLiveResize && web.window === window
            && !web.isHiddenOrHasHiddenAncestor && origin.accepts(web.url)
    }

    private func event(_ event: NSEvent) -> Bool {
        if event.type == .keyDown && event.keyCode == 53 {
            gestureUntil = 0
            if captured { release(); return true }
        }
        if !foreground { return false }
        if event.type == .leftMouseDown || event.type == .leftMouseUp {
            let point = web.convert(event.locationInWindow, from: nil)
            if web.visibleRect.contains(point) {
                gestureUntil = ProcessInfo.processInfo.systemUptime + 1
            } else {
                release()
            }
        } else if event.type == .keyDown && !event.isARepeat
                    && event.modifierFlags.intersection([.command, .control, .option]).isEmpty
                    && ["l", "r"].contains(event.charactersIgnoringModifiers?.lowercased() ?? "") {
            gestureUntil = ProcessInfo.processInfo.systemUptime + 1
        }
        return false
    }

    private func release(notify: Bool = true, rejected: Bool = false) {
        gestureUntil = 0
        let wasCaptured = captured
        captured = false
        if wasCaptured { NSCursor.unhide() }
        if notify && (wasCaptured || rejected) && origin.accepts(web.url) {
            web.evaluateJavaScript("window.tandemReleased?.()", completionHandler: nil)
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "tandem", message.webView === web,
              origin.accepts(message.frameInfo), origin.accepts(web.url),
              let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        if type == "ready" && !pageReady {
            pageReady = true
            if checking { checkStartup() }
            else { deliverInvite() }
            return
        }
        if type == "release" { release(); return }
        if type == "capture" {
            guard !captured, ProcessInfo.processInfo.systemUptime <= gestureUntil else {
                if !captured { release(rejected: true) }
                return
            }
            gestureUntil = 0
        } else if type != "warp" || !captured { return }

        guard foreground, let target = BoardTarget(body, viewport: web.bounds, flipped: web.isFlipped),
              let primary = NSScreen.screens.first else { release(rejected: true); return }
        let clipped = target.board.intersection(web.visibleRect)
        let board = window.convertToScreen(web.convert(clipped, to: nil))
        let tip = window.convertPoint(toScreen: web.convert(target.tip, to: nil))
        guard let point = BoardTarget.visiblePoint(tip, in: board, screens: NSScreen.screens.map(\.visibleFrame))
            else { release(rejected: true); return }

        if !captured {
            captured = true
            NSCursor.hide()
        }
        let current = NSEvent.mouseLocation
        guard hypot(current.x - point.x, current.y - point.y) > 0.5 else { return }
        // Quartz uses the top-left of the primary display. Warp produces no
        // synthetic mouse events, so it cannot feed motion back into WebKit.
        let quartz = CGPoint(x: point.x, y: primary.frame.maxY - point.y)
        guard CGWarpMouseCursorPosition(quartz) == .success else { release(); return }
        // A warp can briefly pause physical motion. Restore its association
        // immediately so the first motion away from a contact is delivered.
        if CGAssociateMouseAndMouseCursorPosition(1) != .success { release() }
    }

    func applicationDidResignActive(_ notification: Notification) { release() }
    func windowDidResignKey(_ notification: Notification) { release() }
    func windowWillMove(_ notification: Notification) { release() }
    func windowWillStartLiveResize(_ notification: Notification) { release() }
    func windowWillMiniaturize(_ notification: Notification) { release() }
    func windowDidChangeOcclusionState(_ notification: Notification) {
        if !window.occlusionState.contains(.visible) { release() }
    }
    func windowWillClose(_ notification: Notification) { stopServer() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        stopServer()
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "tandem")
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.shouldPerformDownload && origin.accepts(action.sourceFrame) && origin.isLevelFile(url) {
            release()
            decisionHandler(.download)
            return
        }
        guard origin.accepts(url) else { decisionHandler(.cancel); return }
        decisionHandler(action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard response.isForMainFrame, origin.accepts(response.response.url) else {
            decisionHandler(.cancel)
            return
        }
        if let reply = response.response as? HTTPURLResponse, reply.statusCode != 200 {
            decisionHandler(.cancel)
            fail("The game service returned HTTP \(reply.statusCode).")
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        pageReady = false
        release(notify: false)
    }

    // Exercise the same private origin, game modules and peer transport as a
    // normal launch without activating a window or touching the system cursor.
    private func checkStartup() {
        print("Native window bridge and game modules ready.")
        DispatchQueue.main.asyncAfter(deadline: .now() + 24) { [weak self] in
            self?.fail("Timed out connecting two local peers.")
        }
        web.callAsyncJavaScript("""
          if (typeof window.tandemJoin !== 'function' || !['create','join','dress','design'].every(
              id => typeof document.getElementById(id)?.onclick === 'function')) return 'Menu initialization failed.'
          const {connect} = await import('./peers.mjs')
          const room = Array.from(crypto.getRandomValues(new Uint8Array(6)), x => (x%36).toString(36)).join('').toUpperCase()
          return await new Promise(resolve => {
            let host, guest
            const error = why => resolve('Peer transport failed (' + why + ').')
            host = connect({room, role:'host', onError:error,
              onReady() {
                guest = connect({room, role:'guest', onError:error,
                  onPeer(id) { guest.send(id, {value:'ping'}) },
                  onData(id, msg) {
                    if (msg.value === 'pong') { resolve('ok'); guest.close(); host.close() }
                  }
                })
              },
              onData(id, msg) { if (msg.value === 'ping') host.send(id, {value:'pong'}) }
            })
          })
          """, arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self, !self.stopping else { return }
            switch result {
            case .failure(let error): self.fail(String(describing: error))
            case .success(let value):
                guard let status = value as? String, status == "ok" else {
                    self.fail(String(describing: value))
                    return
                }
                print("Menu and bidirectional WebRTC check passed.")
                NSApp.terminate(nil)
            }
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail(error.localizedDescription) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        pageReady = false
        release(notify: false)
        if !stopping && child.isRunning { web.load(URLRequest(url: origin.url)) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard origin.accepts(frame), foreground else { completionHandler(nil); return }
        release()
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.json]
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.beginSheetModal(for: window) { answer in
            completionHandler(answer == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction,
                 didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard foreground, origin.isLevelFile(download.originalRequest?.url) else {
            completionHandler(nil)
            return
        }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.json]
        panel.nameFieldStringValue = "tandem-level.json"
        panel.beginSheetModal(for: window) { [weak self] answer in
            guard let self, answer == .OK, let target = panel.url else {
                completionHandler(nil)
                return
            }
            // WebKit requires a new path. Only write the user-selected file
            // after the download finishes, including confirmed replacements.
            let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            self.saves[ObjectIdentifier(download)] = (temporary, target)
            completionHandler(temporary)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let save = saves.removeValue(forKey: ObjectIdentifier(download)) else { return }
        defer { try? FileManager.default.removeItem(at: save.temporary) }
        do {
            let bytes = try Data(contentsOf: save.temporary)
            try bytes.write(to: save.destination, options: .atomic)
        } catch { NSApp.presentError(error) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        guard let save = saves.removeValue(forKey: ObjectIdentifier(download)) else { return }
        try? FileManager.default.removeItem(at: save.temporary)
        NSApp.presentError(error)
    }
}

let app = NSApplication.shared
let tandem = Tandem()
app.setActivationPolicy(tandem.checking ? .prohibited : .regular)
app.delegate = tandem
app.run()
