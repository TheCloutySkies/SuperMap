import SwiftUI
import Capacitor
import CoreSpotlight

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            RootView()
        }
    }
}

/// The SwiftUI root. A new visitor sets up the app before the web view opens
/// (or with `-showCustomize` / `-customizeStep N` for a preview). The XP intro
/// and the web landing page retire on the phone.
struct RootView: View {
    @ObservedObject private var prefs = GoodLayoutPrefs.shared
    @State private var showCustomize = false
    @State private var checkedLaunch = false

    var body: some View {
        Group {
            if showCustomize {
                GoodThemeHost {
                    GoodCustomizeFlowView {
                        withAnimation(.easeInOut(duration: 0.35)) { showCustomize = false }
                    }
                }
                .transition(.opacity)
            } else {
                CapacitorView()
                    .ignoresSafeArea()
                    .onOpenURL { url in
                        SceneDelegateProxy.shared.handle(openURL: url)
                    }
                    .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                        SceneDelegateProxy.shared.handle(userActivity: activity)
                    }
                    .onContinueUserActivity(CSSearchableItemActionType) { activity in
                        GoodIntentRouter.shared.handle(activity: activity)
                    }
            }
        }
        .animation(.easeInOut(duration: 0.35), value: showCustomize)
        .onAppear {
            guard !checkedLaunch else { return }
            checkedLaunch = true
            let arguments = ProcessInfo.processInfo.arguments
            let preview = arguments.contains("-showCustomize") || arguments.contains("-customizeStep")
            if preview || !prefs.customizeSeen {
                showCustomize = true
            }
            // The phone's own look (dark by default) carries into every
            // presented screen, the web view included.
            GoodThemeApplier.apply(theme: prefs.theme)
        }
        .onChange(of: prefs.customizeSeen) { seen in
            // Replay customization from Settings brings the flow back.
            if !seen { showCustomize = true }
        }
    }
}
