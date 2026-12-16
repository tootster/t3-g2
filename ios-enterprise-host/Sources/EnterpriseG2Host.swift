import Foundation
import CoreGraphics
import ImageIO
import EvenDevicesSDK

/// Thin, write-once native bridge between Even Realities' `EvenDevicesSDK` (0.1.0-beta.17) and any
/// Even Hub web app (T3 Code G2, Even ContextOS, etc.) hosted in a `WKWebView`.
///
/// All UI, T3 RPC, formatting, and ContextOS logic stay in the web repos — this host only owns
/// CoreBluetooth pairing, enterprise license admission, PNG -> G2 4-bit gray conversion, and
/// forwarding `executeEvenHubCommand` / `onEvenHubEvent` messages.
@MainActor
final class EnterpriseG2Host: ObservableObject {
    @Published var statusText: String = "Import enterprise-licenses.json to start"
    @Published var isReady: Bool = false
    @Published var readySerial: String?
    @Published var discoveredSerials: [String] = []

    var onWebEvent: (([String: Any]) -> Void)?

    private var sdk: EvenDevicesG2SDK?
    private var discovered: [String: [G2Side: UUID]] = [:]
    private var readySession: UInt64?
    private let namespace: String

    init(namespace: String = "t3-g2-enterprise") {
        self.namespace = namespace
    }

    func loadLicense(jsonData: Data) throws {
        let bundle = try EnterpriseLicenseBundle(jsonData: jsonData)
        sdk?.stopScan()
        sdk?.disconnect()
        discovered.removeAll()
        discoveredSerials = []
        isReady = false
        readySerial = nil
        readySession = nil

        let instance = EvenDevicesG2SDK(
            namespace: namespace,
            licenseBundle: bundle,
            autoReconnect: true,
            onEvent: { [weak self] event in
                Task { @MainActor in self?.handleDeviceEvent(event) }
            },
            onEvenHubEvent: { [weak self] event in
                Task { @MainActor in self?.handleHubEvent(event) }
            },
            onOtaEvent: { _ in }
        )
        self.sdk = instance
        self.statusText = "License loaded · tap Scan"
    }

    func scan() {
        guard let sdk else { statusText = "Import license JSON first"; return }
        discovered.removeAll()
        discoveredSerials = []
        statusText = "Scanning for enterprise G2 glasses…"
        sdk.scan()
    }

    func connect(serialNumber: String) {
        guard let sdk else { return }
        guard let sides = discovered[serialNumber], sides[.left] != nil, sides[.right] != nil else {
            statusText = "Waiting for both left & right temples of \(serialNumber)…"
            return
        }
        sdk.stopScan()
        statusText = "Authorizing \(serialNumber)…"
        sdk.connectG2(serialNumber: serialNumber)
    }

    func disconnect() {
        sdk?.stopScan()
        sdk?.disconnect()
        isReady = false
        readySerial = nil
        readySession = nil
        statusText = "Disconnected"
    }

    func executeFromWeb(command: String, parameters: [String: Any], completion: @escaping (Result<[String: Any], Error>) -> Void) {
        guard let sdk, isReady else {
            completion(.failure(NSError(domain: "EnterpriseG2Host", code: 1, userInfo: [NSLocalizedDescriptionKey: "G2 glasses not ready"])))
            return
        }

        if command == "updateImagePng" {
            guard let containerId = parameters["containerId"] as? Int,
                  let containerName = parameters["containerName"] as? String,
                  let pngBase64 = parameters["pngBase64"] as? String,
                  let pngData = Data(base64Encoded: pngBase64),
                  let gray4 = Self.encodeGray4(pngData: pngData) else {
                completion(.failure(NSError(domain: "EnterpriseG2Host", code: 2, userInfo: [NSLocalizedDescriptionKey: "Invalid PNG image payload"])))
                return
            }
            sdk.executeEvenHubCommand(
                commandName: "updateImage",
                parameters: [
                    "containerId": containerId,
                    "containerName": containerName,
                    "data": gray4,
                    "compressMode": 0,
                ]
            ) { result in
                switch result {
                case .success(let payload): completion(.success(payload))
                case .failure(let error): completion(.failure(error))
                }
            }
            return
        }

        sdk.executeEvenHubCommand(commandName: command, parameters: parameters) { result in
            switch result {
            case .success(let payload): completion(.success(payload))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    private func handleDeviceEvent(_ event: G2Event) {
        if event.phase == .discovered, let side = event.side, let endpointID = event.endpointID {
            discovered[event.serialNumber, default: [:]][side] = endpointID
            let readyPairs = discovered.filter { $0.value[.left] != nil && $0.value[.right] != nil }.keys.sorted()
            discoveredSerials = readyPairs
            if readyPairs.count == 1 && !isReady {
                statusText = "Found \(readyPairs[0]) (both temples)"
            }
        }
        if event.phase == .ready && event.side == nil {
            isReady = true
            readySerial = event.serialNumber
            readySession = event.sessionGeneration
            statusText = "Connected · \(event.serialNumber)"
        } else if event.phase == .disconnected || event.phase == .failed {
            if event.serialNumber == readySerial && event.sessionGeneration == readySession {
                isReady = false
                readySerial = nil
                readySession = nil
            }
            if let failure = event.failure {
                statusText = "\(event.phase.rawValue): \(failure.rawValue)"
            } else {
                statusText = event.phase.rawValue
            }
        }
    }

    private func handleHubEvent(_ event: G2EvenHubEvent) {
        var jsonDetails: [String: Any] = [:]
        for (k, v) in event.details {
            if k == "audioPcm", let data = v as? Data {
                jsonDetails["audioPcmBase64"] = data.base64EncodedString()
            } else if JSONSerialization.isValidJSONObject([k: v]) {
                jsonDetails[k] = v
            }
        }
        var payload: [String: Any] = ["phase": event.phase.rawValue, "details": jsonDetails]
        if let name = event.event { payload["event"] = name }
        onWebEvent?(payload)
    }

    /// Decodes a PNG into G2's row-major 4-bit packed grayscale bytes (high nibble = left pixel).
    static func encodeGray4(pngData: Data) -> Data? {
        guard let source = CGImageSourceCreateWithData(pngData as CFData, nil),
              let cgImage = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
        let width = cgImage.width
        let height = cgImage.height
        guard width > 0, height > 0 else { return nil }

        var rgba = [UInt8](repeating: 0, count: width * height * 4)
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(
            data: &rgba,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }
        ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))

        let strideBytes = (width + 1) / 2
        var out = Data(count: strideBytes * height)
        out.withUnsafeMutableBytes { rawBuf in
            guard let dst = rawBuf.bindMemory(to: UInt8.self).baseAddress else { return }
            for y in 0..<height {
                for x in stride(from: 0, to: width, by: 2) {
                    let i0 = (y * width + x) * 4
                    let l0 = UInt8((Int(rgba[i0]) * 77 + Int(rgba[i0 + 1]) * 150 + Int(rgba[i0 + 2]) * 29) >> 8) >> 4
                    let l1: UInt8
                    if x + 1 < width {
                        let i1 = i0 + 4
                        l1 = UInt8((Int(rgba[i1]) * 77 + Int(rgba[i1 + 1]) * 150 + Int(rgba[i1 + 2]) * 29) >> 8) >> 4
                    } else {
                        l1 = 0
                    }
                    dst[y * strideBytes + (x / 2)] = (l0 << 4) | (l1 & 0x0F)
                }
            }
        }
        return out
    }
}
