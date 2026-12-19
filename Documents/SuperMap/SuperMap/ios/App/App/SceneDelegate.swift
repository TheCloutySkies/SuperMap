import UIKit

// Deliberately empty of scene(_:openURLContexts:) and friends. SwiftUI owns the
// window, and a scene delegate that implements them would take URL delivery
// away from App.swift's .onOpenURL. This exists for the Home Screen quick
// actions, which SwiftUI does not hand to the web shell on its own.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    func windowScene(
        _ windowScene: UIWindowScene,
        performActionFor shortcutItem: UIApplicationShortcutItem,
        completionHandler: @escaping (Bool) -> Void
    ) {
        GoodIntentRouter.shared.handle(shortcut: shortcutItem)
        completionHandler(true)
    }
}
