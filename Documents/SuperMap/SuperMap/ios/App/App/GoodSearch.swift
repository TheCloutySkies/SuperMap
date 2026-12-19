import SwiftUI

// MARK: - Search data

struct GoodSearchSection: Identifiable, Equatable {
    let id: String
    let title: String
    let subtitle: String
    let path: String
}

struct GoodSearchRecord: Identifiable, Equatable {
    let id: String
    let title: String
    let source: String
    let summary: String
    let url: String
    let kind: String
}

struct GoodSearchPlace: Identifiable, Equatable {
    let id: String
    let name: String
    let lat: Double
    let lon: Double
}

struct GoodSearchData: Equatable {
    var query = ""
    var sections: [GoodSearchSection] = []
    var records: [GoodSearchRecord] = []
    var places: [GoodSearchPlace] = []
    var state = "idle"

    static let empty = GoodSearchData()

    static func parse(_ raw: [String: Any]?) -> GoodSearchData {
        guard let raw else { return .empty }
        var data = GoodSearchData()
        data.query = gpString(raw["query"])
        data.state = gpString(raw["state"]).isEmpty ? "idle" : gpString(raw["state"])
        data.sections = (raw["sections"] as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            let title = gpString(row["title"])
            guard !id.isEmpty, !title.isEmpty else { return nil }
            return GoodSearchSection(id: id, title: title, subtitle: gpString(row["subtitle"]), path: gpString(row["path"]))
        }
        data.records = (raw["records"] as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            let title = gpString(row["title"])
            guard !id.isEmpty, !title.isEmpty else { return nil }
            return GoodSearchRecord(
                id: id,
                title: title,
                source: gpString(row["source"]),
                summary: gpString(row["summary"]),
                url: gpString(row["url"]),
                kind: gpString(row["kind"])
            )
        }
        data.places = (raw["places"] as? [[String: Any]] ?? []).compactMap { row in
            let name = gpString(row["name"])
            let lat = gpDouble(row["lat"]) ?? .nan
            let lon = gpDouble(row["lon"]) ?? .nan
            guard !name.isEmpty, lat.isFinite, lon.isFinite else { return nil }
            return GoodSearchPlace(id: gpString(row["id"]).isEmpty ? name : gpString(row["id"]), name: name, lat: lat, lon: lon)
        }
        return data
    }
}

final class GoodSearchStore: ObservableObject {
    static let shared = GoodSearchStore()
    @Published var data: GoodSearchData = .empty
    var onAction: (([String: Any]) -> Void)?

    func send(_ action: [String: Any]) { onAction?(action) }
}

// MARK: - Search page

struct GoodSearchRoot: View {
    @ObservedObject var store: GoodSearchStore
    @State private var query = ""
    @FocusState private var fieldFocused: Bool

    private var data: GoodSearchData { store.data }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodTopBar(title: "Search", subtitle: "App sections, records and places", onDone: { store.send(["type": "close"]) })
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim)
                    TextField("Search Good Palantir", text: $query)
                        .font(.system(size: 16))
                        .foregroundStyle(GoodStyle.ink)
                        .tint(GoodStyle.blue)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($fieldFocused)
                        .submitLabel(.search)
                        .onChange(of: query) { value in
                            store.send(["type": "query", "q": value])
                        }
                    if !query.isEmpty {
                        Button {
                            query = ""
                            store.send(["type": "query", "q": ""])
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(GoodStyle.dim)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Clear search")
                    }
                }
                .padding(.horizontal, 12)
                .frame(minHeight: 46)
                .background(GoodStyle.card2)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 8)
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 10) {
                        if data.state == "loading" {
                            HStack(spacing: 8) {
                                ProgressView().controlSize(.small).tint(GoodStyle.dim)
                                Text("Searching…")
                                    .font(.system(size: 13))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            .padding(.vertical, 8)
                        }
                        if !data.sections.isEmpty {
                            GoodSectionTitle(title: data.query.isEmpty ? "Jump to" : "Sections")
                            ForEach(data.sections) { section in
                                Button {
                                    store.send(["type": "go", "path": section.path])
                                } label: {
                                    row(symbol: symbol(for: section.id), title: section.title, subtitle: section.subtitle, tint: GoodStyle.blue)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        if !data.records.isEmpty {
                            GoodSectionTitle(title: "Records")
                            ForEach(data.records) { record in
                                Button {
                                    if !record.url.isEmpty {
                                        GoodLinks.open(record.url)
                                    }
                                } label: {
                                    row(symbol: "doc.text.fill", title: record.title, subtitle: record.summary.isEmpty ? record.source : "\(record.source) · \(record.summary)", tint: GoodStyle.violet)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        if !data.places.isEmpty {
                            GoodSectionTitle(title: "Places")
                            ForEach(data.places) { place in
                                Button {
                                    store.send(["type": "openPlace", "lat": place.lat, "lon": place.lon, "title": place.name])
                                } label: {
                                    row(symbol: "mappin.and.ellipse", title: place.name, subtitle: String(format: "%.3f, %.3f", place.lat, place.lon), tint: GoodStyle.green)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        if data.state == "empty" {
                            GoodEmptyLine(text: "Nothing matched “\(data.query)”. Try a shorter word.")
                        }
                        if data.state == "failed" {
                            GoodEmptyLine(text: "Search is not answering right now. Try again in a moment.")
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 4)
                    .padding(.bottom, 30)
                }
            }
        }
        .onAppear {
            store.send(["type": "query", "q": query])
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                fieldFocused = true
            }
        }
    }

    private func symbol(for id: String) -> String {
        switch id {
        case "home": return "house.fill"
        case "maps": return "map.fill"
        case "news": return "newspaper.fill"
        case "crime": return "chart.line.uptrend.xyaxis"
        case "batman": return "shield.lefthalf.filled"
        case "thielbot": return "sparkles"
        case "bulletin": return "text.bubble.fill"
        case "tools": return "wrench.and.screwdriver.fill"
        case "handover": return "doc.text.fill"
        case "settings": return "gearshape.fill"
        default: return "square.grid.2x2.fill"
        }
    }

    private func row(symbol: String, title: String, subtitle: String, tint: Color) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 34, height: 34)
                .background(tint.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                    .multilineTextAlignment(.leading)
                    .lineLimit(2)
                if !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                        .multilineTextAlignment(.leading)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 4)
            Image(systemName: "chevron.right")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(GoodStyle.dim)
        }
        .padding(12)
        .background(GoodStyle.card)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
    }
}
