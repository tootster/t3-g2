# Thin SwiftUI Enterprise Host (`EvenDevicesSDK 0.1.0-beta.17`)

Run the **exact same `t3-g2` (and `even-contextos`) TypeScript web apps** directly over Even Realities' Enterprise BLE SDK — **zero duplicate business logic or UI maintenance**.

## How it works

`src/enterpriseBridge.ts` automatically detects `window.__evenEnterpriseHost` when loaded inside this `WKWebView` shell and routes every Even Hub call (`createPage`, `rebuildPage`, `updateText` up to 1,999 bytes, `updateImage`, `audioControl`, `imuControl`, `shutdownPage`) straight to native CoreBluetooth via `EvenDevicesSDK`. Inside the consumer Even Realities app, the exact same build falls back to `@evenrealities/even_hub_sdk`.

## Setup in Xcode (5 minutes, one-time)

1. Create a new **iOS App (SwiftUI)** project in Xcode (`iOS 15.0+`).
2. Add Swift Package Dependency:
   - URL: `https://github.com/even-realities/enterprise_sdk.git`
   - Version: **Exact `0.1.0-beta.17`**
   - Product: **`EvenDevicesSDK`**
3. Add `NSBluetoothAlwaysUsageDescription` to `Info.plist`.
4. Copy the three files from `Sources/` (`EnterpriseG2Host.swift`, `EnterpriseWebView.swift`, `ContentView.swift`) into your target.
5. Build to your iPhone, tap **License** to pick your portal-exported `enterprise-licenses.json` from Files, tap **Scan → Connect**, and point **URLs** at your self-hosted `t3-g2` / `even-contextos` web URLs (or bundled `dist/`).

## Current Enterprise SDK `0.1.0-beta.17` caveats

- Mutually exclusive with the consumer Even Realities app while connected (BLE binds to one host app at a time).
- G2-only in `0.1.0-beta.17`: R1 smart ring and iOS background state restoration are not yet exposed by Even's Enterprise SDK.
