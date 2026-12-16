import SwiftUI
import UniformTypeIdentifiers

/// Minimal 2-tab Enterprise Host shell: run your existing T3 Code G2 and Even ContextOS web builds
/// directly over Enterprise BLE (`EvenDevicesSDK 0.1.0-beta.17`) without maintaining a second UI.
struct ContentView: View {
    @StateObject private var host = EnterpriseG2Host()
    @AppStorage("t3Url") private var t3UrlString = "http://localhost:5173"
    @AppStorage("contextOsUrl") private var contextOsUrlString = "http://localhost:5174"
    @State private var activeTab = 0
    @State private var showLicensePicker = false
    @State private var showUrlsSheet = false

    var body: some View {
        VStack(spacing: 0) {
            // Compact G2 Enterprise BLE status bar
            HStack(spacing: 10) {
                Circle()
                    .fill(host.isReady ? Color.green : Color.orange)
                    .frame(width: 9, height: 9)
                Text(host.statusText)
                    .font(.caption)
                    .lineLimit(1)
                Spacer()
                if host.isReady {
                    Button("Disconnect") { host.disconnect() }.font(.caption)
                } else {
                    Button("License") { showLicensePicker = true }.font(.caption)
                    Button("Scan") { host.scan() }.font(.caption)
                }
                Button("URLs") { showUrlsSheet = true }.font(.caption)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Color(.secondarySystemBackground))

            if !host.isReady && !host.discoveredSerials.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(host.discoveredSerials, id: \.self) { sn in
                            Button("Connect \(sn)") { host.connect(serialNumber: sn) }
                                .buttonStyle(.borderedProminent)
                                .controlSize(.small)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                }
            }

            // Tab switcher: 1-tap instant switch between T3 Code G2 and Even ContextOS
            Picker("App", selection: $activeTab) {
                Text("T3 Code").tag(0)
                Text("ContextOS").tag(1)
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)

            if let url = URL(string: activeTab == 0 ? t3UrlString : contextOsUrlString) {
                EnterpriseWebView(url: url, host: host)
                    .id(activeTab)
            } else {
                Text("Set a valid URL in URLs").foregroundStyle(.secondary).frame(maxHeight: .infinity)
            }
        }
        .fileImporter(isPresented: $showLicensePicker, allowedContentTypes: [.json]) { result in
            guard case .success(let url) = result else { return }
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            do {
                try host.loadLicense(jsonData: try Data(contentsOf: url))
            } catch {
                host.statusText = "License error: \(error.localizedDescription)"
            }
        }
        .sheet(isPresented: $showUrlsSheet) {
            NavigationStack {
                Form {
                    Section("Hosted web builds (no whitelist limits)") {
                        TextField("T3 Code G2 URL", text: $t3UrlString).textInputAutocapitalization(.never).autocorrectionDisabled()
                        TextField("Even ContextOS URL", text: $contextOsUrlString).textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                }
                .navigationTitle("App URLs")
                .toolbar { Button("Done") { showUrlsSheet = false } }
            }
        }
    }
}
