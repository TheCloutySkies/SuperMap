import Foundation
import SwiftUI
import UniformTypeIdentifiers

/// One Good Palantir backup file: the phone layout, the ThielBot history, the
/// local preferences and the web app's local keys. It is plain JSON so iCloud
/// Drive, AirDrop and the Files app can carry it.
struct GoodBackupSummary {
    let chats: Int
    let messages: Int
    let savedAreas: Int
    let localKeys: Int
}

struct GoodBackupFailure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

struct GoodBackupDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.json] }
    static var writableContentTypes: [UTType] { [.json] }

    var data: Data

    init(data: Data) {
        self.data = data
    }

    init(configuration: ReadConfiguration) throws {
        data = configuration.file.regularFileContents ?? Data()
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

enum GoodBackup {
    static let version = 1
    static let appName = "goodpalantir"
    static let backupPrefix = "Good Palantir Backup"

    private static let nativeKeys = [
        "goodpalantir.tools.favorites.v1",
        "goodpalantir.maps.type.v1",
        "goodpalantir.forensics.tool.v1",
        "goodpalantir.customize.step.v1",
        "goodpalantir.customize.seen.v1",
        "goodpalantir.alerts.on",
    ]

    static func defaultFilename(date: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd HHmm"
        return "\(backupPrefix) \(formatter.string(from: date))"
    }

    private static func nativePrefs() -> [String: Any] {
        var out: [String: Any] = [:]
        let defaults = UserDefaults.standard
        for key in nativeKeys {
            guard let value = defaults.object(forKey: key) else { continue }
            if let text = value as? String { out[key] = text }
            else if let number = value as? NSNumber { out[key] = number }
            else if let flag = value as? Bool { out[key] = flag }
        }
        return out
    }

    private static func applyNativePrefs(_ prefs: [String: Any]) {
        let defaults = UserDefaults.standard
        for key in nativeKeys {
            guard let value = prefs[key] else { continue }
            if let text = value as? String {
                defaults.set(text, forKey: key)
            } else if let number = value as? NSNumber {
                defaults.set(number, forKey: key)
            } else if let flag = value as? Bool {
                defaults.set(flag, forKey: key)
            }
        }
    }

    @MainActor
    private static func webData() async -> [String: Any] {
        guard let webView = GoodPhonePlugin.shared?.webView else { return [:] }
        let script = """
        (function () {
          try {
            if (window.GoodBackup && typeof window.GoodBackup.exportLocal === 'function') {
              return JSON.stringify(window.GoodBackup.exportLocal() || {});
            }
          } catch (e) {}
          return '{}';
        })()
        """
        do {
            let result = try await webView.evaluateJavaScript(script)
            if let text = result as? String,
               let data = text.data(using: .utf8),
               let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                return object
            }
            if let object = result as? [String: Any] {
                return object
            }
        } catch { /* the browser may not be ready yet */ }
        return [:]
    }

    @MainActor
    private static func restoreWeb(_ web: [String: Any]) async {
        guard !web.isEmpty,
              let webView = GoodPhonePlugin.shared?.webView,
              let data = try? JSONSerialization.data(withJSONObject: web),
              let json = String(data: data, encoding: .utf8) else { return }
        let script = """
        (function () {
          try {
            if (window.GoodBackup && typeof window.GoodBackup.importLocal === 'function') {
              return window.GoodBackup.importLocal(\(json));
            }
          } catch (e) {}
          return 0;
        })()
        """
        _ = try? await webView.evaluateJavaScript(script)
    }

    private static func savedAreaCount(_ web: [String: Any]) -> Int {
        guard let raw = web["supermap_aoiFeatures"] as? String,
              let data = raw.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let features = object["features"] as? [Any] else { return 0 }
        return features.count
    }

    @MainActor
    static func makeDocument() async -> Result<GoodBackupDocument, GoodBackupFailure> {
        let web = await webData()
        let created = ISO8601DateFormatter().string(from: Date())
        var payload: [String: Any] = [
            "app": appName,
            "version": version,
            "createdAt": created,
            "layout": GoodLayoutPrefs.shared.exportLayout(),
            "thielBot": ThielBotHistory.shared.exportAll(),
            "prefs": nativePrefs(),
            "web": web,
        ]
        payload["createdAt"] = created
        guard JSONSerialization.isValidJSONObject(payload),
              let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys]) else {
            return .failure(GoodBackupFailure(message: "The backup could not be built."))
        }
        return .success(GoodBackupDocument(data: data))
    }

    @MainActor
    static func restore(from data: Data) async -> Result<GoodBackupSummary, GoodBackupFailure> {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return .failure(GoodBackupFailure(message: "That file is not a Good Palantir backup."))
        }
        guard let app = object["app"] as? String, app == appName else {
            return .failure(GoodBackupFailure(message: "That file is not a Good Palantir backup."))
        }
        let rawVersion = (object["version"] as? NSNumber)?.intValue ?? 0
        guard rawVersion >= 1 && rawVersion <= version else {
            return .failure(GoodBackupFailure(message: "That backup was made by another version of Good Palantir."))
        }
        if let layout = object["layout"] as? [String: Any] {
            _ = GoodLayoutPrefs.shared.applyLayout(layout)
        }
        let chats = ThielBotHistory.shared.importAll(object["thielBot"] ?? [])
        if let prefs = object["prefs"] as? [String: Any] {
            applyNativePrefs(prefs)
        }
        let web = (object["web"] as? [String: Any]) ?? [:]
        await restoreWeb(web)
        GoodPhonePlugin.shared?.syncCustomizationToWeb()
        GoodThemeApplier.apply(theme: GoodLayoutPrefs.shared.theme)
        let summary = GoodBackupSummary(
            chats: chats.threads,
            messages: chats.messages,
            savedAreas: savedAreaCount(web),
            localKeys: web.count
        )
        return .success(summary)
    }
}

/// The Backup card shown in Settings: one file out through the Files picker,
/// one file back in. It works signed in or signed out.
struct GoodBackupCard: View {
    @State private var document: GoodBackupDocument?
    @State private var exporting = false
    @State private var importing = false
    @State private var busy = false
    @State private var note = ""
    @State private var failed = false

    var body: some View {
        GoodGroupCard {
            VStack(alignment: .leading, spacing: 10) {
                Text("Backup")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Save your layout, ThielBot chats, saved map areas, favorites and settings to one file you choose in Files, including iCloud Drive.")
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
                GoodPrimaryButton(title: busy ? "Preparing the backup…" : "Back up to iCloud Drive", symbol: "arrow.up.doc.fill") {
                    Task { await prepareBackup() }
                }
                .disabled(busy)
                .opacity(busy ? 0.55 : 1)
                GoodSecondaryButton(title: "Restore from backup", symbol: "arrow.down.doc.fill") {
                    importing = true
                }
                .disabled(busy)
                if !note.isEmpty {
                    Text(note)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(failed ? GoodStyle.red : GoodStyle.dim)
                        .lineSpacing(2)
                }
                Text("Syncing between devices on its own needs the paid Apple Developer Program. This file works with a free account.")
                    .font(.system(size: 11))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
            }
            .padding(14)
        }
        .fileExporter(
            isPresented: $exporting,
            document: document,
            contentType: .json,
            defaultFilename: GoodBackup.defaultFilename()
        ) { result in
            document = nil
            switch result {
            case .success:
                note = "Backup saved."
                failed = false
            case .failure(let error):
                let ns = error as NSError
                if ns.code == NSUserCancelledError {
                    note = ""
                } else {
                    note = "The backup was not saved."
                    failed = true
                }
            }
        }
        .fileImporter(
            isPresented: $importing,
            allowedContentTypes: [.json],
            allowsMultipleSelection: false
        ) { result in
            switch result {
            case .failure(let error):
                let ns = error as NSError
                if ns.code != NSUserCancelledError {
                    note = "The backup was not opened."
                    failed = true
                }
            case .success(let urls):
                guard let url = urls.first else { return }
                Task { await restore(from: url) }
            }
        }
    }

    @MainActor
    private func prepareBackup() async {
        busy = true
        note = ""
        failed = false
        let result = await GoodBackup.makeDocument()
        busy = false
        switch result {
        case .success(let built):
            document = built
            exporting = true
        case .failure(let error):
            note = error.message
            failed = true
        }
    }

    @MainActor
    private func restore(from url: URL) async {
        busy = true
        note = ""
        failed = false
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else {
            busy = false
            note = "The backup could not be read."
            failed = true
            return
        }
        let result = await GoodBackup.restore(from: data)
        busy = false
        switch result {
        case .success(let summary):
            var parts = ["layout"]
            parts.append("\(summary.chats) chat\(summary.chats == 1 ? "" : "s")")
            parts.append("\(summary.savedAreas) saved area\(summary.savedAreas == 1 ? "" : "s")")
            note = "Restored: \(parts.joined(separator: ", "))."
            failed = false
        case .failure(let error):
            note = error.message
            failed = true
        }
    }
}
