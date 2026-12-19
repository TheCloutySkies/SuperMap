import SwiftUI

/// The first-run flow on the iPhone: welcome, look, tabs, dashboard cards.
/// The XP intro and the web landing page retire on the phone, so a new visitor
/// sets up an app that already fits them before the dashboard opens.
struct GoodCustomizeFlowView: View {
    let onFinish: () -> Void

    @ObservedObject private var prefs = GoodLayoutPrefs.shared
    @State private var step = 0
    @State private var appeared = false
    @AppStorage("goodpalantir.customize.step.v1") private var storedStep = 0

    private let titles = ["Welcome", "Your look", "Your tabs", "Your dashboard", "Ready"]

    init(onFinish: @escaping () -> Void) {
        self.onFinish = onFinish
        let preview = UserDefaults.standard.integer(forKey: "customizeStep")
        _step = State(initialValue: min(max(preview, 0), 4))
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                topBar
                progress
                ZStack {
                    page
                        .id(step)
                        .transition(.opacity.combined(with: .scale(scale: 0.985)))
                }
                .animation(.easeInOut(duration: 0.24), value: step)
                footer
            }
        }
        .opacity(appeared ? 1 : 0)
        .onAppear {
            withAnimation(.easeOut(duration: 0.25)) { appeared = true }
        }
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            GoodMark()
            VStack(alignment: .leading, spacing: 1) {
                Text("Good Palantir")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Set up your phone")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
            }
            Spacer(minLength: 8)
            if step < 4 {
                Button("Skip") {
                    finish(skip: true)
                }
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(GoodStyle.dim)
                .buttonStyle(.plain)
                .accessibilityLabel("Use the default setup")
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
        .padding(.bottom, 10)
    }

    private var progress: some View {
        HStack(spacing: 5) {
            ForEach(0..<5, id: \.self) { index in
                Capsule()
                    .fill(index <= step ? GoodStyle.blue : GoodStyle.line)
                    .frame(height: 4)
                    .frame(maxWidth: .infinity)
                    .animation(.spring(response: 0.35, dampingFraction: 0.8), value: step)
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 10)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Step \(step + 1) of 5, \(titles[step])")
    }

    @ViewBuilder
    private var page: some View {
        switch step {
        case 0: welcomePage
        case 1: lookPage
        case 2: tabsPage
        case 3: cardsPage
        default: readyPage
        }
    }

    private var welcomePage: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                GoodMark(height: 56)
                    .padding(.top, 20)
                Text("Welcome to\nGood Palantir")
                    .font(.system(size: 38, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                    .lineSpacing(2)
                Text("News, maps, hazards, Crime Data, cases and ThielBot in one app. Let's make the bottom bar and the dashboard yours before you start.")
                    .font(.system(size: 16))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(4)
                VStack(spacing: 12) {
                    GoodFeatureLine(symbol: "waveform.path.ecg", title: "ThielBot's Threat Summary", text: "The shared summary, the Doomsday Clock and web sources.")
                    GoodFeatureLine(symbol: "map.fill", title: "Maps and Crime Data", text: "MapKit maps and a crime deep dive built for the phone.")
                    GoodFeatureLine(symbol: "sparkles", title: "ThielBot", text: "One assistant across every screen, with answers that cite sources.")
                }
                .padding(.top, 6)
            }
            .padding(.horizontal, 22)
            .padding(.bottom, 24)
        }
    }

    private var lookPage: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Choose your look")
                    .font(.system(size: 30, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Dark is the default. Light is there when you want it, and you can switch any time from the Home top bar.")
                    .font(.system(size: 15))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(3)
                HStack(spacing: 12) {
                    GoodLookOption(title: "Dark", subtitle: "Charcoal and Apple blue", theme: "dark", selected: prefs.theme == "dark") {
                        prefs.setTheme("dark")
                    }
                    GoodLookOption(title: "Light", subtitle: "Soft grey and Apple blue", theme: "light", selected: prefs.theme == "light") {
                        prefs.setTheme("light")
                    }
                }
                .animation(.spring(response: 0.35, dampingFraction: 0.82), value: prefs.theme)
                Text("Text size")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                    .padding(.top, 6)
                HStack(spacing: 8) {
                    ForEach([("small", "Small"), ("normal", "Normal"), ("large", "Large")], id: \.0) { value, label in
                        Button {
                            prefs.setTextSize(value)
                        } label: {
                            Text(label)
                                .font(.system(size: 15, weight: prefs.textSize == value ? .semibold : .regular))
                                .foregroundStyle(prefs.textSize == value ? .white : GoodStyle.ink)
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .background(prefs.textSize == value ? GoodStyle.blue : GoodStyle.card2)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(prefs.textSize == value ? [.isSelected] : [])
                    }
                }
                .animation(.spring(response: 0.3, dampingFraction: 0.8), value: prefs.textSize)
                GoodPreviewLine(text: "This is how a card title reads in your choice.")
                    .padding(.top, 8)
            }
            .padding(.horizontal, 22)
            .padding(.top, 10)
            .padding(.bottom, 24)
        }
    }

    private var tabsPage: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 5) {
                Text("Choose your tabs")
                    .font(.system(size: 30, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Home and Settings stay pinned. Pick up to three more for the bottom bar, then drag them into the order you want.")
                    .font(.system(size: 14))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
            }
            .padding(.horizontal, 22)
            .padding(.top, 4)
            GoodTabPickerView()
        }
    }

    private var cardsPage: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 5) {
                Text("Choose your dashboard")
                    .font(.system(size: 30, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Keep the cards you use, hide the rest, and drag them into your order. You can change this later with the pencil on the dashboard.")
                    .font(.system(size: 14))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
            }
            .padding(.horizontal, 22)
            .padding(.top, 4)
            GoodCardPickerView()
        }
    }

    private var readyPage: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Image(systemName: "checkmark.circle.fill")
                    .font(.system(size: 46, weight: .semibold))
                    .foregroundStyle(GoodStyle.green)
                    .padding(.top, 18)
                Text("You're ready")
                    .font(.system(size: 34, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Your phone is set up. The pencil at the bottom of the dashboard changes the cards, the Tabs button there changes the bottom bar, and Settings keeps the rest of your account.")
                    .font(.system(size: 15))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(3)
                VStack(spacing: 0) {
                    ForEach(prefs.tabDefinitions) { tab in
                        HStack(spacing: 10) {
                            Image(systemName: tab.symbol)
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(tab.id == "home" || tab.id == "settings" ? GoodStyle.dim : GoodStyle.blue)
                                .frame(width: 28, height: 28)
                                .background(GoodStyle.card2)
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            Text(tab.title)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundStyle(GoodStyle.ink)
                            Spacer(minLength: 6)
                            if tab.pinned { GoodPill(text: "Pinned", tint: GoodStyle.dim) }
                        }
                        .padding(.horizontal, 12)
                        .frame(minHeight: 48)
                    }
                }
                .background(GoodStyle.card)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .strokeBorder(GoodStyle.line, lineWidth: 1)
                )
                Text("\(prefs.visibleCards.count) dashboard card\(prefs.visibleCards.count == 1 ? "" : "s") on, \(prefs.theme == "dark" ? "dark" : "light") look, \(prefs.textSize) text")
                    .font(.system(size: 13))
                    .foregroundStyle(GoodStyle.dim)
            }
            .padding(.horizontal, 22)
            .padding(.bottom, 24)
        }
    }

    private var footer: some View {
        HStack(spacing: 10) {
            if step > 0 {
                GoodSecondaryButton(title: "Back", symbol: "chevron.left") {
                    step = max(0, step - 1)
                }
                .frame(maxWidth: 120)
            }
            GoodPrimaryButton(
                title: step == 4 ? "Open dashboard" : "Continue",
                symbol: step == 4 ? "checkmark" : "chevron.right"
            ) {
                if step == 4 {
                    finish(skip: false)
                } else {
                    step = min(4, step + 1)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private func finish(skip: Bool) {
        if skip {
            prefs.resetTabs()
            prefs.resetCards()
            prefs.setTheme("dark")
            prefs.setTextSize("normal")
        }
        prefs.markCustomizeSeen()
        onFinish()
    }
}

private struct GoodFeatureLine: View {
    let symbol: String
    let title: String
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(GoodStyle.blue)
                .frame(width: 38, height: 38)
                .background(GoodStyle.blue.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                Text(text)
                    .font(.system(size: 13))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
            }
        }
    }
}

private struct GoodLookOption: View {
    let title: String
    let subtitle: String
    let theme: String
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                ZStack {
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(theme == "dark" ? Color(gpHex: 0x14181C) : Color(gpHex: 0xF2F2F7))
                        .frame(height: 72)
                    VStack(alignment: .leading, spacing: 6) {
                        RoundedRectangle(cornerRadius: 4).fill(theme == "dark" ? Color(gpHex: 0x242B32) : Color.white).frame(height: 14)
                        RoundedRectangle(cornerRadius: 4).fill(theme == "dark" ? Color(gpHex: 0x2E363E) : Color(gpHex: 0xD1D1D6)).frame(width: 74, height: 10)
                        HStack(spacing: 4) {
                            Circle().fill(GoodStyle.blue).frame(width: 8, height: 8)
                            RoundedRectangle(cornerRadius: 3).fill(theme == "dark" ? Color(gpHex: 0x242B32) : Color.white).frame(width: 44, height: 8)
                        }
                    }
                    .padding(12)
                }
                Text(title)
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text(subtitle)
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(selected ? GoodStyle.blue : GoodStyle.line, lineWidth: selected ? 2 : 1)
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(title), \(subtitle)")
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }
}

private struct GoodPreviewLine: View {
    let text: String
    @ObservedObject private var prefs = GoodLayoutPrefs.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Preview")
                .font(.system(size: 11, weight: .heavy))
                .tracking(1)
                .foregroundStyle(GoodStyle.dim)
            Text(text)
                .font(.system(size: prefs.textSize == "small" ? 15 : prefs.textSize == "large" ? 21 : 18, weight: .semibold))
                .foregroundStyle(GoodStyle.ink)
                .animation(.easeInOut(duration: 0.2), value: prefs.textSize)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(GoodStyle.card)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(GoodStyle.line, lineWidth: 1)
        )
    }
}

// MARK: - Reusable pickers

/// Bottom tab picker, used in first run and from the pencil on the dashboard.
struct GoodTabPickerView: View {
    @ObservedObject var prefs: GoodLayoutPrefs

    init(prefs: GoodLayoutPrefs = .shared) {
        self.prefs = prefs
    }

    var body: some View {
        List {
            pinnedSection
            onBarSection
            moreSection
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(GoodStyle.bg)
        .environment(\.editMode, .constant(.active))
        .tint(GoodStyle.blue)
    }

    private var pinnedSection: some View {
        Section {
            ForEach(GoodTabs.all.filter(\.pinned)) { tab in
                row(tab, on: true, pinned: true)
                    .listRowBackground(GoodStyle.card)
            }
        } header: {
            Text("Pinned")
        } footer: {
            Text("Home and Settings always stay on the bottom bar.")
        }
    }

    @ViewBuilder
    private var onBarSection: some View {
        Section {
            if prefs.selectedOptionalTabs.isEmpty {
                Text("No extra tabs yet. Pick up to three below.")
                    .font(.system(size: 14))
                    .foregroundStyle(GoodStyle.dim)
                    .listRowBackground(GoodStyle.card)
            } else {
                ForEach(prefs.selectedOptionalTabs.compactMap { GoodTabs.tab($0) }) { tab in
                    row(tab, on: true, pinned: false)
                        .listRowBackground(GoodStyle.card)
                }
                .onMove { from, to in
                    guard let first = from.first else { return }
                    prefs.moveOptionalTab(from: first, to: to)
                }
            }
        } header: {
            Text("On the bar (\(prefs.selectedOptionalTabs.count)/3)")
        } footer: {
            Text("Drag the handles to change the order. Tap a tab below to add or remove it.")
        }
    }

    private var moreSection: some View {
        Section {
            ForEach(GoodTabs.optional.filter { !prefs.selectedOptionalTabs.contains($0.id) }) { tab in
                addRow(tab)
            }
        } header: {
            Text("More tabs")
        }
    }

    private func addRow(_ tab: GoodTabDefinition) -> some View {
        Button {
            prefs.toggleOptionalTab(tab.id)
        } label: {
            HStack(spacing: 10) {
                Image(systemName: tab.symbol)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(GoodStyle.blue)
                    .frame(width: 28, height: 28)
                    .background(GoodStyle.card2)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                Text(tab.title)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(GoodStyle.ink)
                Spacer(minLength: 6)
                Image(systemName: "plus.circle.fill")
                    .font(.system(size: 20))
                    .foregroundStyle(prefs.selectedOptionalTabs.count >= 3 ? GoodStyle.dim.opacity(0.4) : GoodStyle.blue)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(prefs.selectedOptionalTabs.count >= 3)
        .listRowBackground(GoodStyle.card)
    }

    private func row(_ tab: GoodTabDefinition, on: Bool, pinned: Bool) -> some View {
        HStack(spacing: 10) {
            Image(systemName: tab.symbol)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(pinned ? GoodStyle.dim : GoodStyle.blue)
                .frame(width: 28, height: 28)
                .background(GoodStyle.card2)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            Text(tab.title)
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(GoodStyle.ink)
            Spacer(minLength: 6)
            if !pinned {
                Button {
                    prefs.toggleOptionalTab(tab.id)
                } label: {
                    Image(systemName: "minus.circle.fill")
                        .font(.system(size: 20))
                        .foregroundStyle(GoodStyle.red)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Remove \(tab.title)")
            }
        }
        .frame(minHeight: 44)
    }
}

/// Dashboard card picker, used in first run and from the pencil's Show cards.
struct GoodCardPickerView: View {
    @ObservedObject var prefs: GoodLayoutPrefs

    init(prefs: GoodLayoutPrefs = .shared) {
        self.prefs = prefs
    }

    var body: some View {
        List {
            Section {
                ForEach(prefs.allCards) { card in
                    HStack(spacing: 10) {
                        Image(systemName: card.symbol)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(prefs.hiddenCards.contains(card.rawValue) ? GoodStyle.dim : GoodStyle.blue)
                            .frame(width: 30, height: 30)
                            .background(GoodStyle.card2)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        VStack(alignment: .leading, spacing: 1) {
                            Text(card.title)
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                            Text(card.summary)
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                                .lineLimit(1)
                        }
                        Spacer(minLength: 6)
                        Toggle("", isOn: Binding(
                            get: { !prefs.hiddenCards.contains(card.rawValue) },
                            set: { on in prefs.setCardHidden(card.rawValue, hidden: !on) }
                        ))
                        .labelsHidden()
                        .tint(GoodStyle.blue)
                    }
                    .frame(minHeight: 52)
                    .listRowBackground(GoodStyle.card)
                }
                .onMove { from, to in
                    guard let first = from.first else { return }
                    prefs.moveCard(from: first, to: to)
                }
            } header: {
                Text("Dashboard cards")
            } footer: {
                Text("Drag the handles to reorder. At least one card stays on. The pencil on the dashboard opens this again.")
            }
            Section {
                Button {
                    prefs.resetCards()
                } label: {
                    Text("Reset cards to default")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                }
                .listRowBackground(GoodStyle.card)
                Button {
                    prefs.resetTabs()
                } label: {
                    Text("Reset tabs to default")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                }
                .listRowBackground(GoodStyle.card)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(GoodStyle.bg)
        .environment(\.editMode, .constant(.active))
        .tint(GoodStyle.blue)
    }
}
