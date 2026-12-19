import SwiftUI
import UIKit

/// The Handover note as native page text. The note ships inside the build;
/// the web app hands its parsed blocks here, so the phone draws headings,
/// lists, quotes and code itself.
struct GoodMarkdownItem: Equatable {
    let ordered: Bool
    let depth: Int
    let text: String
}

enum GoodMarkdownBlock: Equatable {
    case heading(Int, String)
    case paragraph(String)
    case list([GoodMarkdownItem])
    case quote(String)
    case code(String)
    case rule

    static func parse(_ raw: [Any]) -> [GoodMarkdownBlock] {
        (raw as? [[String: Any]] ?? []).compactMap { dict in
            let type = gpString(dict["type"])
            switch type {
            case "heading":
                let level = Int(gpDouble(dict["level"]) ?? 1)
                return .heading(min(max(level, 1), 3), gpString(dict["text"]))
            case "paragraph":
                return .paragraph(gpString(dict["text"]))
            case "quote":
                return .quote(gpString(dict["text"]))
            case "code":
                return .code((dict["lines"] as? [Any] ?? []).map { gpString($0) }.joined(separator: "\n"))
            case "rule":
                return .rule
            case "list":
                let items = (dict["items"] as? [[String: Any]] ?? []).map { row in
                    GoodMarkdownItem(
                        ordered: gpBool(row["ordered"]),
                        depth: Int(gpDouble(row["depth"]) ?? 0),
                        text: gpString(row["text"])
                    )
                }
                return items.isEmpty ? nil : .list(items)
            default:
                return nil
            }
        }
    }
}

private func goodInlineText(_ raw: String) -> AttributedString {
    let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
    return (try? AttributedString(markdown: raw, options: options)) ?? AttributedString(raw)
}

struct GoodHandoverRoot: View {
    let title: String
    let text: String
    let blocks: [GoodMarkdownBlock]
    let onClose: () -> Void

    @State private var shareItem: GoodShareItem?

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                topBar
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                            blockView(block)
                        }
                    }
                    .padding(.horizontal, 18)
                    .padding(.top, 16)
                    .padding(.bottom, 40)
                }
            }
        }
        .sheet(item: $shareItem) { item in
            GoodShareSheet(items: [item.url])
        }
    }

    private var topBar: some View {
        HStack(spacing: 6) {
            Button(action: onClose) {
                HStack(spacing: 3) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 13, weight: .bold))
                    Text("Back")
                        .font(.system(size: 15, weight: .semibold))
                }
                .foregroundStyle(GoodStyle.blue)
                .frame(minHeight: 40)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back to Home")
            Spacer(minLength: 6)
            Text(title)
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
            Spacer(minLength: 6)
            Button {
                share()
            } label: {
                Image(systemName: "arrow.down.circle")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(GoodStyle.blue)
                    .frame(width: 40, height: 40)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Download .md")
            Button {
                share()
            } label: {
                Image(systemName: "square.and.arrow.up")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(GoodStyle.blue)
                    .frame(width: 40, height: 40)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Share the handover note")
        }
        .padding(.horizontal, 10)
        .padding(.top, 6)
        .padding(.bottom, 8)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    private func share() {
        let name = title.lowercased().hasSuffix(".md") ? title.lowercased() : "handover.md"
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do {
            try text.write(to: url, atomically: true, encoding: .utf8)
            shareItem = GoodShareItem(url: url)
        } catch {
            /* the note still reads on the page */
        }
    }

    @ViewBuilder
    private func blockView(_ block: GoodMarkdownBlock) -> some View {
        switch block {
        case .heading(let level, let text):
            Text(goodInlineText(text))
                .font(.system(size: level == 1 ? 26 : level == 2 ? 21 : 17, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
                .lineSpacing(2)
                .padding(.top, level == 1 ? 4 : 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
        case .paragraph(let text):
            Text(goodInlineText(text))
                .font(.system(size: 15))
                .foregroundStyle(GoodStyle.ink)
                .lineSpacing(4)
                .frame(maxWidth: .infinity, alignment: .leading)
        case .quote(let text):
            HStack(alignment: .top, spacing: 10) {
                RoundedRectangle(cornerRadius: 2)
                    .fill(GoodStyle.blue)
                    .frame(width: 3)
                Text(goodInlineText(text))
                    .font(.system(size: 15))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(3)
            }
            .padding(.vertical, 2)
        case .code(let text):
            ScrollView(.horizontal, showsIndicators: false) {
                Text(text)
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundStyle(GoodStyle.ink)
                    .padding(12)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(GoodStyle.card2)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(GoodStyle.line, lineWidth: 1)
            )
        case .rule:
            Rectangle()
                .fill(GoodStyle.line)
                .frame(height: 1)
                .padding(.vertical, 4)
        case .list(let items):
            GoodHandoverList(items: items)
        }
    }
}

private struct GoodHandoverList: View {
    let items: [GoodMarkdownItem]

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                HStack(alignment: .top, spacing: 8) {
                    Text(row.marker)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .frame(minWidth: 20, alignment: .trailing)
                    Text(goodInlineText(row.text))
                        .font(.system(size: 15))
                        .foregroundStyle(GoodStyle.ink)
                        .lineSpacing(3)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.leading, CGFloat(row.depth) * 14)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var rows: [(marker: String, text: String, depth: Int)] {
        var counters: [Int: Int] = [:]
        return items.map { item in
            let depth = min(max(item.depth, 0), 6)
            if item.ordered {
                let next = (counters[depth] ?? 0) + 1
                counters[depth] = next
                for key in counters.keys where key > depth { counters[key] = 0 }
                return ("\(next).", item.text, depth)
            }
            counters[depth] = 0
            for key in counters.keys where key > depth { counters[key] = 0 }
            return ("•", item.text, depth)
        }
    }
}

/// The system share sheet, which carries Save to Files, AirDrop and Mail.
struct GoodShareItem: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}

struct GoodShareSheet: UIViewControllerRepresentable {
    let items: [URL]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
