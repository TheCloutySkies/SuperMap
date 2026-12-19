import BackgroundTasks
import Foundation
import SwiftUI
import UIKit
import UserNotifications

/// Background refresh for the threat summary and the Doomsday Clock, and the
/// local alert when either changes. The system decides when a refresh runs;
/// the app compares against the last snapshot it stored and only alerts on a
/// real change.
enum GoodBackgroundRefresh {
    static let taskIdentifier = "org.cloutyskies.goodpalantir.refresh"
    private static let snapshotKey = "goodpalantir.refresh.last"
    private static let alertKey = "goodpalantir.alerts.on"

    static var alertsEnabled: Bool {
        get { UserDefaults.standard.bool(forKey: alertKey) }
        set { UserDefaults.standard.set(newValue, forKey: alertKey) }
    }

    static func start() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: taskIdentifier, using: nil) { task in
            guard let refresh = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            Task { await run(task: refresh) }
        }
        UNUserNotificationCenter.current().delegate = GoodNotificationDelegate.shared
        schedule()
        if ProcessInfo.processInfo.arguments.contains("-runRefresh") {
            Task { _ = await refreshNow() }
        }
    }

    static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: taskIdentifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    static func run(task: BGAppRefreshTask) async {
        schedule()
        let work = Task { await refreshNow() }
        task.expirationHandler = {
            work.cancel()
        }
        let success = await work.value
        task.setTaskCompleted(success: success)
    }

    private static func apiBase() -> String {
        let stored = UserDefaults.standard.string(forKey: "goodpalantir.apiBase") ?? ""
        return stored.isEmpty ? ThielBotServerClient.fallbackBase : stored
    }

    private static func textOf(_ value: Any?) -> String {
        guard let value else { return "" }
        if let text = value as? String {
            return text.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return String(describing: value)
    }

    private static func intOf(_ value: Any?) -> Int? {
        if let number = value as? NSNumber { return number.intValue }
        if let text = value as? String, let number = Int(text) { return number }
        if let double = value as? Double, double.isFinite { return Int(double) }
        return nil
    }

    static func refreshNow() async -> Bool {
        guard let url = URL(string: "\(apiBase())/api/home") else { return false }
        var request = URLRequest(url: url)
        request.timeoutInterval = 25
        request.setValue("GoodPalantir/1.0", forHTTPHeaderField: "User-Agent")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode ?? 0 < 400 else { return false }
            guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
            let threat = (object["threatSummary"] as? [String: Any])
                ?? (object["threat"] as? [String: Any])
                ?? [:]
            let level = textOf(threat["threat_level"] ?? threat["level"] ?? object["threatLevel"])
            let clock = (threat["doomsdayClock"] as? [String: Any])
                ?? (object["doomsdayClock"] as? [String: Any])
                ?? [:]
            let seconds = intOf(clock["secondsToMidnight"])
            let setDate = textOf(clock["setDate"] ?? clock["setDateText"])
            // A warming shell carries no threat yet: keep the last snapshot.
            if level.isEmpty && seconds == nil { return false }

            let defaults = UserDefaults.standard
            let last = defaults.dictionary(forKey: snapshotKey) ?? [:]
            let lastLevel = textOf(last["level"])
            let lastSeconds = intOf(last["seconds"])
            let lastSetDate = textOf(last["setDate"])
            let firstSnapshot = last.isEmpty

            var snapshot: [String: Any] = [
                "level": level,
                "setDate": setDate,
                "checkedAt": Date().timeIntervalSince1970,
            ]
            if let seconds { snapshot["seconds"] = seconds }
            defaults.set(snapshot, forKey: snapshotKey)

            let changedLevel = !level.isEmpty && !lastLevel.isEmpty && level != lastLevel
            let changedClock = seconds != nil
                && lastSeconds != nil
                && (seconds != lastSeconds || (setDate != lastSetDate && !setDate.isEmpty))
            if alertsEnabled && !firstSnapshot && (changedLevel || changedClock) {
                await notifyChange(
                    level: level,
                    changedLevel: changedLevel,
                    seconds: seconds,
                    setDate: setDate,
                    changedClock: changedClock
                )
            }
            return true
        } catch {
            return false
        }
    }

    private static func notifyChange(
        level: String,
        changedLevel: Bool,
        seconds: Int?,
        setDate: String,
        changedClock: Bool
    ) async {
        var parts: [String] = []
        if changedLevel && !level.isEmpty {
            parts.append("Threat level is now \(level).")
        }
        if changedClock, let seconds {
            var line = "The Doomsday Clock is now \(seconds) seconds to midnight"
            line += setDate.isEmpty ? "." : ", set \(setDate)."
            parts.append(line)
        }
        let body = parts.isEmpty ? "ThielBot's threat summary changed." : parts.joined(separator: " ")
        let content = UNMutableNotificationContent()
        content.title = "Threat Summary"
        content.body = body
        content.sound = .default
        let request = UNNotificationRequest(
            identifier: "goodpalantir.threat.\(Int(Date().timeIntervalSince1970))",
            content: content,
            trigger: nil
        )
        _ = try? await UNUserNotificationCenter.current().add(request)
    }
}

final class GoodNotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    static let shared = GoodNotificationDelegate()

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound])
    }
}

/// The Alerts card in Settings: one switch and the permission prompt.
struct GoodAlertsCard: View {
    @State private var enabled = GoodBackgroundRefresh.alertsEnabled
    @State private var denied = false

    var body: some View {
        GoodGroupCard {
            VStack(alignment: .leading, spacing: 10) {
                Text("Alerts")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Toggle(isOn: Binding(
                    get: { enabled },
                    set: { next in Task { await setEnabled(next) } }
                )) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Threat alerts")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                        Text("A local alert when the threat level or the Doomsday Clock changes.")
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                            .lineSpacing(2)
                    }
                }
                .tint(GoodStyle.blue)
                if denied {
                    GoodSecondaryButton(title: "Open system Settings", symbol: "gearshape.fill") {
                        if let url = URL(string: UIApplication.openSettingsURLString) {
                            UIApplication.shared.open(url)
                        }
                    }
                    Text("Notifications are off for Good Palantir. Turn them on in Settings.")
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                        .lineSpacing(2)
                }
                Text("The phone decides when background refresh runs; alerts appear after the next check.")
                    .font(.system(size: 11))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
            }
            .padding(14)
        }
        .onAppear {
            Task { await refreshPermission() }
        }
    }

    @MainActor
    private func refreshPermission() async {
        let center = UNUserNotificationCenter.current()
        let settings = await withCheckedContinuation { continuation in
            center.getNotificationSettings { continuation.resume(returning: $0) }
        }
        if settings.authorizationStatus == .denied {
            denied = true
            enabled = false
        } else {
            denied = false
            enabled = GoodBackgroundRefresh.alertsEnabled
        }
    }

    @MainActor
    private func setEnabled(_ next: Bool) async {
        if !next {
            enabled = false
            GoodBackgroundRefresh.alertsEnabled = false
            return
        }
        let center = UNUserNotificationCenter.current()
        let granted: Bool
        do {
            granted = try await center.requestAuthorization(options: [.alert, .sound])
        } catch {
            granted = false
        }
        if granted {
            enabled = true
            GoodBackgroundRefresh.alertsEnabled = true
            denied = false
            GoodBackgroundRefresh.schedule()
        } else {
            let settings = await withCheckedContinuation { continuation in
                center.getNotificationSettings { continuation.resume(returning: $0) }
            }
            enabled = false
            GoodBackgroundRefresh.alertsEnabled = false
            denied = settings.authorizationStatus == .denied
        }
    }
}
