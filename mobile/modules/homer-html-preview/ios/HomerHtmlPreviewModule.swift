import ExpoModulesCore
import WebKit

public final class HomerHtmlPreviewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("HomerHtmlPreview")
    View(HtmlPreviewView.self) {
      Events("onResource", "onError")
      AsyncFunction("complete") { (view: HtmlPreviewView, id: Int, mime: String?, data: String?) in
        view.complete(id, mime: mime, encoded: data)
      }
    }
  }
}

final class HtmlPreviewView: ExpoView, WKNavigationDelegate, WKUIDelegate {
  private let onResource = EventDispatcher()
  private let onError = EventDispatcher()
  private let scheme = "homer-preview"
  private let host = "document"
  private let prefix = "/content/"
  private static let policy = "default-src homer-preview: http: https: data: blob:; script-src 'unsafe-inline' 'unsafe-eval' homer-preview: http: https: data: blob:; style-src 'unsafe-inline' homer-preview: http: https:; connect-src http: https: ws: wss:; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'; sandbox allow-scripts allow-same-origin"
  private struct Read {
    let id: Int
    let task: WKURLSchemeTask
    let resource: String?
  }
  private var browser: WKWebView?
  private var nextRequest = 0
  private var queued: [Read] = []
  private var reading: [Int: Read] = [:]
  private var document: URL { URL(string: "\(scheme)://\(host)\(prefix)index.html")! }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil else {
      browser?.stopLoading()
      browser?.removeFromSuperview()
      browser = nil
      reading.removeAll()
      queued.removeAll()
      return
    }
    guard browser == nil, #available(iOS 27.0, *) else { return }
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.setURLSchemeHandler(PreviewSchemeHandler(self), forURLScheme: scheme)
    let view = WKWebView(frame: bounds, configuration: config)
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.navigationDelegate = self
    view.uiDelegate = self
    browser = view
    addSubview(view)
    view.load(URLRequest(url: document))
  }

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    guard webView == browser,
          let url = task.request.url, url.scheme == scheme, url.host == host,
          url.port == nil, task.request.httpMethod == "GET",
          let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath,
          path.hasPrefix(prefix), path.count > prefix.count, path.count <= 16000 + prefix.count else {
      task.didFailWithError(URLError(.resourceUnavailable))
      return
    }
    nextRequest += 1
    queued.append(Read(id: nextRequest, task: task, resource: url == document ? nil : String(path.dropFirst(prefix.count))))
    startReads()
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
    queued.removeAll { $0.task === task }
    if let id = reading.first(where: { $0.value.task === task })?.key {
      reading.removeValue(forKey: id)
      startReads()
    }
  }

  private func startReads() {
    while reading.count < 2, !queued.isEmpty {
      let read = queued.removeFirst()
      reading[read.id] = read
      var event: [String: Any] = ["id": read.id]
      if let resource = read.resource { event["resource"] = resource }
      onResource(event)
      let id = read.id
      DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak self] in
        self?.complete(id, mime: nil, encoded: nil)
      }
    }
  }

  func complete(_ id: Int, mime: String?, encoded: String?) {
    guard let read = reading.removeValue(forKey: id) else { return }
    defer { startReads() }
    guard let mime, let encoded, let bytes = Data(base64Encoded: encoded),
          let url = read.task.request.url,
          let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: [
            "Content-Type": mime,
            "Content-Security-Policy": Self.policy,
            "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff"
          ]) else {
      read.task.didFailWithError(URLError(.resourceUnavailable))
      if read.resource == nil { onError([:]) }
      return
    }
    read.task.didReceive(response)
    read.task.didReceive(bytes)
    read.task.didFinish()
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    decisionHandler(navigationAction.targetFrame?.isMainFrame == true &&
                    navigationAction.request.url == document &&
                    navigationAction.request.httpMethod == "GET" ? .allow : .cancel)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    if webView == browser { onError([:]) }
  }

  @available(iOS 18.4, *)
  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    completionHandler(nil)
  }

  func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
               initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
               decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(.deny)
  }

  func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
               initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(.deny)
  }

  @available(iOS 27.0, *)
  func webView(_ webView: WKWebView, requestGeolocationPermissionFor origin: WKSecurityOrigin,
               initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(.deny)
  }
}

private final class PreviewSchemeHandler: NSObject, WKURLSchemeHandler {
  weak var owner: HtmlPreviewView?

  init(_ owner: HtmlPreviewView) { self.owner = owner }

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    guard let owner else { task.didFailWithError(URLError(.cancelled)); return }
    owner.webView(webView, start: task)
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
    owner?.webView(webView, stop: task)
  }
}
