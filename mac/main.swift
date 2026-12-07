// Mac shell for the Quran app in ../app: a window showing the same page, plus downloads for offline listening.
// Built by build.sh. Page and audio both live in ~/Library/Application Support/Quran so the page can read the audio.
import Cocoa
import WebKit

let fm = FileManager.default
let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Quran")
let webDir = support.appendingPathComponent("web")
let audioDir = support.appendingPathComponent("audio")
let env = ProcessInfo.processInfo.environment
var openYouTube: (String) -> Void = { _ in } // set by App
// Audio may only be fetched from these sites (and their subdomains)
func allowed(_ u: URL) -> Bool {
    guard u.scheme == "https", let h = u.host else { return false }
    return ["mp3quran.net", "archive.org"].contains { h == $0 || h.hasSuffix("." + $0) }
}

func audioFile(_ m: Int, _ s: Int) -> URL { audioDir.appendingPathComponent("\(m)/\(String(format: "%03d", s)).mp3") }

// ----- Downloads: 3 at a time; a file only appears once fully saved with HTTP 200 -----
final class Downloader: NSObject, URLSessionDownloadDelegate {
    struct Job { let m: Int, s: Int, url: URL }
    weak var web: WKWebView?
    var queue: [Job] = []
    var running: [Int: (job: Job, task: URLSessionDownloadTask)] = [:]
    var saved: Set<Int> = []
    var lastPct: [Int: Int] = [:]
    lazy var session = URLSession(configuration: .default, delegate: self, delegateQueue: .main)

    func list() -> [String: [Int]] {
        var out: [String: [Int]] = [:]
        for d in (try? fm.contentsOfDirectory(atPath: audioDir.path)) ?? [] where Int(d) != nil {
            let s = ((try? fm.contentsOfDirectory(atPath: audioDir.appendingPathComponent(d).path)) ?? [])
                .compactMap { $0.hasSuffix(".mp3") ? Int($0.dropLast(4)) : nil }
            if !s.isEmpty { out[d] = s.sorted() }
        }
        return out
    }
    func add(_ m: Int, _ files: [(Int, URL)]) {
        for (s, url) in files where !queue.contains(where: { $0.m == m && $0.s == s }) && !running.values.contains(where: { $0.job.m == m && $0.job.s == s }) {
            queue.append(Job(m: m, s: s, url: url))
        }
        pump()
    }
    func pump() {
        while running.count < 3, !queue.isEmpty {
            let j = queue.removeFirst(), t = session.downloadTask(with: j.url)
            running[t.taskIdentifier] = (j, t)
            t.resume()
        }
    }
    func cancel(_ m: Int, _ s: Int?) {
        let hit = { (j: Job) in j.m == m && (s == nil || j.s == s) }
        queue.removeAll(where: hit)
        for (id, r) in running where hit(r.job) { running[id] = nil; r.task.cancel() }
        pump()
    }
    func send(_ o: [String: Any]) {
        guard let d = try? JSONSerialization.data(withJSONObject: o), let js = String(data: d, encoding: .utf8) else { return }
        web?.evaluateJavaScript("window.onDl && onDl(\(js))")
    }
    func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didWriteData _: Int64, totalBytesWritten w: Int64, totalBytesExpectedToWrite e: Int64) {
        guard let r = running[t.taskIdentifier], e > 0 else { return }
        let p = Int(w * 100 / e)
        if p != lastPct[t.taskIdentifier] { lastPct[t.taskIdentifier] = p; send(["m": r.job.m, "s": r.job.s, "p": p]) }
    }
    func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didFinishDownloadingTo loc: URL) {
        guard let r = running[t.taskIdentifier], (t.response as? HTTPURLResponse)?.statusCode == 200 else { return }
        let dest = audioFile(r.job.m, r.job.s)
        try? fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? fm.removeItem(at: dest)
        if (try? fm.moveItem(at: loc, to: dest)) != nil { saved.insert(t.taskIdentifier) }
    }
    func urlSession(_ s: URLSession, task t: URLSessionTask, didCompleteWithError err: Error?) {
        let id = t.taskIdentifier
        lastPct[id] = nil
        let ok = saved.remove(id) != nil && err == nil
        guard let r = running.removeValue(forKey: id) else { return } // cancelled: the page already knows
        send(ok ? ["m": r.job.m, "s": r.job.s, "done": true] : ["m": r.job.m, "s": r.job.s, "error": true])
        pump()
    }
}

// ----- Page <-> Mac bridge: window.webkit.messageHandlers.quran.postMessage({cmd, …}) -----
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    let dl: Downloader
    init(_ dl: Downloader) { self.dl = dl }
    func userContentController(_ c: WKUserContentController, didReceive msg: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let d = msg.body as? [String: Any], let cmd = d["cmd"] as? String else { return replyHandler(nil, "bad message") }
        if cmd == "list" { return replyHandler(dl.list(), nil) }
        if cmd == "youtube" {
            guard let id = d["id"] as? String, id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil else {
                return replyHandler(nil, "bad video id")
            }
            openYouTube(id)
            return replyHandler(true, nil)
        }
        let one = (d["s"] as? NSNumber)?.intValue
        let many = (d["s"] as? [NSNumber])?.map { $0.intValue } ?? one.map { [$0] } ?? []
        guard let m = (d["m"] as? NSNumber)?.intValue, m > 0, many.allSatisfy({ (1...999).contains($0) }) else {
            return replyHandler(nil, "bad arguments")
        }
        switch cmd {
        case "download":
            let files = ((d["files"] as? [[Any]]) ?? []).compactMap { f -> (Int, URL)? in
                guard f.count == 2, let s = (f[0] as? NSNumber)?.intValue, (1...999).contains(s),
                      let str = f[1] as? String, let u = URL(string: str), allowed(u) else { return nil }
                return (s, u)
            }
            guard !files.isEmpty else { return replyHandler(nil, "bad files") }
            dl.add(m, files)
        case "cancel": dl.cancel(m, one)
        case "remove":
            for s in many { try? fm.removeItem(at: audioFile(m, s)) }
            let dir = audioDir.appendingPathComponent("\(m)")
            if (try? fm.contentsOfDirectory(atPath: dir.path))?.isEmpty == true { try? fm.removeItem(at: dir) }
        default: return replyHandler(nil, "unknown command")
        }
        replyHandler(true, nil)
    }
}

// Page errors and console.error, printed to the terminal (useful when run from build.sh / Terminal)
final class Log: NSObject, WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive msg: WKScriptMessage) {
        FileHandle.standardError.write("page: \(msg.body)\n".data(using: .utf8)!)
    }
}

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var yt: NSWindow?
    let dl = Downloader()

    // YouTube clips open in a window showing YouTube's own page (its player and terms apply)
    func showYouTube(_ id: String) {
        let url = URL(string: "https://www.youtube.com/watch?v=\(id)")!
        if let w = yt, let v = w.contentView as? WKWebView { v.load(URLRequest(url: url)); w.makeKeyAndOrderFront(nil); return }
        let v = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 720),
                         styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        w.title = "يوتيوب"
        w.isReleasedWhenClosed = false
        w.delegate = self
        w.contentView = v
        w.center()
        w.makeKeyAndOrderFront(nil)
        v.load(URLRequest(url: url))
        yt = w
    }

    func applicationDidFinishLaunching(_ n: Notification) {
        // Fresh copy of the bundled page each launch (an app update brings a new page); downloads are kept.
        try? fm.createDirectory(at: audioDir, withIntermediateDirectories: true)
        try? fm.removeItem(at: webDir)
        try! fm.copyItem(at: Bundle.main.resourceURL!.appendingPathComponent("web"), to: webDir)

        let cfg = WKWebViewConfiguration()
        cfg.mediaTypesRequiringUserActionForPlayback = []
        let ucc = cfg.userContentController
        ucc.addScriptMessageHandler(Bridge(dl), contentWorld: .page, name: "quran")
        ucc.add(Log(), name: "log")
        ucc.addUserScript(WKUserScript(source: """
            window.addEventListener('error', function (e) { webkit.messageHandlers.log.postMessage(e.message + ' @' + e.lineno); });
            var ce = console.error; console.error = function () { webkit.messageHandlers.log.postMessage([].join.call(arguments, ' ')); ce.apply(console, arguments); };
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = self
        dl.web = web
        openYouTube = { [weak self] id in self?.showYouTube(id) }

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 720),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "القرآن الكريم"
        window.contentAspectRatio = NSSize(width: 16, height: 9)
        window.contentMinSize = NSSize(width: 896, height: 504)
        window.backgroundColor = NSColor(red: 0.95, green: 0.96, blue: 0.94, alpha: 1)
        window.contentView = web
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("main")
        fit()
        web.loadFileURL(webDir.appendingPathComponent("index.html"), allowingReadAccessTo: support)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
    // The page is drawn for a 1920×1080 TV: zoom it to the window
    func fit() { web.pageZoom = min(web.bounds.width / 1920, web.bounds.height / 1080) }
    func windowDidResize(_ n: Notification) { if (n.object as? NSWindow) === window { fit() } }
    // Closing the YouTube window must stop its sound (the window is only hidden, to be reused)
    func windowWillClose(_ n: Notification) {
        if let w = n.object as? NSWindow, w === yt, let v = w.contentView as? WKWebView { v.load(URLRequest(url: URL(string: "about:blank")!)) }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }

    // Dev check: QURAN_SHOT=/path/shot QURAN_EVAL='js1\n---\njs2' runs each step, saves shot-1.png, shot-2.png…, then quits
    func webView(_ w: WKWebView, didFinish _: WKNavigation!) {
        guard let shot = env["QURAN_SHOT"] else { return }
        var steps = (env["QURAN_EVAL"] ?? "").components(separatedBy: "\n---\n")
        var i = 0
        func next() {
            guard !steps.isEmpty else { return NSApp.terminate(nil) }
            let js = steps.removeFirst()
            i += 1
            let n = i
            web.evaluateJavaScript(js) { r, e in
                if let e = e { print("step \(n) error: \(e)") } else if let r = r { print("step \(n): \(r)") }
                DispatchQueue.main.asyncAfter(deadline: .now() + (Double(env["QURAN_WAIT"] ?? "") ?? 1.2)) {
                    self.web.takeSnapshot(with: nil) { img, _ in
                        if let t = img?.tiffRepresentation, let png = NSBitmapImageRep(data: t)?.representation(using: .png, properties: [:]) {
                            try? png.write(to: URL(fileURLWithPath: "\(shot)-\(n).png"))
                        }
                        next()
                    }
                }
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: next)
    }
}

// ----- Menu: Quit, Close, Minimize, Full Screen -----
let app = NSApplication.shared
let main = NSMenu(), appItem = NSMenuItem(), winItem = NSMenuItem()
main.addItem(appItem); main.addItem(winItem)
let appMenu = NSMenu()
appMenu.addItem(withTitle: "Hide", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
appMenu.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
appItem.submenu = appMenu
let winMenu = NSMenu(title: "Window")
winMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
winMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
let fs = winMenu.addItem(withTitle: "Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
fs.keyEquivalentModifierMask = [.command, .control]
winItem.submenu = winMenu
app.mainMenu = main
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
