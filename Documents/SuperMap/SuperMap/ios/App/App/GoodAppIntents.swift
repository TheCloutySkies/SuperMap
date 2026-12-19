import AppIntents
import CoreSpotlight
import Foundation
import UIKit

/// Where a native shortcut, Spotlight result or quick action wants to go.
enum GoodIntentScreen {
    case threatSummary
    case flock
    case printMap
    case messages
    case settings
    case crime
    case news
    case maps
    case thielbot
    case batman
    case tools
    case forensics
    case bulletin

    var payload: [String: Any] {
        switch self {
        case .threatSummary: return ["path": "/dashboard"]
        case .flock: return ["path": "/maps", "mode": "flock"]
        case .printMap: return ["path": "/maps", "mode": "print"]
        case .messages: return ["path": "/dashboard", "action": "messages"]
        case .settings: return ["path": "/settings"]
        case .crime: return ["path": "/crime"]
        case .news: return ["path": "/news"]
        case .maps: return ["path": "/maps"]
        case .thielbot: return ["path": "/thielbot"]
        case .batman: return ["path": "/batman/investigate"]
        case .tools: return ["path": "/tools"]
        case .forensics: return ["path": "/forensics"]
        case .bulletin: return ["path": "/bulletin"]
        }
    }
}

/// Sends a screen route to the web shell, waiting for the web view at launch.
final class GoodIntentRouter {
    static let shared = GoodIntentRouter()

    private var pending: [String: Any]?
    private var retries = 0

    private init() {}

    func open(_ screen: GoodIntentScreen) {
        route(screen.payload)
    }

    func route(_ payload: [String: Any]) {
        DispatchQueue.main.async {
            self.pending = payload
            self.retries = 0
            self.deliver()
        }
    }

    private func deliver() {
        if let plugin = GoodPhonePlugin.shared, plugin.webView != nil {
            let payload = pending
            pending = nil
            if let payload {
                plugin.queueRoute(payload)
            }
            return
        }
        guard retries < 40 else {
            pending = nil
            return
        }
        retries += 1
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
            self?.deliver()
        }
    }

    func handle(shortcut: UIApplicationShortcutItem) {
        switch shortcut.type {
        case GoodShortcutType.threat: open(.threatSummary)
        case GoodShortcutType.thielbot: open(.thielbot)
        case GoodShortcutType.flock: open(.flock)
        case GoodShortcutType.printMap: open(.printMap)
        case GoodShortcutType.messages: open(.messages)
        default: break
        }
    }

    func handle(activity: NSUserActivity) {
        guard activity.activityType == CSSearchableItemActionType,
              let id = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String else { return }
        if id.hasPrefix("thielbot:") {
            open(.thielbot)
            return
        }
        if id.hasPrefix("screen:") {
            open(screen(named: String(id.dropFirst("screen:".count))))
        }
    }

    func screen(named name: String) -> GoodIntentScreen {
        switch name {
        case "flock": return .flock
        case "print": return .printMap
        case "messages": return .messages
        case "settings": return .settings
        case "crime": return .crime
        case "news": return .news
        case "maps": return .maps
        case "thielbot": return .thielbot
        case "batman": return .batman
        case "tools": return .tools
        case "forensics": return .forensics
        case "bulletin": return .bulletin
        default: return .threatSummary
        }
    }
}

enum GoodShortcutType {
    static let threat = "org.cloutyskies.goodpalantir.shortcut.threat"
    static let thielbot = "org.cloutyskies.goodpalantir.shortcut.thielbot"
    static let flock = "org.cloutyskies.goodpalantir.shortcut.flock"
    static let printMap = "org.cloutyskies.goodpalantir.shortcut.print"
    static let messages = "org.cloutyskies.goodpalantir.shortcut.messages"
}

struct GoodOpenThreatSummaryIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Threat Summary"
    static var description = IntentDescription("Open ThielBot's Threat Summary in Good Palantir.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        GoodIntentRouter.shared.open(.threatSummary)
        return .result()
    }
}

struct GoodOpenFlockIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Flock Cameras"
    static var description = IntentDescription("Open the Flock camera map in Good Palantir.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        GoodIntentRouter.shared.open(.flock)
        return .result()
    }
}

struct GoodOpenPrintIntent: AppIntent {
    static var title: LocalizedStringResource = "Print a Map"
    static var description = IntentDescription("Open the map print sheet in Good Palantir.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        GoodIntentRouter.shared.open(.printMap)
        return .result()
    }
}

struct GoodOpenMessagesIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Messages"
    static var description = IntentDescription("Open Messenger in Good Palantir.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        GoodIntentRouter.shared.open(.messages)
        return .result()
    }
}

struct GoodOpenSettingsIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Settings"
    static var description = IntentDescription("Open Settings in Good Palantir.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        GoodIntentRouter.shared.open(.settings)
        return .result()
    }
}

struct GoodOpenCrimeIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Crime Data"
    static var description = IntentDescription("Open Crime Data in Good Palantir.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        GoodIntentRouter.shared.open(.crime)
        return .result()
    }
}

struct GoodOpenNewsIntent: AppIntent {
    static var title: LocalizedStringResource = "Open News"
    static var description = IntentDescription("Open News in Good Palantir.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        GoodIntentRouter.shared.open(.news)
        return .result()
    }
}

struct GoodOpenMapsIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Maps"
    static var description = IntentDescription("Open Maps in Good Palantir.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        GoodIntentRouter.shared.open(.maps)
        return .result()
    }
}

struct GoodOpenThielBotIntent: AppIntent {
    static var title: LocalizedStringResource = "Open ThielBot"
    static var description = IntentDescription("Open ThielBot in Good Palantir.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        GoodIntentRouter.shared.open(.thielbot)
        return .result()
    }
}
