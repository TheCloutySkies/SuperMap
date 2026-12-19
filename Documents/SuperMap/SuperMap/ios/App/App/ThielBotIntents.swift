import AppIntents
import Foundation

/// Siri and Shortcuts entry points for ThielBot.
///
/// The question is answered by the same local-first engine the page uses:
/// on-device Foundation Models first, Private Cloud when it is available, and
/// the server only as the fallback. Siri gets a short spoken reply.
struct AskThielBotIntent: AppIntent {
    static var title: LocalizedStringResource = "Ask ThielBot"
    static var description = IntentDescription("Ask ThielBot about Good Palantir's records and the web.")
    static var openAppWhenRun: Bool = false

    @Parameter(title: "Question")
    var question: String

    static var parameterSummary: some ParameterSummary {
        Summary("Ask ThielBot \(\.$question)")
    }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let answer = await ThielBotIntentBridge.ask(question)
        let short = String(answer.prefix(700))
        return .result(dialog: IntentDialog("\(short)"))
    }
}

struct ThreatSummaryIntent: AppIntent {
    static var title: LocalizedStringResource = "ThielBot's Threat Summary"
    static var description = IntentDescription("Read ThielBot's threat summary, the Doomsday Clock and the last update.")
    static var openAppWhenRun: Bool = false

    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let brief = await ThielBotIntentBridge.threatBrief() else {
            return .result(dialog: IntentDialog("The threat summary is not available right now."))
        }
        var text = "ThielBot's Threat Summary is \(brief.level), \(brief.average) out of 5, with \(brief.highRisk) high risk."
        if let seconds = brief.seconds {
            text += " The Doomsday Clock is \(seconds) seconds to midnight"
            text += brief.setDate.isEmpty ? "." : ", set \(brief.setDate)."
        }
        if !brief.summary.isEmpty { text += " \(brief.summary)" }
        return .result(dialog: IntentDialog("\(String(text.prefix(760)))"))
    }
}

struct ThielBotShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AskThielBotIntent(),
            phrases: [
                "Ask \(.applicationName) ThielBot",
                "Ask ThielBot in \(.applicationName)",
            ],
            shortTitle: "Ask ThielBot",
            systemImageName: "sparkles"
        )
        AppShortcut(
            intent: ThreatSummaryIntent(),
            phrases: [
                "What is ThielBot's threat summary in \(.applicationName)",
                "Read the threat summary in \(.applicationName)",
            ],
            shortTitle: "Threat Summary",
            systemImageName: "waveform.path.ecg"
        )
        AppShortcut(
            intent: GoodOpenThreatSummaryIntent(),
            phrases: [
                "Check the threat summary in \(.applicationName)",
                "Open the threat summary in \(.applicationName)",
            ],
            shortTitle: "Threat Screen",
            systemImageName: "exclamationmark.triangle.fill"
        )
        AppShortcut(
            intent: GoodOpenFlockIntent(),
            phrases: [
                "Show Flock cameras in \(.applicationName)",
                "Open Flock cameras in \(.applicationName)",
            ],
            shortTitle: "Flock Cameras",
            systemImageName: "video.fill"
        )
        AppShortcut(
            intent: GoodOpenPrintIntent(),
            phrases: [
                "Print a map in \(.applicationName)",
                "Open map print in \(.applicationName)",
            ],
            shortTitle: "Print Map",
            systemImageName: "printer.fill"
        )
        AppShortcut(
            intent: GoodOpenMessagesIntent(),
            phrases: [
                "Open messages in \(.applicationName)",
                "Check messages in \(.applicationName)",
            ],
            shortTitle: "Messages",
            systemImageName: "bubble.left.and.bubble.right.fill"
        )
    }
}
