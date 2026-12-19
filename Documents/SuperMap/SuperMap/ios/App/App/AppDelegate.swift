import UIKit
import Capacitor

class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        GoodSpotlight.start()
        GoodBackgroundRefresh.start()
        let arguments = ProcessInfo.processInfo.arguments
        if let index = arguments.firstIndex(of: "-openScreen"), index + 1 < arguments.count {
            let name = arguments[index + 1]
            let router = GoodIntentRouter.shared
            router.open(router.screen(named: name))
        }
        return true
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        if let shortcut = options.shortcutItem {
            GoodIntentRouter.shared.handle(shortcut: shortcut)
        }
        return configuration
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        ApplicationDelegateProxy.shared.application(application, supportedInterfaceOrientationsFor: window)
    }
}
