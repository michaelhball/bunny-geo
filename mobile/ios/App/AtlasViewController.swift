import UIKit
import UniformTypeIdentifiers
import WebKit

private let appOrigin = URL(string: "bunnygeo://app/")!

final class BundleAssets: NSObject, WKURLSchemeHandler {
    // On a device, standardizing a file can also normalize /private/var to /var.
    let root = Bundle.main.bundleURL.appendingPathComponent("Atlas", isDirectory: true).standardizedFileURL

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == appOrigin.host else {
            task.didFailWithError(URLError(.unsupportedURL))
            return
        }
        let pages = ["/", "/browse", "/games", "/games/continents", "/settings", "/stats"]
        let path = pages.contains(url.path) ? "index.html" : String(url.path.dropFirst())
        let file = root.appendingPathComponent(path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let mime = file.pathExtension == "js" ? "text/javascript" : UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        // Fetch checks response.ok even for app-local requests. A plain
        // URLResponse has status zero on older versions of WebKit.
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                       headerFields: ["Content-Type": mime, "Content-Length": String(data.count)])!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

private final class StudyService: NSObject, WKScriptMessageHandlerWithReply {
    private let queue = DispatchQueue(label: "com.agiantbunny.geo.study", qos: .userInitiated)
    private var engine: StudyEngine?

    func request(_ route: String, method: String, body: [String: Any], completion: @escaping (Result<String, Error>) -> Void) {
        queue.async {
            let result = Result {
                if self.engine == nil {
                    var support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
                    #if DEBUG
                    if let id = ProcessInfo.processInfo.environment["BUNNYGEO_TEST_PROFILE"].flatMap(UUID.init(uuidString:)) {
                        support = FileManager.default.temporaryDirectory.appendingPathComponent(id.uuidString)
                    }
                    #endif
                    self.engine = try StudyEngine(directory: support, resources: Bundle.main.bundleURL.appendingPathComponent("Study"))
                }
                return try self.engine!.request(route, method: method, body: body)
            }
            DispatchQueue.main.async { completion(result) }
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == appOrigin.scheme, origin.host == appOrigin.host,
              let input = message.body as? [String: Any], let route = input["route"] as? String,
              let method = input["method"] as? String, let body = input["body"] as? [String: Any] else {
            replyHandler(nil, "Invalid local study request.")
            return
        }
        request(route, method: method, body: body) { result in
            switch result {
            case .success(let json): replyHandler(["json": json, "status": 200], nil)
            case .failure(let error as StudyRequestError):
                replyHandler(["error": error.message, "status": error.status], nil)
            case .failure(let error): replyHandler(nil, error.localizedDescription)
            }
        }
    }
}

final class AtlasViewController: UIViewController, WKNavigationDelegate {
    private let service = StudyService()
    private var atlas: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BundleAssets(), forURLScheme: "bunnygeo")
        config.userContentController.addScriptMessageHandler(service, contentWorld: .page, name: "study")
        guard let url = Bundle.main.url(forResource: "bridge", withExtension: "js"), let bridge = try? String(contentsOf: url, encoding: .utf8) else {
            preconditionFailure("Missing bundled study bridge")
        }
        config.userContentController.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        atlas = WKWebView(frame: .zero, configuration: config)
        atlas.navigationDelegate = self
        atlas.allowsBackForwardNavigationGestures = true
        atlas.scrollView.contentInsetAdjustmentBehavior = .never
        atlas.translatesAutoresizingMaskIntoConstraints = false
        view.backgroundColor = UIColor(red: 244/255, green: 239/255, blue: 229/255, alpha: 1)
        view.addSubview(atlas)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([atlas.topAnchor.constraint(equalTo: safe.topAnchor), atlas.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
                                     atlas.leadingAnchor.constraint(equalTo: safe.leadingAnchor), atlas.trailingAnchor.constraint(equalTo: safe.trailingAnchor)])
        atlas.load(URLRequest(url: appOrigin))
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if url.scheme == appOrigin.scheme && url.host == appOrigin.host {
            if url.path == "/api/analytics" && action.navigationType == .linkActivated {
                decisionHandler(.cancel)
                exportStatistics(url)
                return
            }
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if url.scheme == "https" && action.navigationType == .linkActivated {
            UIApplication.shared.open(url)
        }
    }

    private func exportStatistics(_ url: URL) {
        let route = url.path + (url.query.map { "?" + $0 } ?? "")
        service.request(route, method: "GET", body: [:]) { result in
            do {
                let json = try result.get()
                let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                let file = dir.appendingPathComponent("bunnygeo-statistics.json")
                try Data(json.utf8).write(to: file, options: .atomic)
                let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
                sheet.popoverPresentationController?.sourceView = self.view
                sheet.popoverPresentationController?.sourceRect = CGRect(origin: self.view.center, size: .zero)
                sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: dir) }
                self.present(sheet, animated: true)
            } catch {
                let alert = UIAlertController(title: "Could not export statistics", message: error.localizedDescription, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default))
                self.present(alert, animated: true)
            }
        }
    }
}
