import SwiftUI
import MapKit


// MARK: - Case workspace

private func batmanNodeKey(kind: String, title: String, canonicalKey: String) -> String {
    let canonical = canonicalKey.trimmingCharacters(in: .whitespacesAndNewlines)
    if !canonical.isEmpty { return "k:\(canonical)" }
    return "t:\(kind):\(title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())"
}

private func batmanNodeKey(_ node: BatmanNode) -> String {
    batmanNodeKey(kind: node.kind, title: node.title, canonicalKey: node.canonicalKey)
}

private func batmanEdgeColor(_ type: String) -> Color {
    switch type {
    case "supports": return GoodStyle.green
    case "contradicts": return GoodStyle.red
    case "mentions": return GoodStyle.blue
    case "located-at": return GoodStyle.amber
    case "part-of": return GoodStyle.violet
    case "leads-to": return GoodStyle.blueDeep
    case "same-as": return GoodStyle.violet
    default: return GoodStyle.dim
    }
}

private func batmanReportMarkdown(_ caseDoc: BatmanCase, summary: String) -> String {
    var lines = ["# \(caseDoc.title)", ""]
    if !caseDoc.summaryDescription.isEmpty {
        lines.append(caseDoc.summaryDescription)
        lines.append("")
    }
    lines.append("_\(caseDoc.nodes.count) items · \(caseDoc.edges.count) links_")
    lines.append("")
    if !summary.isEmpty {
        lines.append("## Summary")
        lines.append("")
        lines.append(summary)
        lines.append("")
    }
    let kinds = [
        ("person", "People"), ("org", "Organisations"), ("article", "Articles"), ("event", "Events"),
        ("xpost", "X posts"), ("link", "Links"), ("location", "Locations"), ("image", "Images"),
        ("aircraft", "Aircraft"), ("vessel", "Vessels"), ("signal", "Signals"), ("text", "Notes"),
    ]
    for (kind, title) in kinds {
        let group = caseDoc.nodes.filter { $0.kind == kind }
        if group.isEmpty { continue }
        lines.append("## \(title)")
        lines.append("")
        for node in group {
            var line = "- **\(node.title)**"
            if !node.displayText.isEmpty { line += ": \(node.displayText)" }
            lines.append(line)
            if !node.url.isEmpty { lines.append("  - \(node.url)") }
        }
        lines.append("")
    }
    if !caseDoc.edges.isEmpty {
        let byId = Dictionary(caseDoc.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        lines.append("## Links")
        lines.append("")
        for edge in caseDoc.edges {
            let from = byId[edge.from]?.title ?? edge.from
            let to = byId[edge.to]?.title ?? edge.to
            lines.append("- \(from) -> \(edge.typeLabel.lowercased()) -> \(to) (\(Int((edge.confidence * 100).rounded()))%)")
            if !edge.note.isEmpty { lines.append("  - \(edge.note)") }
        }
        lines.append("")
    }
    return lines.joined(separator: "\n")
}

struct BatmanCaseWorkspaceView: View {
    @ObservedObject var store: BatmanNativeStore
    let caseId: String
    let onDeleted: () -> Void

    @State private var segment = 0
    @State private var showAddEvidence = false
    @State private var selectedNodeId: String?
    @State private var showLinkEditor = false
    @State private var linkEditorEdgeId: String?
    @State private var linkEditorFrom: String?
    @State private var showMap = false
    @State private var showEditCase = false
    @State private var confirmDelete = false
    @State private var evidenceQuery = ""

    var body: some View {
        Group {
            if let caseDoc = store.caseById(caseId) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        header(caseDoc)
                        GoodSegmentedBar(
                            items: ["Evidence", "Links", "Timeline", "Analysis", "Report"],
                            selection: $segment
                        )
                        switch segment {
                        case 0: evidenceTab(caseDoc)
                        case 1: linksTab(caseDoc)
                        case 2: timelineTab(caseDoc)
                        case 3: BatmanAnalysisTab(store: store, caseDoc: caseDoc) { nodeId in
                            selectedNodeId = nodeId
                        }
                        default: BatmanReportTab(store: store, caseDoc: caseDoc)
                        }
                    }
                    .padding(16)
                    .frame(maxWidth: 560, alignment: .leading)
                    .frame(maxWidth: .infinity)
                }
                .scrollDismissesKeyboard(.interactively)
                .sheet(isPresented: $showAddEvidence) {
                    BatmanAddEvidenceView(store: store, caseId: caseId)
                        .presentationDetents([.large])
                        .preferredColorScheme(.dark)
                }
                .sheet(isPresented: Binding(
                    get: { selectedNodeId != nil },
                    set: { if !$0 { selectedNodeId = nil } }
                )) {
                    if let nodeId = selectedNodeId {
                        BatmanNodeDetailSheet(store: store, caseId: caseId, nodeId: nodeId) { fromId in
                            selectedNodeId = nil
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                                linkEditorEdgeId = nil
                                linkEditorFrom = fromId
                                showLinkEditor = true
                            }
                        }
                        .presentationDetents([.medium, .large])
                        .preferredColorScheme(.dark)
                    }
                }
                .sheet(isPresented: $showLinkEditor) {
                    BatmanLinkEditorView(store: store, caseId: caseId, edgeId: linkEditorEdgeId, fromNodeId: linkEditorFrom)
                        .presentationDetents([.large])
                        .preferredColorScheme(.dark)
                }
                .sheet(isPresented: $showMap) {
                    BatmanCaseMapView(store: store, caseId: caseId) { nodeId in
                        showMap = false
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                            selectedNodeId = nodeId
                        }
                    }
                    .preferredColorScheme(.dark)
                }
                .sheet(isPresented: $showEditCase) {
                    BatmanCaseEditView(store: store, caseId: caseId)
                        .presentationDetents([.medium, .large])
                        .preferredColorScheme(.dark)
                }
                .sheet(item: Binding(
                    get: { store.sharedCase },
                    set: { if $0 == nil { store.clearSharedCase() } }
                )) { shared in
                    BatmanSharedLinkView(shared: shared)
                        .presentationDetents([.medium])
                        .preferredColorScheme(.dark)
                }
                .confirmationDialog("Delete this case?", isPresented: $confirmDelete, titleVisibility: .visible) {
                    Button("Delete case", role: .destructive) {
                        store.send(["type": "deleteCase", "caseId": caseId])
                        onDeleted()
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("The case and its items are removed.")
                }
            } else {
                GoodEmptyLine(text: "This case is gone.")
                    .padding(18)
            }
        }
    }

    private func header(_ caseDoc: BatmanCase) -> some View {
        GoodGroupCard {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top, spacing: 8) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(caseDoc.title)
                            .font(.system(size: 22, weight: .bold))
                            .foregroundStyle(GoodStyle.ink)
                        if !caseDoc.summaryDescription.isEmpty {
                            Text(caseDoc.summaryDescription)
                                .font(.system(size: 13))
                                .foregroundStyle(GoodStyle.dim)
                                .lineSpacing(2)
                        }
                        Text("\(caseDoc.nodes.count) item\(caseDoc.nodes.count == 1 ? "" : "s") · \(caseDoc.linkCount) link\(caseDoc.linkCount == 1 ? "" : "s")\(caseDoc.updatedText.isEmpty ? "" : " · \(caseDoc.updatedText)")")
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                    }
                    Spacer(minLength: 4)
                    Menu {
                        Button {
                            showEditCase = true
                        } label: {
                            Label("Edit case", systemImage: "pencil")
                        }
                        if caseDoc.visibility == "link" {
                            Button {
                                store.send(["type": "setCaseShare", "caseId": caseId, "visible": false])
                            } label: {
                                Label("Make private", systemImage: "lock.fill")
                            }
                        } else {
                            Button {
                                store.send(["type": "setCaseShare", "caseId": caseId, "visible": true])
                            } label: {
                                Label("Share read-only link", systemImage: "link")
                            }
                        }
                        Button(role: .destructive) {
                            confirmDelete = true
                        } label: {
                            Label("Delete case", systemImage: "trash")
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle.fill")
                            .font(.system(size: 22, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                            .frame(width: 40, height: 40)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Case actions")
                }
                HStack(spacing: 10) {
                    GoodPrimaryButton(title: "Add evidence", symbol: "plus.circle.fill") {
                        showAddEvidence = true
                    }
                    GoodSecondaryButton(title: "Ask ThielBot", symbol: "sparkles") {
                        segment = 3
                    }
                }
            }
            .padding(14)
        }
    }

    @ViewBuilder
    private func evidenceTab(_ caseDoc: BatmanCase) -> some View {
        let needle = evidenceQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let nodes = caseDoc.nodes.reversed().filter { node in
            guard !needle.isEmpty else { return true }
            return "\(node.title) \(node.summary) \(node.note) \(node.source)".lowercased().contains(needle)
        }
        VStack(alignment: .leading, spacing: 8) {
            if caseDoc.nodes.isEmpty {
                GoodGroupCard {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("No evidence yet")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                        Text("Add a record from the index, something you saved, a web result or a note.")
                            .font(.system(size: 13))
                            .foregroundStyle(GoodStyle.dim)
                            .lineSpacing(2)
                        GoodPrimaryButton(title: "Add evidence", symbol: "plus.circle.fill") {
                            showAddEvidence = true
                        }
                    }
                    .padding(14)
                }
            } else {
                if caseDoc.nodes.count > 6 {
                    TextField("Search this case", text: $evidenceQuery)
                        .font(.system(size: 15))
                        .foregroundStyle(GoodStyle.ink)
                        .goodFieldChrome()
                }
                if caseDoc.nodes.contains(where: { $0.hasLocation }) {
                    GoodSecondaryButton(title: "Map", symbol: "map.fill") {
                        showMap = true
                    }
                }
                if nodes.isEmpty {
                    GoodEmptyLine(text: "No items match that search.")
                } else {
                    ForEach(nodes) { node in
                        nodeRow(node, caseDoc)
                    }
                }
                GoodPrimaryButton(title: "Add evidence", symbol: "plus.circle.fill") {
                    showAddEvidence = true
                }
            }
        }
    }

    private func nodeRow(_ node: BatmanNode, _ caseDoc: BatmanCase) -> some View {
        let links = caseDoc.edges.filter { $0.from == node.id || $0.to == node.id }.count
        return Button {
            selectedNodeId = node.id
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Image(systemName: node.kindSymbol)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                    Text(node.kindLabel.uppercased())
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(GoodStyle.blue)
                    Spacer(minLength: 4)
                    if links > 0 {
                        Text("\(links) link\(links == 1 ? "" : "s")")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                    }
                }
                Text(node.title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                    .lineLimit(3)
                if !node.displayText.isEmpty {
                    Text(node.displayText)
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(2)
                }
                let meta = [node.source, batmanDateText(node.timeMs)].filter { !$0.isEmpty }.joined(separator: " · ")
                if !meta.isEmpty {
                    Text(meta)
                        .font(.system(size: 11))
                        .foregroundStyle(GoodStyle.dim)
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func linksTab(_ caseDoc: BatmanCase) -> some View {
        let byId = Dictionary(caseDoc.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        VStack(alignment: .leading, spacing: 8) {
            if caseDoc.nodes.count < 2 {
                Text("Add at least two items before linking them.")
                    .font(.system(size: 13))
                    .foregroundStyle(GoodStyle.dim)
            }
            if caseDoc.edges.isEmpty {
                GoodEmptyLine(text: "No links yet. Link two items to show what supports or contradicts what.")
            } else {
                ForEach(caseDoc.edges) { edge in
                    Button {
                        linkEditorEdgeId = edge.id
                        linkEditorFrom = nil
                        showLinkEditor = true
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 6) {
                                Text(byId[edge.from]?.title ?? "Item")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .lineLimit(1)
                                Image(systemName: "arrow.right")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(GoodStyle.dim)
                                Text(byId[edge.to]?.title ?? "Item")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .lineLimit(1)
                            }
                            HStack(spacing: 6) {
                                Text(edge.typeLabel)
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(batmanEdgeColor(edge.type))
                                Text("\(Int((edge.confidence * 100).rounded()))%")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(GoodStyle.dim)
                                if edge.direction == "undirected" {
                                    Text("Both ways")
                                        .font(.system(size: 11))
                                        .foregroundStyle(GoodStyle.dim)
                                }
                            }
                            if !edge.note.isEmpty {
                                Text(edge.note)
                                    .font(.system(size: 12))
                                    .foregroundStyle(GoodStyle.dim)
                                    .lineLimit(2)
                            }
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
            }
            GoodPrimaryButton(title: "Add link", symbol: "link.badge.plus") {
                linkEditorEdgeId = nil
                linkEditorFrom = nil
                showLinkEditor = true
            }
            .disabled(caseDoc.nodes.count < 2)
            .opacity(caseDoc.nodes.count < 2 ? 0.5 : 1)
        }
    }

    @ViewBuilder
    private func timelineTab(_ caseDoc: BatmanCase) -> some View {
        let dated = caseDoc.nodes.filter { $0.timeMs > 0 }.sorted { $0.timeMs < $1.timeMs }
        let undated = caseDoc.nodes.filter { $0.timeMs <= 0 }
        let grouped = Dictionary(grouping: dated) { node in
            Calendar.current.component(.year, from: Date(timeIntervalSince1970: node.timeMs / 1000))
        }
        VStack(alignment: .leading, spacing: 8) {
            if dated.isEmpty {
                GoodEmptyLine(text: "None of these items carry a date.")
            }
            ForEach(grouped.keys.sorted(), id: \.self) { year in
                Text(String(year))
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                    .padding(.top, 4)
                ForEach(grouped[year] ?? []) { node in
                    timelineRow(node, dateText: batmanDateText(node.timeMs))
                }
            }
            if !undated.isEmpty {
                Text("No date")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(GoodStyle.dim)
                    .padding(.top, 6)
                ForEach(undated) { node in
                    timelineRow(node, dateText: "No date")
                }
            }
        }
    }

    private func timelineRow(_ node: BatmanNode, dateText: String) -> some View {
        Button {
            selectedNodeId = node.id
        } label: {
            HStack(alignment: .top, spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(dateText)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                    Text(node.title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(3)
                    Text(node.kindLabel)
                        .font(.system(size: 11))
                        .foregroundStyle(GoodStyle.dim)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(GoodStyle.dim)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Analysis tab

private struct BatmanAnalysisTab: View {
    @ObservedObject var store: BatmanNativeStore
    let caseDoc: BatmanCase
    let onOpenNode: (String) -> Void

    @State private var question = "What connects these items, and what contradicts?"

    private var analysis: BatmanAnalysis? {
        guard let current = store.analysis, current.caseId == caseDoc.id else { return nil }
        return current
    }

    var body: some View {
        let current = analysis
        let byId = Dictionary(caseDoc.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        VStack(alignment: .leading, spacing: 10) {
            Text("Question")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(GoodStyle.dim)
            TextField("What should ThielBot answer?", text: $question, axis: .vertical)
                .lineLimit(1...3)
                .font(.system(size: 15))
                .foregroundStyle(GoodStyle.ink)
                .goodFieldChrome()
            if caseDoc.nodes.count < 2 {
                Text("Add at least two items for ThielBot to read.")
                    .font(.system(size: 13))
                    .foregroundStyle(GoodStyle.dim)
            }
            GoodPrimaryButton(title: current?.busy == true ? "Reading the case…" : "Read the case", symbol: "sparkles") {
                let text = question.trimmingCharacters(in: .whitespacesAndNewlines)
                store.send([
                    "type": "analyzeCase",
                    "caseId": caseDoc.id,
                    "question": text.isEmpty ? "What connects these items, and what contradicts?" : text,
                ])
            }
            .disabled(caseDoc.nodes.count < 2 || current?.busy == true)
            .opacity(caseDoc.nodes.count < 2 || current?.busy == true ? 0.5 : 1)
            if current?.busy == true {
                HStack(spacing: 8) {
                    ProgressView().tint(GoodStyle.blue)
                    Text("ThielBot is reading \(min(caseDoc.nodes.count, 40)) item\(caseDoc.nodes.count == 1 ? "" : "s")…")
                        .font(.system(size: 13))
                        .foregroundStyle(GoodStyle.dim)
                }
            }
            if let error = current?.error, !error.isEmpty {
                Text(error)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(GoodStyle.red)
            }
            if let answer = current?.answer {
                GoodGroupCard {
                    VStack(alignment: .leading, spacing: 8) {
                        if !answer.narrative.isEmpty {
                            Text("Narrative")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(GoodStyle.blue)
                            Text(answer.narrative)
                                .font(.system(size: 15))
                                .foregroundStyle(GoodStyle.ink)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        if !answer.connections.isEmpty {
                            Text("Connections")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(GoodStyle.green)
                            ForEach(Array(answer.connections.enumerated()), id: \.offset) { _, claim in
                                claimRow(claim, byId: byId)
                            }
                        }
                        if !answer.contradictions.isEmpty {
                            Text("Contradictions")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(GoodStyle.red)
                            ForEach(Array(answer.contradictions.enumerated()), id: \.offset) { _, claim in
                                claimRow(claim, byId: byId)
                            }
                        }
                        if !answer.gaps.isEmpty {
                            Text("What is missing")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(GoodStyle.amber)
                            ForEach(Array(answer.gaps.enumerated()), id: \.offset) { _, gap in
                                Text("· \(gap)")
                                    .font(.system(size: 13))
                                    .foregroundStyle(GoodStyle.ink)
                            }
                        }
                        Text("Confidence \(Int((answer.confidence * 100).rounded()))% · \(answer.source == "arithmetic" ? "Counted from the case" : "Read by ThielBot")")
                            .font(.system(size: 11))
                            .foregroundStyle(GoodStyle.dim)
                    }
                    .padding(14)
                }
            }
            if !caseDoc.aiNotes.isEmpty {
                Text("Saved notes")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                    .padding(.top, 4)
                ForEach(caseDoc.aiNotes.suffix(5).reversed()) { note in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(note.prompt)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                        if !note.dateText.isEmpty {
                            Text(note.dateText)
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        if !note.narrative.isEmpty {
                            Text(note.narrative)
                                .font(.system(size: 13))
                                .foregroundStyle(GoodStyle.dim)
                                .lineLimit(4)
                        }
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(GoodStyle.card)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                }
            }
            Text("ThielBot reads the case items and up to 40 items in one read.")
                .font(.system(size: 11))
                .foregroundStyle(GoodStyle.dim)
        }
    }

    private func claimRow(_ claim: BatmanClaim, byId: [String: BatmanNode]) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(claim.claim)
                .font(.system(size: 13))
                .foregroundStyle(GoodStyle.ink)
                .fixedSize(horizontal: false, vertical: true)
            let titles = claim.nodeIds.compactMap { byId[$0]?.title }.filter { !$0.isEmpty }
            if !titles.isEmpty {
                Button {
                    if let id = claim.nodeIds.first(where: { byId[$0] != nil }) {
                        onOpenNode(id)
                    }
                } label: {
                    Text(titles.joined(separator: ", "))
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .multilineTextAlignment(.leading)
                }
                .buttonStyle(.plain)
            }
        }
    }
}

// MARK: - Report tab

private struct BatmanReportTab: View {
    @ObservedObject var store: BatmanNativeStore
    let caseDoc: BatmanCase

    @State private var summary = ""
    @State private var loadedId = ""
    @State private var shareItem: GoodShareItem?
    @State private var copied = false
    @FocusState private var editing: Bool

    private var markdown: String {
        batmanReportMarkdown(caseDoc, summary: summary.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Summary")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(GoodStyle.dim)
            TextEditor(text: $summary)
                .focused($editing)
                .font(.system(size: 14))
                .foregroundStyle(GoodStyle.ink)
                .scrollContentBackground(.hidden)
                .padding(8)
                .frame(minHeight: 110)
                .background(GoodStyle.card2)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(editing ? GoodStyle.blue : GoodStyle.line, lineWidth: 1)
                )
            if summary != caseDoc.reportBody {
                GoodPrimaryButton(title: "Save summary", symbol: "checkmark.circle.fill") {
                    store.send([
                        "type": "updateCase",
                        "caseId": caseDoc.id,
                        "reportBody": summary,
                    ])
                }
            } else if !caseDoc.reportBody.isEmpty {
                Text("Summary saved")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(GoodStyle.green)
            }
            GoodGroupCard {
                VStack(alignment: .leading, spacing: 6) {
                    Text(caseDoc.title)
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    if !caseDoc.summaryDescription.isEmpty {
                        Text(caseDoc.summaryDescription)
                            .font(.system(size: 13))
                            .foregroundStyle(GoodStyle.dim)
                    }
                    if !summary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Text(summary.trimmingCharacters(in: .whitespacesAndNewlines))
                            .font(.system(size: 13))
                            .foregroundStyle(GoodStyle.ink)
                    }
                    Text("\(caseDoc.nodes.count) item\(caseDoc.nodes.count == 1 ? "" : "s") · \(caseDoc.edges.count) link\(caseDoc.edges.count == 1 ? "" : "s")")
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                    ForEach(caseDoc.nodes.prefix(8)) { node in
                        Text("· \(node.kindLabel): \(node.title)")
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(1)
                    }
                    if caseDoc.nodes.count > 8 {
                        Text("and \(caseDoc.nodes.count - 8) more")
                            .font(.system(size: 11))
                            .foregroundStyle(GoodStyle.dim)
                    }
                }
                .padding(14)
            }
            GoodPrimaryButton(title: "Share report", symbol: "square.and.arrow.up") {
                share()
            }
            GoodSecondaryButton(title: copied ? "Markdown copied" : "Copy Markdown", symbol: "doc.on.doc") {
                UIPasteboard.general.string = markdown
                copied = true
            }
            Text("Share writes a Markdown file to the share sheet.")
                .font(.system(size: 11))
                .foregroundStyle(GoodStyle.dim)
        }
        .onAppear {
            loadedId = caseDoc.id
            summary = caseDoc.reportBody
        }
        .onChange(of: caseDoc.reportBody) { _, next in
            if !editing { summary = next }
        }
        .onChange(of: caseDoc.id) { _, next in
            if next != loadedId {
                loadedId = next
                summary = caseDoc.reportBody
            }
        }
        .sheet(item: $shareItem) { item in
            GoodShareSheet(items: [item.url])
        }
    }

    private func share() {
        let stamp = Int(Date().timeIntervalSince1970)
        let clean = caseDoc.title
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: ":", with: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let name = "\(clean.isEmpty ? "case" : clean)-\(stamp).md"
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do {
            try markdown.data(using: .utf8)?.write(to: url, options: .atomic)
            shareItem = GoodShareItem(url: url)
        } catch { /* the share sheet stays closed */ }
    }
}

// MARK: - Node detail sheet

private struct BatmanNodeDetailSheet: View {
    @ObservedObject var store: BatmanNativeStore
    let caseId: String
    let nodeId: String
    let onLink: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var armedRemove = false

    var body: some View {
        ScrollView {
            if let caseDoc = store.caseById(caseId), let node = caseDoc.nodes.first(where: { $0.id == nodeId }) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(node.kindLabel.uppercased())
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(GoodStyle.blue)
                    Text(node.title)
                        .font(.system(size: 21, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    if !node.summary.isEmpty {
                        Text(node.summary)
                            .font(.system(size: 15))
                            .foregroundStyle(GoodStyle.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if !node.note.isEmpty && node.note != node.summary {
                        Text(node.note)
                            .font(.system(size: 14))
                            .foregroundStyle(GoodStyle.dim)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        if !node.source.isEmpty { detailRow("Source", node.source) }
                        if node.timeMs > 0 { detailRow("Date", batmanDateText(node.timeMs)) }
                        if let confidence = node.confidence { detailRow("Confidence", "\(Int((confidence * 100).rounded()))%") }
                        if !node.tags.isEmpty { detailRow("Tags", node.tags.joined(separator: ", ")) }
                        if node.hasLocation, let lat = node.lat, let lon = node.lon {
                            detailRow("Location", String(format: "%.4f, %.4f", lat, lon))
                        }
                    }
                    if node.hasLocation, let lat = node.lat, let lon = node.lon {
                        GoodSecondaryButton(title: "Open in Maps", symbol: "map.fill") {
                            batmanOpenInMaps(lat: lat, lon: lon, name: node.title)
                        }
                    }
                    if !node.url.isEmpty {
                        GoodSecondaryButton(title: "Open original", symbol: "safari.fill") {
                            GoodLinks.open(node.url)
                        }
                    }
                    GoodPrimaryButton(title: "Link to another item", symbol: "link.badge.plus") {
                        onLink(node.id)
                    }
                    GoodSecondaryButton(title: armedRemove ? "Remove this item and its links?" : "Remove from case", symbol: "trash") {
                        if armedRemove {
                            store.send(["type": "removeNode", "caseId": caseId, "nodeId": nodeId])
                            armedRemove = false
                            dismiss()
                        } else {
                            armedRemove = true
                        }
                    }
                    Text("Removing an item also removes its links.")
                        .font(.system(size: 11))
                        .foregroundStyle(GoodStyle.dim)
                }
                .padding(18)
                .frame(maxWidth: 560, alignment: .leading)
                .frame(maxWidth: .infinity)
            } else {
                GoodEmptyLine(text: "This item is gone.")
                    .padding(18)
            }
        }
    }

    private func detailRow(_ label: String, _ value: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Text(label)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(GoodStyle.dim)
            Spacer(minLength: 8)
            Text(value)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(GoodStyle.ink)
                .multilineTextAlignment(.trailing)
        }
    }
}

// MARK: - Link editor

private struct BatmanLinkEditorView: View {
    @ObservedObject var store: BatmanNativeStore
    let caseId: String
    let edgeId: String?
    let fromNodeId: String?

    @Environment(\.dismiss) private var dismiss
    @State private var fromId = ""
    @State private var toId = ""
    @State private var type = "related"
    @State private var oneWay = true
    @State private var confidence = 0.6
    @State private var note = ""
    @State private var loaded = false
    @State private var busy = false
    @State private var armedRemove = false
    @State private var localError = ""

    private let types: [(id: String, label: String)] = [
        ("supports", "Supports"),
        ("contradicts", "Contradicts"),
        ("mentions", "Mentions"),
        ("located-at", "Located at"),
        ("part-of", "Part of"),
        ("leads-to", "Leads to"),
        ("same-as", "Same as"),
        ("related", "Related"),
    ]

    var body: some View {
        ScrollView {
            if let caseDoc = store.caseById(caseId) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(edgeId == nil ? "New link" : "Edit link")
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    itemPicker("First item", selection: $fromId, nodes: caseDoc.nodes)
                    itemPicker("Second item", selection: $toId, nodes: caseDoc.nodes)
                    Text("Relationship")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(types, id: \.id) { entry in
                                Button {
                                    type = entry.id
                                } label: {
                                    Text(entry.label)
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(type == entry.id ? .white : GoodStyle.ink)
                                        .padding(.horizontal, 12)
                                        .frame(minHeight: 38)
                                        .background(type == entry.id ? GoodStyle.blue : GoodStyle.card2)
                                        .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    Toggle(isOn: $oneWay) {
                        Text("One way")
                            .font(.system(size: 15))
                            .foregroundStyle(GoodStyle.ink)
                    }
                    .tint(GoodStyle.blue)
                    Text("Confidence \(Int((confidence * 100).rounded()))%")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim)
                    Slider(value: $confidence, in: 0.1...1.0, step: 0.05)
                        .tint(GoodStyle.blue)
                    TextField("Why these two are linked", text: $note, axis: .vertical)
                        .lineLimit(2...4)
                        .font(.system(size: 15))
                        .foregroundStyle(GoodStyle.ink)
                        .goodFieldChrome()
                    if !localError.isEmpty {
                        Text(localError)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(GoodStyle.red)
                    }
                    if let notice = store.notice, notice.tone == "error", !notice.text.isEmpty {
                        Text(notice.text)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(GoodStyle.red)
                    }
                    GoodPrimaryButton(title: busy ? "Saving…" : (edgeId == nil ? "Add link" : "Save link"), symbol: "checkmark.circle.fill") {
                        save()
                    }
                    .disabled(busy)
                    .opacity(busy ? 0.55 : 1)
                    if edgeId != nil {
                        GoodSecondaryButton(title: armedRemove ? "Remove this link?" : "Remove link", symbol: "trash") {
                            if armedRemove {
                                store.send(["type": "removeEdge", "caseId": caseId, "edgeId": edgeId ?? ""])
                                dismiss()
                            } else {
                                armedRemove = true
                            }
                        }
                    }
                    GoodSecondaryButton(title: "Cancel", symbol: "xmark") {
                        dismiss()
                    }
                }
                .padding(18)
                .frame(maxWidth: 560, alignment: .leading)
                .frame(maxWidth: .infinity)
            } else {
                GoodEmptyLine(text: "This case is gone.")
                    .padding(18)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .onAppear { load() }
        .onChange(of: store.notice?.seq) { _, _ in
            if store.notice?.tone == "error" {
                busy = false
            } else if busy {
                dismiss()
            }
        }
    }

    private func itemPicker(_ title: String, selection: Binding<String>, nodes: [BatmanNode]) -> some View {
        Menu {
            ForEach(nodes) { node in
                Button {
                    selection.wrappedValue = node.id
                } label: {
                    Text(node.title)
                }
            }
        } label: {
            HStack(spacing: 8) {
                Text(title)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
                Spacer(minLength: 8)
                Text(nodes.first(where: { $0.id == selection.wrappedValue })?.title ?? "Choose an item")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                    .lineLimit(1)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(GoodStyle.dim)
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 46)
            .background(GoodStyle.card2)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
        }
        .accessibilityLabel(title)
    }

    private func load() {
        guard !loaded, let caseDoc = store.caseById(caseId) else { return }
        loaded = true
        if let edgeId, let edge = caseDoc.edges.first(where: { $0.id == edgeId }) {
            fromId = edge.from
            toId = edge.to
            type = edge.type
            oneWay = edge.direction != "undirected"
            confidence = edge.confidence
            note = edge.note
            return
        }
        if let fromNodeId { fromId = fromNodeId }
        if fromId.isEmpty, let first = caseDoc.nodes.first { fromId = first.id }
        if toId.isEmpty, let second = caseDoc.nodes.first(where: { $0.id != fromId }) { toId = second.id }
    }

    private func save() {
        guard !busy else { return }
        localError = ""
        guard !fromId.isEmpty, !toId.isEmpty, fromId != toId else {
            localError = "Choose two different items."
            return
        }
        busy = true
        if let edgeId {
            store.send([
                "type": "updateEdge",
                "caseId": caseId,
                "edgeId": edgeId,
                "patch": [
                    "type": type,
                    "direction": oneWay ? "directed" : "undirected",
                    "confidence": confidence,
                    "note": note,
                ],
            ])
        } else {
            store.send([
                "type": "addEdge",
                "caseId": caseId,
                "from": fromId,
                "to": toId,
                "type": type,
                "direction": oneWay ? "directed" : "undirected",
                "confidence": confidence,
                "note": note,
            ])
        }
    }
}

// MARK: - Add evidence sheet

private struct BatmanAddEvidenceView: View {
    @ObservedObject var store: BatmanNativeStore
    let caseId: String

    @Environment(\.dismiss) private var dismiss
    @State private var source = 0
    @State private var query = ""
    @State private var focus: BatmanFocus = .everything
    @State private var note = ""
    @State private var pendingKey = ""
    @State private var notePending = false
    @State private var webQuery = ""
    @State private var copied = ""
    @FocusState private var noteFocused: Bool

    private var caseDoc: BatmanCase? { store.caseById(caseId) }

    private var existingKeys: Set<String> {
        Set((caseDoc?.nodes ?? []).map { batmanNodeKey($0) })
    }

    private var errorText: String {
        guard let notice = store.notice, notice.tone == "error" else { return "" }
        return notice.text
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Add evidence")
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Spacer()
                GoodDoneButton(title: "Done") { dismiss() }
            }
            .padding(.horizontal, 16)
            .padding(.top, 14)
            .padding(.bottom, 8)
            GoodSegmentedBar(
                items: ["Records", "Saved", "Web", "Note"],
                selection: $source
            )
            .padding(.horizontal, 16)
            if !errorText.isEmpty {
                Text(errorText)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(GoodStyle.red)
                    .padding(.horizontal, 16)
                    .padding(.top, 6)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    switch source {
                    case 0: recordsSection
                    case 1: savedSection
                    case 2: webSection
                    default: noteSection
                    }
                }
                .padding(16)
                .frame(maxWidth: 560, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .onChange(of: store.notice?.seq) { _, _ in
            pendingKey = ""
            if notePending {
                notePending = false
                if store.notice?.tone != "error" { note = "" }
            }
        }
    }

    @ViewBuilder
    private var recordsSection: some View {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let rows = store.records.filter { record in
            guard focus.allows(record.kind) else { return false }
            guard !needle.isEmpty else { return true }
            return "\(record.title) \(record.summary) \(record.source)".lowercased().contains(needle)
        }
        TextField("Search people, events, news", text: $query)
            .font(.system(size: 15))
            .foregroundStyle(GoodStyle.ink)
            .goodFieldChrome()
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach([BatmanFocus.everything, .people, .events, .news], id: \.rawValue) { entry in
                    Button {
                        focus = entry
                    } label: {
                        Text(entry.title)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(focus == entry ? .white : GoodStyle.ink)
                            .padding(.horizontal, 12)
                            .frame(minHeight: 36)
                            .background(focus == entry ? GoodStyle.blue : GoodStyle.card2)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        if rows.isEmpty {
            GoodEmptyLine(text: store.records.isEmpty ? "Nothing is indexed yet." : "No records match.")
        } else {
            ForEach(rows.prefix(120)) { record in
                let key = batmanNodeKey(kind: record.kind, title: record.title, canonicalKey: record.canonicalKey.isEmpty ? record.id : record.canonicalKey)
                let added = existingKeys.contains(key)
                Button {
                    addRecord(record, key: key)
                } label: {
                    HStack(alignment: .top, spacing: 10) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(record.kindLabel.uppercased())
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(GoodStyle.blue)
                            Text(record.title)
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                                .lineLimit(3)
                            if !record.summary.isEmpty {
                                Text(record.summary)
                                    .font(.system(size: 12))
                                    .foregroundStyle(GoodStyle.dim)
                                    .lineLimit(2)
                            }
                        }
                        Spacer(minLength: 4)
                        Text(added ? "Added" : (pendingKey == key ? "Adding…" : "Add"))
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(added ? GoodStyle.green : GoodStyle.blue)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(GoodStyle.card)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(added || pendingKey == key)
            }
        }
    }

    @ViewBuilder
    private var savedSection: some View {
        if store.saved.isEmpty {
            GoodEmptyLine(text: "Nothing is saved yet. Save a place, a pin or a story, then it appears here.")
        } else {
            ForEach(store.saved) { item in
                let key = batmanNodeKey(kind: item.kind, title: item.title, canonicalKey: item.canonicalKey)
                let added = existingKeys.contains(key)
                Button {
                    addSaved(item, key: key)
                } label: {
                    HStack(alignment: .top, spacing: 10) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(item.kindLabel.uppercased())
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(GoodStyle.blue)
                            Text(item.title)
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                                .lineLimit(2)
                            if !item.summary.isEmpty {
                                Text(item.summary)
                                    .font(.system(size: 12))
                                    .foregroundStyle(GoodStyle.dim)
                                    .lineLimit(2)
                            }
                        }
                        Spacer(minLength: 4)
                        Text(added ? "Added" : (pendingKey == key ? "Adding…" : "Add"))
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(added ? GoodStyle.green : GoodStyle.blue)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(GoodStyle.card)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(added || pendingKey == key)
            }
        }
    }

    @ViewBuilder
    private var webSection: some View {
        HStack(spacing: 8) {
            TextField("Search the open web", text: $webQuery)
                .font(.system(size: 15))
                .foregroundStyle(GoodStyle.ink)
                .goodFieldChrome()
                .submitLabel(.search)
                .onSubmit { runWebSearch() }
            Button {
                runWebSearch()
            } label: {
                Text(store.web.busy ? "Searching…" : "Search")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
                    .background(GoodStyle.blue.opacity(webQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.45 : 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            .buttonStyle(.plain)
            .disabled(store.web.busy || webQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        if !store.web.error.isEmpty {
            Text(store.web.error)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(GoodStyle.red)
        }
        if store.web.busy {
            ProgressView()
                .tint(GoodStyle.blue)
                .frame(maxWidth: .infinity)
                .padding(.top, 16)
        } else if store.web.results.isEmpty {
            GoodEmptyLine(text: store.web.query.isEmpty ? "Search the open web for what is not in the index yet." : "Nothing came back for that search.")
        } else {
            ForEach(store.web.results) { hit in
                let key = "k:\(hit.url)"
                let added = existingKeys.contains(key)
                VStack(alignment: .leading, spacing: 6) {
                    Text(hit.title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                        .lineLimit(3)
                    if !hit.content.isEmpty {
                        Text(hit.content)
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                            .lineLimit(3)
                    }
                    HStack(spacing: 10) {
                        Button {
                            addWebHit(hit, key: key)
                        } label: {
                            Text(added ? "Added" : (pendingKey == key ? "Adding…" : "Add"))
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(added ? GoodStyle.green : GoodStyle.blue)
                                .frame(minHeight: 40)
                        }
                        .buttonStyle(.plain)
                        .disabled(added || pendingKey == key)
                        Button {
                            GoodLinks.open(hit.url)
                        } label: {
                            Text("Open")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(GoodStyle.blue)
                                .frame(minHeight: 40)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(GoodStyle.card)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
            }
        }
    }

    @ViewBuilder
    private var noteSection: some View {
        Text("Add a note")
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(GoodStyle.dim)
        TextEditor(text: $note)
            .focused($noteFocused)
            .font(.system(size: 15))
            .foregroundStyle(GoodStyle.ink)
            .scrollContentBackground(.hidden)
            .padding(8)
            .frame(minHeight: 120)
            .background(GoodStyle.card2)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(noteFocused ? GoodStyle.blue : GoodStyle.line, lineWidth: 1)
            )
        GoodPrimaryButton(title: notePending ? "Adding…" : "Add note", symbol: "note.text.badge.plus") {
            let text = note.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty, !notePending else { return }
            notePending = true
            noteFocused = false
            store.send(["type": "addNote", "caseId": caseId, "text": text])
        }
        .disabled(notePending || note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        .opacity(notePending || note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.5 : 1)
        Text("The note is saved in the case as a text item.")
            .font(.system(size: 11))
            .foregroundStyle(GoodStyle.dim)
    }

    private func addRecord(_ record: BatmanRecord, key: String) {
        guard pendingKey.isEmpty else { return }
        pendingKey = key
        store.send(["type": "addRecord", "caseId": caseId, "record": record.payload])
    }

    private func addSaved(_ item: BatmanSavedItem, key: String) {
        guard pendingKey.isEmpty else { return }
        pendingKey = key
        store.send(["type": "addRecord", "caseId": caseId, "record": item.payload])
    }

    private func addWebHit(_ hit: BatmanWebHit, key: String) {
        guard pendingKey.isEmpty else { return }
        pendingKey = key
        let record: [String: Any] = [
            "id": hit.url,
            "kind": "article",
            "title": hit.title,
            "summary": hit.content,
            "source": "Web search",
            "url": hit.url,
            "canonicalKey": hit.url,
            "sourceId": hit.url,
            "tags": ["web"],
        ]
        store.send(["type": "addRecord", "caseId": caseId, "record": record])
    }

    private func runWebSearch() {
        let text = webQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !store.web.busy else { return }
        noteFocused = false
        store.send(["type": "webSearch", "query": text])
    }
}

// MARK: - Case map

private struct BatmanCaseMapView: View {
    @ObservedObject var store: BatmanNativeStore
    let caseId: String
    let onOpenNode: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var selectedNodeId: String?
    @State private var position: MapCameraPosition = .region(
        MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: 39.5, longitude: -98.35),
            span: MKCoordinateSpan(latitudeDelta: 30, longitudeDelta: 56)
        )
    )

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            if let caseDoc = store.caseById(caseId) {
                let placed = caseDoc.nodes.filter { $0.hasLocation }
                let byId = Dictionary(caseDoc.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
                VStack(spacing: 0) {
                    HStack {
                        Text("Case map")
                            .font(.system(size: 18, weight: .bold))
                            .foregroundStyle(GoodStyle.ink)
                        Spacer()
                        GoodDoneButton(title: "Done") { dismiss() }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .padding(.bottom, 8)
                    if placed.isEmpty {
                        GoodEmptyLine(text: "No item in this case has coordinates yet.")
                            .padding(18)
                        Spacer()
                    } else {
                        Map(position: $position) {
                            ForEach(placed) { node in
                                if let lat = node.lat, let lon = node.lon {
                                    Annotation(node.title, coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon)) {
                                        Button {
                                            selectedNodeId = node.id
                                        } label: {
                                            Image(systemName: node.kindSymbol)
                                                .font(.system(size: 12, weight: .bold))
                                                .foregroundStyle(.white)
                                                .frame(width: 32, height: 32)
                                                .background(GoodStyle.blue)
                                                .clipShape(Circle())
                                                .overlay(Circle().strokeBorder(.white.opacity(0.8), lineWidth: 1.5))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            ForEach(caseDoc.edges) { edge in
                                if let a = byId[edge.from], let b = byId[edge.to],
                                   let latA = a.lat, let lonA = a.lon, let latB = b.lat, let lonB = b.lon {
                                    MapPolyline(coordinates: [
                                        CLLocationCoordinate2D(latitude: latA, longitude: lonA),
                                        CLLocationCoordinate2D(latitude: latB, longitude: lonB),
                                    ])
                                    .stroke(batmanEdgeColor(edge.type), lineWidth: 2)
                                }
                            }
                        }
                        .mapStyle(.standard(elevation: .flat))
                        .mapControls {
                            MapCompass()
                            MapScaleView()
                        }
                    }
                    if let nodeId = selectedNodeId, let node = caseDoc.nodes.first(where: { $0.id == nodeId }) {
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(node.title)
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .lineLimit(2)
                                Text("\(placed.count) of \(caseDoc.nodes.count) items placed")
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            Spacer(minLength: 4)
                            Button("Details") {
                                onOpenNode(node.id)
                            }
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(GoodStyle.blue)
                            .frame(minHeight: 40)
                            .buttonStyle(.plain)
                            Button("Close") {
                                selectedNodeId = nil
                            }
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                            .frame(minHeight: 40)
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(GoodStyle.panel)
                    }
                }
                .onAppear { fit(placed) }
            } else {
                GoodEmptyLine(text: "This case is gone.")
                    .padding(18)
            }
        }
    }

    private func fit(_ nodes: [BatmanNode]) {
        let lats = nodes.compactMap(\.lat)
        let lons = nodes.compactMap(\.lon)
        guard let minLat = lats.min(), let maxLat = lats.max(),
              let minLon = lons.min(), let maxLon = lons.max() else { return }
        let center = CLLocationCoordinate2D(
            latitude: (minLat + maxLat) / 2,
            longitude: (minLon + maxLon) / 2
        )
        let span = MKCoordinateSpan(
            latitudeDelta: max(0.05, (maxLat - minLat) * 1.4 + 0.05),
            longitudeDelta: max(0.05, (maxLon - minLon) * 1.4 + 0.05)
        )
        position = .region(MKCoordinateRegion(center: center, span: span))
    }
}

// MARK: - Edit case and shared link

private struct BatmanCaseEditView: View {
    @ObservedObject var store: BatmanNativeStore
    let caseId: String

    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var summary = ""
    @State private var loaded = false
    @State private var busy = false

    private var errorText: String {
        guard let notice = store.notice, notice.tone == "error" else { return "" }
        return notice.text
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("Edit case")
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text("Case name")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                TextField("Case name", text: $title)
                    .font(.system(size: 16))
                    .foregroundStyle(GoodStyle.ink)
                    .goodFieldChrome()
                Text("Description")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                TextField("What is this case about?", text: $summary, axis: .vertical)
                    .lineLimit(2...4)
                    .font(.system(size: 15))
                    .foregroundStyle(GoodStyle.ink)
                    .goodFieldChrome()
                if !errorText.isEmpty {
                    Text(errorText)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(GoodStyle.red)
                }
                GoodPrimaryButton(title: busy ? "Saving…" : "Save changes", symbol: "checkmark.circle.fill") {
                    let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !name.isEmpty, !busy else { return }
                    busy = true
                    store.send([
                        "type": "updateCase",
                        "caseId": caseId,
                        "title": name,
                        "description": summary.trimmingCharacters(in: .whitespacesAndNewlines),
                    ])
                }
                .disabled(busy || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .opacity(busy || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.5 : 1)
                GoodSecondaryButton(title: "Cancel", symbol: "xmark") {
                    dismiss()
                }
            }
            .padding(18)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .onAppear {
            guard !loaded, let caseDoc = store.caseById(caseId) else { return }
            loaded = true
            title = caseDoc.title
            summary = caseDoc.summaryDescription
        }
        .onChange(of: store.notice?.seq) { _, _ in
            if store.notice?.tone == "error" {
                busy = false
            } else if busy {
                dismiss()
            }
        }
    }
}

private struct BatmanSharedLinkView: View {
    let shared: BatmanSharedCase

    @Environment(\.dismiss) private var dismiss
    @State private var copied = false
    @State private var shareItem: GoodShareItem?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Read-only link")
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
            Text("Anyone with this link can read the case. They cannot change it.")
                .font(.system(size: 13))
                .foregroundStyle(GoodStyle.dim)
                .lineSpacing(2)
            Text(shared.url)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(GoodStyle.ink)
                .textSelection(.enabled)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(GoodStyle.card2)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            GoodPrimaryButton(title: copied ? "Link copied" : "Copy link", symbol: "doc.on.doc") {
                UIPasteboard.general.string = shared.url
                copied = true
            }
            GoodSecondaryButton(title: "Share link", symbol: "square.and.arrow.up") {
                if let url = URL(string: shared.url) {
                    shareItem = GoodShareItem(url: url)
                }
            }
            GoodSecondaryButton(title: "Close", symbol: "xmark") {
                dismiss()
            }
        }
        .padding(18)
        .frame(maxWidth: 560, alignment: .leading)
        .frame(maxWidth: .infinity)
        .sheet(item: $shareItem) { item in
            GoodShareSheet(items: [item.url])
        }
    }
}


private enum BatmanFocus: String, Equatable {
    case people
    case events
    case news
    case everything

    var title: String {
        switch self {
        case .people: return "People"
        case .events: return "Events"
        case .news: return "News"
        case .everything: return "Everything"
        }
    }

    var symbol: String {
        switch self {
        case .people: return "person.2.fill"
        case .events: return "globe.europe.africa.fill"
        case .news: return "newspaper.fill"
        case .everything: return "square.grid.2x2.fill"
        }
    }

    func allows(_ kind: String) -> Bool {
        switch self {
        case .people: return kind == "person" || kind == "org"
        case .events: return kind == "event" || kind == "signal"
        case .news: return kind == "article" || kind == "xpost"
        case .everything: return true
        }
    }
}

private enum BatmanRoute: Equatable {
    case home
    case newCase
    case search(BatmanFocus)
    case recordDetail(String)
    case chooseCase(BatmanRecord)
    case caseWorkspace(String)
    case webSearch
    case reports
}

struct BatmanModeRoot: View {
    @ObservedObject var store: BatmanNativeStore
    let onDone: () -> Void

    @State private var route: BatmanRoute = .home
    @State private var backStack: [BatmanRoute] = []
    @State private var showNewCase = false

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                titleBar
                noticeBanner
                content
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .id(routeKey)
                    .transition(.opacity.combined(with: .scale(scale: 0.985)))
            }
        }
        .preferredColorScheme(.dark)
        .animation(.easeInOut(duration: 0.2), value: routeKey)
        .onChange(of: store.openCaseId) { _, next in
            guard let id = next, !id.isEmpty else { return }
            store.clearOpenCase()
            showNewCase = false
            backStack = [.home]
            withAnimation(.easeInOut(duration: 0.2)) {
                route = .caseWorkspace(id)
            }
        }
        .sheet(isPresented: $showNewCase) {
            BatmanNewCaseView(store: store)
                .presentationDetents([.medium, .large])
                .preferredColorScheme(.dark)
        }
    }

    private var routeKey: String {
        switch route {
        case .home: return "home"
        case .newCase: return "new-case"
        case .search(let focus): return "search-\(focus.rawValue)"
        case .recordDetail(let id): return "record-\(id)"
        case .chooseCase(let record): return "choose-\(record.id)"
        case .caseWorkspace(let id): return "case-\(id)"
        case .webSearch: return "web-search"
        case .reports: return "reports"
        }
    }

    private var barTitle: String {
        switch route {
        case .home: return "Batman Mode"
        case .newCase: return "New case"
        case .search(let focus): return focus.title
        case .recordDetail: return "Record"
        case .chooseCase: return "Add to case"
        case .caseWorkspace: return "Case"
        case .webSearch: return "Web search"
        case .reports: return "Reports"
        }
    }

    private var titleBar: some View {
        HStack(spacing: 8) {
            if route != .home {
                Button {
                    back()
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .frame(width: 40, height: 40)
                        .background(Color.white.opacity(0.08))
                        .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
            }
            Text(barTitle)
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            Spacer(minLength: 8)
            GoodDoneButton(title: "Done", action: onDone)
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(GoodStyle.panel.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) {
            Rectangle().fill(GoodStyle.line).frame(height: 1)
        }
    }

    @ViewBuilder
    private var noticeBanner: some View {
        if let notice = store.notice, !notice.text.isEmpty {
            HStack(spacing: 8) {
                Image(systemName: notice.tone == "error" ? "exclamationmark.triangle.fill" : "info.circle.fill")
                    .font(.system(size: 13, weight: .semibold))
                Text(notice.text)
                    .font(.system(size: 13, weight: .medium))
                    .lineLimit(3)
                Spacer(minLength: 4)
                Button {
                    store.clearNotice()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .bold))
                        .frame(width: 36, height: 36)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Dismiss message")
            }
            .foregroundStyle(notice.tone == "error" ? GoodStyle.red : GoodStyle.ink)
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background((notice.tone == "error" ? GoodStyle.red : GoodStyle.amber).opacity(0.16))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .padding(.horizontal, 16)
            .padding(.top, 8)
        }
    }

    @ViewBuilder
    private var content: some View {
        switch route {
        case .home:
            BatmanHomeView(
                store: store,
                onOpenCase: { id in go(.caseWorkspace(id)) },
                onSearch: { go(.search(.everything)) },
                onWebSearch: { go(.webSearch) },
                onReports: { go(.reports) },
                onThielBot: { store.send(["type": "thielbot"]) },
                onNewCase: { showNewCase = true }
            )
        case .newCase:
            BatmanNewCaseView(store: store)
        case .search(let focus):
            BatmanSearchView(store: store, focus: focus) { id in
                go(.recordDetail(id))
            }
        case .recordDetail(let id):
            BatmanRecordDetailView(store: store, recordId: id) { record in
                go(.chooseCase(record))
            }
        case .chooseCase(let record):
            BatmanChooseCaseView(store: store, record: record)
        case .caseWorkspace(let id):
            BatmanCaseWorkspaceView(store: store, caseId: id) {
                backToHome()
            }
        case .webSearch:
            BatmanWebSearchView(store: store) { record in
                go(.chooseCase(record))
            }
        case .reports:
            BatmanReportsView(store: store)
        }
    }

    private func go(_ next: BatmanRoute) {
        guard next != route else { return }
        backStack.append(route)
        withAnimation(.easeInOut(duration: 0.2)) {
            route = next
        }
    }

    private func back() {
        withAnimation(.easeInOut(duration: 0.2)) {
            if let last = backStack.popLast() {
                route = last
            } else {
                route = .home
            }
        }
    }

    private func backToHome() {
        backStack = []
        withAnimation(.easeInOut(duration: 0.2)) {
            route = .home
        }
    }
}

// MARK: - Home and new case

private struct BatmanHomeView: View {
    @ObservedObject var store: BatmanNativeStore
    let onOpenCase: (String) -> Void
    let onSearch: () -> Void
    let onWebSearch: () -> Void
    let onReports: () -> Void
    let onThielBot: () -> Void
    let onNewCase: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if store.cases.isEmpty {
                    GoodGroupCard {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Start with a case")
                                .font(.system(size: 18, weight: .bold))
                                .foregroundStyle(GoodStyle.ink)
                            Text("Name what you are investigating, then add records, saved items, web results and notes. Link what relates, ask ThielBot to read it, and write a report you can share.")
                                .font(.system(size: 13))
                                .foregroundStyle(GoodStyle.dim)
                                .lineSpacing(2)
                        }
                        .padding(14)
                    }
                } else {
                    Text("Your cases")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim)
                    ForEach(store.cases) { item in
                        Button {
                            onOpenCase(item.id)
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "folder.fill")
                                    .font(.system(size: 18, weight: .semibold))
                                    .foregroundStyle(GoodStyle.blue)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.title)
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundStyle(GoodStyle.ink)
                                        .lineLimit(2)
                                    Text("\(item.nodes.count) item\(item.nodes.count == 1 ? "" : "s") · \(item.linkCount) link\(item.linkCount == 1 ? "" : "s")\(item.updatedText.isEmpty ? "" : " · \(item.updatedText)")")
                                        .font(.system(size: 12))
                                        .foregroundStyle(GoodStyle.dim)
                                }
                                Spacer(minLength: 0)
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            .padding(.horizontal, 12)
                            .frame(maxWidth: .infinity, minHeight: 62, alignment: .leading)
                            .background(GoodStyle.card)
                            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }
                }
                GoodPrimaryButton(title: "New case", symbol: "plus.circle.fill", action: onNewCase)
                GoodSecondaryButton(title: "Search records", symbol: "magnifyingglass", action: onSearch)
                GoodSecondaryButton(title: "Web search", symbol: "safari.fill", action: onWebSearch)
                GoodSecondaryButton(title: "Ask ThielBot", symbol: "sparkles", action: onThielBot)
                GoodSecondaryButton(title: "Reports", symbol: "doc.text.fill", action: onReports)
            }
            .padding(16)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
    }
}

struct BatmanNewCaseView: View {
    @ObservedObject var store: BatmanNativeStore
    @State private var title = ""
    @State private var summary = ""
    @State private var sent = false
    @FocusState private var focused: Bool

    private var errorText: String {
        guard let notice = store.notice, notice.tone == "error" else { return "" }
        return notice.text
    }

    private var canCreate: Bool {
        !sent && !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("Case name")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                TextField("What are you investigating?", text: $title)
                    .textInputAutocapitalization(.sentences)
                    .submitLabel(.done)
                    .focused($focused)
                    .font(.system(size: 16))
                    .foregroundStyle(GoodStyle.ink)
                    .goodFieldChrome()
                    .disabled(sent)
                Text("Description (optional)")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                TextField("One line about what this case is for", text: $summary, axis: .vertical)
                    .lineLimit(2...4)
                    .font(.system(size: 15))
                    .foregroundStyle(GoodStyle.ink)
                    .goodFieldChrome()
                    .disabled(sent)
                GoodPrimaryButton(title: sent ? "Creating…" : "Create case", symbol: "folder.badge.plus") {
                    create()
                }
                .disabled(!canCreate)
                .opacity(canCreate ? 1 : 0.5)
                if !errorText.isEmpty {
                    Text(errorText)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(GoodStyle.red)
                }
            }
            .padding(18)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .onAppear { focused = true }
        .onChange(of: store.notice?.seq) { _, _ in
            if store.notice?.tone == "error" { sent = false }
        }
    }

    private func create() {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !sent, !name.isEmpty else { return }
        sent = true
        focused = false
        store.send([
            "type": "createCase",
            "title": name,
            "description": summary.trimmingCharacters(in: .whitespacesAndNewlines),
        ])
    }
}

// MARK: - Search, record detail, choose case, web search, reports

private struct BatmanSearchView: View {
    @ObservedObject var store: BatmanNativeStore
    let focus: BatmanFocus
    let onOpen: (String) -> Void

    @State private var query = ""
    @FocusState private var searchFocused: Bool

    var body: some View {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let rows = store.records.filter { record in
            guard focus.allows(record.kind) else { return false }
            guard !needle.isEmpty else { return true }
            return "\(record.title) \(record.summary) \(record.source)".lowercased().contains(needle)
        }

        ScrollView {
            LazyVStack(alignment: .leading, spacing: 8) {
                TextField("Search \(focus.title.lowercased())", text: $query)
                    .focused($searchFocused)
                    .font(.system(size: 16))
                    .foregroundStyle(GoodStyle.ink)
                    .goodFieldChrome()
                if rows.isEmpty {
                    GoodEmptyLine(text: store.records.isEmpty ? "Nothing is indexed yet." : "No records match.")
                } else {
                    ForEach(rows.prefix(160)) { record in
                        Button {
                            onOpen(record.id)
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(record.kindLabel.uppercased())
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(GoodStyle.blue)
                                Text(record.title)
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .lineLimit(3)
                                if !record.summary.isEmpty {
                                    Text(record.summary)
                                        .font(.system(size: 12))
                                        .foregroundStyle(GoodStyle.dim)
                                        .lineLimit(2)
                                }
                                if !record.source.isEmpty {
                                    Text(record.source)
                                        .font(.system(size: 11))
                                        .foregroundStyle(GoodStyle.dim)
                                }
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(GoodStyle.card)
                            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
    }
}

private func batmanDateText(_ ms: Double) -> String {
    guard ms > 0 else { return "" }
    return Date(timeIntervalSince1970: ms / 1000).formatted(date: .abbreviated, time: .shortened)
}

private func batmanOpenInMaps(lat: Double, lon: Double, name: String) {
    let placemark = MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon))
    let item = MKMapItem(placemark: placemark)
    item.name = name
    item.openInMaps()
}

struct BatmanRecordDetailView: View {
    @ObservedObject var store: BatmanNativeStore
    let recordId: String
    let onAddToCase: (BatmanRecord) -> Void

    var body: some View {
        ScrollView {
            if let record = store.records.first(where: { $0.id == recordId }) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(record.kindLabel.uppercased())
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(GoodStyle.blue)
                    Text(record.title)
                        .font(.system(size: 21, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    if !record.summary.isEmpty {
                        Text(record.summary)
                            .font(.system(size: 15))
                            .foregroundStyle(GoodStyle.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    HStack(spacing: 8) {
                        if !record.source.isEmpty {
                            Text(record.source)
                                .font(.system(size: 12))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        if record.timeMs > 0 {
                            Text(batmanDateText(record.timeMs))
                                .font(.system(size: 12))
                                .foregroundStyle(GoodStyle.dim)
                        }
                    }
                    GoodPrimaryButton(title: "Add to case", symbol: "folder.badge.plus") {
                        onAddToCase(record)
                    }
                    if let lat = record.lat, let lon = record.lon, lat.isFinite, lon.isFinite {
                        GoodSecondaryButton(title: "Open in Maps", symbol: "map.fill") {
                            batmanOpenInMaps(lat: lat, lon: lon, name: record.title)
                        }
                    }
                    if !record.url.isEmpty {
                        GoodSecondaryButton(title: "Open original", symbol: "safari.fill") {
                            GoodLinks.open(record.url)
                        }
                    }
                }
                .padding(18)
                .frame(maxWidth: 560, alignment: .leading)
                .frame(maxWidth: .infinity)
            } else {
                GoodEmptyLine(text: "This record is no longer in the index.")
                    .padding(18)
            }
        }
    }
}

private struct BatmanChooseCaseView: View {
    @ObservedObject var store: BatmanNativeStore
    let record: BatmanRecord

    @State private var title = ""
    @State private var busy = false
    @FocusState private var focused: Bool

    private var errorText: String {
        guard let notice = store.notice, notice.tone == "error" else { return "" }
        return notice.text
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                GoodGroupCard {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(record.kindLabel.uppercased())
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(GoodStyle.blue)
                        Text(record.title)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(GoodStyle.ink)
                            .lineLimit(3)
                        if !record.summary.isEmpty {
                            Text(record.summary)
                                .font(.system(size: 12))
                                .foregroundStyle(GoodStyle.dim)
                                .lineLimit(3)
                        }
                    }
                    .padding(12)
                }
                if !errorText.isEmpty {
                    Text(errorText)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(GoodStyle.red)
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Create a new case")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim)
                    TextField("Case name", text: $title)
                        .focused($focused)
                        .font(.system(size: 16))
                        .foregroundStyle(GoodStyle.ink)
                        .goodFieldChrome()
                        .submitLabel(.done)
                        .onSubmit(createAndAdd)
                    GoodPrimaryButton(title: busy ? "Adding…" : "Create and add", symbol: "folder.badge.plus") {
                        createAndAdd()
                    }
                    .disabled(busy || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .opacity(busy || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.5 : 1)
                }
                .padding(12)
                .background(GoodStyle.card)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                if store.cases.isEmpty {
                    GoodEmptyLine(text: "No cases yet. Name one above and this item becomes its first piece of evidence.")
                } else {
                    Text("Or add to an existing case")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim)
                        .padding(.top, 4)
                    ForEach(store.cases) { item in
                        Button {
                            add(to: item.id)
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "folder.fill")
                                    .font(.system(size: 18, weight: .semibold))
                                    .foregroundStyle(GoodStyle.blue)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.title)
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundStyle(GoodStyle.ink)
                                        .lineLimit(2)
                                    Text("\(item.nodes.count) item\(item.nodes.count == 1 ? "" : "s")")
                                        .font(.system(size: 12))
                                        .foregroundStyle(GoodStyle.dim)
                                }
                                Spacer(minLength: 0)
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            .padding(.horizontal, 12)
                            .frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)
                            .background(GoodStyle.card)
                            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .disabled(busy)
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .onAppear { focused = true }
        .onChange(of: store.notice?.seq) { _, _ in
            if store.notice?.tone == "error" { busy = false }
        }
    }

    private func add(to caseId: String) {
        guard !busy else { return }
        busy = true
        store.send(["type": "addRecord", "caseId": caseId, "record": record.payload])
    }

    private func createAndAdd() {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !busy, !name.isEmpty else { return }
        busy = true
        focused = false
        store.send(["type": "addRecord", "record": record.payload, "createTitle": name])
    }
}

private struct BatmanWebSearchView: View {
    @ObservedObject var store: BatmanNativeStore
    let onAdd: (BatmanRecord) -> Void

    @State private var query = ""
    @FocusState private var focused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    TextField("Search the open web", text: $query)
                        .focused($focused)
                        .font(.system(size: 16))
                        .foregroundStyle(GoodStyle.ink)
                        .goodFieldChrome()
                        .submitLabel(.search)
                        .onSubmit(search)
                    Button {
                        search()
                    } label: {
                        Text(store.web.busy ? "Searching…" : "Search")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 14)
                            .frame(minHeight: 44)
                            .background(GoodStyle.blue.opacity(query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.45 : 1))
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .disabled(store.web.busy || query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                if !store.web.error.isEmpty {
                    Text(store.web.error)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(GoodStyle.red)
                }
                if store.web.busy {
                    ProgressView()
                        .tint(GoodStyle.blue)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 20)
                } else if store.web.results.isEmpty {
                    GoodEmptyLine(text: store.web.query.isEmpty ? "Search the open web for what is not in the index yet." : "Nothing came back for that search.")
                } else {
                    ForEach(store.web.results) { hit in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(hit.title)
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                                .lineLimit(3)
                            if !hit.content.isEmpty {
                                Text(hit.content)
                                    .font(.system(size: 13))
                                    .foregroundStyle(GoodStyle.dim)
                                    .lineLimit(3)
                            }
                            Text(hostOf(hit.url))
                                .font(.system(size: 11))
                                .foregroundStyle(GoodStyle.dim)
                                .lineLimit(1)
                            HStack(spacing: 8) {
                                Button("Open") {
                                    GoodLinks.open(hit.url)
                                }
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(GoodStyle.blue)
                                .frame(minHeight: 40)
                                .buttonStyle(.plain)
                                Button("Add to case") {
                                    onAdd(BatmanRecord(
                                        id: hit.url,
                                        kind: "article",
                                        title: hit.title,
                                        summary: hit.content,
                                        source: "Web search",
                                        url: hit.url,
                                        timeMs: 0,
                                        lat: nil,
                                        lon: nil
                                    ))
                                }
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(GoodStyle.blue)
                                .frame(minHeight: 40)
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .onAppear { focused = true }
    }

    private func hostOf(_ raw: String) -> String {
        guard let url = URL(string: raw), let host = url.host else { return raw }
        return host.replacingOccurrences(of: "www.", with: "")
    }

    private func search() {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        focused = false
        store.send(["type": "webSearch", "query": text])
    }
}

private struct BatmanReportsView: View {
    @ObservedObject var store: BatmanNativeStore

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 8) {
                if store.reports.isEmpty {
                    GoodEmptyLine(text: "No reports yet.")
                } else {
                    ForEach(store.reports) { report in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(report.reason.uppercased())
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(GoodStyle.blue)
                            Text(report.title)
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                            if !report.note.isEmpty {
                                Text(report.note)
                                    .font(.system(size: 13))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            if !report.reporter.isEmpty {
                                Text(report.reporter)
                                    .font(.system(size: 11))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            if report.reviewed {
                                Text("Reviewed")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(GoodStyle.green)
                            } else {
                                Button {
                                    store.send(["type": "markReportReviewed", "reportId": report.id])
                                } label: {
                                    Text("Mark reviewed")
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(GoodStyle.ink)
                                        .frame(minHeight: 38)
                                        .padding(.horizontal, 12)
                                        .background(GoodStyle.card2)
                                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(GoodStyle.card)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }
}
