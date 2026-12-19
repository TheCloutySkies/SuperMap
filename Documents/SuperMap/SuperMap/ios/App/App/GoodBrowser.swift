import SwiftUI
import UIKit
import WebKit

/// The in-app browser: a native sheet with a Good Palantir header, a WKWebView
/// and Done, reload, share and open in Safari. Every external link in the app
/// lands here so a visitor never leaves Good Palantir by accident.
final class GoodBrowserModel: ObservableObject {
    @Published var title: String
    @Published var loading = true
    @Published var progress: Double = 0
    @Published var error: String = ""
    @Published var canGoBack = false
    @Published var canGoForward = false
    let url: URL

    init(url: URL, title: String) {
        self.url = url
        self.title = title
    }
}

struct GoodBrowserView: View {
    @ObservedObject var model: GoodBrowserModel
    let onDone: () -> Void

    @State private var reloadToken = 0

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                header
                if model.loading { progressBar }
                ZStack {
                    GoodBrowserWebView(model: model, reloadToken: reloadToken)
                    if !model.error.isEmpty && !model.loading {
                        VStack(spacing: 12) {
                            Image(systemName: "wifi.exclamationmark")
                                .font(.system(size: 28, weight: .semibold))
                                .foregroundStyle(GoodStyle.amber)
                            Text("This page did not load")
                                .font(.system(size: 18, weight: .bold))
                                .foregroundStyle(GoodStyle.ink)
                            Text(model.error)
                                .font(.system(size: 14))
                                .foregroundStyle(GoodStyle.dim)
                                .multilineTextAlignment(.center)
                            HStack(spacing: 10) {
                                GoodPrimaryButton(title: "Retry", symbol: "arrow.clockwise") {
                                    reloadToken += 1
                                }
                                GoodSecondaryButton(title: "Open in Safari", symbol: "safari.fill") {
                                    UIApplication.shared.open(model.url)
                                }
                            }
                            .frame(maxWidth: 320)
                        }
                        .padding(24)
                    }
                }
                .background(GoodStyle.bg)
            }
        }
    }

    private var header: some View {
        HStack(spacing: 8) {
            GoodDoneButton(title: "Done", action: onDone)
            VStack(alignment: .leading, spacing: 1) {
                Text(model.title.isEmpty ? (model.url.host?.replacingOccurrences(of: "www.", with: "") ?? "Browser") : model.title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                    .lineLimit(1)
                Text(model.url.host?.replacingOccurrences(of: "www.", with: "") ?? model.url.absoluteString)
                    .font(.system(size: 11))
                    .foregroundStyle(GoodStyle.dim)
                    .lineLimit(1)
            }
            Spacer(minLength: 6)
            GoodBarButton(symbol: "arrow.clockwise", label: "Reload") { reloadToken += 1 }
            GoodBarButton(symbol: "square.and.arrow.up", label: "Share") {
                let share = UIActivityViewController(activityItems: [model.url], applicationActivities: nil)
                if let top = GoodBrowserPresenter.topViewController() {
                    if let pop = share.popoverPresentationController {
                        pop.sourceView = top.view
                        pop.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 1, height: 1)
                    }
                    top.present(share, animated: true)
                }
            }
            GoodBarButton(symbol: "safari.fill", label: "Open in Safari") {
                UIApplication.shared.open(model.url)
            }
        }
        .padding(.horizontal, 10)
        .padding(.top, 6)
        .padding(.bottom, 8)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private var progressBar: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Rectangle().fill(GoodStyle.line.opacity(0.5))
                Rectangle()
                    .fill(GoodStyle.blue)
                    .frame(width: max(6, geo.size.width * CGFloat(min(max(model.progress, 0.02), 1))))
                    .animation(.easeOut(duration: 0.2), value: model.progress)
            }
        }
        .frame(height: 2)
    }
}

private struct GoodBrowserWebView: UIViewRepresentable {
    @ObservedObject var model: GoodBrowserModel
    let reloadToken: Int

    func makeCoordinator() -> Coordinator {
        Coordinator(model: model)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.allowsBackForwardNavigationGestures = true
        web.isOpaque = false
        web.backgroundColor = UIColor(GoodStyle.bg)
        web.scrollView.backgroundColor = UIColor(GoodStyle.bg)
        context.coordinator.webView = web
        context.coordinator.load(model.url)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.lastReloadToken = reloadToken
        if context.coordinator.seenReloadToken != reloadToken {
            context.coordinator.seenReloadToken = reloadToken
            context.coordinator.load(model.url)
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        let model: GoodBrowserModel
        weak var webView: WKWebView?
        var seenReloadToken = 0
        var lastReloadToken = 0
        private var progressObservation: NSKeyValueObservation?
        private var titleObservation: NSKeyValueObservation?
        private var backObservation: NSKeyValueObservation?
        private var forwardObservation: NSKeyValueObservation?

        init(model: GoodBrowserModel) {
            self.model = model
        }

        func load(_ url: URL) {
            guard let webView else { return }
            model.error = ""
            model.loading = true
            model.progress = 0.05
            var request = URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 30)
            request.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", forHTTPHeaderField: "User-Agent")
            webView.load(request)
            observe(webView)
        }

        private func observe(_ webView: WKWebView) {
            if progressObservation != nil { return }
            progressObservation = webView.observe(\.estimatedProgress, options: [.new]) { [weak self] web, _ in
                DispatchQueue.main.async { self?.model.progress = web.estimatedProgress }
            }
            titleObservation = webView.observe(\.title, options: [.new]) { [weak self] web, _ in
                DispatchQueue.main.async {
                    let next = (web.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                    if !next.isEmpty { self?.model.title = next }
                }
            }
            backObservation = webView.observe(\.canGoBack, options: [.new]) { [weak self] web, _ in
                DispatchQueue.main.async { self?.model.canGoBack = web.canGoBack }
            }
            forwardObservation = webView.observe(\.canGoForward, options: [.new]) { [weak self] web, _ in
                DispatchQueue.main.async { self?.model.canGoForward = web.canGoForward }
            }
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            DispatchQueue.main.async {
                self.model.loading = true
                self.model.error = ""
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            DispatchQueue.main.async {
                self.model.loading = false
                self.model.progress = 1
                self.model.error = ""
            }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            fail(error)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            fail(error)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            fail(NSError(domain: "GoodBrowser", code: -1, userInfo: [NSLocalizedDescriptionKey: "The page stopped responding."]))
        }

        private func fail(_ error: Error) {
            let ns = error as NSError
            if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
            DispatchQueue.main.async {
                self.model.loading = false
                self.model.error = error.localizedDescription
            }
        }
    }
}

/// Presents the browser as a page sheet over whatever is on screen.
final class GoodBrowserPresenter {
    static let shared = GoodBrowserPresenter()
    private var controller: UIViewController?

    @discardableResult
    func present(url: URL, title: String = "") -> Bool {
        if !Thread.isMainThread {
            DispatchQueue.main.async { _ = self.present(url: url, title: title) }
            return true
        }
        guard let top = Self.topViewController() else { return false }
        let model = GoodBrowserModel(url: url, title: title.isEmpty ? (url.host ?? "Browser") : title)
        let root = GoodThemeHost {
            GoodBrowserView(model: model) { [weak self] in
                self?.dismiss()
            }
        }
        let host = UIHostingController(rootView: root)
        host.modalPresentationStyle = .pageSheet
        if let sheet = host.sheetPresentationController {
            sheet.detents = [.large()]
            sheet.prefersGrabberVisible = true
            sheet.preferredCornerRadius = 20
        }
        controller = host
        top.present(host, animated: true)
        return true
    }

    func dismiss() {
        if !Thread.isMainThread {
            DispatchQueue.main.async { self.dismiss() }
            return
        }
        controller?.dismiss(animated: true)
        controller = nil
    }

    static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let window = scenes.flatMap(\.windows).first(where: { $0.isKeyWindow }) ?? scenes.flatMap(\.windows).first
        var top = window?.rootViewController
        while let presented = top?.presentedViewController {
            top = presented
        }
        return top
    }
}
