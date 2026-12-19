import SwiftUI
import UIKit

// MARK: - Layout and customization

struct GoodTabDefinition: Identifiable, Hashable {
    let id: String
    let title: String
    let symbol: String
    let path: String
    let pinned: Bool
}

enum GoodTabs {
    static let all: [GoodTabDefinition] = [
        GoodTabDefinition(id: "home", title: "Home", symbol: "house.fill", path: "/dashboard", pinned: true),
        GoodTabDefinition(id: "maps", title: "Maps", symbol: "map.fill", path: "/maps", pinned: false),
        GoodTabDefinition(id: "news", title: "News", symbol: "newspaper.fill", path: "/news", pinned: false),
        GoodTabDefinition(id: "crime", title: "Crime Data", symbol: "chart.line.uptrend.xyaxis", path: "/crime", pinned: false),
        GoodTabDefinition(id: "batman", title: "Batman Mode", symbol: "shield.lefthalf.filled", path: "/batman/investigate", pinned: false),
        GoodTabDefinition(id: "thielbot", title: "ThielBot", symbol: "sparkles", path: "/thielbot", pinned: false),
        GoodTabDefinition(id: "bulletin", title: "Bulletin", symbol: "text.bubble.fill", path: "/bulletin", pinned: false),
        GoodTabDefinition(id: "tools", title: "Tools/Resources", symbol: "wrench.and.screwdriver.fill", path: "/tools", pinned: false),
        GoodTabDefinition(id: "settings", title: "Settings", symbol: "gearshape.fill", path: "/settings", pinned: true),
    ]
    static let defaultOrder = ["home", "maps", "news", "batman", "settings"]
    static let optional = all.filter { !$0.pinned }
    static let maxTabs = 5

    static func tab(_ id: String) -> GoodTabDefinition? {
        all.first { $0.id == id }
    }

    static func tab(forPath path: String) -> GoodTabDefinition? {
        let clean = path.split(separator: "?").first.map(String.init) ?? path
        return all.first { $0.path == clean || (clean == "/accounts" && $0.id == "settings") }
    }
}

enum GoodDashboardCard: String, CaseIterable, Identifiable {
    case threatSummary
    case quickActions
    case messages
    case counts
    case headlines
    case earthquakes
    case marketsEconomy

    var id: String { rawValue }

    var title: String {
        switch self {
        case .threatSummary: return "ThielBot's Threat Summary"
        case .quickActions: return "Quick actions"
        case .messages: return "Messages"
        case .counts: return "Counts"
        case .headlines: return "Headlines"
        case .earthquakes: return "Earthquakes"
        case .marketsEconomy: return "Markets & Economy"
        }
    }

    var symbol: String {
        switch self {
        case .threatSummary: return "waveform.path.ecg"
        case .quickActions: return "square.grid.2x2.fill"
        case .messages: return "bubble.left.and.bubble.right.fill"
        case .counts: return "chart.bar.fill"
        case .headlines: return "newspaper.fill"
        case .earthquakes: return "waveform.path"
        case .marketsEconomy: return "chart.line.uptrend.xyaxis"
        }
    }

    var summary: String {
        switch self {
        case .threatSummary: return "The shared threat summary, the Doomsday Clock and web sources"
        case .quickActions: return "Tools/Resources, ThielBot, Batman Mode and Settings"
        case .messages: return "Shows when you have unread messages"
        case .counts: return "Cases, saved items and unread"
        case .headlines: return "The latest GPN headlines"
        case .earthquakes: return "Recent earthquakes on the live feeds"
        case .marketsEconomy: return "Stocks, gas prices and key indicators"
        }
    }
}

/// What the phone remembers about its own look and layout. Everything is on
/// this phone first; an optional account copy can carry it across devices.
final class GoodLayoutPrefs: ObservableObject {
    static let shared = GoodLayoutPrefs()

    @Published private(set) var tabs: [String]
    @Published private(set) var cards: [String]
    @Published private(set) var hiddenCards: Set<String>
    @Published private(set) var theme: String
    @Published private(set) var textSize: String
    @Published private(set) var customizeSeen: Bool
    @Published private(set) var syncToAccount: Bool

    private let defaults = UserDefaults.standard
    private let tabsKey = "goodpalantir.native.tabs.v1"
    private let cardsKey = "goodpalantir.native.cards.v1"
    private let hiddenKey = "goodpalantir.native.hiddenCards.v1"
    private let themeKey = "goodpalantir.native.theme.v1"
    private let textSizeKey = "goodpalantir.native.textSize.v1"
    private let seenKey = "goodpalantir.customize.seen.v1"
    private let syncKey = "goodpalantir.native.syncCustomization.v1"

    private init() {
        let storedTabs = defaults.stringArray(forKey: tabsKey) ?? GoodTabs.defaultOrder
        let storedCards = defaults.stringArray(forKey: cardsKey) ?? GoodDashboardCard.allCases.map(\.rawValue)
        let storedHidden = Set(defaults.stringArray(forKey: hiddenKey) ?? [])
        let storedTheme = defaults.string(forKey: themeKey) ?? "dark"
        let storedSize = defaults.string(forKey: textSizeKey) ?? "normal"
        let storedSeen = defaults.bool(forKey: seenKey)
        let storedSync = defaults.bool(forKey: syncKey)
        let cleanCards = Self.sanitizeCards(storedCards)
        tabs = Self.sanitizeTabs(storedTabs)
        cards = cleanCards
        hiddenCards = Self.sanitizeHidden(storedHidden, cards: cleanCards)
        theme = storedTheme == "light" ? "light" : "dark"
        textSize = ["small", "normal", "large"].contains(storedSize) ? storedSize : "normal"
        customizeSeen = storedSeen
        syncToAccount = storedSync
    }

    // MARK: Sanitizers

    private static func sanitizeTabs(_ raw: [String]) -> [String] {
        let optionalIds = Set(GoodTabs.optional.map(\.id))
        var picked: [String] = []
        for id in raw where optionalIds.contains(id) && !picked.contains(id) {
            picked.append(id)
            if picked.count >= GoodTabs.maxTabs - 2 { break }
        }
        if picked.isEmpty && raw == GoodTabs.defaultOrder {
            picked = ["maps", "news", "batman"]
        }
        return ["home"] + picked + ["settings"]
    }

    private static func sanitizeCards(_ raw: [String]) -> [String] {
        let all = GoodDashboardCard.allCases.map(\.rawValue)
        var out: [String] = []
        for id in raw where all.contains(id) && !out.contains(id) { out.append(id) }
        for id in all where !out.contains(id) { out.append(id) }
        return out
    }

    private static func sanitizeHidden(_ raw: Set<String>, cards: [String]) -> Set<String> {
        let all = Set(GoodDashboardCard.allCases.map(\.rawValue))
        var hidden = raw.intersection(all)
        // At least one card stays on the dashboard.
        if hidden.count >= cards.count, let first = cards.first { hidden.remove(first) }
        return hidden
    }

    // MARK: Persistence

    private func save() {
        defaults.set(tabs, forKey: tabsKey)
        defaults.set(cards, forKey: cardsKey)
        defaults.set(Array(hiddenCards), forKey: hiddenKey)
        defaults.set(theme, forKey: themeKey)
        defaults.set(textSize, forKey: textSizeKey)
        defaults.set(customizeSeen, forKey: seenKey)
        defaults.set(syncToAccount, forKey: syncKey)
    }

    // MARK: Tabs

    var selectedOptionalTabs: [String] {
        tabs.filter { $0 != "home" && $0 != "settings" }
    }

    var tabDefinitions: [GoodTabDefinition] {
        tabs.compactMap { GoodTabs.tab($0) }
    }

    func setSelectedOptionalTabs(_ raw: [String]) {
        tabs = Self.sanitizeTabs(raw)
        save()
    }

    func toggleOptionalTab(_ id: String) {
        guard GoodTabs.optional.contains(where: { $0.id == id }) else { return }
        var picked = selectedOptionalTabs
        if let index = picked.firstIndex(of: id) {
            picked.remove(at: index)
        } else if picked.count < GoodTabs.maxTabs - 2 {
            picked.append(id)
        }
        setSelectedOptionalTabs(picked)
    }

    func moveOptionalTab(from: Int, to: Int) {
        var picked = selectedOptionalTabs
        guard picked.indices.contains(from), to >= 0, to <= picked.count else { return }
        let moved = picked.remove(at: from)
        picked.insert(moved, at: min(max(to, 0), picked.count))
        setSelectedOptionalTabs(picked)
    }

    func resetTabs() {
        tabs = GoodTabs.defaultOrder
        save()
    }

    // MARK: Dashboard cards

    var allCards: [GoodDashboardCard] {
        cards.compactMap { GoodDashboardCard(rawValue: $0) }
    }

    var visibleCards: [GoodDashboardCard] {
        allCards.filter { !hiddenCards.contains($0.rawValue) }
    }

    var visibleCardIds: [String] {
        visibleCards.map(\.rawValue)
    }

    func moveCard(_ moving: String, before target: String) {
        guard moving != target else { return }
        var order = cards
        guard let from = order.firstIndex(of: moving), let at = order.firstIndex(of: target) else { return }
        order.remove(at: from)
        let insertion = from < at ? at : at
        order.insert(moving, at: min(max(insertion - (from < at ? 1 : 0), 0), order.count))
        cards = Self.sanitizeCards(order)
        save()
    }

    func moveCard(from: Int, to: Int) {
        var order = cards
        guard order.indices.contains(from), to >= 0, to <= order.count else { return }
        let moved = order.remove(at: from)
        order.insert(moved, at: min(max(to, 0), order.count))
        cards = Self.sanitizeCards(order)
        save()
    }

    func setCardHidden(_ id: String, hidden: Bool) {
        guard GoodDashboardCard(rawValue: id) != nil else { return }
        if hidden {
            let visible = visibleCardIds
            if visible.count <= 1 && visible.contains(id) { return }
            hiddenCards.insert(id)
        } else {
            hiddenCards.remove(id)
        }
        save()
    }

    func toggleCardVisible(_ id: String) {
        setCardHidden(id, hidden: !hiddenCards.contains(id))
    }

    func resetCards() {
        cards = GoodDashboardCard.allCases.map(\.rawValue)
        hiddenCards = []
        save()
    }

    // MARK: Theme and text size

    func setTheme(_ next: String) {
        let value = next == "light" ? "light" : "dark"
        guard value != theme else { return }
        theme = value
        save()
        GoodThemeApplier.apply(theme: value)
    }

    func toggleTheme() -> String {
        let next = theme == "light" ? "dark" : "light"
        setTheme(next)
        return next
    }

    func setTextSize(_ next: String) {
        let value = ["small", "normal", "large"].contains(next) ? next : "normal"
        guard value != textSize else { return }
        textSize = value
        save()
    }

    var dynamicTypeSize: DynamicTypeSize {
        switch textSize {
        case "small": return .medium
        case "large": return .xLarge
        default: return .large
        }
    }

    // MARK: First run and sync

    func markCustomizeSeen() {
        guard !customizeSeen else { return }
        customizeSeen = true
        save()
    }

    func replayCustomize() {
        customizeSeen = false
        save()
    }

    func setSyncToAccount(_ on: Bool) {
        guard on != syncToAccount else { return }
        syncToAccount = on
        save()
    }

    func exportLayout() -> [String: Any] {
        [
            "tabs": tabs,
            "cards": cards,
            "hiddenCards": Array(hiddenCards),
            "theme": theme,
            "textSize": textSize,
        ]
    }

    @discardableResult
    func applyLayout(_ raw: [String: Any]?) -> Bool {
        guard let raw else { return false }
        var changed = false
        if let incomingTabs = raw["tabs"] as? [String] {
            let next = Self.sanitizeTabs(incomingTabs)
            if next != tabs { tabs = next; changed = true }
        }
        if let incomingCards = raw["cards"] as? [String] {
            let next = Self.sanitizeCards(incomingCards)
            if next != cards { cards = next; changed = true }
        }
        if let incomingHidden = raw["hiddenCards"] as? [String] {
            let next = Self.sanitizeHidden(Set(incomingHidden), cards: cards)
            if next != hiddenCards { hiddenCards = next; changed = true }
        }
        if let incomingTheme = raw["theme"] as? String {
            let next = incomingTheme == "light" ? "light" : "dark"
            if next != theme { theme = next; save(); GoodThemeApplier.apply(theme: next); return true }
        }
        if let incomingSize = raw["textSize"] as? String, ["small", "normal", "large"].contains(incomingSize) {
            if incomingSize != textSize { textSize = incomingSize; changed = true }
        }
        if changed { save() }
        return changed
    }
}

/// Applies the phone's face to every window, so UIKit surfaces (the browser
/// sheet, the web view) follow the same light or dark choice as SwiftUI.
enum GoodThemeApplier {
    static func apply(theme: String) {
        let style: UIUserInterfaceStyle = theme == "light" ? .light : .dark
        DispatchQueue.main.async {
            for scene in UIApplication.shared.connectedScenes {
                guard let windowScene = scene as? UIWindowScene else { continue }
                for window in windowScene.windows {
                    window.overrideUserInterfaceStyle = style
                }
            }
        }
    }
}

/// The light or dark face applied to every root view, and the text size.
struct GoodThemeHost<Content: View>: View {
    @ObservedObject private var prefs = GoodLayoutPrefs.shared
    private let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        content
            .preferredColorScheme(prefs.theme == "light" ? .light : .dark)
            .dynamicTypeSize(prefs.dynamicTypeSize)
            .tint(GoodStyle.blue)
    }
}

// MARK: - Shared phone controls

/// The app's own bottom bar, drawn from the tabs the visitor chose.
struct GoodAppTabBar: View {
    @ObservedObject private var prefs = GoodLayoutPrefs.shared
    let selectedId: String
    let onSelect: (GoodTabDefinition) -> Void

    var body: some View {
        let tabs = prefs.tabDefinitions
        HStack(spacing: 0) {
            ForEach(tabs) { tab in
                let on = tab.id == selectedId
                Button {
                    onSelect(tab)
                } label: {
                    VStack(spacing: 3) {
                        Image(systemName: tab.symbol)
                            .font(.system(size: 19, weight: on ? .semibold : .regular))
                            .foregroundStyle(on ? GoodStyle.blue : GoodStyle.dim)
                        Text(tab.title)
                            .font(.system(size: 10, weight: on ? .semibold : .medium))
                            .foregroundStyle(on ? GoodStyle.blue : GoodStyle.dim)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab.title)
                .accessibilityAddTraits(on ? [.isSelected] : [])
            }
        }
        .padding(.top, 6)
        .padding(.bottom, 2)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }
}

struct GoodGroupCard<Content: View>: View {
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(spacing: 0) { content() }
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
    }
}

struct GoodSettingsRow: View {
    let symbol: String
    let title: String
    var detail: String = ""
    var tint: Color = GoodStyle.blue
    var destructive: Bool = false
    var showsChevron: Bool = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: symbol)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(destructive ? GoodStyle.red : .white)
                    .frame(width: 30, height: 30)
                    .background((destructive ? GoodStyle.red : tint).opacity(destructive ? 0.16 : 1))
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                Text(title)
                    .font(.system(size: 16, weight: .regular))
                    .foregroundStyle(destructive ? GoodStyle.red : GoodStyle.ink)
                Spacer(minLength: 8)
                if !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 14))
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(1)
                }
                if showsChevron {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim.opacity(0.8))
                }
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 50)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct GoodSettingsDivider: View {
    var body: some View {
        Rectangle()
            .fill(GoodStyle.line)
            .frame(height: 1)
            .padding(.leading, 56)
    }
}

struct GoodPill: View {
    let text: String
    var tint: Color = GoodStyle.blue

    var body: some View {
        Text(text)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(tint)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(tint.opacity(0.14))
            .clipShape(Capsule())
            .lineLimit(1)
    }
}

struct GoodOfflineBanner: View {
    let text: String

    var body: some View {
        if !text.isEmpty {
            HStack(spacing: 8) {
                Image(systemName: "wifi.slash")
                    .font(.system(size: 12, weight: .semibold))
                Text(text)
                    .font(.system(size: 13, weight: .medium))
                Spacer(minLength: 4)
            }
            .foregroundStyle(GoodStyle.ink)
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(GoodStyle.amber.opacity(0.16))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }
}

struct GoodSheetHeader: View {
    let title: String
    var subtitle: String = ""
    let onDone: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                if !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(GoodStyle.dim)
                }
            }
            Spacer(minLength: 8)
            GoodDoneButton(title: "Done", action: onDone)
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }
}

/// The mode list behind the ellipsis. Modes only; maps switch inside Maps.
struct GoodAllScreensSheet: View {
    @Environment(\.dismiss) private var dismiss
    let onOpen: (GoodTabDefinition) -> Void

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodSheetHeader(title: "All screens", subtitle: "Every part of Good Palantir") { dismiss() }
                ScrollView {
                    VStack(spacing: 10) {
                        ForEach(GoodTabs.all) { tab in
                            GoodSettingsRow(
                                symbol: tab.symbol,
                                title: tab.title,
                                detail: tab.pinned ? "Pinned" : "",
                                tint: tab.id == "crime" ? GoodStyle.red : tab.id == "thielbot" ? GoodStyle.violet : GoodStyle.blue,
                                showsChevron: false
                            ) {
                                dismiss()
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                                    onOpen(tab)
                                }
                            }
                            .background(GoodStyle.card)
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 16, style: .continuous)
                                    .strokeBorder(GoodStyle.line, lineWidth: 1)
                            )
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 14)
                    .padding(.bottom, 28)
                }
            }
        }
    }
}

// MARK: - Text helpers

/// "Last updated 2:53 PM" today, or with the date when it was another day.
func goodLastUpdatedText(_ ms: Double?, failed: Bool = false) -> String {
    guard let ms, ms > 0 else { return failed ? "Offline" : "Loading" }
    let date = Date(timeIntervalSince1970: ms / 1000)
    if Calendar.current.isDateInToday(date) {
        return "Last updated \(date.formatted(date: .omitted, time: .shortened))"
    }
    return "Last updated \(date.formatted(.dateTime.month(.abbreviated).day().hour().minute()))"
}

func goodCalendarText(_ ms: Double?) -> String {
    guard let ms, ms > 0 else { return "" }
    let date = Date(timeIntervalSince1970: ms / 1000)
    return date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
}

/// A quiet card tilt in edit mode, like arranging icons on the Home Screen.
struct GoodWiggle: ViewModifier {
    let active: Bool
    @State private var tilt = false

    func body(content: Content) -> some View {
        content
            .rotationEffect(.degrees(active && tilt ? 0.7 : (active ? -0.7 : 0)))
            .animation(
                active ? .easeInOut(duration: 0.14).repeatForever(autoreverses: true) : .easeOut(duration: 0.15),
                value: tilt
            )
            .onChange(of: active) { on in
                tilt = on
            }
    }
}

extension View {
    func goodWiggle(_ active: Bool) -> some View {
        modifier(GoodWiggle(active: active))
    }
}
