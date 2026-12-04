import WebKit
import XCTest
@testable import BunnyGeo

@MainActor
final class AtlasResourceTests: XCTestCase, WKNavigationDelegate {
    private var loaded: XCTestExpectation?

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { loaded?.fulfill() }

    func testWebKitCanReadOfflineMapAndRelief() async throws {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BundleAssets(), forURLScheme: "bunnygeo")
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        let page = expectation(description: "Bundled page loaded")
        loaded = page
        view.load(URLRequest(url: try XCTUnwrap(URL(string: "bunnygeo://app/vocabulary.html"))))
        await fulfillment(of: [page], timeout: 10)
        let script = """
            const map = await fetch('/data/world.json');
            const atlas = await map.json();
            const relief = await fetch('/data/relief.i16');
            return map.ok && relief.ok && atlas.features.length > 100 &&
                (await relief.arrayBuffer()).byteLength === 2160 * 1080 * 2;
            """
        let result: Any = try await withCheckedThrowingContinuation { continuation in
            view.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { continuation.resume(with: $0) }
        }
        XCTAssertEqual(result as? Bool, true)
    }
}
