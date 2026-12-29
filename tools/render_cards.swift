// Used by share_cards.py: render IN.html OUT.jpg [IN.html OUT.jpg ...] at 1200x630.
import AppKit
import WebKit

final class Renderer: NSObject, WKNavigationDelegate {
    let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 1200, height: 630))
    lazy var window = NSWindow(contentRect: view.frame, styleMask: [.borderless], backing: .buffered, defer: false)
    var jobs: [(String, String)]
    init(_ jobs: [(String, String)]) { self.jobs = jobs; super.init(); view.navigationDelegate = self; window.contentView = view }
    func next() {
        guard let job = jobs.first else { exit(0) }
        view.loadFileURL(URL(fileURLWithPath: job.0), allowingReadAccessTo: URL(fileURLWithPath: "/"))
    }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        w.callAsyncJavaScript("await document.fonts.load('700 40px M'); await document.fonts.ready; return document.fonts.check('700 40px M') && document.querySelector('.txt').scrollHeight <= document.querySelector('.txt').clientHeight", arguments: [:], in: nil, in: .page) { r in
            guard case .success(let v) = r, v as? Bool == true else { print("font or fit problem:", self.jobs[0].1); exit(1) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.shoot() }
        }
    }
    func shoot() {
        view.takeSnapshot(with: nil) { image, _ in
            guard let image = image else { print("snapshot failed"); exit(1) }
            let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1200, pixelsHigh: 630, bitsPerSample: 8, samplesPerPixel: 4,
                                       hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
            NSGraphicsContext.current!.imageInterpolation = .high
            image.draw(in: NSRect(x: 0, y: 0, width: 1200, height: 630))
            NSGraphicsContext.restoreGraphicsState()
            try! rep.representation(using: .jpeg, properties: [.compressionFactor: 0.86])!.write(to: URL(fileURLWithPath: self.jobs[0].1))
            self.jobs.removeFirst()
            self.next()
        }
    }
}
let a = Array(CommandLine.arguments.dropFirst())
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let renderer = Renderer(stride(from: 0, to: a.count - 1, by: 2).map { (a[$0], a[$0 + 1]) })
renderer.next()
app.run()
