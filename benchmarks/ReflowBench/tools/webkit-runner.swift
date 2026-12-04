// Loads one URL in an offscreen WKWebView and stays alive until it is killed. engines.py uses it to
// run the benchmark in WebKit, as safaridriver needs remote automation turned on in Safari.
import AppKit
import WebKit

let arguments = CommandLine.arguments
guard arguments.count > 1, let url = URL(string: arguments[1]) else {
    FileHandle.standardError.write("usage: webkit-runner <url>\n".data(using: .utf8)!)
    exit(2)
}

// App Nap would slow the timers of an application without a visible window after a few seconds.
let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical], reason: "benchmark")

let application = NSApplication.shared
application.setActivationPolicy(.accessory)
let frame = NSRect(x: 0, y: 0, width: 2000, height: 1000)
let window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
let configuration = WKWebViewConfiguration()
// WebKit slows the timers of a page nobody sees, and then suspends its process.
configuration.preferences.setValue(false, forKey: "hiddenPageDOMTimerThrottlingEnabled")
configuration.preferences.setValue(false, forKey: "pageVisibilityBasedProcessSuppressionEnabled")
let view = WKWebView(frame: frame, configuration: configuration)
window.contentView = view
// WebKit gives the process of a view that is not on screen a background priority after a few seconds, so
// the window is on screen, but nobody can see it, click it, or lose the focus to it.
window.alphaValue = 0
window.ignoresMouseEvents = true
window.hasShadow = false
view.setValue(false, forKey: "windowOcclusionDetectionEnabled")
window.orderFrontRegardless()
view.load(URLRequest(url: url))
application.run()
