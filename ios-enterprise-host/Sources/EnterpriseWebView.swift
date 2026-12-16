import SwiftUI
import WebKit

/// Hosts the unmodified T3 Code G2 (or Even ContextOS) web app inside a `WKWebView` and injects
/// `window.__evenEnterpriseHost`, which `src/enterpriseBridge.ts` picks up automatically.
struct EnterpriseWebView: UIViewRepresentable {
    let url: URL
    @ObservedObject var host: EnterpriseG2Host

    func makeCoordinator() -> Coordinator { Coordinator(host: host) }

    func makeUIView(context: Context) -> WKWebView {
        let contentController = WKUserContentController()
        contentController.add(context.coordinator, name: "evenEnterprise")
        contentController.addUserScript(WKUserScript(
            source: Self.bootstrapScript,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))

        let config = WKWebViewConfiguration()
        config.userContentController = contentController
        config.allowsInlineMediaPlayback = true

        let webView = WKWebView(frame: .zero, configuration: config)
        context.coordinator.webView = webView
        host.onWebEvent = { [weak coordinator = context.coordinator] event in
            coordinator?.dispatchToWeb(event)
        }
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        if webView.url != url {
            webView.load(URLRequest(url: url))
        }
    }

    final class Coordinator: NSObject, WKScriptMessageHandler {
        private let host: EnterpriseG2Host
        weak var webView: WKWebView?

        init(host: EnterpriseG2Host) { self.host = host }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "evenEnterprise",
                  let body = message.body as? [String: Any],
                  let callId = body["id"] as? Int,
                  let command = body["command"] as? String else { return }
            let params = body["parameters"] as? [String: Any] ?? [:]

            Task { @MainActor in
                host.executeFromWeb(command: command, parameters: params) { [weak self] result in
                    Task { @MainActor in
                        switch result {
                        case .success(let payload):
                            self?.resolveCall(id: callId, ok: true, value: payload)
                        case .failure(let error):
                            self?.resolveCall(id: callId, ok: false, value: ["error": error.localizedDescription])
                        }
                    }
                }
            }
        }

        @MainActor
        func resolveCall(id: Int, ok: Bool, value: [String: Any]) {
            guard let data = try? JSONSerialization.data(withJSONObject: value),
                  let json = String(data: data, encoding: .utf8) else { return }
            let js = "window.__evenEnterpriseResolve && window.__evenEnterpriseResolve(\(id), \(ok ? "true" : "false"), \(json));"
            webView?.evaluateJavaScript(js, completionHandler: nil)
        }

        @MainActor
        func dispatchToWeb(_ event: [String: Any]) {
            guard let data = try? JSONSerialization.data(withJSONObject: event),
                  let json = String(data: data, encoding: .utf8) else { return }
            let js = "window.__evenEnterpriseEmit && window.__evenEnterpriseEmit(\(json));"
            webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    /// Injected at document start before `src/main.ts` calls `resolveBridge(sdk)`.
    private static let bootstrapScript = """
    (() => {
      let nextId = 1;
      const pending = new Map();
      const listeners = new Set();

      window.__evenEnterpriseResolve = (id, ok, payload) => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        if (ok) entry.resolve(payload);
        else entry.reject(new Error((payload && payload.error) || 'Enterprise command failed'));
      };

      window.__evenEnterpriseEmit = (event) => {
        for (const fn of listeners) {
          try { fn(event); } catch {}
        }
      };

      window.__evenEnterpriseHost = {
        call(command, parameters) {
          return new Promise((resolve, reject) => {
            const id = nextId++;
            pending.set(id, { resolve, reject });
            window.webkit.messageHandlers.evenEnterprise.postMessage({ id, command, parameters: parameters || {} });
          });
        },
        onEvent(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        }
      };
    })();
    """
}
