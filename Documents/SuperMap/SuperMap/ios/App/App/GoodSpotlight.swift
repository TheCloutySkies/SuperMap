import CoreSpotlight
import Foundation
import UniformTypeIdentifiers

/// Spotlight indexing for the app's screens and the on-device ThielBot chats.
/// Nothing private leaves the phone: the index lives in CoreSpotlight locally.
enum GoodSpotlight {
    static let domain = "org.cloutyskies.goodpalantir.screens"
    static let threadDomain = "org.cloutyskies.goodpalantir.threads"

    private struct Entry {
        let id: String
        let title: String
        let detail: String
        let keywords: String
        let route: String
    }

    private static let entries: [Entry] = [
        Entry(
            id: "screen:threat",
            title: "Threat Summary",
            detail: "ThielBot's threat summary, the Doomsday Clock and web sources.",
            keywords: "threat summary doomsday clock defcon risk alerts thielbot",
            route: "threat"
        ),
        Entry(
            id: "screen:batman",
            title: "Batman Mode",
            detail: "Cases, records and reports for an investigation.",
            keywords: "batman mode cases investigation reports evidence links timeline",
            route: "batman"
        ),
        Entry(
            id: "screen:flock",
            title: "Flock Cameras",
            detail: "ALPR cameras on the map from DeFlock and FlockHopper.",
            keywords: "flock cameras alpr license plate readers deflock map",
            route: "flock"
        ),
        Entry(
            id: "screen:print",
            title: "Print a Map",
            detail: "Topographic and Apple Maps print sheets with true scale.",
            keywords: "print map topographic usgs pdf scale paper",
            route: "print"
        ),
        Entry(
            id: "screen:crime",
            title: "Crime Data",
            detail: "FBI UCR crime rates, states, cities, homicides and offenders.",
            keywords: "crime data fbi ucr homicide violent property states cities offenders",
            route: "crime"
        ),
        Entry(
            id: "screen:news",
            title: "News",
            detail: "GPN, videos, X posts and broadcasts.",
            keywords: "news gpn videos broadcasts x posts",
            route: "news"
        ),
        Entry(
            id: "screen:maps",
            title: "Maps",
            detail: "Community pins, Flock cameras, live webcams and map layers.",
            keywords: "maps community pins webcams earthquakes hazards layers",
            route: "maps"
        ),
        Entry(
            id: "screen:messages",
            title: "Messages",
            detail: "Messenger conversations with pals.",
            keywords: "messages messenger chat pals conversations",
            route: "messages"
        ),
        Entry(
            id: "screen:settings",
            title: "Settings",
            detail: "Account, vault, privacy, backup, alerts and customization.",
            keywords: "settings account vault privacy backup restore alerts customization",
            route: "settings"
        ),
        Entry(
            id: "screen:thielbot",
            title: "ThielBot",
            detail: "Ask ThielBot about public records, your records and the web.",
            keywords: "thielbot ask chat assistant osint records",
            route: "thielbot"
        ),
        Entry(
            id: "screen:forensics",
            title: "Media Forensics",
            detail: "Image metadata, clone map, error level analysis and audio bench.",
            keywords: "forensics media image metadata clone ela noise histogram jpeg audio",
            route: "forensics"
        ),
        Entry(
            id: "screen:bulletin",
            title: "Bulletin",
            detail: "Boards, threads and posts.",
            keywords: "bulletin boards threads posts community",
            route: "bulletin"
        ),
        Entry(
            id: "screen:tools",
            title: "Tools and Resources",
            detail: "Media Forensics, ADSB.lol, NUKEMAP, MISSILEMAP, Dorksearch and more.",
            keywords: "tools resources media forensics adsb adsb.lol nukemap missilemap dorksearch youtube geofind fra railway malfrat osint map",
            route: "tools"
        ),
    ]

    private static func index(_ items: [CSSearchableItem]) async {
        await withCheckedContinuation { continuation in
            CSSearchableIndex.default().indexSearchableItems(items) { _ in
                continuation.resume()
            }
        }
    }

    private static func attributeSet(title: String, detail: String, keywords: String) -> CSSearchableItemAttributeSet {
        let attributes = CSSearchableItemAttributeSet(contentType: .text)
        attributes.title = title
        attributes.contentDescription = detail
        attributes.keywords = keywords.split(separator: " ").map(String.init)
        attributes.displayName = title
        return attributes
    }

    @MainActor
    static func indexAll() async {
        var items: [CSSearchableItem] = []
        for entry in entries {
            let attributes = attributeSet(title: entry.title, detail: entry.detail, keywords: entry.keywords)
            items.append(CSSearchableItem(uniqueIdentifier: entry.id, domainIdentifier: domain, attributeSet: attributes))
        }
        let history = ThielBotHistory.shared
        for thread in history.threads().prefix(200) {
            let first = history.messages(threadId: thread.id).first?.text ?? ""
            let snippet = String(first.prefix(160))
            let attributes = attributeSet(
                title: thread.title.isEmpty ? "ThielBot chat" : thread.title,
                detail: snippet.isEmpty ? "ThielBot conversation" : snippet,
                keywords: "thielbot chat conversation history"
            )
            items.append(CSSearchableItem(
                uniqueIdentifier: "thielbot:\(thread.id)",
                domainIdentifier: threadDomain,
                attributeSet: attributes
            ))
        }
        await index(items)
    }

    static func start() {
        CSSearchableIndex.default().indexDelegate = GoodSpotlightDelegate.shared
        NotificationCenter.default.addObserver(
            forName: .thielBotHistoryChanged,
            object: nil,
            queue: .main
        ) { _ in
            Task { await indexAll() }
        }
        Task { await indexAll() }
    }
}

final class GoodSpotlightDelegate: NSObject, CSSearchableIndexDelegate {
    static let shared = GoodSpotlightDelegate()

    func searchableIndex(
        _ searchableIndex: CSSearchableIndex,
        reindexAllSearchableItemsWithAcknowledgementHandler acknowledgementHandler: @escaping () -> Void
    ) {
        Task { @MainActor in
            await GoodSpotlight.indexAll()
            acknowledgementHandler()
        }
    }

    func searchableIndex(
        _ searchableIndex: CSSearchableIndex,
        reindexSearchableItemsWithIdentifiers identifiers: [String],
        acknowledgementHandler: @escaping () -> Void
    ) {
        Task { @MainActor in
            await GoodSpotlight.indexAll()
            acknowledgementHandler()
        }
    }
}
