import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        AppBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// Capacitor only auto-registers plugins that live in node_modules. This one is
/// part of the app itself, so the bridge is handed it when it finishes loading.
final class AppBridgeViewController: CAPBridgeViewController {
    override public func capacitorDidLoad() {
        bridge?.registerPluginInstance(BatmanNativePlugin())
        bridge?.registerPluginInstance(GoodPhonePlugin())
    }
}
