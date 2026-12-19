import SwiftUI
import AVKit
import UIKit

// MARK: - News data

struct GoodStoryItem: Identifiable, Equatable {
    let id: String
    let title: String
    let source: String
    let url: String
    let summary: String
    let image: String
    let category: String
    let timeMs: Double

    static func parse(_ raw: [Any]) -> [GoodStoryItem] {
        (raw as? [[String: Any]] ?? []).enumerated().compactMap { index, dict in
            let title = gpString(dict["title"]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { return nil }
            return GoodStoryItem(
                id: gpString(dict["id"]).isEmpty ? "story-\(index)" : gpString(dict["id"]),
                title: title,
                source: gpString(dict["source"]).isEmpty ? "GPN" : gpString(dict["source"]),
                url: gpString(dict["url"]),
                summary: gpString(dict["summary"]),
                image: gpString(dict["image"]),
                category: gpString(dict["category"]).isEmpty ? "general" : gpString(dict["category"]),
                timeMs: gpDouble(dict["timeMs"]) ?? 0
            )
        }
    }
}

struct GoodVideoItem: Identifiable, Equatable {
    let id: String
    let title: String
    let source: String
    let url: String
    let videoUrl: String
    let image: String
    let timeMs: Double

    static func parse(_ raw: [Any]) -> [GoodVideoItem] {
        (raw as? [[String: Any]] ?? []).enumerated().compactMap { index, dict in
            let title = gpString(dict["title"])
            guard !title.isEmpty, !gpString(dict["url"]).isEmpty else { return nil }
            return GoodVideoItem(
                id: gpString(dict["id"]).isEmpty ? "video-\(index)" : gpString(dict["id"]),
                title: title,
                source: gpString(dict["source"]).isEmpty ? "Video" : gpString(dict["source"]),
                url: gpString(dict["url"]),
                videoUrl: gpString(dict["videoUrl"]),
                image: gpString(dict["image"]),
                timeMs: gpDouble(dict["timeMs"]) ?? 0
            )
        }
    }
}

struct GoodXPostItem: Identifiable, Equatable {
    let id: String
    let author: String
    let handle: String
    let text: String
    let url: String
    let image: String
    let timeMs: Double

    static func parse(_ raw: [Any]) -> [GoodXPostItem] {
        (raw as? [[String: Any]] ?? []).enumerated().compactMap { index, dict in
            let text = gpString(dict["text"])
            guard !text.isEmpty else { return nil }
            return GoodXPostItem(
                id: gpString(dict["id"]).isEmpty ? "x-\(index)" : gpString(dict["id"]),
                author: gpString(dict["author"]).isEmpty ? "X" : gpString(dict["author"]),
                handle: gpString(dict["handle"]),
                text: text,
                url: gpString(dict["url"]),
                image: gpString(dict["image"]),
                timeMs: gpDouble(dict["timeMs"]) ?? 0
            )
        }
    }
}

struct GoodBroadcastItem: Identifiable, Equatable {
    let id: String
    let name: String
    let url: String

    static func parse(_ raw: [Any]) -> [GoodBroadcastItem] {
        (raw as? [[String: Any]] ?? []).compactMap { dict in
            let name = gpString(dict["name"])
            guard !name.isEmpty, !gpString(dict["url"]).isEmpty else { return nil }
            return GoodBroadcastItem(
                id: gpString(dict["id"]).isEmpty ? name : gpString(dict["id"]),
                name: name,
                url: gpString(dict["url"])
            )
        }
    }
}

struct GoodNewsData: Equatable {
    var stories: [GoodStoryItem] = []
    var videos: [GoodVideoItem] = []
    var xPosts: [GoodXPostItem] = []
    var broadcasts: [GoodBroadcastItem] = []
    var note: String = ""
    var state: String = "loading"
    var updatedMs: Double?

    static let empty = GoodNewsData()

    static func parse(_ raw: [String: Any]?) -> GoodNewsData {
        guard let raw else { return .empty }
        var data = GoodNewsData()
        data.stories = GoodStoryItem.parse(raw["stories"] as? [Any] ?? [])
        data.videos = GoodVideoItem.parse(raw["videos"] as? [Any] ?? [])
        data.xPosts = GoodXPostItem.parse(raw["xPosts"] as? [Any] ?? [])
        data.broadcasts = GoodBroadcastItem.parse(raw["broadcasts"] as? [Any] ?? [])
        data.note = gpString(raw["note"])
        data.state = gpString(raw["state"]).isEmpty ? "loading" : gpString(raw["state"])
        data.updatedMs = gpDouble(raw["updatedMs"])
        return data
    }
}

final class GoodNewsStore: ObservableObject {
    static let shared = GoodNewsStore()
    @Published var data: GoodNewsData = .empty
    var onAction: (([String: Any]) -> Void)?

    func send(_ action: [String: Any]) { onAction?(action) }
}

// MARK: - News page

struct GoodNewsRoot: View {
    @ObservedObject var store: GoodNewsStore
    @State private var segment = 0
    @State private var query = ""
    @State private var category = "all"
    @State private var playing: GoodVideoItem?

    private let categories: [(key: String, label: String)] = [
        ("all", "All topics"),
        ("general", "World"),
        ("politics", "Politics"),
        ("business", "Markets"),
        ("technology", "Technology"),
        ("weather", "Weather"),
        ("science", "Science"),
    ]

    private var data: GoodNewsData { store.data }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodTopBar(title: "News", subtitle: data.state == "failed" ? "Offline" : "GPN, videos, X and broadcasts") {
                    GoodBarButton(symbol: "arrow.clockwise", label: "Refresh the feeds") {
                        store.send(["type": "refresh"])
                    }
                }
                GoodSegmentedBar(items: ["GPN", "Videos", "X", "Broadcasts"], selection: $segment)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                if !data.note.isEmpty {
                    HStack(spacing: 8) {
                        Text(data.note)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(GoodStyle.ink)
                        Spacer(minLength: 4)
                        GoodVaultChip(title: "Retry", on: true) {
                            store.send(["type": "refresh"])
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(GoodStyle.amber.opacity(0.16))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                }
                switch segment {
                case 0: gpnPage
                case 1: videoList
                case 2: xList
                default: broadcastList
                }
                GoodAppTabBar(selectedId: "news") { tab in
                    store.send(["type": "go", "path": tab.path])
                }
            }
        }
        .sheet(item: $playing) { item in
            GoodVideoSheet(url: URL(string: item.videoUrl.isEmpty ? item.url : item.videoUrl) ?? URL(string: "about:blank")!)
        }
    }

    // MARK: GPN, the white 2004 page

    private var filteredStories: [GoodStoryItem] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return data.stories.filter { story in
            if category != "all" && story.category != category { return false }
            if needle.isEmpty { return true }
            return "\(story.title) \(story.source) \(story.summary)".lowercased().contains(needle)
        }
    }

    private var gpnPage: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("GPN NEWS")
                        .font(.system(size: 24, weight: .black))
                        .foregroundStyle(.white)
                    Text("GOOD PALANTIR NEWS")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.white)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(red: 0.6, green: 0.0, blue: 0.0))
                Text("Last Updated: \(data.updatedMs.map { goodCalendarText($0) } ?? "waiting for the wire")")
                    .font(.system(size: 11))
                    .foregroundStyle(.black.opacity(0.75))
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(categories, id: \.key) { row in
                            Button {
                                category = row.key
                            } label: {
                                Text(row.label)
                                    .font(.system(size: 13, weight: row.key == category ? .bold : .regular))
                                    .foregroundStyle(row.key == category ? Color(red: 0.6, green: 0, blue: 0) : Color(red: 0, green: 0.16, blue: 0.55))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                TextField("Search GPN", text: $query)
                    .font(.system(size: 14))
                    .foregroundStyle(.black)
                    .padding(.horizontal, 10)
                    .frame(minHeight: 36)
                    .background(Color(white: 0.96))
                    .overlay(Rectangle().strokeBorder(Color(white: 0.7), lineWidth: 1))
                if data.state == "loading" && data.stories.isEmpty {
                    Text("Loading the wire…")
                        .font(.system(size: 14))
                        .foregroundStyle(.black.opacity(0.7))
                        .padding(.vertical, 18)
                } else if filteredStories.isEmpty {
                    Text("No stories match this view.")
                        .font(.system(size: 14))
                        .foregroundStyle(.black.opacity(0.7))
                        .padding(.vertical, 18)
                }
                ForEach(filteredStories) { story in
                    Button {
                        GoodLinks.open(story.url)
                    } label: {
                        VStack(alignment: .leading, spacing: 5) {
                            Text(story.title)
                                .font(.system(size: 16, weight: .bold))
                                .foregroundStyle(Color(red: 0, green: 0.16, blue: 0.55))
                                .multilineTextAlignment(.leading)
                            Text("\(story.source) · \(goodCalendarText(story.timeMs))")
                                .font(.system(size: 11))
                                .foregroundStyle(.black.opacity(0.65))
                            if !story.summary.isEmpty {
                                Text(story.summary)
                                    .font(.system(size: 13))
                                    .foregroundStyle(.black.opacity(0.85))
                                    .multilineTextAlignment(.leading)
                                    .lineLimit(4)
                            }
                            if !story.image.isEmpty, let url = URL(string: story.image) {
                                AsyncImage(url: url) { image in
                                    image.resizable().scaledToFill()
                                } placeholder: {
                                    Color(white: 0.9)
                                }
                                .frame(height: 140)
                                .frame(maxWidth: .infinity)
                                .clipped()
                            }
                        }
                        .padding(.vertical, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .overlay(alignment: .bottom) {
                            Rectangle().fill(Color(white: 0.82)).frame(height: 1)
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 28)
        }
        .background(Color.white)
        .environment(\.colorScheme, .light)
    }

    // MARK: Videos

    private var videoList: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                if data.videos.isEmpty {
                    GoodEmptyLine(text: data.state == "loading" ? "Loading videos…" : "No videos came back just now.")
                }
                ForEach(data.videos) { item in
                    Button {
                        let link = item.videoUrl.isEmpty ? item.url : item.videoUrl
                        if link.lowercased().hasSuffix(".mp4") || link.lowercased().hasSuffix(".m3u8") || link.lowercased().contains(".mp4?") {
                            playing = item
                        } else {
                            GoodLinks.open(item.url)
                        }
                    } label: {
                        HStack(alignment: .top, spacing: 10) {
                            if !item.image.isEmpty, let url = URL(string: item.image) {
                                AsyncImage(url: url) { image in
                                    image.resizable().scaledToFill()
                                } placeholder: {
                                    GoodStyle.card2
                                }
                                .frame(width: 104, height: 64)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            }
                            VStack(alignment: .leading, spacing: 3) {
                                Text(item.title)
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .multilineTextAlignment(.leading)
                                    .lineLimit(3)
                                Text("\(item.source) · \(goodCalendarText(item.timeMs))")
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.dim)
                                Image(systemName: "play.circle.fill")
                                    .font(.system(size: 16))
                                    .foregroundStyle(GoodStyle.blue)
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
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 28)
        }
    }

    // MARK: X

    private var xList: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                if data.xPosts.isEmpty {
                    GoodEmptyLine(text: data.state == "loading" ? "Loading posts from X…" : "No posts came back just now.")
                }
                ForEach(data.xPosts) { post in
                    Button {
                        GoodLinks.open(post.url)
                    } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 6) {
                                Text(post.author)
                                    .font(.system(size: 14, weight: .bold))
                                    .foregroundStyle(GoodStyle.ink)
                                if !post.handle.isEmpty {
                                    Text(post.handle)
                                        .font(.system(size: 12))
                                        .foregroundStyle(GoodStyle.dim)
                                }
                                Spacer(minLength: 4)
                                Text(goodCalendarText(post.timeMs))
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            Text(post.text)
                                .font(.system(size: 14))
                                .foregroundStyle(GoodStyle.ink)
                                .multilineTextAlignment(.leading)
                                .lineLimit(8)
                            if !post.image.isEmpty, let url = URL(string: post.image) {
                                AsyncImage(url: url) { image in
                                    image.resizable().scaledToFill()
                                } placeholder: {
                                    GoodStyle.card2
                                }
                                .frame(height: 160)
                                .frame(maxWidth: .infinity)
                                .clipped()
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            }
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 28)
        }
    }

    // MARK: Broadcasts

    private var broadcastList: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                ForEach(data.broadcasts) { channel in
                    Button {
                        GoodLinks.open(channel.url)
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: "tv.fill")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.blue)
                                .frame(width: 38, height: 38)
                                .background(GoodStyle.blue.opacity(0.14))
                                .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                            Text(channel.name)
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                            Spacer(minLength: 4)
                            Text("Watch live")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(GoodStyle.blue)
                        }
                        .padding(12)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 28)
        }
    }
}

struct GoodVideoSheet: View {
    let url: URL
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            GoodAVPlayer(url: url).ignoresSafeArea()
            VStack {
                HStack {
                    Spacer()
                    GoodDoneButton(title: "Done") { dismiss() }
                }
                .padding(.horizontal, 12)
                .padding(.top, 8)
                Spacer()
            }
        }
        .preferredColorScheme(.dark)
    }
}

struct GoodAVPlayer: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        controller.player = AVPlayer(url: url)
        controller.player?.play()
        return controller
    }

    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {}

    static func dismantleUIViewController(_ controller: AVPlayerViewController, coordinator: ()) {
        controller.player?.pause()
        controller.player = nil
    }
}
