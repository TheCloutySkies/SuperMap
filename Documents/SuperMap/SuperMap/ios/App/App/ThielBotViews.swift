import SwiftUI
import UIKit

/// ThielBot as a full native page: one thread, its saved history on this phone,
/// citations you can open, and a composer that waits to be tapped.
struct ThielBotRoot: View {
    @ObservedObject var engine: ThielBotEngine
    var initialQuestion: String = ""
    let onClose: () -> Void

    @State private var draft = ""
    @State private var sentInitial = false
    @State private var showHistory = false
    @FocusState private var composerFocused: Bool

    private let starters = [
        "What is in ThielBot's Threat Summary right now?",
        "What changed in the news and on X in the last day?",
        "What do the latest earthquakes and hazards show?",
        "Look online for more on the top risk today.",
    ]

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                topBar
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 18) {
                            if engine.turns.isEmpty { emptyState }
                            ForEach(engine.turns) { turn in
                                GoodThielTurnView(turn: turn)
                            }
                            if engine.pending && (engine.turns.last?.text.isEmpty ?? true) {
                                thinkingRow
                            }
                            Color.clear.frame(height: 1).id("thielbot-bottom")
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 18)
                        .padding(.bottom, 22)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .onChange(of: engine.turns.count) { _ in
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo("thielbot-bottom", anchor: .bottom)
                        }
                    }
                    .onChange(of: engine.turns.last?.text) { _ in
                        proxy.scrollTo("thielbot-bottom", anchor: .bottom)
                    }
                    .onChange(of: engine.pending) { _ in
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo("thielbot-bottom", anchor: .bottom)
                        }
                    }
                }
                composer
            }
        }
        .sheet(isPresented: $showHistory) {
            ThielBotHistorySheet(engine: engine) {
                showHistory = false
            }
            .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
        }
        .onAppear {
            let first = initialQuestion.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !sentInitial, !first.isEmpty, engine.turns.isEmpty else { return }
            sentInitial = true
            engine.ask(first)
        }
    }

    private var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !engine.pending
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            ThielBotLogoView(height: 34)
            VStack(alignment: .leading, spacing: 1) {
                Text("ThielBot")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text(engine.pending ? "Reading the records" : "Good Palantir's assistant")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            GoodBarButton(symbol: "clock.arrow.circlepath", label: "Chat history") {
                engine.refreshThreads()
                showHistory = true
            }
            GoodBarButton(symbol: "xmark", label: "Close ThielBot") {
                onClose()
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

    private var emptyState: some View {
        VStack(alignment: .leading, spacing: 16) {
            ThielBotLogoView(height: 96)
                .padding(.top, 6)
            VStack(alignment: .leading, spacing: 8) {
                Text("Ask ThielBot")
                    .font(.system(size: 30, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Here at Good Palantir Technologies we were able to trap Peter Thiel’s “soul” into our chat bot server so that he could eternally serve the public by analyzing public information to keep YOU informed, not the military industrial complex or it’s many share holders.")
                    .font(.system(size: 15))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(3)
            }
            VStack(spacing: 9) {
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
            let note = ThielBotIntelligence.preferredRoute()
            HStack(spacing: 7) {
                Image(systemName: note == .server ? "cloud.fill" : "iphone")
                    .font(.system(size: 11, weight: .semibold))
                Text(note == .onDevice ? "Private answers on this iPhone when Apple Intelligence is available." : note == .privateCloud ? "Larger answers can use Apple's Private Cloud Compute." : "Answers come from ThielBot cloud and cite their sources.")
                    .font(.system(size: 12))
            }
            .foregroundStyle(GoodStyle.dim)
            .padding(.top, 4)
        }
        .padding(.top, 12)
    }

    private var thinkingRow: some View {
        HStack(alignment: .top, spacing: 10) {
            ThielBotLogoView(height: 28)
            HStack(spacing: 8) {
                ProgressView()
                    .controlSize(.small)
                    .tint(GoodStyle.dim)
                Text("Reading the records and the web")
                    .font(.system(size: 14))
                    .foregroundStyle(GoodStyle.dim)
            }
            .padding(.top, 4)
        }
    }

    private var composer: some View {
        VStack(spacing: 0) {
            if !engine.error.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.amber)
                    Text(engine.error)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(2)
                    Spacer(minLength: 4)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
            }
            Rectangle().fill(GoodStyle.line).frame(height: 1)
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Ask ThielBot", text: $draft, axis: .vertical)
                    .lineLimit(1...5)
                    .textFieldStyle(.plain)
                    .foregroundStyle(GoodStyle.ink)
                    .tint(GoodStyle.blue)
                    .focused($composerFocused)
                    .submitLabel(.send)
                    .onSubmit { send(draft) }
                    .padding(.vertical, 10)
                if engine.pending {
                    Button {
                        engine.stop()
                    } label: {
                        Image(systemName: "stop.fill")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 34, height: 34)
                            .background(GoodStyle.card2)
                            .clipShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Stop")
                } else {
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
        guard !question.isEmpty, !engine.pending else { return }
        draft = ""
        engine.ask(question)
    }
}

private struct GoodThielTurnView: View {
    let turn: ThielBotTurn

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
                ThielBotLogoView(height: 28)
                VStack(alignment: .leading, spacing: 10) {
                    if !turn.text.isEmpty {
                        Text(turn.text)
                            .font(.system(size: 16))
                            .foregroundStyle(GoodStyle.ink)
                            .lineSpacing(4)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    if !turn.cites.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("SOURCES")
                                .font(.system(size: 10, weight: .heavy))
                                .tracking(1)
                                .foregroundStyle(GoodStyle.dim)
                            ForEach(Array(turn.cites.prefix(10).enumerated()), id: \.element.id) { index, cite in
                                ThielBotCitationCard(cite: cite, index: index + 1)
                            }
                        }
                    }
                    if !turn.status.isEmpty {
                        HStack(spacing: 5) {
                            Image(systemName: turn.status == "On this iPhone" ? "iphone" : "cloud.fill")
                                .font(.system(size: 10, weight: .semibold))
                            Text(turn.status)
                                .font(.system(size: 11, weight: .medium))
                        }
                        .foregroundStyle(GoodStyle.dim)
                    }
                }
            }
        }
    }
}

/// A source card under an answer. A web link opens in the in-app browser; an
/// app record without a URL stays as a read-only card with its snippet.
private struct ThielBotCitationCard: View {
    let cite: ThielBotCitation
    let index: Int

    private var hasURL: Bool { !cite.url.isEmpty }

    var body: some View {
        Button {
            if hasURL { GoodLinks.open(cite.url) }
        } label: {
            HStack(alignment: .top, spacing: 9) {
                Text("[\(cite.id)]")
                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                    .foregroundStyle(GoodStyle.blue)
                    .padding(.top, 2)
                VStack(alignment: .leading, spacing: 2) {
                    Text(cite.title)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    if !cite.source.isEmpty || !cite.kind.isEmpty {
                        Text([cite.source, cite.kind].filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(.system(size: 11))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(1)
                    }
                    if !cite.snippet.isEmpty {
                        Text(cite.snippet)
                            .font(.system(size: 11))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                    }
                }
                Spacer(minLength: 4)
                if hasURL {
                    Image(systemName: "arrow.up.right")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim)
                        .padding(.top, 3)
                }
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
        .disabled(!hasURL)
    }
}

private struct ThielBotHistorySheet: View {
    @ObservedObject var engine: ThielBotEngine
    let onDone: () -> Void
    @State private var confirmDeleteAll = false

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodSheetHeader(title: "Chat history", subtitle: "Saved on this phone only") { onDone() }
                ScrollView {
                    VStack(spacing: 12) {
                        HStack(spacing: 10) {
                            GoodPrimaryButton(title: "New chat", symbol: "square.and.pencil") {
                                engine.newChat()
                                onDone()
                            }
                            GoodSecondaryButton(title: "Delete all", symbol: "trash") {
                                confirmDeleteAll = true
                            }
                        }
                        if engine.threads.isEmpty {
                            VStack(spacing: 10) {
                                Image(systemName: "bubble.left.and.text.bubble.right")
                                    .font(.system(size: 28, weight: .light))
                                    .foregroundStyle(GoodStyle.dim)
                                Text("No saved chats yet")
                                    .font(.system(size: 17, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                Text("Your ThielBot threads stay on this phone so you can pick one up again.")
                                    .font(.system(size: 13))
                                    .foregroundStyle(GoodStyle.dim)
                                    .multilineTextAlignment(.center)
                            }
                            .padding(.top, 40)
                            .padding(.horizontal, 24)
                        } else {
                            VStack(spacing: 0) {
                                ForEach(Array(engine.threads.enumerated()), id: \.element.id) { index, thread in
                                    Button {
                                        engine.openThread(thread)
                                        onDone()
                                    } label: {
                                        HStack(spacing: 10) {
                                            Image(systemName: "bubble.left.fill")
                                                .font(.system(size: 14, weight: .semibold))
                                                .foregroundStyle(thread.id == engine.threadId ? GoodStyle.blue : GoodStyle.dim)
                                                .frame(width: 30, height: 30)
                                                .background(GoodStyle.card2)
                                                .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                                            VStack(alignment: .leading, spacing: 2) {
                                                Text(thread.title.isEmpty ? "Untitled chat" : thread.title)
                                                    .font(.system(size: 15, weight: .semibold))
                                                    .foregroundStyle(GoodStyle.ink)
                                                    .lineLimit(1)
                                                Text(thread.updatedAt.formatted(.dateTime.month(.abbreviated).day().hour().minute()))
                                                    .font(.system(size: 11))
                                                    .foregroundStyle(GoodStyle.dim)
                                            }
                                            Spacer(minLength: 6)
                                            if thread.id == engine.threadId {
                                                GoodPill(text: "Open")
                                            }
                                        }
                                        .padding(.horizontal, 12)
                                        .frame(minHeight: 56)
                                        .contentShape(Rectangle())
                                    }
                                    .buttonStyle(.plain)
                                    .contextMenu {
                                        Button(role: .destructive) {
                                            engine.deleteThread(thread)
                                        } label: {
                                            Label("Delete chat", systemImage: "trash")
                                        }
                                    }
                                    if index < engine.threads.count - 1 {
                                        Rectangle().fill(GoodStyle.line).frame(height: 1).padding(.leading, 52)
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
                    .padding(.horizontal, 16)
                    .padding(.top, 14)
                    .padding(.bottom, 28)
                }
            }
        }
        .confirmationDialog("Delete every saved ThielBot chat on this phone?", isPresented: $confirmDeleteAll, titleVisibility: .visible) {
            Button("Delete all chats", role: .destructive) {
                engine.deleteAllThreads()
            }
            Button("Cancel", role: .cancel) {}
        }
    }
}


/// The official ThielBot mark, always with its transparent background and
/// never inside a tinted circle or square.
struct ThielBotLogoView: View {
    var height: CGFloat = 28

    var body: some View {
        Image("ThielBotLogo")
            .resizable()
            .scaledToFit()
            .frame(width: height, height: height)
            .accessibilityHidden(true)
    }
}
