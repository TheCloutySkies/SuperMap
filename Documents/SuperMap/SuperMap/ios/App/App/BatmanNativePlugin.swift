import Capacitor
import Foundation
import SwiftUI
import UIKit

/// Batman Mode on a phone, in SwiftUI only.
///
/// The web app owns accounts, cases, the discovery index and reports. This
/// plugin takes a snapshot of them, shows the native screens and sends each
/// change back as one action; the web app saves it and sends the new snapshot.
@objc(BatmanNativePlugin)
public class BatmanNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BatmanNativePlugin"
    public let jsName = "BatmanNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "present", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismiss", returnType: CAPPluginReturnPromise),
    ]

    private var host: UIHostingController<BatmanModeRoot>?

    @objc func present(_ call: CAPPluginCall) {
        let cases = BatmanCase.parse(call.getArray("cases"))
        let records = BatmanRecord.parse(call.getArray("records"))
        let reports = BatmanReport.parse(call.getArray("reports"))
        let saved = BatmanSavedItem.parse(call.getArray("saved"))
        presentWhenReady(call: call, cases: cases, records: records, reports: reports, saved: saved, attempt: 0)
    }

    /// Wait for the screen underneath to leave before covering it, so Batman
    /// Mode is not presented on a view that is no longer in the window.
    private func presentWhenReady(
        call: CAPPluginCall,
        cases: [BatmanCase],
        records: [BatmanRecord],
        reports: [BatmanReport],
        saved: [BatmanSavedItem],
        attempt: Int
    ) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let presenter = self.bridge?.viewController else {
                call.reject("No window is open to show Batman Mode in.")
                return
            }
            var root = presenter
            while let parent = root.parent { root = parent }
            let ready = presenter.presentedViewController == nil && root.viewIfLoaded?.window != nil
            if !ready && attempt < 80 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) {
                    self.presentWhenReady(call: call, cases: cases, records: records, reports: reports, saved: saved, attempt: attempt + 1)
                }
                return
            }
            self.dismissHost(animated: false)
            let store = BatmanNativeStore.shared
            store.onAction = { [weak self] action in
                self?.notifyListeners("action", data: action)
            }
            store.replace(cases: cases, records: records, reports: reports, saved: saved)
            let rootView = BatmanModeRoot(store: store) { [weak self] in
                self?.closeFromView()
            }
            let controller = UIHostingController(rootView: rootView)
            controller.modalPresentationStyle = .fullScreen
            controller.overrideUserInterfaceStyle = .dark
            self.host = controller
            presenter.present(controller, animated: true)
            call.resolve()
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        let cases = call.getArray("cases") != nil ? BatmanCase.parse(call.getArray("cases")) : nil
        let records = call.getArray("records") != nil ? BatmanRecord.parse(call.getArray("records")) : nil
        let reports = call.getArray("reports") != nil ? BatmanReport.parse(call.getArray("reports")) : nil
        let saved = call.getArray("saved") != nil ? BatmanSavedItem.parse(call.getArray("saved")) : nil
        let openCaseId = call.getString("openCaseId")
        let analysis = call.getObject("analysis").flatMap { BatmanAnalysis.parse($0) }
        let notice = call.getObject("notice").flatMap { BatmanNotice.parse($0) }
        var sharedUpdate: BatmanNativeStore.SharedCaseUpdate?
        if let sharedRaw = call.getObject("sharedCase") {
            if let parsed = BatmanSharedCase.parse(sharedRaw) {
                sharedUpdate = .set(parsed)
            } else {
                sharedUpdate = .clear
            }
        }
        let web = call.getObject("web").map { BatmanWebState.parse($0) }
        DispatchQueue.main.async {
            BatmanNativeStore.shared.update(
                cases: cases,
                records: records,
                reports: reports,
                saved: saved,
                openCaseId: openCaseId,
                analysis: analysis,
                notice: notice,
                sharedCase: sharedUpdate,
                web: web
            )
        }
        call.resolve()
    }

    @objc func dismiss(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            self?.dismissHost(animated: true)
        }
        call.resolve()
    }

    private func closeFromView() {
        notifyListeners("action", data: ["type": "close"])
        dismissHost(animated: true)
    }

    private func dismissHost(animated: Bool) {
        guard let host else { return }
        self.host = nil
        host.dismiss(animated: animated)
    }
}

final class BatmanNativeStore: ObservableObject {
    static let shared = BatmanNativeStore()

    enum SharedCaseUpdate {
        case set(BatmanSharedCase)
        case clear
    }

    @Published private(set) var cases: [BatmanCase] = []
    @Published private(set) var records: [BatmanRecord] = []
    @Published private(set) var reports: [BatmanReport] = []
    @Published private(set) var saved: [BatmanSavedItem] = []
    @Published private(set) var openCaseId: String?
    @Published private(set) var analysis: BatmanAnalysis?
    @Published private(set) var notice: BatmanNotice?
    @Published private(set) var sharedCase: BatmanSharedCase?
    @Published private(set) var web: BatmanWebState = .empty

    var onAction: (([String: Any]) -> Void)?

    func replace(cases: [BatmanCase], records: [BatmanRecord], reports: [BatmanReport], saved: [BatmanSavedItem]) {
        self.cases = cases
        self.records = records
        self.reports = reports
        self.saved = saved
        openCaseId = nil
        analysis = nil
        notice = nil
        sharedCase = nil
        web = .empty
    }

    func update(
        cases: [BatmanCase]?,
        records: [BatmanRecord]?,
        reports: [BatmanReport]?,
        saved: [BatmanSavedItem]?,
        openCaseId: String?,
        analysis: BatmanAnalysis?,
        notice: BatmanNotice?,
        sharedCase: SharedCaseUpdate?,
        web: BatmanWebState?
    ) {
        if let cases { self.cases = cases }
        if let records { self.records = records }
        if let reports { self.reports = reports }
        if let saved { self.saved = saved }
        if let openCaseId {
            self.openCaseId = openCaseId.isEmpty ? nil : openCaseId
        }
        if let analysis { self.analysis = analysis }
        if let notice { self.notice = notice }
        if let sharedCase {
            switch sharedCase {
            case .set(let value): self.sharedCase = value
            case .clear: self.sharedCase = nil
            }
        }
        if let web { self.web = web }
    }

    func clearOpenCase() {
        openCaseId = nil
    }

    func clearSharedCase() {
        sharedCase = nil
    }

    func clearNotice() {
        notice = nil
    }

    func caseById(_ id: String) -> BatmanCase? {
        cases.first { $0.id == id }
    }

    func send(_ action: [String: Any]) {
        onAction?(action)
    }
}

struct BatmanNode: Identifiable, Equatable {
    let id: String
    let kind: String
    let title: String
    let summary: String
    let note: String
    let source: String
    let url: String
    let sourceId: String
    let canonicalKey: String
    let timeMs: Double
    let lat: Double?
    let lon: Double?
    let confidence: Double?
    let tags: [String]

    init?(dict: [String: Any]) {
        guard let id = dict["id"] as? String, !id.isEmpty else { return nil }
        self.id = id
        kind = (dict["kind"] as? String) ?? "text"
        title = (dict["title"] as? String) ?? "Untitled"
        summary = (dict["summary"] as? String) ?? ""
        note = (dict["note"] as? String) ?? ""
        source = (dict["source"] as? String) ?? ""
        url = (dict["url"] as? String) ?? ""
        sourceId = (dict["sourceId"] as? String) ?? ""
        canonicalKey = (dict["canonicalKey"] as? String) ?? ""
        timeMs = doubleOf(dict["t"]) ?? 0
        lat = doubleOf(dict["lat"])
        lon = doubleOf(dict["lon"])
        confidence = doubleOf(dict["confidence"])
        tags = (dict["tags"] as? [Any] ?? []).map { String(describing: $0) }.filter { !$0.isEmpty }
    }

    var kindLabel: String {
        switch kind {
        case "person": return "Person"
        case "org": return "Organisation"
        case "article": return "Article"
        case "event": return "Event"
        case "xpost": return "X post"
        case "link": return "Link"
        case "location": return "Location"
        case "image": return "Image"
        case "aircraft": return "Aircraft"
        case "vessel": return "Vessel"
        case "signal": return "Signal"
        default: return "Note"
        }
    }

    var kindSymbol: String {
        switch kind {
        case "person": return "person.fill"
        case "org": return "building.2.fill"
        case "article": return "doc.text.fill"
        case "event": return "mappin.and.ellipse"
        case "xpost": return "at"
        case "link": return "link"
        case "location": return "globe"
        case "image": return "photo.fill"
        case "aircraft": return "airplane"
        case "vessel": return "ferry.fill"
        case "signal": return "dot.radiowaves.left.and.right"
        default: return "note.text"
        }
    }

    var hasLocation: Bool {
        guard let lat, let lon else { return false }
        return lat.isFinite && lon.isFinite
    }

    var displayText: String {
        note.isEmpty ? summary : note
    }
}

struct BatmanEdge: Identifiable, Equatable {
    let id: String
    let from: String
    let to: String
    let type: String
    let direction: String
    let confidence: Double
    let note: String

    init?(dict: [String: Any]) {
        guard let id = dict["id"] as? String, !id.isEmpty,
              let from = dict["from"] as? String, !from.isEmpty,
              let to = dict["to"] as? String, !to.isEmpty else { return nil }
        self.id = id
        self.from = from
        self.to = to
        type = (dict["type"] as? String) ?? "related"
        direction = (dict["direction"] as? String) == "undirected" ? "undirected" : "directed"
        confidence = doubleOf(dict["confidence"]) ?? 0.6
        note = (dict["note"] as? String) ?? ""
    }

    var typeLabel: String {
        switch type {
        case "supports": return "Supports"
        case "contradicts": return "Contradicts"
        case "mentions": return "Mentions"
        case "located-at": return "Located at"
        case "part-of": return "Part of"
        case "leads-to": return "Leads to"
        case "same-as": return "Same as"
        default: return "Related"
        }
    }
}

struct BatmanCase: Identifiable, Equatable {
    let id: String
    let title: String
    let summaryDescription: String
    let visibility: String
    let shareToken: String
    let nodes: [BatmanNode]
    let edges: [BatmanEdge]
    let reportTitle: String
    let reportBody: String
    let aiNotes: [BatmanAiNote]
    let createdAtMs: Double
    let updatedAtMs: Double

    init(
        id: String,
        title: String,
        summaryDescription: String,
        visibility: String,
        shareToken: String,
        nodes: [BatmanNode],
        edges: [BatmanEdge],
        reportTitle: String,
        reportBody: String,
        aiNotes: [BatmanAiNote],
        createdAtMs: Double,
        updatedAtMs: Double
    ) {
        self.id = id
        self.title = title
        self.summaryDescription = summaryDescription
        self.visibility = visibility
        self.shareToken = shareToken
        self.nodes = nodes
        self.edges = edges
        self.reportTitle = reportTitle
        self.reportBody = reportBody
        self.aiNotes = aiNotes
        self.createdAtMs = createdAtMs
        self.updatedAtMs = updatedAtMs
    }

    static func parse(_ raw: [Any]?) -> [BatmanCase] {
        let rows = (raw as? [[String: Any]]) ?? []
        return rows.compactMap { dict in
            guard let id = dict["id"] as? String, !id.isEmpty else { return nil }
            let title = ((dict["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let nodeRows = (dict["nodes"] as? [[String: Any]]) ?? []
            let nodes = nodeRows.compactMap(BatmanNode.init(dict:))
            let edgeRows = (dict["edges"] as? [[String: Any]]) ?? []
            let edges = edgeRows.compactMap(BatmanEdge.init(dict:))
            let report = (dict["report"] as? [String: Any]) ?? [:]
            let notesRaw = (dict["aiNotes"] as? [[String: Any]]) ?? []
            let notes = notesRaw.compactMap(BatmanAiNote.init(dict:))
            return BatmanCase(
                id: id,
                title: title.isEmpty ? "Untitled case" : title,
                summaryDescription: (dict["description"] as? String) ?? "",
                visibility: (dict["visibility"] as? String) == "link" ? "link" : "private",
                shareToken: (dict["shareToken"] as? String) ?? "",
                nodes: nodes,
                edges: edges,
                reportTitle: (report["title"] as? String) ?? "",
                reportBody: (report["body"] as? String) ?? "",
                aiNotes: notes,
                createdAtMs: doubleOf(dict["createdAtMs"]) ?? 0,
                updatedAtMs: doubleOf(dict["updatedAtMs"]) ?? 0
            )
        }
    }

    var linkCount: Int { edges.count }

    var updatedText: String {
        guard updatedAtMs > 0 else { return "" }
        let date = Date(timeIntervalSince1970: updatedAtMs / 1000)
        return date.formatted(date: .abbreviated, time: .shortened)
    }
}

struct BatmanAiNote: Identifiable, Equatable {
    let id: String
    let createdAtMs: Double
    let prompt: String
    let nodeIds: [String]
    let narrative: String
    let confidence: Double?

    init?(dict: [String: Any]) {
        guard let id = dict["id"] as? String, !id.isEmpty else { return nil }
        self.id = id
        createdAtMs = doubleOf(dict["createdAtMs"]) ?? 0
        prompt = (dict["prompt"] as? String) ?? ""
        nodeIds = (dict["nodeIds"] as? [Any] ?? []).map { String(describing: $0) }
        narrative = (dict["narrative"] as? String) ?? ""
        confidence = doubleOf(dict["confidence"])
    }

    var dateText: String {
        guard createdAtMs > 0 else { return "" }
        return Date(timeIntervalSince1970: createdAtMs / 1000).formatted(date: .abbreviated, time: .shortened)
    }
}

struct BatmanRecord: Identifiable, Equatable {
    let id: String
    let kind: String
    let title: String
    let summary: String
    let source: String
    let url: String
    let timeMs: Double
    let lat: Double?
    let lon: Double?
    let canonicalKey: String
    let sourceId: String
    let confidence: Double
    let tags: [String]

    init(
        id: String,
        kind: String,
        title: String,
        summary: String,
        source: String,
        url: String,
        timeMs: Double,
        lat: Double?,
        lon: Double?,
        canonicalKey: String = "",
        sourceId: String = "",
        confidence: Double = 0.6,
        tags: [String] = []
    ) {
        self.id = id
        self.kind = kind
        self.title = title
        self.summary = summary
        self.source = source
        self.url = url
        self.timeMs = timeMs
        self.lat = lat
        self.lon = lon
        self.canonicalKey = canonicalKey
        self.sourceId = sourceId
        self.confidence = confidence
        self.tags = tags
    }

    init?(dict: [String: Any]) {
        guard let id = dict["id"] as? String, !id.isEmpty else { return nil }
        let title = ((dict["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return nil }
        self.init(
            id: id,
            kind: (dict["kind"] as? String) ?? "article",
            title: title,
            summary: (dict["summary"] as? String) ?? "",
            source: (dict["source"] as? String) ?? "",
            url: (dict["url"] as? String) ?? "",
            timeMs: doubleOf(dict["t"]) ?? 0,
            lat: doubleOf(dict["lat"]),
            lon: doubleOf(dict["lon"]),
            canonicalKey: (dict["canonicalKey"] as? String) ?? id,
            sourceId: (dict["sourceId"] as? String) ?? id,
            confidence: doubleOf(dict["confidence"]) ?? 0.6,
            tags: (dict["tags"] as? [Any] ?? []).map { String(describing: $0) }
        )
    }

    static func parse(_ raw: [Any]?) -> [BatmanRecord] {
        let rows = (raw as? [[String: Any]]) ?? []
        return rows.compactMap(BatmanRecord.init(dict:))
    }

    var kindLabel: String {
        switch kind {
        case "person": return "Person"
        case "org": return "Organisation"
        case "article": return "Article"
        case "event": return "Event"
        case "xpost": return "X post"
        case "signal": return "Signal"
        case "location": return "Location"
        case "document": return "Document"
        case "pin": return "Community pin"
        case "case": return "Case"
        default: return kind
        }
    }

    var payload: [String: Any] {
        var row: [String: Any] = [
            "id": id,
            "kind": kind,
            "title": title,
            "summary": summary,
            "source": source,
            "url": url,
            "t": timeMs,
            "canonicalKey": canonicalKey.isEmpty ? id : canonicalKey,
            "sourceId": sourceId.isEmpty ? id : sourceId,
            "confidence": confidence,
            "tags": tags,
        ]
        if let lat { row["lat"] = lat }
        if let lon { row["lon"] = lon }
        return row
    }
}

struct BatmanReport: Identifiable, Equatable {
    let id: String
    let title: String
    let reason: String
    let note: String
    let reporter: String
    let createdAtMs: Double
    let reviewed: Bool
    let url: String

    init(id: String, title: String, reason: String, note: String, reporter: String, createdAtMs: Double, reviewed: Bool, url: String) {
        self.id = id
        self.title = title
        self.reason = reason
        self.note = note
        self.reporter = reporter
        self.createdAtMs = createdAtMs
        self.reviewed = reviewed
        self.url = url
    }

    static func parse(_ raw: [Any]?) -> [BatmanReport] {
        let rows = (raw as? [[String: Any]]) ?? []
        return rows.compactMap { dict in
            guard let id = dict["id"] as? String, !id.isEmpty else { return nil }
            let target = (dict["target"] as? [String: Any]) ?? [:]
            let title = (dict["title"] as? String)
                ?? (target["title"] as? String)
                ?? "Report"
            let status = (dict["status"] as? String) ?? ""
            let reviewed = (dict["reviewed"] as? Bool) ?? (status == "reviewed")
            return BatmanReport(
                id: id,
                title: title.isEmpty ? "Report" : title,
                reason: (dict["reason"] as? String) ?? "",
                note: (dict["note"] as? String) ?? "",
                reporter: (dict["reporterName"] as? String) ?? "",
                createdAtMs: doubleOf(dict["createdAtMs"]) ?? 0,
                reviewed: reviewed,
                url: (target["url"] as? String) ?? ""
            )
        }
    }
}

struct BatmanSavedItem: Identifiable, Equatable {
    let id: String
    let title: String
    let kind: String
    let summary: String
    let url: String
    let lat: Double?
    let lon: Double?
    let createdAtMs: Double
    let sourceId: String
    let canonicalKey: String
    let tags: [String]

    init?(dict: [String: Any]) {
        guard let id = dict["id"] as? String, !id.isEmpty else { return nil }
        let title = ((dict["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return nil }
        self.id = id
        self.title = title
        kind = (dict["kind"] as? String) ?? "saved"
        summary = (dict["summary"] as? String) ?? ""
        url = (dict["url"] as? String) ?? ""
        lat = doubleOf(dict["lat"])
        lon = doubleOf(dict["lon"])
        createdAtMs = doubleOf(dict["createdAtMs"]) ?? 0
        sourceId = (dict["sourceId"] as? String) ?? id
        canonicalKey = (dict["canonicalKey"] as? String) ?? id
        tags = (dict["tags"] as? [Any] ?? []).map { String(describing: $0) }
    }

    static func parse(_ raw: [Any]?) -> [BatmanSavedItem] {
        let rows = (raw as? [[String: Any]]) ?? []
        return rows.compactMap(BatmanSavedItem.init(dict:))
    }

    var payload: [String: Any] {
        var row: [String: Any] = [
            "id": sourceId,
            "title": title,
            "summary": summary,
            "type": kind,
            "kind": kind,
            "source": "Saved",
            "url": url,
            "timestampMs": createdAtMs,
            "canonicalKey": canonicalKey,
            "tags": tags,
        ]
        if let lat { row["lat"] = lat }
        if let lon { row["lon"] = lon }
        return row
    }

    var kindLabel: String {
        switch kind.lowercased() {
        case "place": return "Place"
        case "map-pin", "pin", "shape": return "Pin"
        case "article": return "Story"
        case "link": return "Link"
        case "map": return "Map item"
        case "event": return "Event"
        default: return "Saved item"
        }
    }
}

struct BatmanClaim: Equatable {
    let claim: String
    let nodeIds: [String]

    init?(dict: [String: Any]) {
        let claim = ((dict["claim"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !claim.isEmpty else { return nil }
        self.claim = claim
        nodeIds = (dict["nodeIds"] as? [Any] ?? []).map { String(describing: $0) }
    }
}

struct BatmanAnalysisAnswer: Equatable {
    let narrative: String
    let connections: [BatmanClaim]
    let contradictions: [BatmanClaim]
    let gaps: [String]
    let confidence: Double
    let source: String

    static func parse(_ raw: [String: Any]?) -> BatmanAnalysisAnswer? {
        guard let raw else { return nil }
        let narrative = ((raw["narrative"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let connectionsRaw = (raw["connections"] as? [[String: Any]]) ?? []
        let contraRaw = (raw["contradictions"] as? [[String: Any]]) ?? []
        let gaps = (raw["gaps"] as? [Any] ?? []).map { String(describing: $0) }.filter { !$0.isEmpty }
        guard !narrative.isEmpty || !connectionsRaw.isEmpty || !contraRaw.isEmpty || !gaps.isEmpty else { return nil }
        return BatmanAnalysisAnswer(
            narrative: narrative,
            connections: connectionsRaw.compactMap(BatmanClaim.init(dict:)),
            contradictions: contraRaw.compactMap(BatmanClaim.init(dict:)),
            gaps: gaps,
            confidence: min(1, max(0, doubleOf(raw["confidence"]) ?? 0.5)),
            source: (raw["source"] as? String) ?? ""
        )
    }
}

struct BatmanAnalysis: Equatable {
    let caseId: String
    let busy: Bool
    let question: String
    let answer: BatmanAnalysisAnswer?
    let error: String
    let atMs: Double

    static func parse(_ raw: [String: Any]) -> BatmanAnalysis? {
        let caseId = (raw["caseId"] as? String) ?? ""
        let busy = (raw["busy"] as? Bool) ?? false
        let question = (raw["question"] as? String) ?? ""
        let answer = BatmanAnalysisAnswer.parse(raw["answer"] as? [String: Any])
        let error = (raw["error"] as? String) ?? ""
        if caseId.isEmpty && !busy && answer == nil && error.isEmpty { return nil }
        return BatmanAnalysis(
            caseId: caseId,
            busy: busy,
            question: question,
            answer: answer,
            error: error,
            atMs: Date().timeIntervalSince1970 * 1000
        )
    }
}

struct BatmanNotice: Equatable, Identifiable {
    let seq: Int
    let text: String
    let tone: String

    var id: Int { seq }

    static func parse(_ raw: [String: Any]) -> BatmanNotice? {
        let seq = Int(doubleOf(raw["seq"]) ?? Double(Date().timeIntervalSince1970 * 1000))
        let text = (raw["text"] as? String) ?? ""
        let tone = (raw["tone"] as? String) ?? "info"
        return BatmanNotice(seq: seq, text: text, tone: tone)
    }
}

struct BatmanSharedCase: Equatable, Identifiable {
    let id: String
    let url: String

    static func parse(_ raw: [String: Any]) -> BatmanSharedCase? {
        let id = (raw["id"] as? String) ?? ""
        let url = (raw["url"] as? String) ?? ""
        guard !url.isEmpty else { return nil }
        return BatmanSharedCase(id: id.isEmpty ? url : id, url: url)
    }
}

struct BatmanWebHit: Identifiable, Equatable {
    let title: String
    let url: String
    let content: String

    var id: String { url }
}

struct BatmanWebState: Equatable {
    var query = ""
    var busy = false
    var results: [BatmanWebHit] = []
    var error = ""

    static let empty = BatmanWebState()

    static func parse(_ raw: [String: Any]?) -> BatmanWebState {
        guard let raw else { return .empty }
        let hits = (raw["results"] as? [[String: Any]] ?? []).compactMap { row -> BatmanWebHit? in
            let url = (row["url"] as? String) ?? ""
            guard !url.isEmpty else { return nil }
            return BatmanWebHit(
                title: (row["title"] as? String) ?? url,
                url: url,
                content: (row["content"] as? String) ?? ""
            )
        }
        return BatmanWebState(
            query: (raw["query"] as? String) ?? "",
            busy: (raw["busy"] as? Bool) ?? false,
            results: hits,
            error: (raw["error"] as? String) ?? ""
        )
    }
}

private func doubleOf(_ value: Any?) -> Double? {
    if let number = value as? NSNumber { return number.doubleValue }
    if let double = value as? Double { return double }
    if let int = value as? Int { return Double(int) }
    if let text = value as? String { return Double(text) }
    return nil
}
