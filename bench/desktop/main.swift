// A Mac window around the workbench pages. Everything in it is the same web page that a browser shows.
import AppKit
import WebKit

final class App: NSObject, NSApplicationDelegate, WKUIDelegate {
    let start: URL
    var windows: [NSWindow] = []
    init(_ start: URL) { self.start = start }

    func applicationDidFinishLaunching(_ note: Notification) {
        NSApp.mainMenu = menu()
        open(WKWebViewConfiguration(), start)
        NSApp.activate()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }

    @discardableResult
    func open(_ configuration: WKWebViewConfiguration, _ url: URL?) -> WKWebView {
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.uiDelegate = self
        view.isInspectable = true
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Workbench"
        window.appearance = NSAppearance(named: .darkAqua)
        window.isReleasedWhenClosed = false
        window.contentView = view
        window.center()
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(view)
        windows.append(window)
        if let url { view.load(URLRequest(url: url)) }
        return view
    }

    func webView(_ view: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        open(configuration, nil)
    }

    func webView(_ view: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.begin { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    func menu() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [(String, Selector, String)]) {
            let holder = NSMenuItem()
            let menu = NSMenu(title: title)
            for (name, action, key) in items { menu.addItem(withTitle: name, action: action, keyEquivalent: key) }
            holder.submenu = menu
            bar.addItem(holder)
        }
        add("Workbench", [("Hide", #selector(NSApplication.hide(_:)), "h"), ("Quit", #selector(NSApplication.terminate(_:)), "q")])
        add("Edit", [("Undo", Selector(("undo:")), "z"), ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"),
                     ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
        add("View", [("Reload", #selector(WKWebView.reload(_:)), "r"), ("Back", #selector(WKWebView.goBack(_:)), "[")])
        add("Window", [("Close", #selector(NSWindow.performClose(_:)), "w"), ("Minimise", #selector(NSWindow.performMiniaturize(_:)), "m")])
        return bar
    }
}

guard CommandLine.arguments.count > 1, let url = URL(string: CommandLine.arguments[1]) else { exit(2) }
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = App(url)
app.delegate = delegate
app.run()
