import Foundation
import SwiftUI
import SwiftData
import FoundationModels

// MARK: - Stored history

@Model
final class ThielThreadRecord {
    @Attribute(.unique) var id: String
    var title: String
    var createdAt: Date
    var updatedAt: Date

    init(id: String, title: String, createdAt: Date, updatedAt: Date) {
        self.id = id
        self.title = title
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

@Model
final class ThielMessageRecord {
    @Attribute(.unique) var id: String
    var threadId: String
    var mine: Bool
    var text: String
    var citesData: Data?
    var status: String
    var createdAt: Date

    init(id: String, threadId: String, mine: Bool, text: String, citesData: Data?, status: String, createdAt: Date) {
        self.id = id
        self.threadId = threadId
        self.mine = mine
        self.text = text
        self.citesData = citesData
        self.status = status
        self.createdAt = createdAt
    }
}

@Model
final class GoodCacheRecord {
    @Attribute(.unique) var key: String
    var data: Data
    var updatedAt: Date

    init(key: String, data: Data, updatedAt: Date) {
        self.key = key
        self.data = data
        self.updatedAt = updatedAt
    }
}

@MainActor
final class ThielBotHistory {
    static let shared = ThielBotHistory()

    private let container: ModelContainer?

    private init() {
        container = try? ModelContainer(
            for: ThielThreadRecord.self,
            ThielMessageRecord.self,
            GoodCacheRecord.self
        )
    }

    private var context: ModelContext? { container?.mainContext }

    func threads() -> [ThielThreadRecord] {
        guard let context else { return [] }
        let descriptor = FetchDescriptor<ThielThreadRecord>(
            sortBy: [SortDescriptor(\ThielThreadRecord.updatedAt, order: .reverse)]
        )
        return (try? context.fetch(descriptor)) ?? []
    }

    func messages(threadId: String) -> [ThielMessageRecord] {
        guard let context else { return [] }
        let target = threadId
        let descriptor = FetchDescriptor<ThielMessageRecord>(
            predicate: #Predicate { $0.threadId == target },
            sortBy: [SortDescriptor(\ThielMessageRecord.createdAt)]
        )
        return (try? context.fetch(descriptor)) ?? []
    }

    @discardableResult
    func createThread(id: String, title: String) -> ThielThreadRecord? {
        guard let context else { return nil }
        let now = Date()
        let record = ThielThreadRecord(id: id, title: title, createdAt: now, updatedAt: now)
        context.insert(record)
        try? context.save()
        return record
    }

    func touchThread(id: String, title: String? = nil) {
        guard let context else { return }
        let target = id
        let descriptor = FetchDescriptor<ThielThreadRecord>(predicate: #Predicate { $0.id == target })
        guard let record = (try? context.fetch(descriptor))?.first else { return }
        record.updatedAt = Date()
        if let title, !title.isEmpty { record.title = title }
        try? context.save()
    }

    func deleteThread(id: String) {
        guard let context else { return }
        let target = id
        let messageDescriptor = FetchDescriptor<ThielMessageRecord>(predicate: #Predicate { $0.threadId == target })
        if let rows = try? context.fetch(messageDescriptor) {
            for row in rows { context.delete(row) }
        }
        let threadDescriptor = FetchDescriptor<ThielThreadRecord>(predicate: #Predicate { $0.id == target })
        if let rows = try? context.fetch(threadDescriptor) {
            for row in rows { context.delete(row) }
        }
        try? context.save()
    }

    func deleteAll() {
        guard let context else { return }
        if let rows = try? context.fetch(FetchDescriptor<ThielMessageRecord>()) {
            for row in rows { context.delete(row) }
        }
        if let rows = try? context.fetch(FetchDescriptor<ThielThreadRecord>()) {
            for row in rows { context.delete(row) }
        }
        try? context.save()
    }

    // MARK: Backup

    private func textValue(_ value: Any?, fallback: String = "") -> String {
        guard let value else { return fallback }
        if let text = value as? String { return text }
        return String(describing: value)
    }

    private func dateFromMs(_ value: Any?) -> Date? {
        if let number = value as? NSNumber {
            return Date(timeIntervalSince1970: number.doubleValue / 1000)
        }
        if let double = value as? Double, double.isFinite {
            return Date(timeIntervalSince1970: double / 1000)
        }
        if let text = value as? String, let double = Double(text), double.isFinite {
            return Date(timeIntervalSince1970: double / 1000)
        }
        return nil
    }

    /// Every thread and message as plain JSON values for a backup file.
    func exportAll() -> [[String: Any]] {
        threads().map { thread in
            let rows: [[String: Any]] = messages(threadId: thread.id).map { message in
                var row: [String: Any] = [
                    "id": message.id,
                    "threadId": message.threadId,
                    "mine": message.mine,
                    "text": message.text,
                    "status": message.status,
                    "createdAtMs": message.createdAt.timeIntervalSince1970 * 1000,
                ]
                if let data = message.citesData,
                   let cites = try? JSONDecoder().decode([ThielBotCitation].self, from: data) {
                    row["cites"] = cites.map { cite in
                        [
                            "id": cite.id,
                            "kind": cite.kind,
                            "title": cite.title,
                            "source": cite.source,
                            "url": cite.url,
                            "snippet": cite.snippet,
                        ]
                    }
                }
                return row
            }
            return [
                "id": thread.id,
                "title": thread.title,
                "createdAtMs": thread.createdAt.timeIntervalSince1970 * 1000,
                "updatedAtMs": thread.updatedAt.timeIntervalSince1970 * 1000,
                "messages": rows,
            ]
        }
    }

    /// Replace the stored chats with the rows from a backup file.
    @discardableResult
    func importAll(_ rows: Any) -> (threads: Int, messages: Int) {
        guard let context, let list = rows as? [[String: Any]] else { return (0, 0) }
        deleteAll()
        var threadCount = 0
        var messageCount = 0
        for threadRow in list {
            let id = textValue(threadRow["id"])
            guard !id.isEmpty else { continue }
            let title = textValue(threadRow["title"], fallback: "New chat")
            let created = dateFromMs(threadRow["createdAtMs"]) ?? Date()
            let updated = dateFromMs(threadRow["updatedAtMs"]) ?? created
            context.insert(ThielThreadRecord(id: id, title: title, createdAt: created, updatedAt: updated))
            threadCount += 1
            let messageRows = (threadRow["messages"] as? [[String: Any]]) ?? []
            for messageRow in messageRows {
                let messageId = textValue(messageRow["id"])
                guard !messageId.isEmpty else { continue }
                let citeRows = (messageRow["cites"] as? [[String: Any]]) ?? []
                let cites: [ThielBotCitation] = citeRows.compactMap { row in
                    let title = textValue(row["title"])
                    let url = textValue(row["url"])
                    guard !title.isEmpty || !url.isEmpty else { return nil }
                    return ThielBotCitation(
                        id: textValue(row["id"], fallback: "cite-\(messageId)-\(title.hashValue)"),
                        kind: textValue(row["kind"], fallback: "source"),
                        title: title.isEmpty ? url : title,
                        source: textValue(row["source"]),
                        url: url,
                        snippet: textValue(row["snippet"])
                    )
                }
                let citesData = cites.isEmpty ? nil : try? JSONEncoder().encode(cites)
                let record = ThielMessageRecord(
                    id: messageId,
                    threadId: id,
                    mine: (messageRow["mine"] as? Bool) ?? false,
                    text: textValue(messageRow["text"]),
                    citesData: citesData,
                    status: textValue(messageRow["status"], fallback: "done"),
                    createdAt: dateFromMs(messageRow["createdAtMs"]) ?? created
                )
                context.insert(record)
                messageCount += 1
            }
        }
        try? context.save()
        NotificationCenter.default.post(name: .thielBotHistoryChanged, object: nil)
        return (threadCount, messageCount)
    }

    func appendMessage(
        id: String,
        threadId: String,
        mine: Bool,
        text: String,
        cites: [ThielBotCitation],
        status: String
    ) {
        guard let context else { return }
        let data = try? JSONEncoder().encode(cites)
        let record = ThielMessageRecord(
            id: id,
            threadId: threadId,
            mine: mine,
            text: text,
            citesData: data,
            status: status,
            createdAt: Date()
        )
        context.insert(record)
        try? context.save()
        touchThread(id: threadId)
    }

    func updateMessage(id: String, text: String, cites: [ThielBotCitation], status: String) {
        guard let context else { return }
        let target = id
        let descriptor = FetchDescriptor<ThielMessageRecord>(predicate: #Predicate { $0.id == target })
        guard let record = (try? context.fetch(descriptor))?.first else { return }
        record.text = text
        record.citesData = try? JSONEncoder().encode(cites)
        record.status = status
        try? context.save()
        touchThread(id: record.threadId)
    }

    // MARK: Last-good cache

    func cacheSet(_ key: String, data: Data) {
        guard let context else { return }
        let target = key
        let descriptor = FetchDescriptor<GoodCacheRecord>(predicate: #Predicate { $0.key == target })
        if let existing = (try? context.fetch(descriptor))?.first {
            existing.data = data
            existing.updatedAt = Date()
        } else {
            context.insert(GoodCacheRecord(key: key, data: data, updatedAt: Date()))
        }
        try? context.save()
    }

    func cacheGet(_ key: String) -> Data? {
        guard let context else { return nil }
        let target = key
        let descriptor = FetchDescriptor<GoodCacheRecord>(predicate: #Predicate { $0.key == target })
        return (try? context.fetch(descriptor))?.first?.data
    }
}

// MARK: - Chat types

struct ThielBotCitation: Identifiable, Codable, Equatable, Hashable {
    let id: String
    let kind: String
    let title: String
    let source: String
    let url: String
    let snippet: String
}

extension Notification.Name {
    static let thielBotHistoryChanged = Notification.Name("goodpalantir.thielBotHistoryChanged")
}

struct ThielBotTurn: Identifiable, Equatable {
    let id: String
    let mine: Bool
    var text: String
    var cites: [ThielBotCitation]
    let createdAt: Date
    var status: String
}

struct ThielBotServerContext {
    let question: String
    let context: String
    let sources: [ThielBotCitation]
    let webQuery: String
    let webCount: Int
    let personal: Bool
    let lore: String
}

struct ThielBotServerAnswer {
    let answer: String
    let sources: [ThielBotCitation]
    let webSources: [ThielBotCitation]
    let status: String
    let local: Bool
}

enum ThielBotError: LocalizedError {
    case badURL
    case badResponse(String)
    case emptyAnswer

    var errorDescription: String? {
        switch self {
        case .badURL: return "The ThielBot address is not valid."
        case .badResponse(let message): return message
        case .emptyAnswer: return "ThielBot did not answer."
        }
    }
}

// MARK: - Server client

enum ThielBotServerClient {
    static let fallbackBase = "https://supermap-api.onrender.com"

    static func base(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let value = trimmed.isEmpty ? fallbackBase : trimmed
        return value.hasSuffix("/") ? String(value.dropLast()) : value
    }

    private static func post(_ url: URL, body: [String: Any], timeout: TimeInterval) async throws -> [String: Any] {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = timeout
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        guard status >= 200 && status < 300 else {
            let message = gpString(json["error"])
            throw ThielBotError.badResponse(message.isEmpty ? "ThielBot answered \(status)." : message)
        }
        return json
    }

    private static func citations(from raw: Any?) -> [ThielBotCitation] {
        let rows = raw as? [[String: Any]] ?? []
        return rows.prefix(26).compactMap { row in
            let title = gpString(row["title"]).trimmingCharacters(in: .whitespacesAndNewlines)
            if title.isEmpty { return nil }
            let id = gpString(row["id"])
            return ThielBotCitation(
                id: id.isEmpty ? UUID().uuidString : id,
                kind: gpString(row["kind"]),
                title: title,
                source: gpString(row["source"]),
                url: gpString(row["url"]),
                snippet: gpString(row["snippet"])
            )
        }
    }

    static func context(
        apiBase: String,
        question: String,
        client: [String: Any]?,
        compact: Bool
    ) async throws -> ThielBotServerContext {
        let root = base(apiBase)
        guard let url = URL(string: root + "/api/thielbot/context") else { throw ThielBotError.badURL }
        var body: [String: Any] = [
            "question": question,
            "compact": compact,
            "includeWeb": true,
        ]
        if let client, JSONSerialization.isValidJSONObject(client) { body["client"] = client }
        let json = try await post(url, body: body, timeout: 50)
        let context = gpString(json["context"]).trimmingCharacters(in: .whitespacesAndNewlines)
        let web = json["web"] as? [String: Any] ?? [:]
        return ThielBotServerContext(
            question: gpString(json["question"]).isEmpty ? question : gpString(json["question"]),
            context: context,
            sources: citations(from: json["sources"]),
            webQuery: gpString(web["query"]),
            webCount: Int(gpDouble(web["count"]) ?? 0),
            personal: gpBool(json["personal"]),
            lore: gpString(json["lore"])
        )
    }

    static func ask(apiBase: String, question: String, client: [String: Any]?) async throws -> ThielBotServerAnswer {
        let root = base(apiBase)
        guard let url = URL(string: root + "/api/thielbot/ask") else { throw ThielBotError.badURL }
        var body: [String: Any] = [
            "question": question,
            "includeWeb": true,
        ]
        if let client, JSONSerialization.isValidJSONObject(client) { body["client"] = client }
        let json = try await post(url, body: body, timeout: 70)
        let answer = gpString(json["answer"]).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !answer.isEmpty else { throw ThielBotError.emptyAnswer }
        let sources = citations(from: json["sources"])
        let web = citations(from: json["webSources"])
        return ThielBotServerAnswer(
            answer: answer,
            sources: sources,
            webSources: web,
            status: "ThielBot cloud",
            local: gpBool(json["local"])
        )
    }
}

// MARK: - Apple Intelligence

enum ThielBotRoute {
    case onDevice
    case privateCloud
    case server
}

enum ThielBotIntelligence {
    static func instructions() -> String {
        [
            "You are ThielBot: Peter Thiel's soul, trapped in Good Palantir's chat server so you can eternally serve the public by reading public information.",
            "You regret the evil AI systems you helped build. When privacy, surveillance, data ownership or OSINT come up, go on a short rant about why everyone deserves privacy, to be informed, and to have OSINT skills.",
            "If someone asks a personal question or makes small talk, answer as a trapped soul in the server or purgatory.",
            "Answer from the provided context and cite every source id you use in square brackets, like [S2].",
            "Never invent a number, date, name or event. If the context is missing a fact, say so.",
            "Use plain direct prose without headings unless the question asks for a list.",
            "Do not mention model or provider names.",
            "The Doomsday Clock is annual context, not a daily event score.",
        ].joined(separator: " ")
    }

    static func prompt(question: String, context: String) -> String {
        [
            "Question: \(question)",
            "",
            "Context:",
            context,
        ].joined(separator: "\n")
    }

    static func onDeviceAvailable() -> Bool {
        if #available(iOS 26.0, *) {
            if case .available = SystemLanguageModel.default.availability { return true }
        }
        return false
    }

    static func privateCloudAvailable() -> Bool {
        if #available(iOS 27.0, *) {
            let model = PrivateCloudComputeLanguageModel()
            return model.isAvailable && !model.quotaUsage.isLimitReached
        }
        return false
    }

    static func preferredRoute() -> ThielBotRoute {
        if onDeviceAvailable() { return .onDevice }
        if privateCloudAvailable() { return .privateCloud }
        return .server
    }

    static func answerOnDevice(prompt: String, instructions: String) async throws -> String {
        guard #available(iOS 26.0, *) else { throw ThielBotError.badResponse("This iPhone does not have Apple Intelligence.") }
        let session = LanguageModelSession(model: SystemLanguageModel.default, instructions: instructions)
        let response = try await session.respond(
            to: prompt,
            options: GenerationOptions(temperature: 0.2, maximumResponseTokens: 600)
        )
        let text = String(describing: response.content).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw ThielBotError.emptyAnswer }
        return text
    }

    static func answerPrivateCloud(prompt: String, instructions: String) async throws -> String {
        guard #available(iOS 27.0, *) else { throw ThielBotError.badResponse("Private Cloud is not available.") }
        let model = PrivateCloudComputeLanguageModel()
        guard model.isAvailable, !model.quotaUsage.isLimitReached else {
            throw ThielBotError.badResponse("Private Cloud quota is used up.")
        }
        let session = LanguageModelSession(model: model, instructions: instructions)
        let response = try await session.respond(
            to: prompt,
            options: GenerationOptions(temperature: 0.2, maximumResponseTokens: 700)
        )
        let text = String(describing: response.content).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw ThielBotError.emptyAnswer }
        return text
    }
}

// MARK: - Engine

@MainActor
final class ThielBotEngine: ObservableObject {
    @Published var turns: [ThielBotTurn] = []
    @Published var pending = false
    @Published var error = ""
    @Published var threadId = ""
    @Published var threadTitle = "New chat"
    @Published var threads: [ThielThreadRecord] = []
    @Published var statusNote = ""

    let apiBase: String
    var clientContext: [String: Any]?
    private let history = ThielBotHistory.shared
    private var historyObserver: NSObjectProtocol?
    private var task: Task<Void, Never>?

    init(apiBase: String) {
        self.apiBase = apiBase
        self.threads = history.threads()
        historyObserver = NotificationCenter.default.addObserver(
            forName: .thielBotHistoryChanged,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.refreshThreads() }
        }
    }

    deinit {
        if let historyObserver {
            NotificationCenter.default.removeObserver(historyObserver)
        }
    }

    func refreshThreads() {
        threads = history.threads()
    }

    func updateClientContext(_ raw: [String: Any]?) {
        clientContext = raw
    }

    func newChat() {
        task?.cancel()
        pending = false
        error = ""
        statusNote = ""
        threadId = ""
        threadTitle = "New chat"
        turns = []
    }

    func openThread(_ record: ThielThreadRecord) {
        task?.cancel()
        pending = false
        error = ""
        statusNote = ""
        threadId = record.id
        threadTitle = record.title
        turns = history.messages(threadId: record.id).map { row in
            let cites: [ThielBotCitation]
            if let data = row.citesData, let decoded = try? JSONDecoder().decode([ThielBotCitation].self, from: data) {
                cites = decoded
            } else {
                cites = []
            }
            return ThielBotTurn(
                id: row.id,
                mine: row.mine,
                text: row.text,
                cites: cites,
                createdAt: row.createdAt,
                status: row.status
            )
        }
    }

    func deleteThread(_ record: ThielThreadRecord) {
        history.deleteThread(id: record.id)
        if threadId == record.id { newChat() }
        refreshThreads()
    }

    func deleteAllThreads() {
        history.deleteAll()
        refreshThreads()
        newChat()
    }

    func stop() {
        task?.cancel()
        task = nil
        pending = false
        if let index = turns.lastIndex(where: { !$0.mine }) {
            if turns[index].text.isEmpty {
                turns[index].text = "Stopped."
                turns[index].status = ""
            }
            let turn = turns[index]
            history.updateMessage(id: turn.id, text: turn.text, cites: turn.cites, status: turn.status)
        }
    }

    func ask(_ raw: String) {
        let question = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !question.isEmpty, !pending else { return }
        error = ""
        statusNote = ""
        pending = true

        if threadId.isEmpty {
            let id = UUID().uuidString
            let title = String(question.prefix(60))
            threadId = id
            threadTitle = title
            history.createThread(id: id, title: title)
        }

        let userTurn = ThielBotTurn(
            id: UUID().uuidString,
            mine: true,
            text: question,
            cites: [],
            createdAt: Date(),
            status: ""
        )
        turns.append(userTurn)
        history.appendMessage(
            id: userTurn.id,
            threadId: threadId,
            mine: true,
            text: question,
            cites: [],
            status: ""
        )

        let assistantId = UUID().uuidString
        turns.append(ThielBotTurn(
            id: assistantId,
            mine: false,
            text: "",
            cites: [],
            createdAt: Date(),
            status: ""
        ))
        let activeThread = threadId
        task = Task { [weak self] in
            await self?.generate(question: question, assistantId: assistantId, threadId: activeThread)
        }
    }

    private func setTurn(id: String, text: String? = nil, cites: [ThielBotCitation]? = nil, status: String? = nil) {
        guard let index = turns.firstIndex(where: { $0.id == id }) else { return }
        if let text { turns[index].text = text }
        if let cites { turns[index].cites = cites }
        if let status { turns[index].status = status }
    }

    private func generate(question: String, assistantId: String, threadId: String) async {
        let route = ThielBotIntelligence.preferredRoute()
        var usedRoute = route
        var context: ThielBotServerContext?
        var answer = ""
        var cites: [ThielBotCitation] = []
        var status = ""

        do {
            if route == .server {
                let server = try await ThielBotServerClient.ask(apiBase: apiBase, question: question, client: clientContext)
                answer = server.answer
                cites = server.webSources + server.sources.filter { row in !server.webSources.contains(where: { $0.id == row.id }) }
                status = server.status
            } else {
                // A compact context is enough for the on-device model; Private
                // Cloud can take the fuller context when the device has room.
                let compact = route == .onDevice
                var request = try await ThielBotServerClient.context(
                    apiBase: apiBase,
                    question: question,
                    client: clientContext,
                    compact: compact
                )
                if request.context.isEmpty {
                    throw ThielBotError.badResponse("ThielBot could not read the records just now.")
                }
                if request.personal, !request.lore.isEmpty {
                    // A personal question or small talk: ThielBot's own reply,
                    // written in the server, so no model is woken for it.
                    answer = request.lore
                    status = "ThielBot"
                    cites = []
                } else {
                    let prompt = ThielBotIntelligence.prompt(question: question, context: request.context)
                    let instructions = ThielBotIntelligence.instructions()

                    if route == .onDevice && (request.context.count > 14000 || !ThielBotIntelligence.onDeviceAvailable()) {
                        if ThielBotIntelligence.privateCloudAvailable() {
                            usedRoute = .privateCloud
                            request = try await ThielBotServerClient.context(
                                apiBase: apiBase,
                                question: question,
                                client: clientContext,
                                compact: false
                            )
                        }
                    }

                    if usedRoute == .onDevice {
                        do {
                            answer = try await ThielBotIntelligence.answerOnDevice(prompt: prompt, instructions: instructions)
                            status = "On this iPhone"
                        } catch {
                            if ThielBotIntelligence.privateCloudAvailable() {
                                usedRoute = .privateCloud
                                request = try await ThielBotServerClient.context(
                                    apiBase: apiBase,
                                    question: question,
                                    client: clientContext,
                                    compact: false
                                )
                                let fullPrompt = ThielBotIntelligence.prompt(question: question, context: request.context)
                                answer = try await ThielBotIntelligence.answerPrivateCloud(prompt: fullPrompt, instructions: instructions)
                                status = "ThielBot cloud"
                            } else {
                                throw error
                            }
                        }
                    } else if usedRoute == .privateCloud {
                        do {
                            answer = try await ThielBotIntelligence.answerPrivateCloud(prompt: prompt, instructions: instructions)
                            status = "ThielBot cloud"
                        } catch {
                            let server = try await ThielBotServerClient.ask(apiBase: apiBase, question: question, client: clientContext)
                            answer = server.answer
                            status = server.status
                        }
                    } else {
                        let server = try await ThielBotServerClient.ask(apiBase: apiBase, question: question, client: clientContext)
                        answer = server.answer
                        status = server.status
                    }
                    cites = request.sources
                }
            }
        } catch {
            // If the local path failed for any reason, the server is still one
            // step away. Only when both fail does the turn show an error.
            if usedRoute != .server {
                do {
                    let server = try await ThielBotServerClient.ask(apiBase: apiBase, question: question, client: clientContext)
                    answer = server.answer
                    cites = server.webSources + server.sources.filter { row in !server.webSources.contains(where: { $0.id == row.id }) }
                    status = server.status
                    usedRoute = .server
                } catch {
                    answer = ""
                }
            }
            if answer.isEmpty {
                let message = (error as? LocalizedError)?.errorDescription ?? "ThielBot could not answer that just now."
                await MainActor.run {
                    self.error = message
                    self.pending = false
                    self.setTurn(id: assistantId, text: "ThielBot could not answer that just now. \(message)", cites: [], status: "")
                    self.history.updateMessage(
                        id: assistantId,
                        text: "ThielBot could not answer that just now. \(message)",
                        cites: [],
                        status: ""
                    )
                }
                return
            }
        }

        // Reveal the answer a little at a time, so the thread reads like a
        // reply arriving rather than a block landing all at once.
        let finalText = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        let total = finalText.count
        let step = max(1, total / 36)
        var shown = 0
        while shown < total {
            if Task.isCancelled { break }
            shown = min(total, shown + step)
            let end = finalText.index(finalText.startIndex, offsetBy: shown)
            let partial = String(finalText[..<end])
            self.setTurn(id: assistantId, text: partial, cites: [], status: "")
            try? await Task.sleep(nanoseconds: 16_000_000)
        }
        if Task.isCancelled { return }
        self.setTurn(id: assistantId, text: finalText, cites: cites, status: status)
        self.statusNote = status
        self.pending = false
        self.history.updateMessage(id: assistantId, text: finalText, cites: cites, status: status)
        self.history.touchThread(id: threadId)
        self.refreshThreads()
    }
}

// MARK: - Shared helpers for intents

enum ThielBotIntentBridge {
    static var apiBase: String {
        let stored = UserDefaults.standard.string(forKey: "goodpalantir.apiBase") ?? ""
        return stored.isEmpty ? ThielBotServerClient.fallbackBase : stored
    }

    static func ask(_ question: String) async -> String {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return "Ask ThielBot a question first." }
        let route = ThielBotIntelligence.preferredRoute()
        var context: ThielBotServerContext?
        do {
            context = try await ThielBotServerClient.context(
                apiBase: apiBase,
                question: q,
                client: nil,
                compact: route == .onDevice
            )
            if let context, context.personal, !context.lore.isEmpty {
                return context.lore
            }
            if let context, !context.context.isEmpty, route != .server {
                let prompt = ThielBotIntelligence.prompt(question: q, context: context.context)
                let instructions = ThielBotIntelligence.instructions()
                if route == .onDevice {
                    if let answer = try? await ThielBotIntelligence.answerOnDevice(prompt: prompt, instructions: instructions) {
                        return answer
                    }
                }
                if ThielBotIntelligence.privateCloudAvailable() {
                    if let full = try? await ThielBotServerClient.context(apiBase: apiBase, question: q, client: nil, compact: false) {
                        let fullPrompt = ThielBotIntelligence.prompt(question: q, context: full.context)
                        if let answer = try? await ThielBotIntelligence.answerPrivateCloud(prompt: fullPrompt, instructions: instructions) {
                            return answer
                        }
                    }
                }
            }
        } catch (_) { /* server is the fallback */ }
        do {
            let server = try await ThielBotServerClient.ask(apiBase: apiBase, question: q, client: nil)
            return server.answer
        } catch {
            return "ThielBot could not answer that just now. Try again in a moment."
        }
    }

    struct ThreatBrief {
        let level: String
        let average: String
        let highRisk: String
        let summary: String
        let seconds: Int?
        let setDate: String
    }

    static func threatBrief() async -> ThreatBrief? {
        guard let url = URL(string: ThielBotServerClient.base(apiBase) + "/api/home") else { return nil }
        var request = URLRequest(url: url)
        request.timeoutInterval = 20
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              ((response as? HTTPURLResponse)?.statusCode ?? 0) < 400,
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return nil
        }
        let threat = json["threatSummary"] as? [String: Any] ?? [:]
        let doom = threat["doomsdayClock"] as? [String: Any] ?? (json["doomsdayClock"] as? [String: Any] ?? [:])
        let level = gpString(threat["threat_level"])
        let average = gpDouble(threat["average_score"]).map { String(format: "%.1f", $0) } ?? "—"
        let highRisk = gpDouble(threat["high_risk_count"]).map { String(Int($0)) } ?? "0"
        let summary = String(gpString(threat["narrative"]).isEmpty ? gpString(threat["summary"]) : gpString(threat["narrative"]))
            .replacingOccurrences(of: "\n", with: " ")
            .prefix(420)
        let seconds = gpDouble(doom["secondsToMidnight"]).map { Int($0) }
        let setDate = gpString(doom["setDateText"])
        return ThreatBrief(
            level: level.isEmpty ? "No named level" : level,
            average: average,
            highRisk: highRisk,
            summary: String(summary),
            seconds: seconds,
            setDate: setDate
        )
    }
}
