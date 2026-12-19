import SwiftUI
import UIKit
import UniformTypeIdentifiers

// MARK: - The shared look
//
// Every native screen sits on the same dark desk: one charcoal ground, one
// raised card, one blue accent. The blue and the block mark are the Windows XP
// nod; the spacing, type and controls are the phone's own.

extension Color {
    init(gpHex value: UInt32) {
        self.init(
            .sRGB,
            red: Double((value >> 16) & 0xFF) / 255,
            green: Double((value >> 8) & 0xFF) / 255,
            blue: Double(value & 0xFF) / 255,
            opacity: 1
        )
    }
}

extension UIColor {
    convenience init(gpHex value: UInt32, alpha: CGFloat = 1) {
        self.init(
            red: CGFloat((value >> 16) & 0xFF) / 255,
            green: CGFloat((value >> 8) & 0xFF) / 255,
            blue: CGFloat(value & 0xFF) / 255,
            alpha: alpha
        )
    }
}

/// A colour that follows the phone's light or dark face. The palette is stated
/// twice: charcoal on dark, soft grey on light, Apple system blue in both.
func gpAdaptive(dark: UInt32, light: UInt32) -> Color {
    Color(uiColor: UIColor { trait in
        UIColor(gpHex: trait.userInterfaceStyle == .dark ? dark : light)
    })
}

enum GoodStyle {
    static let bg = gpAdaptive(dark: 0x0D1013, light: 0xF2F2F7)
    static let panel = gpAdaptive(dark: 0x14181C, light: 0xFFFFFF)
    static let card = gpAdaptive(dark: 0x1A1F24, light: 0xFFFFFF)
    static let card2 = gpAdaptive(dark: 0x242B32, light: 0xF2F2F7)
    static let line = gpAdaptive(dark: 0x2E363E, light: 0xD1D1D6)
    static let ink = gpAdaptive(dark: 0xEDF1F5, light: 0x1C1C1E)
    static let dim = gpAdaptive(dark: 0x9AA4AE, light: 0x6C6C70)
    static let blue = gpAdaptive(dark: 0x0A84FF, light: 0x007AFF)
    static let blueDeep = gpAdaptive(dark: 0x0A5AD6, light: 0x0055CC)
    static let green = gpAdaptive(dark: 0x32D74B, light: 0x34C759)
    static let red = gpAdaptive(dark: 0xFF453A, light: 0xFF3B30)
    static let amber = gpAdaptive(dark: 0xFF9F0A, light: 0xFF9500)
    static let violet = gpAdaptive(dark: 0xA78BFA, light: 0x7C5CFF)
}

enum GoodLinks {
    static func open(_ raw: String) {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: text),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https" else { return }
        if !GoodBrowserPresenter.shared.present(url: url) {
            UIApplication.shared.open(url)
        }
    }
}

func goodPresenceLabel(_ value: String) -> String {
    switch value.lowercased() {
    case "online": return "Online"
    case "away": return "Away"
    case "busy": return "Busy"
    case "incognito": return "Appear offline"
    default: return "Offline"
    }
}

func goodPresenceColor(_ value: String) -> Color {
    switch value.lowercased() {
    case "online": return GoodStyle.green
    case "away": return GoodStyle.amber
    case "busy": return GoodStyle.red
    case "incognito": return GoodStyle.dim
    default: return Color(gpHex: 0x69737D)
    }
}

func goodThreatColor(_ level: String) -> Color {
    let lower = level.lowercased()
    if lower.contains("critical") || lower.contains("severe") || lower.contains("high") || lower.contains("red") {
        return GoodStyle.red
    }
    if lower.contains("elevated") || lower.contains("guarded") || lower.contains("orange") || lower.contains("amber") {
        return GoodStyle.amber
    }
    if lower.contains("low") || lower.contains("green") {
        return GoodStyle.green
    }
    return GoodStyle.blue
}

private func goodQuakeMag(_ hazard: GoodHazard) -> String {
    hazard.magnitude
}

// MARK: - Shared pieces

struct GoodMark: View {
    var height: CGFloat = 26

    var body: some View {
        Image("GPMark")
            .resizable()
            .scaledToFit()
            .frame(width: height, height: height)
            .accessibilityHidden(true)
    }
}

struct GoodBarButton: View {
    let symbol: String
    let label: String
    var badge: Int = 0
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack(alignment: .topTrailing) {
                Image(systemName: symbol)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                    .frame(width: 40, height: 40)
                    .background(GoodStyle.card2)
                    .clipShape(Circle())
                if badge > 0 {
                    Text(badge > 9 ? "9+" : "\(badge)")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 4)
                        .frame(minWidth: 17, minHeight: 17)
                        .background(GoodStyle.red)
                        .clipShape(Capsule())
                        .offset(x: 4, y: -2)
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

struct GoodDoneButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(GoodStyle.blue)
                .padding(.horizontal, 8)
                .frame(minHeight: 40)
        }
        .buttonStyle(.plain)
    }
}

struct GoodCard<Content: View>: View {
    var padding: CGFloat = 16
    var radius: CGFloat = 20
    @ViewBuilder var content: () -> Content

    var body: some View {
        content()
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(padding)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
    }
}

struct GoodPrimaryButton: View {
    let title: String
    var symbol: String? = nil
    var tint: Color = GoodStyle.blue
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let symbol {
                    Image(systemName: symbol).font(.system(size: 13, weight: .semibold))
                }
                Text(title).font(.system(size: 15, weight: .semibold))
            }
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(
                LinearGradient(
                    colors: [tint, tint.opacity(0.82)],
                    startPoint: .top,
                    endPoint: .bottom
                )
            )
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

struct GoodSecondaryButton: View {
    let title: String
    var symbol: String? = nil
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let symbol {
                    Image(systemName: symbol).font(.system(size: 13, weight: .semibold))
                }
                Text(title).font(.system(size: 15, weight: .semibold))
            }
            .foregroundStyle(GoodStyle.ink)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(GoodStyle.card2)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
    }
}

struct GoodSectionTitle: View {
    let title: String
    var trailing: String? = nil
    var action: (() -> Void)? = nil

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title)
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
            Spacer(minLength: 8)
            if let trailing, let action {
                Button(action: action) {
                    Text(trailing)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                }
                .buttonStyle(.plain)
            }
        }
    }
}

struct GoodShortcut: View {
    let title: String
    let subtitle: String
    let symbol: String
    let tint: Color
    var logo: String? = nil
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                if let logo {
                    Image(logo)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 42, height: 42)
                        .accessibilityHidden(true)
                } else {
                    Image(systemName: symbol)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(tint)
                        .frame(width: 38, height: 38)
                        .background(tint.opacity(0.16))
                        .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(1)
                    Text(subtitle)
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 118, alignment: .topLeading)
            .padding(14)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
    }
}

struct GoodEmptyLine: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 14))
            .foregroundStyle(GoodStyle.dim)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 6)
    }
}

// MARK: - Home

struct GoodHomeRoot: View {
    @ObservedObject var store: GoodHomeStore
    @ObservedObject private var prefs = GoodLayoutPrefs.shared
    let onClose: () -> Void

    @State private var showFullThreat = false
    @State private var showAllScreens = false
    @State private var showCardPicker = false
    @State private var showTabPicker = false
    @State private var editing = false
    @State private var draggedCard: String?

    private var data: GoodHomeData { store.data }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                topBar
                if editing { editBar }
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        ForEach(prefs.visibleCards) { card in
                            GoodEditableCard(card: card, prefs: prefs, editing: editing, dragged: $draggedCard) {
                                cardView(card)
                            }
                        }
                        footer
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 14)
                    .padding(.bottom, 36)
                }
                .refreshable { store.send(["type": "refresh"]) }
                GoodAppTabBar(selectedId: "home") { tab in
                    store.send(["type": "go", "path": tab.path])
                }
            }
            .overlay(alignment: .bottomTrailing) { pencilButton }
        }
        .sensoryFeedback(.selection, trigger: prefs.cards)
        .sensoryFeedback(.selection, trigger: editing)
        .sheet(isPresented: $showAllScreens) {
            GoodAllScreensSheet { tab in
                store.send(["type": "go", "path": tab.path])
            }
        }
        .sheet(isPresented: $showCardPicker) {
            pickerSheet(title: "Dashboard cards", subtitle: "Show, hide and reorder", onDone: { showCardPicker = false }) {
                GoodCardPickerView(prefs: prefs)
            }
        }
        .sheet(isPresented: $showTabPicker) {
            pickerSheet(title: "Bottom tabs", subtitle: "Home and Settings stay pinned", onDone: { showTabPicker = false }) {
                GoodTabPickerView(prefs: prefs)
            }
        }
    }

    private var lastUpdatedText: String {
        if data.state == "failed" {
            if data.updatedMs != nil { return "Offline · " + goodLastUpdatedText(data.updatedMs) }
            return "Offline"
        }
        if data.state == "waking" && data.updatedMs == nil { return "Waking the wire" }
        return goodLastUpdatedText(data.updatedMs)
    }

    private var topBar: some View {
        HStack(spacing: 8) {
            GoodMark()
            VStack(alignment: .leading, spacing: 1) {
                Text("Good Palantir")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                    .lineLimit(1)
                Text(lastUpdatedText)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            Spacer(minLength: 4)
            GoodBarButton(symbol: "magnifyingglass", label: "Search") {
                store.send(["type": "search"])
            }
            GoodBarButton(
                symbol: "bubble.left.and.bubble.right.fill",
                label: data.unread > 0 ? "Messages, \(data.unread) unread" : "Messages",
                badge: data.unread
            ) {
                store.send(["type": "messages"])
            }
            GoodBarButton(
                symbol: prefs.theme == "dark" ? "sun.max.fill" : "moon.fill",
                label: prefs.theme == "dark" ? "Switch to light mode" : "Switch to dark mode"
            ) {
                let next = prefs.toggleTheme()
                store.send(["type": "theme", "theme": next])
            }
            GoodBarButton(symbol: "square.grid.2x2.fill", label: "All screens") {
                showAllScreens = true
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private var editBar: some View {
        HStack(spacing: 8) {
            editChip("Tabs", symbol: "rectangle.bottomthird.inset.filled") { showTabPicker = true }
            editChip("Cards", symbol: "square.grid.2x2") { showCardPicker = true }
            editChip("Reset", symbol: "arrow.counterclockwise") {
                prefs.resetCards()
                prefs.resetTabs()
            }
            Spacer(minLength: 4)
            Text("Drag cards to reorder")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(GoodStyle.dim)
                .lineLimit(1)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(GoodStyle.panel)
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private func editChip(_ title: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: symbol).font(.system(size: 11, weight: .semibold))
                Text(title).font(.system(size: 13, weight: .semibold))
            }
            .foregroundStyle(GoodStyle.ink)
            .padding(.horizontal, 10)
            .frame(minHeight: 34)
            .background(GoodStyle.card2)
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    private var pencilButton: some View {
        Button {
            withAnimation(.spring(response: 0.35, dampingFraction: 0.82)) {
                editing.toggle()
                if !editing { draggedCard = nil }
            }
        } label: {
            Image(systemName: editing ? "checkmark" : "pencil")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 50, height: 50)
                .background(
                    LinearGradient(
                        colors: editing ? [GoodStyle.green, GoodStyle.green.opacity(0.82)] : [GoodStyle.blue, GoodStyle.blueDeep],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
                .clipShape(Circle())
                .shadow(color: .black.opacity(0.28), radius: 10, x: 0, y: 5)
        }
        .buttonStyle(.plain)
        .padding(.trailing, 16)
        .padding(.bottom, 76)
        .accessibilityLabel(editing ? "Done editing dashboard" : "Edit dashboard")
    }

    @ViewBuilder
    private func cardView(_ card: GoodDashboardCard) -> some View {
        switch card {
        case .threatSummary: threatSummaryCard
        case .quickActions: quickActions
        case .messages: if data.unread > 0 { messagesCard }
        case .counts: countsRow
        case .headlines: headlinesCard
        case .earthquakes: earthquakesCard
        case .marketsEconomy: marketsEconomyCard
        }
    }

    private var threatSummaryCard: some View {
        let level = data.threatLevel.trimmingCharacters(in: .whitespacesAndNewlines)
        let narrative = data.threatNarrative.trimmingCharacters(in: .whitespacesAndNewlines)
        let tint = goodThreatColor(level)
        let doom = data.doomsdayClock
        return GoodCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) {
                    Circle()
                        .fill(tint)
                        .frame(width: 9, height: 9)
                        .shadow(color: tint.opacity(0.65), radius: 5)
                    Text("THIELBOT'S THREAT SUMMARY")
                        .font(.system(size: 10, weight: .heavy))
                        .tracking(0.9)
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                    Spacer(minLength: 4)
                    if let doom {
                        GoodPill(text: "\(doom.secondsToMidnight)s to midnight", tint: GoodStyle.amber)
                    }
                }
                Text(level.isEmpty ? "Waiting for the wire" : level)
                    .font(.system(size: 30, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                    .minimumScaleFactor(0.7)
                    .lineLimit(2)
                if !narrative.isEmpty {
                    Text(narrative)
                        .font(.system(size: 15))
                        .foregroundStyle(GoodStyle.ink.opacity(0.9))
                        .lineSpacing(3)
                        .lineLimit(showFullThreat ? nil : 5)
                    if narrative.count > 220 {
                        Button {
                            withAnimation(.easeOut(duration: 0.2)) { showFullThreat.toggle() }
                        } label: {
                            Text(showFullThreat ? "Show less" : "Show more")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(GoodStyle.blue)
                                .frame(minHeight: 26)
                        }
                        .buttonStyle(.plain)
                    }
                } else if level.isEmpty {
                    Text("Good Palantir reads earthquakes, storms, wildfires, airspace and advisories. Refresh when the wire is quiet.")
                        .font(.system(size: 15))
                        .foregroundStyle(GoodStyle.dim)
                        .lineSpacing(3)
                }
                if !data.threatMeta.isEmpty {
                    Text(data.threatMeta)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(GoodStyle.dim)
                }
                if let doom {
                    Button {
                        GoodLinks.open(doom.sourceUrl)
                    } label: {
                        HStack(alignment: .top, spacing: 9) {
                            Image(systemName: "clock.fill")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(GoodStyle.amber)
                                .padding(.top, 2)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Doomsday Clock: \(doom.secondsToMidnight) seconds to midnight")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .multilineTextAlignment(.leading)
                                Text([
                                    doom.setDateText.isEmpty ? "" : "Set \(doom.setDateText)",
                                    doom.nextAnnouncementText.isEmpty ? "" : "Next \(doom.nextAnnouncementText)",
                                    doom.source,
                                ].filter { !$0.isEmpty }.joined(separator: " · "))
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.dim)
                                    .multilineTextAlignment(.leading)
                            }
                            Spacer(minLength: 4)
                            Image(systemName: "arrow.up.right")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(GoodStyle.dim)
                                .padding(.top, 3)
                        }
                        .padding(10)
                        .background(GoodStyle.amber.opacity(0.10))
                        .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
                if !data.webSources.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 7) {
                            ForEach(data.webSources.prefix(5)) { source in
                                Button {
                                    GoodLinks.open(source.url)
                                } label: {
                                    HStack(spacing: 4) {
                                        Image(systemName: "globe").font(.system(size: 10, weight: .semibold))
                                        Text(source.source.isEmpty ? source.title : source.source)
                                            .font(.system(size: 11, weight: .semibold))
                                            .lineLimit(1)
                                    }
                                    .foregroundStyle(GoodStyle.blue)
                                    .padding(.horizontal, 9)
                                    .frame(minHeight: 28)
                                    .background(GoodStyle.blue.opacity(0.12))
                                    .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                GoodPrimaryButton(title: "Ask ThielBot", symbol: "sparkles") {
                    store.send(["type": "thielbot"])
                }
                HStack(spacing: 10) {
                    GoodSecondaryButton(title: "Refresh", symbol: "arrow.clockwise") {
                        store.send(["type": "refresh"])
                    }
                    GoodSecondaryButton(title: "GPN news", symbol: "newspaper.fill") {
                        store.send(["type": "go", "path": "/news"])
                    }
                }
                .padding(.top, 1)
            }
        }
    }

    private var quickActions: some View {
        VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: "Quick actions")
            LazyVGrid(
                columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)],
                spacing: 10
            ) {
                GoodShortcut(
                    title: "Tools/Resources",
                    subtitle: "Tools and links",
                    symbol: "wrench.and.screwdriver.fill",
                    tint: GoodStyle.blue
                ) {
                    store.send(["type": "tools"])
                }
                GoodShortcut(
                    title: "ThielBot",
                    subtitle: "Ask the records",
                    symbol: "sparkles",
                    tint: GoodStyle.violet,
                    logo: "ThielBotLogo"
                ) {
                    store.send(["type": "thielbot"])
                }
                GoodShortcut(
                    title: "Batman Mode",
                    subtitle: data.cases == 1 ? "1 case" : "\(data.cases) cases",
                    symbol: "shield.lefthalf.filled",
                    tint: GoodStyle.green
                ) {
                    store.send(["type": "go", "path": "/batman/investigate"])
                }
                GoodShortcut(
                    title: "Settings",
                    subtitle: "Account and privacy",
                    symbol: "gearshape.fill",
                    tint: GoodStyle.amber
                ) {
                    store.send(["type": "go", "path": "/settings"])
                }
            }
        }
    }

    private var messagesCard: some View {
        GoodCard(padding: 14) {
            HStack(spacing: 12) {
                Image(systemName: "bubble.left.and.bubble.right.fill")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(GoodStyle.blue)
                    .frame(width: 42, height: 42)
                    .background(GoodStyle.blue.opacity(0.15))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Messages")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                    Text(data.unread == 1 ? "1 unread message" : "\(data.unread) unread messages")
                        .font(.system(size: 13))
                        .foregroundStyle(GoodStyle.dim)
                }
                Spacer(minLength: 6)
                Button {
                    store.send(["type": "messages"])
                } label: {
                    Text("Open")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 38)
                        .background(GoodStyle.blue.opacity(0.14))
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private var countsRow: some View {
        HStack(spacing: 10) {
            GoodCountPill(value: "\(data.cases)", label: "Cases", tint: GoodStyle.green) {
                store.send(["type": "go", "path": "/batman/investigate"])
            }
            GoodCountPill(value: "\(data.saved)", label: "Saved", tint: GoodStyle.amber) {
                store.send(["type": "go", "path": "/settings"])
            }
            GoodCountPill(value: "\(data.unread)", label: "Unread", tint: GoodStyle.blue) {
                store.send(["type": "messages"])
            }
        }
    }

    private var headlinesCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: "Headlines", trailing: "All of GPN") {
                store.send(["type": "go", "path": "/news"])
            }
            GoodCard(padding: 0) {
                if data.headlines.isEmpty {
                    GoodEmptyLine(text: "No headlines yet.")
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                } else {
                    VStack(spacing: 0) {
                        ForEach(data.headlines) { row in
                            Button {
                                GoodLinks.open(row.url)
                            } label: {
                                HStack(alignment: .top, spacing: 10) {
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(row.title)
                                            .font(.system(size: 15, weight: .semibold))
                                            .foregroundStyle(GoodStyle.ink)
                                            .multilineTextAlignment(.leading)
                                            .lineLimit(3)
                                        HStack(spacing: 5) {
                                            Text(row.source.isEmpty ? "GPN" : row.source)
                                                .font(.system(size: 12, weight: .medium))
                                                .foregroundStyle(GoodStyle.blue)
                                            if let ms = row.timeMs, ms > 0 {
                                                Text("· \(gpDateText(ms)) ago")
                                                    .font(.system(size: 12))
                                                    .foregroundStyle(GoodStyle.dim)
                                            }
                                        }
                                    }
                                    Spacer(minLength: 6)
                                    Image(systemName: "arrow.up.right")
                                        .font(.system(size: 11, weight: .semibold))
                                        .foregroundStyle(GoodStyle.dim)
                                        .padding(.top, 3)
                                }
                                .padding(.horizontal, 16)
                                .padding(.vertical, 13)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            if row.id != data.headlines.last?.id {
                                Rectangle()
                                    .fill(GoodStyle.line)
                                    .frame(height: 1)
                                    .padding(.leading, 16)
                            }
                        }
                    }
                }
            }
        }
    }

    private var earthquakesCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: "Earthquakes")
            GoodCard {
                VStack(alignment: .leading, spacing: 10) {
                    Text(data.hazards.isEmpty
                        ? "Nothing on the wire right now."
                        : "Recent earthquakes on the live feeds.")
                        .font(.system(size: 14))
                        .foregroundStyle(GoodStyle.dim)
                    if !data.hazards.isEmpty {
                        ForEach(data.hazards) { hazard in
                            HStack(spacing: 10) {
                                Text(hazard.magnitude.isEmpty ? "M —" : hazard.magnitude)
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(GoodStyle.amber)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(GoodStyle.amber.opacity(0.15))
                                    .clipShape(Capsule())
                                Text(hazard.title)
                                    .font(.system(size: 14, weight: .medium))
                                    .foregroundStyle(GoodStyle.ink)
                                    .lineLimit(2)
                                Spacer(minLength: 6)
                                if let ms = hazard.timeMs, ms > 0 {
                                    Text(gpDateText(ms))
                                        .font(.system(size: 11))
                                        .foregroundStyle(GoodStyle.dim)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private var marketsEconomyCard: some View {
        let indicators = data.economy?.indicators ?? []
        let markets = data.markets
        let gas = data.gas
        return VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: "Markets & Economy")
            GoodCard {
                VStack(alignment: .leading, spacing: 12) {
                    if markets.isEmpty && gas == nil && indicators.isEmpty {
                        Text("Economic data is not available right now.")
                            .font(.system(size: 14))
                            .foregroundStyle(GoodStyle.dim)
                    }
                    if !markets.isEmpty {
                        VStack(spacing: 7) {
                            ForEach(markets) { quote in
                                HStack(spacing: 8) {
                                    Text(quote.symbol)
                                        .font(.system(size: 13, weight: .bold))
                                        .foregroundStyle(GoodStyle.ink)
                                    Spacer(minLength: 4)
                                    Text(quote.price)
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(GoodStyle.ink)
                                        .monospacedDigit()
                                    if !quote.change.isEmpty {
                                        Text(quote.change)
                                            .font(.system(size: 12, weight: .semibold))
                                            .foregroundStyle(quote.positive ? GoodStyle.green : GoodStyle.red)
                                            .monospacedDigit()
                                    }
                                }
                            }
                        }
                    }
                    if let gas {
                        HStack(spacing: 8) {
                            Image(systemName: "fuelpump.fill")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(GoodStyle.amber)
                            Text("US gasoline average")
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(GoodStyle.ink)
                            Spacer(minLength: 4)
                            Text(gas.national)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                            if !gas.weekEnding.isEmpty {
                                Text(gas.weekEnding)
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.dim)
                                    .lineLimit(1)
                            }
                        }
                    }
                    if !indicators.isEmpty {
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                            ForEach(indicators) { row in
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(row.label)
                                        .font(.system(size: 11, weight: .medium))
                                        .foregroundStyle(GoodStyle.dim)
                                        .lineLimit(1)
                                        .minimumScaleFactor(0.75)
                                    Text(row.display)
                                        .font(.system(size: 19, weight: .bold))
                                        .foregroundStyle(GoodStyle.ink)
                                        .monospacedDigit()
                                    if !row.date.isEmpty {
                                        Text(row.date)
                                            .font(.system(size: 10))
                                            .foregroundStyle(GoodStyle.dim)
                                            .lineLimit(1)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(10)
                                .background(GoodStyle.card2)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                        }
                    }
                    if let economy = data.economy, !economy.source.isEmpty {
                        Button {
                            GoodLinks.open(economy.sourceUrl)
                        } label: {
                            Text(economy.source)
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(GoodStyle.blue)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private var footer: some View {
        VStack(spacing: 7) {
            HStack(spacing: 6) {
                GoodMark(height: 16)
                Text("Good Palantir")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 6)
        }
    }

    private func pickerSheet<Content: View>(
        title: String,
        subtitle: String,
        onDone: @escaping () -> Void,
        @ViewBuilder content: () -> Content
    ) -> some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodSheetHeader(title: title, subtitle: subtitle, onDone: onDone)
                content()
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }
}

private struct GoodAvatars {
    // Kept only for the old reference; new views use GoodAvatar directly.
}

private struct GoodEditableCard<Content: View>: View {
    let card: GoodDashboardCard
    @ObservedObject var prefs: GoodLayoutPrefs
    let editing: Bool
    @Binding var dragged: String?
    @ViewBuilder var content: () -> Content

    var body: some View {
        Group {
            if editing {
                content()
                    .goodWiggle(true)
                    .overlay(alignment: .topTrailing) {
                        Button {
                            prefs.setCardHidden(card.rawValue, hidden: true)
                        } label: {
                            Image(systemName: "minus.circle.fill")
                                .font(.system(size: 23, weight: .semibold))
                                .foregroundStyle(GoodStyle.red, .white)
                                .shadow(color: .black.opacity(0.25), radius: 3, x: 0, y: 1)
                        }
                        .buttonStyle(.plain)
                        .padding(8)
                        .accessibilityLabel("Hide \(card.title)")
                    }
                    .overlay(alignment: .bottomTrailing) {
                        Image(systemName: "line.3.horizontal")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(GoodStyle.dim)
                            .padding(8)
                            .background(GoodStyle.card.opacity(0.9))
                            .clipShape(Circle())
                            .padding(8)
                            .accessibilityHidden(true)
                    }
                    .onDrag {
                        dragged = card.rawValue
                        return NSItemProvider(object: card.rawValue as NSString)
                    }
                    .onDrop(
                        of: [UTType.text],
                        delegate: GoodCardDropDelegate(target: card, prefs: prefs, dragged: $dragged)
                    )
            } else {
                content()
            }
        }
    }
}

private struct GoodCardDropDelegate: DropDelegate {
    let target: GoodDashboardCard
    let prefs: GoodLayoutPrefs
    @Binding var dragged: String?

    func dropEntered(info: DropInfo) {
        guard let moving = dragged, moving != target.rawValue else { return }
        withAnimation(.spring(response: 0.35, dampingFraction: 0.82)) {
            prefs.moveCard(moving, before: target.rawValue)
        }
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        DropProposal(operation: .move)
    }

    func performDrop(info: DropInfo) -> Bool {
        dragged = nil
        return true
    }
}

struct GoodCountPill: View {
    let value: String
    let label: String
    let tint: Color
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 2) {
                Text(value)
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(tint)
                Text(label)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                    .textCase(.uppercase)
                    .tracking(0.5)
            }
            .frame(maxWidth: .infinity, minHeight: 70)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
    }
}

struct GoodTabBar: View {
    let selected: Int
    let onSelect: (Int) -> Void

    private let items: [(symbol: String, label: String)] = [
        ("house.fill", "Home"),
        ("map.fill", "Maps"),
        ("newspaper.fill", "News"),
        ("shield.lefthalf.filled", "Batman"),
        ("person.crop.circle.fill", "Account"),
    ]

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                Button {
                    onSelect(index)
                } label: {
                    VStack(spacing: 3) {
                        Image(systemName: item.symbol)
                            .font(.system(size: 19, weight: index == selected ? .semibold : .regular))
                            .foregroundStyle(index == selected ? GoodStyle.blue : GoodStyle.dim)
                        Text(item.label)
                            .font(.system(size: 10, weight: index == selected ? .semibold : .medium))
                            .foregroundStyle(index == selected ? GoodStyle.blue : GoodStyle.dim)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(item.label)
                .accessibilityAddTraits(index == selected ? [.isSelected] : [])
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

// MARK: - Tools and Resources

struct GoodToolsRoot: View {
    @ObservedObject var store: GoodToolsStore
    let onClose: () -> Void

    @State private var query = ""
    @State private var expanded: Set<String> = []
    @AppStorage("goodpalantir.tools.favorites.v1") private var favoritesRaw = ""
    @State private var category = 0

    private let categories = ["All", "Favorites", "Tracking", "Maps", "Media", "Search", "Other"]

    private var data: GoodToolsData { store.data }

    private var favorites: Set<String> {
        Set(favoritesRaw.split(separator: ",").map(String.init))
    }

    private func toggleFavorite(_ id: String) {
        var next = favorites
        if next.contains(id) { next.remove(id) } else { next.insert(id) }
        favoritesRaw = next.sorted().joined(separator: ",")
    }

    private func categoryOf(_ tool: GoodTool) -> String {
        let id = "\(tool.id) \(tool.title)".lowercased()
        if id.contains("adsb") || id.contains("aircraft") || id.contains("flight") || id.contains("radio") || id.contains("ship") || id.contains("marine") || id.contains("antenna") || id.contains("gps") || id.contains("satellite") {
            return "Tracking"
        }
        if id.contains("map") || id.contains("nuke") || id.contains("missile") || id.contains("rail") || id.contains("geofind") || id.contains("earth") {
            return "Maps"
        }
        if id.contains("forensics") || id.contains("video") || id.contains("youtube") || id.contains("photo") || id.contains("image") || id.contains("media") {
            return "Media"
        }
        if id.contains("search") || id.contains("dork") {
            return "Search"
        }
        return "Other"
    }

    private var visibleTools: [GoodTool] {
        tools.filter { tool in
            switch category {
            case 1: return favorites.contains(tool.id)
            case 2: return categoryOf(tool) == "Tracking"
            case 3: return categoryOf(tool) == "Maps"
            case 4: return categoryOf(tool) == "Media"
            case 5: return categoryOf(tool) == "Search"
            case 6: return categoryOf(tool) == "Other"
            default: return true
            }
        }
    }

    private var needle: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    private var tools: [GoodTool] {
        guard !needle.isEmpty else { return data.tools }
        return data.tools.filter { "\($0.title) \($0.desc)".lowercased().contains(needle) }
    }

    private var sections: [GoodSection] {
        guard !needle.isEmpty else { return data.sections }
        return data.sections.compactMap { section in
            if section.title.lowercased().contains(needle) { return section }
            let links = section.links.filter { "\($0.name) \($0.desc)".lowercased().contains(needle) }
            if links.isEmpty { return nil }
            return GoodSection(id: section.id, title: section.title, links: links, raw: section.raw)
        }
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                topBar
                searchField
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .padding(.bottom, 4)
                GoodSegmentedBar(items: categories, selection: $category)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 6)
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        toolsSection
                        resourcesSection
                        Text("Tools open on their own site or in this app. Links open in Safari.")
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                            .padding(.horizontal, 4)
                            .padding(.top, 2)
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .padding(.bottom, 28)
                }
                .scrollDismissesKeyboard(.interactively)
            }
        }
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            GoodMark()
            VStack(alignment: .leading, spacing: 1) {
                Text("Tools/Resources")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("\(data.tools.count) tools · \(data.sections.count) link groups")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
            }
            Spacer(minLength: 8)
            GoodDoneButton(title: "Done", action: onClose)
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(GoodStyle.dim)
            TextField("Search tools and links", text: $query)
                .textFieldStyle(.plain)
                .foregroundStyle(GoodStyle.ink)
                .tint(GoodStyle.blue)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(GoodStyle.dim)
                        .frame(width: 34, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.leading, 12)
        .padding(.trailing, 4)
        .frame(minHeight: 46)
        .background(GoodStyle.card2)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(GoodStyle.line, lineWidth: 1)
        )
    }

    private var toolsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: category == 1 ? "Favorites" : "Tools", trailing: needle.isEmpty && category == 0 ? nil : "\(visibleTools.count) shown")
            if visibleTools.isEmpty {
                GoodCard { GoodEmptyLine(text: category == 1 ? "No favorites yet. Tap the star on a tool to keep it here." : "No tools match that search.") }
            } else {
                ForEach(visibleTools) { tool in
                    HStack(spacing: 2) {
                        Button {
                            open(tool)
                        } label: {
                            HStack(spacing: 12) {
                                Image(systemName: toolSymbol(tool))
                                    .font(.system(size: 17, weight: .semibold))
                                    .foregroundStyle(toolTint(tool))
                                    .frame(width: 42, height: 42)
                                    .background(toolTint(tool).opacity(0.15))
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(tool.title)
                                        .font(.system(size: 15, weight: .semibold))
                                        .foregroundStyle(GoodStyle.ink)
                                        .lineLimit(1)
                                    Text(tool.desc)
                                        .font(.system(size: 13))
                                        .foregroundStyle(GoodStyle.dim)
                                        .lineLimit(2)
                                        .multilineTextAlignment(.leading)
                                }
                                Spacer(minLength: 4)
                                Image(systemName: tool.isForensics ? "chevron.right" : "arrow.up.right")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            .padding(.leading, 14)
                            .padding(.vertical, 14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        Button {
                            toggleFavorite(tool.id)
                        } label: {
                            Image(systemName: favorites.contains(tool.id) ? "star.fill" : "star")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(favorites.contains(tool.id) ? GoodStyle.amber : GoodStyle.dim)
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(favorites.contains(tool.id) ? "Remove \(tool.title) from favorites" : "Add \(tool.title) to favorites")
                        .padding(.trailing, 6)
                    }
                    .background(GoodStyle.card)
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .strokeBorder(GoodStyle.line, lineWidth: 1)
                    )
                }
            }
        }
    }

    private var resourcesSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            GoodSectionTitle(title: "Resources", trailing: needle.isEmpty ? nil : "\(sections.count) groups")
            if sections.isEmpty {
                GoodCard { GoodEmptyLine(text: "No links match that search.") }
            } else {
                ForEach(sections) { section in
                    VStack(spacing: 0) {
                        Button {
                            toggle(section.id)
                        } label: {
                            HStack(spacing: 8) {
                                Text(section.title.replacingOccurrences(
                                    of: "^[^A-Za-z0-9]+",
                                    with: "",
                                    options: .regularExpression
                                ))
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                                .multilineTextAlignment(.leading)
                                Spacer(minLength: 6)
                                Text("\(section.links.count)")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(GoodStyle.dim)
                                Image(systemName: isOpen(section.id) ? "chevron.up" : "chevron.down")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 14)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        if isOpen(section.id) {
                            Rectangle().fill(GoodStyle.line).frame(height: 1)
                            ForEach(section.links) { link in
                                Button {
                                    GoodLinks.open(link.url)
                                } label: {
                                    HStack(alignment: .top, spacing: 10) {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(link.name)
                                                .font(.system(size: 14, weight: .semibold))
                                                .foregroundStyle(GoodStyle.ink)
                                                .multilineTextAlignment(.leading)
                                            if !link.desc.isEmpty {
                                                Text(link.desc)
                                                    .font(.system(size: 12))
                                                    .foregroundStyle(GoodStyle.dim)
                                                    .lineLimit(2)
                                                    .multilineTextAlignment(.leading)
                                            }
                                        }
                                        Spacer(minLength: 6)
                                        Image(systemName: "arrow.up.right")
                                            .font(.system(size: 11, weight: .semibold))
                                            .foregroundStyle(GoodStyle.dim)
                                            .padding(.top, 2)
                                    }
                                    .padding(.horizontal, 16)
                                    .padding(.vertical, 11)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                if link.id != section.links.last?.id {
                                    Rectangle()
                                        .fill(GoodStyle.line)
                                        .frame(height: 1)
                                        .padding(.leading, 16)
                                }
                            }
                        }
                    }
                    .background(GoodStyle.card)
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .strokeBorder(GoodStyle.line, lineWidth: 1)
                    )
                }
            }
        }
    }

    private func isOpen(_ id: String) -> Bool {
        !needle.isEmpty || expanded.contains(id)
    }

    private func toggle(_ id: String) {
        if expanded.contains(id) {
            expanded.remove(id)
        } else {
            expanded.insert(id)
        }
    }

    private func open(_ tool: GoodTool) {
        if tool.isForensics {
            store.send(["type": "forensics"])
            return
        }
        let target = tool.embedUrl.isEmpty ? tool.apiDocsUrl : tool.embedUrl
        GoodLinks.open(target)
    }

    private func toolSymbol(_ tool: GoodTool) -> String {
        if tool.isForensics { return "waveform.and.magnifyingglass" }
        let id = "\(tool.id) \(tool.title)".lowercased()
        if id.contains("adsb") || id.contains("aircraft") || id.contains("flight") { return "airplane" }
        if id.contains("map") { return "map.fill" }
        if id.contains("nuke") || id.contains("missile") { return "bolt.fill" }
        if id.contains("search") || id.contains("dork") { return "magnifyingglass" }
        if id.contains("radio") || id.contains("sonde") { return "antenna.radiowaves.left.and.right" }
        if id.contains("weather") || id.contains("ventusky") { return "cloud.sun.fill" }
        if id.contains("video") || id.contains("youtube") { return "play.rectangle.fill" }
        if id.contains("land") || id.contains("native") { return "globe.americas.fill" }
        return "safari.fill"
    }

    private func toolTint(_ tool: GoodTool) -> Color {
        if tool.isForensics { return GoodStyle.green }
        let id = "\(tool.id) \(tool.title)".lowercased()
        if id.contains("adsb") || id.contains("aircraft") { return GoodStyle.blue }
        if id.contains("nuke") || id.contains("missile") { return GoodStyle.red }
        if id.contains("map") { return GoodStyle.amber }
        return GoodStyle.violet
    }
}

// MARK: - ThielBot

struct GoodCitation: Identifiable, Equatable {
    let id: String
    let title: String
    let url: String
    let source: String
}

struct GoodChatTurn: Identifiable, Equatable {
    let id: String
    let mine: Bool
    let text: String
    let cites: [GoodCitation]
}

final class GoodThielBotStore: ObservableObject {
    let apiBase: String
    @Published var turns: [GoodChatTurn] = []
    @Published var pending = false

    init(apiBase: String) {
        let trimmed = apiBase.trimmingCharacters(in: .whitespacesAndNewlines)
        self.apiBase = trimmed.isEmpty ? "https://supermap-api.onrender.com" : trimmed
    }

    @MainActor
    func ask(_ raw: String) {
        let question = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !question.isEmpty, !pending else { return }
        turns.append(GoodChatTurn(id: UUID().uuidString, mine: true, text: question, cites: []))
        pending = true
        let base = apiBase.hasSuffix("/") ? String(apiBase.dropLast()) : apiBase
        guard let url = URL(string: base + "/api/desk/ask") else {
            pending = false
            turns.append(GoodChatTurn(id: UUID().uuidString, mine: false, text: "The desk address is not valid.", cites: []))
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 25
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["question": question, "k": 10])

        Task { [weak self] in
            var answer = ""
            var cites: [GoodCitation] = []
            var failed = false
            do {
                let (data, response) = try await URLSession.shared.data(for: request)
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
                answer = gpString(json["answer"]).trimmingCharacters(in: .whitespacesAndNewlines)
                if status < 200 || status >= 300 || answer.isEmpty {
                    failed = true
                } else {
                    let rows = Array((json["cited"] as? [[String: Any]] ?? []).prefix(8))
                    cites = rows.enumerated().map { index, row in
                        GoodCitation(
                            id: "cite-\(index)-\(gpString(row["id"]))",
                            title: gpString(row["title"]).isEmpty ? "Record" : gpString(row["title"]),
                            url: gpString(row["url"]),
                            source: gpString(row["source"])
                        )
                    }
                }
            } catch {
                failed = true
            }
            await MainActor.run {
                guard let self else { return }
                self.pending = false
                if failed {
                    self.turns.append(GoodChatTurn(
                        id: UUID().uuidString,
                        mine: false,
                        text: "The desk did not answer. Try again in a moment.",
                        cites: []
                    ))
                } else {
                    self.turns.append(GoodChatTurn(
                        id: UUID().uuidString,
                        mine: false,
                        text: answer,
                        cites: cites
                    ))
                }
            }
        }
    }
}

struct GoodThielBotRoot: View {
    @ObservedObject var store: GoodThielBotStore
    let onClose: () -> Void

    @State private var draft = ""
    @FocusState private var focused: Bool

    private let starters = [
        "What changed in Ukraine this week?",
        "Which sources reported the latest strikes?",
        "Where is the highest risk place in the records?",
    ]

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                topBar
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 20) {
                            if store.turns.isEmpty { emptyState }
                            ForEach(store.turns) { turn in
                                GoodTurnView(turn: turn)
                            }
                            if store.pending { thinkingRow }
                            Color.clear.frame(height: 1).id("thielbot-bottom")
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 18)
                        .padding(.bottom, 20)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .onChange(of: store.turns.count) { _ in
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo("thielbot-bottom", anchor: .bottom)
                        }
                    }
                    .onChange(of: store.pending) { _ in
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo("thielbot-bottom", anchor: .bottom)
                        }
                    }
                }
                composer
            }
        }
    }

    private var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !store.pending
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            Image(systemName: "sparkle")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 34, height: 34)
                .background(
                    LinearGradient(
                        colors: [GoodStyle.violet, Color(gpHex: 0x4E36C9)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
            VStack(alignment: .leading, spacing: 1) {
                Text("ThielBot")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Answers from published records")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
            }
            Spacer(minLength: 8)
            GoodDoneButton(title: "Done", action: onClose)
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private var emptyState: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                Text("What do you want to know?")
                    .font(.system(size: 28, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Ask about a place, a person, a source or a theater. Every answer cites the published records it was read from.")
                    .font(.system(size: 15))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(3)
            }
            VStack(spacing: 8) {
                ForEach(starters, id: \.self) { starter in
                    Button {
                        send(starter)
                    } label: {
                        HStack(spacing: 8) {
                            Text(starter)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundStyle(GoodStyle.ink)
                                .multilineTextAlignment(.leading)
                            Spacer(minLength: 6)
                            Image(systemName: "arrow.up.right")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 13)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .strokeBorder(GoodStyle.line, lineWidth: 1)
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.top, 8)
    }

    private var thinkingRow: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "sparkle")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(GoodStyle.blue)
                .frame(width: 28, height: 28)
                .background(GoodStyle.card2)
                .clipShape(Circle())
            HStack(spacing: 8) {
                ProgressView()
                    .controlSize(.small)
                    .tint(GoodStyle.dim)
                Text("Reading the records")
                    .font(.system(size: 14))
                    .foregroundStyle(GoodStyle.dim)
            }
            .padding(.top, 4)
        }
    }

    private var composer: some View {
        VStack(spacing: 0) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Ask about published records", text: $draft, axis: .vertical)
                    .lineLimit(1...5)
                    .textFieldStyle(.plain)
                    .foregroundStyle(GoodStyle.ink)
                    .tint(GoodStyle.blue)
                    .focused($focused)
                    .submitLabel(.send)
                    .onSubmit { send(draft) }
                    .padding(.vertical, 10)
                Button {
                    send(draft)
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 34, height: 34)
                        .background(canSend ? GoodStyle.blue : GoodStyle.card2)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .disabled(!canSend)
                .accessibilityLabel("Send")
            }
            .padding(.leading, 14)
            .padding(.trailing, 6)
            .padding(.vertical, 4)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
            .padding(.horizontal, 12)
            .padding(.top, 8)
            .padding(.bottom, 8)
        }
        .background(GoodStyle.panel.ignoresSafeArea(edges: .bottom))
    }

    private func send(_ raw: String) {
        let question = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !question.isEmpty, !store.pending else { return }
        draft = ""
        store.ask(question)
    }
}

private struct GoodTurnView: View {
    let turn: GoodChatTurn

    var body: some View {
        if turn.mine {
            HStack {
                Spacer(minLength: 48)
                Text(turn.text)
                    .font(.system(size: 16))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 15)
                    .padding(.vertical, 11)
                    .background(
                        LinearGradient(
                            colors: [GoodStyle.blue, GoodStyle.blueDeep],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    )
                    .clipShape(UnevenRoundedRectangle(
                        cornerRadii: RectangleCornerRadii(
                            topLeading: 20,
                            bottomLeading: 20,
                            bottomTrailing: 6,
                            topTrailing: 20
                        ),
                        style: .continuous
                    ))
            }
        } else {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "sparkle")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(GoodStyle.blue)
                    .frame(width: 28, height: 28)
                    .background(GoodStyle.card2)
                    .clipShape(Circle())
                VStack(alignment: .leading, spacing: 10) {
                    Text(turn.text)
                        .font(.system(size: 16))
                        .foregroundStyle(GoodStyle.ink)
                        .lineSpacing(4)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if !turn.cites.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("READ FROM")
                                .font(.system(size: 10, weight: .heavy))
                                .tracking(1)
                                .foregroundStyle(GoodStyle.dim)
                            ForEach(turn.cites) { cite in
                                GoodCitationButton(cite: cite)
                            }
                        }
                    }
                }
            }
        }
    }
}

private struct GoodCitationButton: View {
    let cite: GoodCitation

    var body: some View {
        Button {
            GoodLinks.open(cite.url)
        } label: {
            HStack(spacing: 8) {
                Image(systemName: "link")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(GoodStyle.blue)
                VStack(alignment: .leading, spacing: 1) {
                    Text(cite.title)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(1)
                    if !cite.source.isEmpty {
                        Text(cite.source)
                            .font(.system(size: 11))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 4)
                Image(systemName: "arrow.up.right")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .disabled(cite.url.isEmpty)
    }
}

// MARK: - Messenger

struct GoodAvatar: View {
    let emoji: String
    var size: CGFloat = 48
    var presence: String = ""

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Text(emoji.isEmpty ? "◈" : emoji)
                .font(.system(size: size * 0.48))
                .frame(width: size, height: size)
                .background(
                    LinearGradient(
                        colors: [GoodStyle.card2, GoodStyle.card],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(GoodStyle.line, lineWidth: 1))
            if !presence.isEmpty {
                Circle()
                    .fill(goodPresenceColor(presence))
                    .frame(width: size * 0.27, height: size * 0.27)
                    .overlay(Circle().strokeBorder(GoodStyle.bg, lineWidth: 2))
            }
        }
    }
}

private func goodThreadStamp(_ ms: Double) -> String {
    let date = Date(timeIntervalSince1970: ms / 1000)
    if Calendar.current.isDateInToday(date) {
        return date.formatted(date: .omitted, time: .shortened)
    }
    return date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
}

struct GoodMessengerRoot: View {
    @ObservedObject var store: GoodMessengerStore
    let onClose: () -> Void

    @State private var query = ""
    @State private var draft = ""
    @FocusState private var composerFocused: Bool

    private var data: GoodMessengerData { store.data }

    private var active: GoodConversation? {
        guard let id = data.activeId, !id.isEmpty else { return nil }
        return data.conversations.first { $0.id == id }
    }

    private var rendered: [GoodMessage] {
        // The page already drops messages past their timer before sending them.
        data.messages
    }

    private var filteredConversations: [GoodConversation] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !needle.isEmpty else { return data.conversations }
        return data.conversations.filter {
            "\($0.name) \($0.handle) \($0.lastBody) \($0.tagline)".lowercased().contains(needle)
        }
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                header
                if active != nil {
                    thread
                } else {
                    list
                }
            }
        }
        .onChange(of: data.activeId) { next in
            draft = ""
            if next != nil {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                    composerFocused = true
                }
            } else {
                composerFocused = false
            }
        }
    }

    private var header: some View {
        HStack(spacing: 10) {
            if let active {
                Button {
                    store.send(["type": "back"])
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .frame(width: 40, height: 40)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Chats")
                GoodAvatar(emoji: active.emoji, size: 38, presence: active.presence)
                VStack(alignment: .leading, spacing: 1) {
                    Text(active.name)
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(1)
                    HStack(spacing: 5) {
                        Circle()
                            .fill(goodPresenceColor(active.presence))
                            .frame(width: 6, height: 6)
                        Text(goodPresenceLabel(active.presence))
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 6)
                GoodBarButton(symbol: "xmark", label: "Close Messenger") {
                    onClose()
                }
            } else {
                GoodMark()
                VStack(alignment: .leading, spacing: 1) {
                    Text("Messages")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    Text("Good Palantir Messenger")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(GoodStyle.dim)
                }
                Spacer(minLength: 6)
                GoodBarButton(symbol: "xmark", label: "Close Messenger") {
                    onClose()
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private var list: some View {
        VStack(spacing: 0) {
            searchField
                .padding(.horizontal, 14)
                .padding(.top, 10)
                .padding(.bottom, 8)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if data.searching {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.small).tint(GoodStyle.dim)
                            Text("Looking for people")
                                .font(.system(size: 13))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                    }
                    if !data.people.isEmpty {
                        Text("PEOPLE")
                            .font(.system(size: 10, weight: .heavy))
                            .tracking(1)
                            .foregroundStyle(GoodStyle.dim)
                            .padding(.horizontal, 16)
                            .padding(.top, 8)
                            .padding(.bottom, 4)
                        ForEach(data.people) { person in
                            Button {
                                store.send([
                                    "type": "openPerson",
                                    "person": person.payload,
                                ])
                            } label: {
                                HStack(spacing: 12) {
                                    GoodAvatar(emoji: person.emoji, size: 44)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(person.displayName)
                                            .font(.system(size: 15, weight: .semibold))
                                            .foregroundStyle(GoodStyle.ink)
                                            .lineLimit(1)
                                        if !person.handle.isEmpty {
                                            Text(person.handle)
                                                .font(.system(size: 12))
                                                .foregroundStyle(GoodStyle.dim)
                                                .lineLimit(1)
                                        }
                                    }
                                    Spacer(minLength: 6)
                                    Image(systemName: "message.fill")
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(GoodStyle.blue)
                                }
                                .padding(.horizontal, 16)
                                .padding(.vertical, 10)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    if data.conversations.isEmpty && data.people.isEmpty && !data.searching {
                        emptyList
                    } else if !data.conversations.isEmpty {
                        Text("CHATS")
                            .font(.system(size: 10, weight: .heavy))
                            .tracking(1)
                            .foregroundStyle(GoodStyle.dim)
                            .padding(.horizontal, 16)
                            .padding(.top, 10)
                            .padding(.bottom, 4)
                    }
                    ForEach(filteredConversations) { row in
                        Button {
                            store.send(["type": "select", "conversationId": row.id])
                        } label: {
                            HStack(spacing: 12) {
                                GoodAvatar(emoji: row.emoji, size: 52, presence: row.presence)
                                VStack(alignment: .leading, spacing: 3) {
                                    HStack(spacing: 6) {
                                        Text(row.name)
                                            .font(.system(size: 16, weight: .semibold))
                                            .foregroundStyle(GoodStyle.ink)
                                            .lineLimit(1)
                                        if let ms = row.updatedMs, ms > 0 {
                                            Text(gpDateText(ms))
                                                .font(.system(size: 12))
                                                .foregroundStyle(GoodStyle.dim)
                                        }
                                        Spacer(minLength: 4)
                                        if row.unread > 0 {
                                            Circle()
                                                .fill(GoodStyle.blue)
                                                .frame(width: 10, height: 10)
                                        }
                                    }
                                    Text(row.lastBody.isEmpty
                                        ? (row.tagline.isEmpty ? row.handle : row.tagline)
                                        : row.lastBody)
                                        .font(.system(size: 14, weight: row.unread > 0 ? .medium : .regular))
                                        .foregroundStyle(row.unread > 0 ? GoodStyle.ink : GoodStyle.dim)
                                        .lineLimit(2)
                                        .multilineTextAlignment(.leading)
                                }
                            }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 11)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                    if !filteredConversations.isEmpty {
                        Text(needleLine)
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                            .padding(.horizontal, 16)
                            .padding(.top, 14)
                    }
                }
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .task(id: query) {
            let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty {
                DispatchQueue.main.async { store.send(["type": "clearPeople"]) }
                return
            }
            try? await Task.sleep(nanoseconds: 280_000_000)
            if Task.isCancelled { return }
            DispatchQueue.main.async { store.send(["type": "searchPeople", "query": text]) }
        }
    }

    private var needleLine: String {
        if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return "Messages are kept in your account. Tap a chat to read it."
        }
        return "Search by name or handle to find more people."
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(GoodStyle.dim)
            TextField("Search people and chats", text: $query)
                .textFieldStyle(.plain)
                .foregroundStyle(GoodStyle.ink)
                .tint(GoodStyle.blue)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(GoodStyle.dim)
                        .frame(width: 34, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.leading, 12)
        .padding(.trailing, 4)
        .frame(minHeight: 44)
        .background(GoodStyle.card2)
        .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .strokeBorder(GoodStyle.line, lineWidth: 1)
        )
    }

    private var emptyList: some View {
        VStack(spacing: 14) {
            Image(systemName: "bubble.left.and.bubble.right")
                .font(.system(size: 30, weight: .light))
                .foregroundStyle(GoodStyle.blue)
                .frame(width: 74, height: 74)
                .background(GoodStyle.card)
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(GoodStyle.line, lineWidth: 1))
            Text("No messages yet")
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
            Text("Search for someone by name or handle, then start a chat. Your conversations show up here.")
                .font(.system(size: 14))
                .foregroundStyle(GoodStyle.dim)
                .multilineTextAlignment(.center)
                .lineSpacing(3)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 32)
        .padding(.top, 56)
    }

    private var thread: some View {
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 6) {
                        if rendered.isEmpty {
                            Text("This is the start of the conversation. Say hello.")
                                .font(.system(size: 13))
                                .foregroundStyle(GoodStyle.dim)
                                .frame(maxWidth: .infinity)
                                .padding(.top, 30)
                        }
                        ForEach(rendered) { message in
                            GoodBubbleRow(message: message, showStamp: showStamp(for: message))
                                .id(message.id)
                        }
                        Color.clear.frame(height: 1).id("thread-bottom")
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 14)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: rendered.count) { _ in
                    withAnimation(.easeOut(duration: 0.2)) {
                        proxy.scrollTo("thread-bottom", anchor: .bottom)
                    }
                }
                .onAppear {
                    proxy.scrollTo("thread-bottom", anchor: .bottom)
                }
            }
            if !data.error.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.amber)
                    Text(data.error)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(2)
                    Spacer(minLength: 4)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(GoodStyle.amber.opacity(0.12))
                .overlay(alignment: .top) {
                    Rectangle().fill(GoodStyle.line).frame(height: 1)
                }
            }
            composer
        }
    }

    private func showStamp(for message: GoodMessage) -> Bool {
        guard let now = message.createdMs, now > 0 else { return false }
        guard let index = rendered.firstIndex(of: message) else { return false }
        if index == 0 { return true }
        let before = rendered[index - 1].createdMs ?? 0
        return abs(now - before) > 6 * 60 * 1000
    }

    private var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var composer: some View {
        VStack(spacing: 0) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Message", text: $draft, axis: .vertical)
                    .lineLimit(1...5)
                    .textFieldStyle(.plain)
                    .foregroundStyle(GoodStyle.ink)
                    .tint(GoodStyle.blue)
                    .focused($composerFocused)
                    .submitLabel(.send)
                    .onSubmit { sendDraft() }
                    .padding(.vertical, 9)
                Button {
                    sendDraft()
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 32, height: 32)
                        .background(canSend ? GoodStyle.blue : GoodStyle.card2)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .disabled(!canSend)
                .accessibilityLabel("Send")
            }
            .padding(.leading, 14)
            .padding(.trailing, 5)
            .padding(.vertical, 4)
            .background(GoodStyle.card)
            .clipShape(Capsule())
            .overlay(
                Capsule().strokeBorder(GoodStyle.line, lineWidth: 1)
            )
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
        }
        .background(GoodStyle.panel.ignoresSafeArea(edges: .bottom))
    }

    private func sendDraft() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draft = ""
        store.send(["type": "send", "text": text])
    }
}

private struct GoodBubbleRow: View {
    let message: GoodMessage
    let showStamp: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            if showStamp, let ms = message.createdMs, ms > 0 {
                Text(goodThreadStamp(ms))
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
                    .frame(maxWidth: .infinity, alignment: .center)
                    .padding(.top, 6)
            }
            HStack {
                if message.mine { Spacer(minLength: 56) }
                VStack(alignment: message.mine ? .trailing : .leading, spacing: 5) {
                    if let raw = message.mediaUrl, let url = URL(string: raw) {
                        AsyncImage(url: url) { phase in
                            switch phase {
                            case .success(let image):
                                image.resizable().scaledToFill()
                            default:
                                RoundedRectangle(cornerRadius: 16, style: .continuous)
                                    .fill(GoodStyle.card2)
                                    .frame(width: 200, height: 150)
                            }
                        }
                        .frame(maxWidth: 220, maxHeight: 180)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                    if !message.itemTitle.isEmpty {
                        HStack(spacing: 6) {
                            Image(systemName: "doc.text")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(GoodStyle.blue)
                            Text(message.itemTitle)
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(GoodStyle.ink)
                                .lineLimit(2)
                        }
                        .padding(.horizontal, 11)
                        .padding(.vertical, 8)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .strokeBorder(GoodStyle.line, lineWidth: 1)
                        )
                    }
                    if !message.body.isEmpty {
                        Text(message.body)
                            .font(.system(size: 16))
                            .foregroundStyle(message.mine ? .white : GoodStyle.ink)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .background(
                                message.mine
                                    ? AnyShapeStyle(LinearGradient(
                                        colors: [Color(gpHex: 0x2F86FF), Color(gpHex: 0x1D5FE0)],
                                        startPoint: .top,
                                        endPoint: .bottom
                                      ))
                                    : AnyShapeStyle(GoodStyle.card2)
                            )
                            .clipShape(UnevenRoundedRectangle(
                                cornerRadii: RectangleCornerRadii(
                                    topLeading: 19,
                                    bottomLeading: message.mine ? 19 : 6,
                                    bottomTrailing: message.mine ? 6 : 19,
                                    topTrailing: 19
                                ),
                                style: .continuous
                            ))
                    }
                }
                if !message.mine { Spacer(minLength: 56) }
            }
        }
    }
}

// MARK: - Shared bars for the rebuilt screens

struct GoodSegmentedBar: View {
    let items: [String]
    @Binding var selection: Int

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(Array(items.enumerated()), id: \.offset) { index, title in
                    Button {
                        selection = index
                    } label: {
                        Text(title)
                            .font(.system(size: 13, weight: selection == index ? .semibold : .medium))
                            .foregroundStyle(selection == index ? Color.white : GoodStyle.ink)
                            .padding(.horizontal, 13)
                            .frame(minHeight: 34)
                            .background(selection == index ? GoodStyle.blue : GoodStyle.card2)
                            .clipShape(Capsule())
                            .overlay(Capsule().strokeBorder(selection == index ? Color.clear : GoodStyle.line, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selection == index ? [.isSelected] : [])
                }
            }
        }
    }
}

struct GoodTopBar<Trailing: View>: View {
    let title: String
    var subtitle: String = ""
    var onBack: (() -> Void)? = nil
    var onDone: (() -> Void)? = nil
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        HStack(spacing: 8) {
            if let onBack {
                Button(action: onBack) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .frame(width: 38, height: 38)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
            } else {
                GoodMark()
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                    .lineLimit(1)
                if !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            trailing()
            if let onDone {
                GoodDoneButton(title: "Done", action: onDone)
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }
}

extension GoodTopBar where Trailing == EmptyView {
    init(title: String, subtitle: String = "", onBack: (() -> Void)? = nil, onDone: (() -> Void)? = nil) {
        self.title = title
        self.subtitle = subtitle
        self.onBack = onBack
        self.onDone = onDone
        self.trailing = { EmptyView() }
    }
}
