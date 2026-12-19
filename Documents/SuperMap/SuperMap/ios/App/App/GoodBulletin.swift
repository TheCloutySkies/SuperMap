import SwiftUI

// MARK: - Bulletin data

struct GoodBoardItem: Identifiable, Equatable {
    let id: String
    let name: String
    let description: String
    let emoji: String
    let threadCount: Int
}

struct GoodThreadItem: Identifiable, Equatable {
    let id: String
    let boardId: String
    let title: String
    let authorName: String
    let authorEmoji: String
    let replyCount: Int
    let updatedMs: Double
    let sticky: Bool
}

struct GoodPostItem: Identifiable, Equatable {
    let id: String
    let body: String
    let authorName: String
    let authorEmoji: String
    let createdAtMs: Double
}

struct GoodBulletinData: Equatable {
    var signedIn = false
    var name = ""
    var emoji = "◈"
    var boards: [GoodBoardItem] = []
    var threads: [GoodThreadItem] = []
    var posts: [GoodPostItem] = []
    var boardId = ""
    var threadId = ""
    var error = ""
    var busy = false

    static let empty = GoodBulletinData()

    static func parse(_ raw: [String: Any]?) -> GoodBulletinData {
        guard let raw else { return .empty }
        var data = GoodBulletinData()
        data.signedIn = gpBool(raw["signedIn"])
        data.name = gpString(raw["name"])
        data.emoji = gpString(raw["emoji"]).isEmpty ? "◈" : gpString(raw["emoji"])
        data.boardId = gpString(raw["boardId"])
        data.threadId = gpString(raw["threadId"])
        data.error = gpString(raw["error"])
        data.busy = gpBool(raw["busy"])
        data.boards = (raw["boards"] as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodBoardItem(
                id: id,
                name: gpString(row["name"]).isEmpty ? "Board" : gpString(row["name"]),
                description: gpString(row["description"]),
                emoji: gpString(row["emoji"]).isEmpty ? "💬" : gpString(row["emoji"]),
                threadCount: Int(gpDouble(row["threadCount"]) ?? 0)
            )
        }
        data.threads = (raw["threads"] as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodThreadItem(
                id: id,
                boardId: gpString(row["boardId"]),
                title: gpString(row["title"]).isEmpty ? "Untitled thread" : gpString(row["title"]),
                authorName: gpString(row["authorName"]).isEmpty ? "Member" : gpString(row["authorName"]),
                authorEmoji: gpString(row["authorEmoji"]).isEmpty ? "◈" : gpString(row["authorEmoji"]),
                replyCount: Int(gpDouble(row["replyCount"]) ?? 0),
                updatedMs: gpDouble(row["updatedMs"]) ?? 0,
                sticky: gpBool(row["sticky"])
            )
        }
        data.posts = (raw["posts"] as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            guard !id.isEmpty else { return nil }
            return GoodPostItem(
                id: id,
                body: gpString(row["body"]),
                authorName: gpString(row["authorName"]).isEmpty ? "Member" : gpString(row["authorName"]),
                authorEmoji: gpString(row["authorEmoji"]).isEmpty ? "◈" : gpString(row["authorEmoji"]),
                createdAtMs: gpDouble(row["createdAtMs"]) ?? 0
            )
        }
        return data
    }
}

final class GoodBulletinStore: ObservableObject {
    static let shared = GoodBulletinStore()
    @Published var data: GoodBulletinData = .empty
    var onAction: (([String: Any]) -> Void)?

    func send(_ action: [String: Any]) { onAction?(action) }
}

// MARK: - Bulletin page

struct GoodBulletinRoot: View {
    @ObservedObject var store: GoodBulletinStore
    @State private var reply = ""
    @State private var composing = false
    @State private var draftTitle = ""
    @State private var draftBody = ""
    @State private var draftName = ""

    private var data: GoodBulletinData { store.data }

    private var title: String {
        if !data.threadId.isEmpty {
            return data.threads.first(where: { $0.id == data.threadId })?.title ?? "Thread"
        }
        if !data.boardId.isEmpty {
            return data.boards.first(where: { $0.id == data.boardId })?.name ?? "Board"
        }
        return "Bulletin"
    }

    private var canGoBack: Bool { !data.boardId.isEmpty }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodTopBar(
                    title: title,
                    subtitle: data.signedIn ? "\(data.emoji) \(data.name)" : "Readable without an account",
                    onBack: canGoBack ? { goBack() } : nil,
                    onDone: { store.send(["type": "close"]) }
                )
                if !data.error.isEmpty {
                    HStack(spacing: 8) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(GoodStyle.amber)
                        Text(data.error)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(GoodStyle.ink)
                        Spacer(minLength: 4)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(GoodStyle.amber.opacity(0.16))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                }
                if !data.threadId.isEmpty {
                    postsView
                } else if !data.boardId.isEmpty {
                    threadsView
                } else {
                    boardsView
                }
                GoodAppTabBar(selectedId: "") { tab in
                    store.send(["type": "go", "path": tab.path])
                }
            }
        }
        .onChange(of: data.threadId) { _ in
            reply = ""
            composing = false
        }
    }

    private func goBack() {
        if !data.threadId.isEmpty {
            store.send(["type": "selectBoard", "boardId": data.boardId])
        } else if !data.boardId.isEmpty {
            store.send(["type": "selectBoard", "boardId": ""])
        }
    }

    // MARK: Boards

    private var boardsView: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                if !data.signedIn {
                    Text("Open a board to read the threads. Sign in from Settings to post or start a thread.")
                        .font(.system(size: 13))
                        .foregroundStyle(GoodStyle.dim)
                        .padding(.horizontal, 4)
                }
                ForEach(data.boards) { board in
                    Button {
                        store.send(["type": "selectBoard", "boardId": board.id])
                    } label: {
                        HStack(alignment: .top, spacing: 10) {
                            Text(board.emoji)
                                .font(.system(size: 20))
                                .frame(width: 40, height: 40)
                                .background(GoodStyle.card2)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(board.name)
                                    .font(.system(size: 16, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                if !board.description.isEmpty {
                                    Text(board.description)
                                        .font(.system(size: 13))
                                        .foregroundStyle(GoodStyle.dim)
                                        .multilineTextAlignment(.leading)
                                        .lineLimit(2)
                                }
                                Text("\(board.threadCount) thread\(board.threadCount == 1 ? "" : "s")")
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            Spacer(minLength: 4)
                            Image(systemName: "chevron.right")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        .padding(12)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
                if data.boards.isEmpty {
                    GoodEmptyLine(text: "The boards are opening…")
                }
                if data.signedIn {
                    Button {
                        composing.toggle()
                    } label: {
                        Label("Start a board", systemImage: "plus.circle.fill")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(GoodStyle.blue)
                    }
                    .buttonStyle(.plain)
                    if composing {
                        VStack(alignment: .leading, spacing: 8) {
                            TextField("Board name", text: $draftName)
                                .goodFieldChrome()
                            GoodPrimaryButton(title: "Create board", symbol: "plus.circle.fill") {
                                let name = draftName.trimmingCharacters(in: .whitespacesAndNewlines)
                                guard !name.isEmpty else { return }
                                store.send(["type": "createBoard", "name": name])
                                draftName = ""
                                composing = false
                            }
                            .opacity(data.busy ? 0.55 : 1)
                        }
                        .padding(12)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 28)
        }
    }

    // MARK: Threads

    private var threadsView: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                ForEach(data.threads) { thread in
                    Button {
                        store.send(["type": "selectThread", "threadId": thread.id])
                    } label: {
                        HStack(alignment: .top, spacing: 10) {
                            Text(thread.authorEmoji)
                                .font(.system(size: 18))
                                .frame(width: 36, height: 36)
                                .background(GoodStyle.card2)
                                .clipShape(Circle())
                            VStack(alignment: .leading, spacing: 3) {
                                Text(thread.title)
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .multilineTextAlignment(.leading)
                                Text("\(thread.authorName) · \(thread.replyCount) repl\(thread.replyCount == 1 ? "y" : "ies") · \(goodCalendarText(thread.updatedMs))")
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.dim)
                                if thread.sticky {
                                    GoodPill(text: "Pinned", tint: GoodStyle.amber)
                                }
                            }
                            Spacer(minLength: 4)
                        }
                        .padding(12)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
                if data.threads.isEmpty {
                    GoodEmptyLine(text: "No threads here yet.")
                }
                if data.signedIn {
                    Button {
                        composing.toggle()
                    } label: {
                        Label("New thread", systemImage: "square.and.pencil")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(GoodStyle.blue)
                    }
                    .buttonStyle(.plain)
                    if composing {
                        VStack(alignment: .leading, spacing: 8) {
                            TextField("Subject", text: $draftTitle)
                                .goodFieldChrome()
                            TextField("First post", text: $draftBody, axis: .vertical)
                                .lineLimit(3...6)
                                .goodFieldChrome()
                            GoodPrimaryButton(title: "Start thread", symbol: "arrow.up.circle.fill") {
                                let subject = draftTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                                let body = draftBody.trimmingCharacters(in: .whitespacesAndNewlines)
                                guard !subject.isEmpty, !body.isEmpty else { return }
                                store.send(["type": "createThread", "title": subject, "body": body])
                                draftTitle = ""
                                draftBody = ""
                                composing = false
                            }
                            .opacity(data.busy ? 0.55 : 1)
                        }
                        .padding(12)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 28)
        }
    }

    // MARK: Posts

    private var postsView: some View {
        VStack(spacing: 0) {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    ForEach(data.posts) { post in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 6) {
                                Text(post.authorEmoji)
                                Text(post.authorName)
                                    .font(.system(size: 13, weight: .bold))
                                    .foregroundStyle(GoodStyle.ink)
                                Spacer(minLength: 4)
                                Text(goodCalendarText(post.createdAtMs))
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            Text(post.body)
                                .font(.system(size: 15))
                                .foregroundStyle(GoodStyle.ink)
                                .lineSpacing(3)
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(12)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                    if data.posts.isEmpty {
                        GoodEmptyLine(text: "No posts yet.")
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 20)
            }
            if data.signedIn {
                HStack(alignment: .bottom, spacing: 8) {
                    TextField("Write a reply", text: $reply, axis: .vertical)
                        .lineLimit(1...4)
                        .goodFieldChrome()
                    Button {
                        let body = reply.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !body.isEmpty, !data.busy else { return }
                        store.send(["type": "reply", "body": body])
                        reply = ""
                    } label: {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 38, height: 38)
                            .background(reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? GoodStyle.card2 : GoodStyle.blue)
                            .clipShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .disabled(reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || data.busy)
                    .accessibilityLabel("Post reply")
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 10)
                .background(GoodStyle.panel.ignoresSafeArea(edges: .bottom))
                .overlay(alignment: .top) { Rectangle().fill(GoodStyle.line).frame(height: 1) }
            } else {
                GoodSecondaryButton(title: "Sign in to reply", symbol: "person.fill") {
                    store.send(["type": "signIn"])
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
            }
        }
    }
}
