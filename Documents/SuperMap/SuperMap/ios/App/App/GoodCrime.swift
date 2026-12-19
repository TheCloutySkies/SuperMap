import SwiftUI
import Charts
import MapKit
import CoreLocation

// MARK: - Crime data

struct GoodCrimeMetric: Identifiable, Equatable {
    let id: String
    let label: String
    let value: String
}

struct GoodCrimeTrend: Identifiable, Equatable {
    let year: Int
    let violentRate: Double
    let homicideRate: Double
    let propertyRate: Double
    var id: Int { year }
}

struct GoodCrimePoint: Equatable {
    let year: Int
    let rate: Double
    let count: Double
}

struct GoodCrimeType: Identifiable, Equatable {
    let id: String
    let name: String
    let rate: Double
    let count: Double
    let year: Int
    let category: String
    let isTotal: Bool
    let history: [GoodCrimePoint]
}

struct GoodCrimeState: Identifiable, Equatable {
    let abbr: String
    let name: String
    let population: Double
    let violentRate: Double
    let homicideRate: Double
    let propertyRate: Double
    let violentChange: Double
    let year: Int
    var id: String { abbr }
}

struct GoodCrimePolygon: Equatable {
    let abbr: String
    let violentRate: Double
    let homicideRate: Double
    let propertyRate: Double
    let rings: [[[Double]]]

    var id: String { abbr }
}

struct GoodCrimeCity: Identifiable, Equatable {
    let slug: String
    let city: String
    let state: String
    let population: Double
    let violentRate: Double
    let murderRate: Double
    let propertyRate: Double
    let violentChange: Double
    let year: Int
    var id: String { slug }
}

struct GoodCrimePerson: Identifiable, Equatable {
    let id: String
    let name: String
    let city: String
    let state: String
    let risk: String
    let lat: Double
    let lon: Double
}

struct GoodCrimeMetro: Identifiable, Equatable {
    let id: String
    let metro: String
    let count: Int
    let lat: Double
    let lon: Double
}

struct GoodCrimeBar: Identifiable, Equatable {
    let name: String
    let value: Double
    let pct: Double
    let subtotal: Bool
    let group: String

    var id: String { "\(name)-\(value)-\(pct)" }
}

struct GoodCrimeData: Equatable {
    var metrics: [GoodCrimeMetric] = []
    var trends: [GoodCrimeTrend] = []
    var types: [GoodCrimeType] = []
    var homicide: [GoodCrimeBar] = []
    var weaponYear: Int = 0
    var weaponTotal: Double = 0
    var dataYear: Int = 0
    var arrests: [GoodCrimeBar] = []
    var hate: [GoodCrimeBar] = []
    var states: [GoodCrimeState] = []
    var polygons: [GoodCrimePolygon] = []
    var cities: [GoodCrimeCity] = []
    var stateCities: [GoodCrimeCity] = []
    var metroMarkers: [GoodCrimeMetro] = []
    var persons: [GoodCrimePerson] = []
    var updated = ""
    var state = "loading"
    var error = ""

    static let empty = GoodCrimeData()

    static func parse(_ raw: [String: Any]?) -> GoodCrimeData {
        guard let raw else { return .empty }
        var data = GoodCrimeData()
        data.updated = gpString(raw["updated"])
        data.state = gpString(raw["state"]).isEmpty ? "loading" : gpString(raw["state"])
        data.error = gpString(raw["error"])
        data.metrics = (raw["metrics"] as? [[String: Any]] ?? []).compactMap { row in
            let label = gpString(row["label"])
            let value = gpString(row["value"])
            guard !label.isEmpty else { return nil }
            return GoodCrimeMetric(id: label, label: label, value: value)
        }
        data.trends = (raw["trends"] as? [[String: Any]] ?? []).compactMap { row in
            let year = Int(gpDouble(row["year"]) ?? 0)
            guard year > 0 else { return nil }
            return GoodCrimeTrend(
                year: year,
                violentRate: gpDouble(row["violentRate"]) ?? 0,
                homicideRate: gpDouble(row["homicideRate"]) ?? 0,
                propertyRate: gpDouble(row["propertyRate"]) ?? 0
            )
        }
        data.types = (raw["types"] as? [[String: Any]] ?? []).compactMap { row in
            let name = gpString(row["name"])
            guard !name.isEmpty else { return nil }
            let history = (row["history"] as? [[String: Any]] ?? []).compactMap { point -> GoodCrimePoint? in
                let year = Int(gpDouble(point["year"]) ?? 0)
                guard year > 0 else { return nil }
                return GoodCrimePoint(
                    year: year,
                    rate: gpDouble(point["rate"]) ?? 0,
                    count: gpDouble(point["count"]) ?? 0
                )
            }.sorted { $0.year < $1.year }
            return GoodCrimeType(
                id: gpString(row["id"]).isEmpty ? name : gpString(row["id"]),
                name: name,
                rate: gpDouble(row["rate"]) ?? 0,
                count: gpDouble(row["count"]) ?? 0,
                year: Int(gpDouble(row["year"]) ?? 0),
                category: gpString(row["category"]),
                isTotal: gpBool(row["isTotal"]),
                history: history
            )
        }
        // An older host sends only the three main national rates: build their
        // histories from trends so the chart still has data to draw.
        for index in data.types.indices where data.types[index].history.isEmpty {
            let type = data.types[index]
            var points: [GoodCrimePoint] = []
            switch type.id {
            case "violent-crime":
                points = data.trends.map { GoodCrimePoint(year: $0.year, rate: $0.violentRate, count: 0) }
            case "murder", "homicide":
                points = data.trends.map { GoodCrimePoint(year: $0.year, rate: $0.homicideRate, count: 0) }
            case "property-crime":
                points = data.trends.map { GoodCrimePoint(year: $0.year, rate: $0.propertyRate, count: 0) }
            default:
                points = []
            }
            if !points.isEmpty {
                data.types[index] = GoodCrimeType(
                    id: type.id,
                    name: type.name,
                    rate: type.rate,
                    count: type.count,
                    year: type.year,
                    category: type.category,
                    isTotal: type.isTotal,
                    history: points
                )
            }
        }
        data.homicide = goodBars(raw["homicide"], key: "count", labelKey: "name")
        data.weaponYear = Int(gpDouble(raw["weaponYear"]) ?? 0)
        data.weaponTotal = gpDouble(raw["weaponTotal"]) ?? 0
        data.dataYear = Int(gpDouble(raw["dataYear"]) ?? 0)
        data.arrests = goodBars(raw["arrests"], key: "total", labelKey: "offense")
        data.hate = goodBars(raw["hate"], key: "total", labelKey: "state")
        data.states = (raw["states"] as? [[String: Any]] ?? []).compactMap { row in
            let abbr = gpString(row["abbr"])
            guard !abbr.isEmpty else { return nil }
            return GoodCrimeState(
                abbr: abbr,
                name: gpString(row["name"]).isEmpty ? abbr : gpString(row["name"]),
                population: gpDouble(row["population"]) ?? 0,
                violentRate: gpDouble(row["violentRate"]) ?? 0,
                homicideRate: gpDouble(row["homicideRate"]) ?? 0,
                propertyRate: gpDouble(row["propertyRate"]) ?? 0,
                violentChange: gpDouble(row["violentChange"]) ?? 0,
                year: Int(gpDouble(row["year"]) ?? 0)
            )
        }
        data.polygons = (raw["polygons"] as? [[String: Any]] ?? []).compactMap { row in
            let abbr = gpString(row["abbr"]).uppercased()
            guard !abbr.isEmpty else { return nil }
            let rings: [[[Double]]] = (row["rings"] as? [[Any]] ?? []).compactMap { ring in
                let points: [[Double]] = ring.compactMap { pair in
                    guard let pair = pair as? [Any], pair.count >= 2,
                          let lon = gpDouble(pair[0]), let lat = gpDouble(pair[1]) else { return nil }
                    return [lon, lat]
                }
                return points.count >= 3 ? points : nil
            }
            guard !rings.isEmpty else { return nil }
            return GoodCrimePolygon(
                abbr: abbr,
                violentRate: gpDouble(row["violentRate"]) ?? 0,
                homicideRate: gpDouble(row["homicideRate"]) ?? 0,
                propertyRate: gpDouble(row["propertyRate"]) ?? 0,
                rings: rings
            )
        }
        data.cities = goodCities(raw["cities"])
        data.stateCities = goodCities(raw["stateCities"])
        data.metroMarkers = (raw["metroMarkers"] as? [[String: Any]] ?? []).compactMap { row in
            let metro = gpString(row["metro"])
            let lat = gpDouble(row["lat"]) ?? .nan
            let lon = gpDouble(row["lon"]) ?? .nan
            guard !metro.isEmpty, lat.isFinite, lon.isFinite else { return nil }
            return GoodCrimeMetro(
                id: gpString(row["id"]).isEmpty ? metro : gpString(row["id"]),
                metro: metro,
                count: Int(gpDouble(row["count"]) ?? 0),
                lat: lat,
                lon: lon
            )
        }
        data.persons = (raw["persons"] as? [[String: Any]] ?? []).compactMap { row in
            let name = gpString(row["name"])
            guard !name.isEmpty else { return nil }
            return GoodCrimePerson(
                id: gpString(row["id"]).isEmpty ? name : gpString(row["id"]),
                name: name,
                city: gpString(row["city"]),
                state: gpString(row["state"]),
                risk: gpString(row["risk"]),
                lat: gpDouble(row["lat"]) ?? .nan,
                lon: gpDouble(row["lon"]) ?? .nan
            )
        }
        return data
    }

    private static func goodBars(_ raw: Any?, key: String, labelKey: String = "name") -> [GoodCrimeBar] {
        (raw as? [[String: Any]] ?? []).compactMap { row in
            let name = gpString(row[labelKey])
            guard !name.isEmpty else { return nil }
            return GoodCrimeBar(
                name: name,
                value: gpDouble(row[key]) ?? 0,
                pct: gpDouble(row["pct"]) ?? 0,
                subtotal: gpBool(row["subtotal"]),
                group: gpString(row["group"])
            )
        }
    }

    private static func goodCities(_ raw: Any?) -> [GoodCrimeCity] {
        (raw as? [[String: Any]] ?? []).compactMap { row in
            let slug = gpString(row["slug"])
            let city = gpString(row["city"])
            guard !slug.isEmpty, !city.isEmpty else { return nil }
            return GoodCrimeCity(
                slug: slug,
                city: city,
                state: gpString(row["state"]),
                population: gpDouble(row["population"]) ?? 0,
                violentRate: gpDouble(row["violentRate"]) ?? 0,
                murderRate: gpDouble(row["murderRate"]) ?? 0,
                propertyRate: gpDouble(row["propertyRate"]) ?? 0,
                violentChange: gpDouble(row["violentChange"]) ?? 0,
                year: Int(gpDouble(row["year"]) ?? 0)
            )
        }
    }
}

final class GoodCrimeStore: ObservableObject {
    static let shared = GoodCrimeStore()
    @Published var data: GoodCrimeData = .empty
    var onAction: (([String: Any]) -> Void)?

    func send(_ action: [String: Any]) { onAction?(action) }
}

/// Approximate state centroids for the rate map. The data carries rates, not
/// shapes, so each state sits at its own center and carries its own colour.
let goodStateCentroids: [String: (lat: Double, lon: Double)] = [
    "AL": (32.8, -86.8), "AK": (64.0, -152.0), "AZ": (34.3, -111.7), "AR": (34.9, -92.4),
    "CA": (37.2, -119.5), "CO": (39.0, -105.5), "CT": (41.6, -72.7), "DE": (39.0, -75.5),
    "DC": (38.9, -77.0), "FL": (28.6, -82.4), "GA": (32.7, -83.4), "HI": (20.8, -156.3),
    "ID": (44.4, -114.6), "IL": (40.0, -89.2), "IN": (39.9, -86.3), "IA": (42.1, -93.5),
    "KS": (38.5, -98.4), "KY": (37.5, -85.3), "LA": (31.1, -92.0), "ME": (45.4, -69.0),
    "MD": (39.0, -76.8), "MA": (42.3, -71.8), "MI": (44.3, -85.4), "MN": (46.3, -94.3),
    "MS": (32.7, -89.7), "MO": (38.4, -92.5), "MT": (47.0, -109.6), "NE": (41.5, -99.8),
    "NV": (39.3, -116.6), "NH": (43.7, -71.6), "NJ": (40.2, -74.7), "NM": (34.4, -106.1),
    "NY": (42.9, -75.5), "NC": (35.6, -79.4), "ND": (47.5, -100.5), "OH": (40.3, -82.8),
    "OK": (35.6, -97.5), "OR": (43.9, -120.6), "PA": (40.9, -77.8), "RI": (41.7, -71.6),
    "SC": (33.9, -80.9), "SD": (44.4, -100.2), "TN": (35.9, -86.4), "TX": (31.5, -99.3),
    "UT": (39.3, -111.7), "VT": (44.1, -72.7), "VA": (37.5, -78.9), "WA": (47.4, -120.5),
    "WV": (38.6, -80.6), "WI": (44.6, -90.0), "WY": (43.0, -107.6),
]

// MARK: - Crime page

struct GoodCrimeRoot: View {
    @ObservedObject var store: GoodCrimeStore
    @State private var segment = 0
    @State private var chartSeriesId = "violent-crime"
    @State private var chartMode = 0
    @State private var selectedYear: Int?
    @State private var showAllWeapons = false
    @State private var showAllArrests = false
    @State private var stateQuery = ""
    @State private var cityQuery = ""
    @State private var askQuestion = ""
    @State private var selectedState: GoodCrimeState?
    @State private var selectedCity: GoodCrimeCity?
    @State private var selectedPerson: GoodCrimePerson?
    @State private var mapMetric = 0
    @State private var selectedMapState: GoodCrimeState?
    @State private var offenderQuery = ""
    @State private var metroPick: GoodCrimeMetro?
    @State private var locationNote = ""
    @State private var requester = GoodLocationRequester()

    private var data: GoodCrimeData { store.data }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodTopBar(
                    title: "Crime Data",
                    subtitle: data.updated.isEmpty ? "FBI UCR and PlainCrime" : "Updated \(data.updated)",
                    onDone: { store.send(["type": "close"]) }
                ) {
                    GoodBarButton(symbol: "arrow.clockwise", label: "Refresh Crime Data") {
                        store.send(["type": "refresh"])
                    }
                }
                GoodSegmentedBar(items: ["National", "States", "Cities", "Map", "Offenders"], selection: $segment)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                if !data.error.isEmpty {
                    HStack(spacing: 8) {
                        Text(data.error)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(GoodStyle.ink)
                        Spacer(minLength: 4)
                        GoodVaultChip(title: "Retry", on: true) { store.send(["type": "refresh"]) }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(GoodStyle.amber.opacity(0.16))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                }
                content
                GoodAppTabBar(selectedId: "") { tab in
                    store.send(["type": "go", "path": tab.path])
                }
            }
        }
        .sheet(item: $selectedState) { state in
            stateSheet(state)
        }
        .sheet(item: $selectedCity) { city in
            citySheet(city)
        }
        .sheet(item: $selectedPerson) { person in
            personSheet(person)
        }
        .sheet(item: $metroPick) { metro in
            metroSheet(metro)
        }
        .onAppear {
            // Test hook: `-crimeTab 0...4` opens a tab, as a tap on it does.
            let args = ProcessInfo.processInfo.arguments
            if let index = args.firstIndex(of: "-crimeTab"), index + 1 < args.count, let tab = Int(args[index + 1]) {
                segment = min(max(tab, 0), 4)
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch segment {
        case 0: nationalView
        case 1: statesView
        case 2: citiesView
        case 3: crimeMapView
        default: offendersView
        }
    }

    // MARK: National

    private var nationalView: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if data.state == "loading" && data.metrics.isEmpty {
                        ProgressView().tint(GoodStyle.blue).frame(maxWidth: .infinity).padding(.top, 30)
                    }
                    if !data.metrics.isEmpty {
                        GoodGroupCard {
                            VStack(alignment: .leading, spacing: 10) {
                                Text(data.dataYear > 0 ? "NATIONAL SNAPSHOT · " + String(data.dataYear) : "NATIONAL SNAPSHOT")
                                    .font(.system(size: 10, weight: .heavy))
                                    .tracking(1)
                                    .foregroundStyle(GoodStyle.dim)
                                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                                    ForEach(data.metrics) { metric in
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(metric.label)
                                                .font(.system(size: 11, weight: .medium))
                                                .foregroundStyle(GoodStyle.dim)
                                            Text(metric.value)
                                                .font(.system(size: 17, weight: .bold))
                                                .foregroundStyle(GoodStyle.ink)
                                                .minimumScaleFactor(0.7)
                                                .lineLimit(1)
                                        }
                                        .frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)
                                        .padding(10)
                                        .background(GoodStyle.card2)
                                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    }
                                }
                            }
                            .padding(14)
                        }
                    }
                    trendsCard(reader: reader)
                        .id("rates-chart")
                    typesCard(reader: reader)
                    weaponsAndArrestsCard
                    GoodGroupCard {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Ask ThielBot")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                            HStack(spacing: 8) {
                                TextField("Ask about a state, city, or national trend", text: $askQuestion)
                                    .goodFieldChrome()
                                    .submitLabel(.send)
                                    .onSubmit { ask() }
                                Button {
                                    ask()
                                } label: {
                                    Image(systemName: "arrow.up")
                                        .font(.system(size: 14, weight: .bold))
                                        .foregroundStyle(.white)
                                        .frame(width: 38, height: 38)
                                        .background(askQuestion.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? GoodStyle.card2 : GoodStyle.blue)
                                        .clipShape(Circle())
                                }
                                .buttonStyle(.plain)
                                .disabled(askQuestion.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                                .accessibilityLabel("Ask ThielBot")
                            }
                        }
                        .padding(14)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 6)
                .padding(.bottom, 28)
            }
        }
    }

    private var chartTypes: [GoodCrimeType] {
        let withHistory = data.types.filter { !$0.history.isEmpty }
        if !withHistory.isEmpty { return withHistory }
        guard !data.trends.isEmpty else { return [] }
        let last = data.trends[data.trends.count - 1]
        let violent = GoodCrimeType(
            id: "violent-crime", name: "Violent crime",
            rate: last.violentRate, count: 0, year: last.year,
            category: "violent", isTotal: true,
            history: data.trends.map { GoodCrimePoint(year: $0.year, rate: $0.violentRate, count: 0) }
        )
        let homicide = GoodCrimeType(
            id: "murder", name: "Homicide",
            rate: last.homicideRate, count: 0, year: last.year,
            category: "violent", isTotal: false,
            history: data.trends.map { GoodCrimePoint(year: $0.year, rate: $0.homicideRate, count: 0) }
        )
        let property = GoodCrimeType(
            id: "property-crime", name: "Property crime",
            rate: last.propertyRate, count: 0, year: last.year,
            category: "property", isTotal: true,
            history: data.trends.map { GoodCrimePoint(year: $0.year, rate: $0.propertyRate, count: 0) }
        )
        return [violent, homicide, property]
    }

    private func typeCategory(_ type: GoodCrimeType) -> String {
        if !type.category.isEmpty { return type.category }
        switch type.id {
        case "violent-crime", "murder", "homicide", "rape", "robbery", "aggravated-assault":
            return "violent"
        case "property-crime", "burglary", "larceny", "motor-vehicle-theft":
            return "property"
        default:
            return "violent"
        }
    }

    private func typeIsTotal(_ type: GoodCrimeType) -> Bool {
        type.id == "violent-crime" || type.id == "property-crime" || type.isTotal
    }

    private var selectedChartType: GoodCrimeType? {
        let types = chartTypes
        if let chosen = types.first(where: { $0.id == chartSeriesId }) { return chosen }
        if let main = types.first(where: { $0.id == "violent-crime" }) { return main }
        if let total = types.first(where: { typeIsTotal($0) && typeCategory($0) == "violent" }) { return total }
        return types.first
    }

    private var chartPoints: [GoodCrimePoint] {
        selectedChartType?.history ?? []
    }

    private func chooseChart(_ id: String, reader: ScrollViewProxy) {
        chartSeriesId = id
        selectedYear = nil
        withAnimation(.easeInOut(duration: 0.25)) {
            reader.scrollTo("rates-chart", anchor: .top)
        }
    }

    private func axisYears(min minYear: Int, max maxYear: Int) -> [Int] {
        var start = Int(ceil(Double(minYear) / 10.0)) * 10
        if start < minYear { start += 10 }
        var years: [Int] = []
        var year = start
        while year <= maxYear {
            years.append(year)
            year += 10
        }
        if years.isEmpty { years = [minYear, maxYear] }
        return years
    }

    private func yLabel(_ number: Double) -> String {
        if chartMode == 1 {
            if number >= 1_000_000 { return String(format: "%.1fM", number / 1_000_000) }
            if number >= 1_000 { return String(format: "%.0fK", number / 1_000) }
            return String(format: "%.0f", number)
        }
        return number >= 100 ? String(format: "%.0f", number) : String(format: "%.1f", number)
    }

    private func readoutValue(_ value: Double) -> String {
        if chartMode == 1 { return Int(value.rounded()).formatted() }
        return value < 10 ? String(format: "%.2f", value) : String(format: "%.1f", value)
    }

    private func deltaText(active: GoodCrimePoint?, previous: GoodCrimePoint?) -> String? {
        guard let active, let previous else { return nil }
        let current = chartMode == 0 ? active.rate : active.count
        let earlier = chartMode == 0 ? previous.rate : previous.count
        guard earlier != 0 else { return nil }
        let change = (current - earlier) / abs(earlier) * 100
        if abs(change) < 0.05 { return "Same as \(previous.year)" }
        return String(format: "%@ %.1f%% from %d", change > 0 ? "Up" : "Down", abs(change), previous.year)
    }

    @ViewBuilder
    private func trendsCard(reader: ScrollViewProxy) -> some View {
        let types = chartTypes
        let points = chartPoints
        let selected = selectedChartType
        let minYear = points.first?.year ?? 1979
        let maxYear = points.last?.year ?? 2024
        let activeYear = min(max(selectedYear ?? maxYear, minYear), maxYear)
        let activePoint = points.first(where: { $0.year == activeYear }) ?? points.last
        let previousPoint = points.last(where: { $0.year < activeYear })
        let values = points.map { chartMode == 0 ? $0.rate : $0.count }
        let maxValue = max(values.max() ?? 1, 1)
        let activeValue = activePoint.map { chartMode == 0 ? $0.rate : $0.count } ?? 0
        let sourceLabel = selected?.name ?? "Choose a data set"
        GoodGroupCard {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Text("Crime over time")
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    Spacer(minLength: 4)
                    if !types.isEmpty {
                        Menu {
                            let violentOptions = types.filter { typeCategory($0) == "violent" }
                            let propertyOptions = types.filter { typeCategory($0) == "property" }
                            if !violentOptions.isEmpty {
                                Section("Violent crime") {
                                    ForEach(violentOptions) { type in
                                        Button {
                                            chooseChart(type.id, reader: reader)
                                        } label: {
                                            Text(type.id == selected?.id ? "✓ \(type.name)" : type.name)
                                        }
                                    }
                                }
                            }
                            if !propertyOptions.isEmpty {
                                Section("Property crime") {
                                    ForEach(propertyOptions) { type in
                                        Button {
                                            chooseChart(type.id, reader: reader)
                                        } label: {
                                            Text(type.id == selected?.id ? "✓ \(type.name)" : type.name)
                                        }
                                    }
                                }
                            }
                        } label: {
                            HStack(spacing: 6) {
                                Text(sourceLabel)
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .lineLimit(1)
                                Image(systemName: "chevron.up.chevron.down")
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                            .padding(.horizontal, 10)
                            .frame(minHeight: 38)
                            .background(GoodStyle.card2)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                        .accessibilityLabel("Data set, \(sourceLabel)")
                    }
                }
                GoodSegmentedBar(items: ["Rate per 100k", "Count"], selection: $chartMode)
                Text(chartMode == 0 ? "Rate per 100,000 people, " + String(minYear) + " to " + String(maxYear) : "Reported incidents, " + String(minYear) + " to " + String(maxYear))
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                if points.isEmpty {
                    GoodEmptyLine(text: "No trend series in the pack.")
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(String(activeYear))
                            .font(.system(size: 22, weight: .bold))
                            .foregroundStyle(GoodStyle.ink)
                        Text(readoutValue(activeValue))
                            .font(.system(size: 18, weight: .bold))
                            .foregroundStyle(GoodStyle.blue)
                        Text(chartMode == 0 ? "per 100k" : "incidents")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        Spacer(minLength: 4)
                        Button("Latest") {
                            selectedYear = nil
                        }
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(selectedYear == nil || activeYear == maxYear ? GoodStyle.dim : GoodStyle.blue)
                        .frame(minHeight: 38)
                        .buttonStyle(.plain)
                        .disabled(selectedYear == nil || activeYear == maxYear)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel("Year " + String(activeYear) + ", " + readoutValue(activeValue) + " " + (chartMode == 0 ? "per 100,000" : "incidents"))
                    if let delta = deltaText(active: activePoint, previous: previousPoint) {
                        Text(delta)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(GoodStyle.dim)
                    }
                    Chart {
                        ForEach(points, id: \.year) { point in
                            LineMark(
                                x: .value("Year", point.year),
                                y: .value("Value", chartMode == 0 ? point.rate : point.count)
                            )
                            .foregroundStyle(GoodStyle.blue)
                            .lineStyle(StrokeStyle(lineWidth: 2.5))
                            .interpolationMethod(.monotone)
                        }
                        if let activePoint {
                            RuleMark(x: .value("Year", activePoint.year))
                                .foregroundStyle(GoodStyle.dim.opacity(0.6))
                                .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 4]))
                            PointMark(
                                x: .value("Year", activePoint.year),
                                y: .value("Value", chartMode == 0 ? activePoint.rate : activePoint.count)
                            )
                            .foregroundStyle(GoodStyle.blue)
                            .symbolSize(70)
                        }
                    }
                    .chartXScale(domain: minYear...maxYear)
                    .chartYScale(domain: 0...max(maxValue * 1.1, 1))
                    .chartXSelection(value: $selectedYear)
                    .chartXAxis {
                        AxisMarks(values: axisYears(min: minYear, max: maxYear)) { value in
                            AxisGridLine()
                            AxisTick()
                            AxisValueLabel {
                                if let year = value.as(Int.self) {
                                    Text(verbatim: String(year))
                                }
                            }
                        }
                    }
                    .chartYAxis {
                        AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { value in
                            AxisGridLine()
                            AxisTick()
                            AxisValueLabel {
                                if let number = value.as(Double.self) {
                                    Text(verbatim: yLabel(number))
                                }
                            }
                        }
                    }
                    .frame(height: 220)
                    Slider(
                        value: Binding(
                            get: { Double(activeYear) },
                            set: { next in
                                let year = Int(next.rounded())
                                selectedYear = year >= maxYear ? nil : year
                            }
                        ),
                        in: Double(minYear)...Double(maxYear),
                        step: 1
                    )
                    .tint(GoodStyle.blue)
                    .accessibilityLabel("Year")
                    .accessibilityValue(String(activeYear))
                    HStack {
                        Text(String(minYear))
                        Spacer()
                        Text(String(maxYear))
                    }
                    .font(.system(size: 11))
                    .foregroundStyle(GoodStyle.dim)
                    Text("Source: FBI UCR via PlainCrime, " + String(minYear) + " to " + String(maxYear) + ". Rates are per 100,000 residents; counts are reported incidents.")
                        .font(.system(size: 11))
                        .foregroundStyle(GoodStyle.dim)
                        .lineSpacing(2)
                }
            }
            .padding(14)
        }
    }

    private func typesCard(reader: ScrollViewProxy) -> some View {
        let types = chartTypes
        return GoodGroupCard {
            VStack(alignment: .leading, spacing: 10) {
                GoodSectionTitle(title: "Crime types")
                Text("Latest national rates per 100,000 people" + (data.dataYear > 0 ? ", " + String(data.dataYear) : "") + ". Tap a type to see its trend.")
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
                ForEach(["violent", "property"], id: \.self) { category in
                    let title = category == "violent" ? "Violent crime" : "Property crime"
                    let total = types.first(where: { typeCategory($0) == category && typeIsTotal($0) })
                    let parts = types.filter { typeCategory($0) == category && !typeIsTotal($0) }
                    if total != nil || !parts.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            if let total {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(title)
                                        .font(.system(size: 15, weight: .bold))
                                        .foregroundStyle(GoodStyle.ink)
                                    HStack(spacing: 8) {
                                        Text(String(format: "%.1f per 100k", total.rate))
                                            .font(.system(size: 13, weight: .semibold))
                                            .foregroundStyle(GoodStyle.blue)
                                        Spacer(minLength: 4)
                                        Text(Int(total.count.rounded()).formatted() + (total.year > 0 ? " · " + String(total.year) : ""))
                                            .font(.system(size: 12))
                                            .foregroundStyle(GoodStyle.dim)
                                    }
                                }
                            }
                            let maxRate = max(parts.map(\.rate).max() ?? 1, 1)
                            ForEach(parts) { type in
                                Button {
                                    chooseChart(type.id, reader: reader)
                                } label: {
                                    VStack(alignment: .leading, spacing: 4) {
                                        HStack(spacing: 8) {
                                            VStack(alignment: .leading, spacing: 1) {
                                                Text(type.name)
                                                    .font(.system(size: 13, weight: .semibold))
                                                    .foregroundStyle(GoodStyle.ink)
                                                    .lineLimit(2)
                                                    .multilineTextAlignment(.leading)
                                                Text(String(format: "%.1f", type.rate) + " per 100k · " + Int(type.count.rounded()).formatted() + (type.year > 0 ? " · " + String(type.year) : ""))
                                                    .font(.system(size: 11))
                                                    .foregroundStyle(GoodStyle.dim)
                                            }
                                            Spacer(minLength: 4)
                                            Image(systemName: "chevron.right")
                                                .font(.system(size: 11, weight: .bold))
                                                .foregroundStyle(GoodStyle.dim)
                                        }
                                        GeometryReader { proxy in
                                            ZStack(alignment: .leading) {
                                                Capsule().fill(GoodStyle.card2)
                                                Capsule().fill(GoodStyle.blue).frame(width: max(4, proxy.size.width * CGFloat(min(max(type.rate / maxRate, 0), 1))))
                                            }
                                        }
                                        .frame(height: 6)
                                    }
                                    .padding(10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(GoodStyle.card2.opacity(0.5))
                                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                }
                                .buttonStyle(.plain)
                                .accessibilityHint("Shows this trend in the chart above")
                            }
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(GoodStyle.card2.opacity(0.4))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                }
            }
            .padding(14)
        }
    }

    @ViewBuilder
    private var weaponsAndArrestsCard: some View {
        if !data.homicide.isEmpty || !data.arrests.isEmpty || !data.hate.isEmpty {
            GoodGroupCard {
                VStack(alignment: .leading, spacing: 14) {
                    if !data.homicide.isEmpty { weaponSection }
                    if !data.arrests.isEmpty { arrestSection }
                    if !data.hate.isEmpty { hateSection }
                }
                .padding(14)
            }
        }
    }

    private func weaponRows() -> [GoodCrimeBar] {
        var rows = data.homicide.map { row -> GoodCrimeBar in
            var name = row.name.trimmingCharacters(in: .whitespacesAndNewlines)
            name = name.replacingOccurrences(of: #"[\d,]+$"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if name.hasSuffix(":") { name.removeLast() }
            name = name.trimmingCharacters(in: .whitespacesAndNewlines)
            let subtotal = row.subtotal || row.name.hasSuffix(":") || name.lowercased().contains("total firearms")
            if name.lowercased() == "total firearms" || name.lowercased() == "firearms" { name = "Firearms" }
            let group = !row.group.isEmpty
                ? row.group
                : ((subtotal || name == "Handguns" || name == "Rifles" || name == "Shotguns" || name == "Other guns" || name.hasPrefix("Firearms")) ? "firearms" : "other")
            return GoodCrimeBar(name: name, value: row.value, pct: row.pct, subtotal: subtotal, group: group)
        }
        let total = data.weaponTotal > 0
            ? data.weaponTotal
            : rows.filter { $0.subtotal || $0.group != "firearms" }.reduce(0) { $0 + $1.value }
        if total > 0 {
            rows = rows.map { row in
                let pct = row.pct > 0 ? row.pct : row.value / total * 100
                return GoodCrimeBar(name: row.name, value: row.value, pct: pct, subtotal: row.subtotal, group: row.group)
            }
        }
        return rows
    }

    @ViewBuilder
    private var weaponSection: some View {
        let rows = weaponRows()
        let subtotal = rows.first(where: { $0.subtotal && $0.group == "firearms" }) ?? rows.first(where: { $0.subtotal })
        let parts = rows.filter { $0.group == "firearms" && !$0.subtotal }.sorted { $0.value > $1.value }
        let others = rows.filter { $0.group != "firearms" && !$0.subtotal }.sorted { $0.value > $1.value }
        let total = data.weaponTotal > 0
            ? data.weaponTotal
            : rows.filter { $0.subtotal || $0.group != "firearms" }.reduce(0) { $0 + $1.value }
        let partsMax = max(parts.map(\.value).max() ?? subtotal?.value ?? 1, 1)
        let othersMax = max(others.map(\.value).max() ?? 1, 1)
        let visibleOthers = showAllWeapons ? others : Array(others.prefix(5))
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("Homicides by weapon")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                Spacer(minLength: 4)
                Text((data.weaponYear > 0 ? String(data.weaponYear) + " · " : "") + Int(total.rounded()).formatted())
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
            }
            if let subtotal {
                crimeBarRow(
                    name: subtotal.name,
                    count: subtotal.value,
                    detail: String(format: "%.1f%% of homicides", subtotal.pct),
                    maxValue: max(total, 1),
                    tint: GoodStyle.red,
                    bold: true
                )
            }
            ForEach(parts) { part in
                crimeBarRow(
                    name: part.name,
                    count: part.value,
                    detail: String(format: "%.1f%% of homicides", part.pct),
                    maxValue: partsMax,
                    tint: GoodStyle.red.opacity(0.85),
                    bold: false,
                    indent: true
                )
            }
            ForEach(visibleOthers) { row in
                crimeBarRow(
                    name: row.name,
                    count: row.value,
                    detail: String(format: "%.1f%% of homicides", row.pct),
                    maxValue: othersMax,
                    tint: GoodStyle.red.opacity(0.8),
                    bold: false
                )
            }
            if others.count > 5 {
                Button(showAllWeapons ? "Show fewer" : "Show \(others.count - 5) more") {
                    showAllWeapons.toggle()
                }
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(GoodStyle.blue)
                .frame(minHeight: 40)
                .buttonStyle(.plain)
            }
        }
    }

    @ViewBuilder
    private var arrestSection: some View {
        let rows = data.arrests.map { row -> GoodCrimeBar in
            var name = row.name
            if name == "Violent crime" { name = "Violent crime (total)" }
            if name == "Property crime" { name = "Property crime (total)" }
            return GoodCrimeBar(name: name, value: row.value, pct: row.pct, subtotal: row.subtotal, group: row.group)
        }
        let totalRow = rows.first(where: { $0.name.lowercased() == "total" })
        let offenses = rows.filter { $0.name.lowercased() != "total" }.sorted { $0.value > $1.value }
        let maxValue = max(offenses.map(\.value).max() ?? 1, 1)
        let visible = showAllArrests ? offenses : Array(offenses.prefix(8))
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("Arrests by offense")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                Spacer(minLength: 4)
                if let totalRow {
                    Text("Total \(Int(totalRow.value.rounded()).formatted())")
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                }
            }
            Text("Latest arrest estimates in the pack.")
                .font(.system(size: 11))
                .foregroundStyle(GoodStyle.dim)
            ForEach(visible) { row in
                crimeBarRow(
                    name: row.name,
                    count: row.value,
                    detail: "",
                    maxValue: maxValue,
                    tint: GoodStyle.blue,
                    bold: false
                )
            }
            if offenses.count > 8 {
                Button(showAllArrests ? "Show fewer" : "Show \(offenses.count - 8) more") {
                    showAllArrests.toggle()
                }
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(GoodStyle.blue)
                .frame(minHeight: 40)
                .buttonStyle(.plain)
            }
        }
    }

    @ViewBuilder
    private var hateSection: some View {
        let rows = data.hate.sorted { $0.value > $1.value }
        let maxValue = max(rows.map(\.value).max() ?? 1, 1)
        VStack(alignment: .leading, spacing: 8) {
            Text("Hate crime incidents by state")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(GoodStyle.ink)
            ForEach(rows) { row in
                crimeBarRow(
                    name: row.name,
                    count: row.value,
                    detail: "",
                    maxValue: maxValue,
                    tint: GoodStyle.violet,
                    bold: false
                )
            }
        }
    }

    private func crimeBarRow(
        name: String,
        count: Double,
        detail: String,
        maxValue: Double,
        tint: Color,
        bold: Bool,
        indent: Bool = false
    ) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .top, spacing: 8) {
                Text(name)
                    .font(.system(size: 13, weight: bold ? .bold : .medium))
                    .foregroundStyle(GoodStyle.ink)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                    .padding(.leading, indent ? 12 : 0)
                Spacer(minLength: 4)
                VStack(alignment: .trailing, spacing: 0) {
                    Text(Int(count.rounded()).formatted())
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(GoodStyle.ink)
                    if !detail.isEmpty {
                        Text(detail)
                            .font(.system(size: 10))
                            .foregroundStyle(GoodStyle.dim)
                    }
                }
            }
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(GoodStyle.card2)
                    Capsule().fill(tint).frame(width: max(4, proxy.size.width * CGFloat(min(max(count / max(maxValue, 1), 0), 1))))
                }
            }
            .frame(height: 6)
            .padding(.leading, indent ? 12 : 0)
        }
    }

    private func ask() {
        let q = askQuestion.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        askQuestion = ""
        store.send(["type": "askThielBot", "question": q])
    }

    // MARK: States

    private var filteredStates: [GoodCrimeState] {
        let needle = stateQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let rows = data.states.sorted { $0.violentRate > $1.violentRate }
        if needle.isEmpty { return rows }
        return rows.filter { "\($0.name) \($0.abbr)".lowercased().contains(needle) }
    }

    private var statesView: some View {
        VStack(spacing: 0) {
            TextField("Search states", text: $stateQuery)
                .autocorrectionDisabled()
                .goodFieldChrome()
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    if data.states.isEmpty {
                        GoodEmptyLine(text: data.state == "loading" ? "Loading the states…" : "No state figures came back.")
                    }
                    ForEach(filteredStates) { state in
                        Button {
                            store.send(["type": "stateCities", "abbr": state.abbr])
                            selectedState = state
                        } label: {
                            listRow(
                                title: state.name,
                                detail: String(format: "%.1f violent · %.2f homicide per 100k", state.violentRate, state.homicideRate),
                                trailing: state.abbr,
                                tint: GoodStyle.red
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 28)
            }
        }
    }

    private func stateSheet(_ state: GoodCrimeState) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(state.name)
                    .font(.system(size: 24, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                metricGrid([
                    ("Violent rate", String(format: "%.1f", state.violentRate)),
                    ("Homicide rate", String(format: "%.2f", state.homicideRate)),
                    ("Property rate", String(format: "%.1f", state.propertyRate)),
                    ("Population", state.population.formatted(.number.precision(.fractionLength(0)))),
                    ("Violent change", String(format: "%+.1f%%", state.violentChange)),
                    ("Year", "\(state.year)"),
                ])
                if !data.stateCities.isEmpty {
                    Text("Cities in this state")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                    ForEach(data.stateCities) { city in
                        listRow(title: city.city, detail: String(format: "%.1f violent per 100k", city.violentRate), trailing: String(format: "%.0f", city.violentRate), tint: GoodStyle.blue)
                    }
                }
                GoodSecondaryButton(title: "Close", symbol: "xmark") { selectedState = nil }
            }
            .padding(18)
        }
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    // MARK: Cities

    private var citiesView: some View {
        VStack(spacing: 0) {
            TextField("Search cities", text: $cityQuery)
                .autocorrectionDisabled()
                .goodFieldChrome()
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
                .onChange(of: cityQuery) { value in
                    store.send(["type": "searchCities", "q": value])
                }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    if cityQuery.trimmingCharacters(in: .whitespacesAndNewlines).count < 2 {
                        GoodEmptyLine(text: "Type a city name to search the city figures.")
                    } else if data.cities.isEmpty {
                        GoodEmptyLine(text: "No cities matched that name.")
                    }
                    ForEach(data.cities) { city in
                        Button {
                            selectedCity = city
                        } label: {
                            listRow(
                                title: "\(city.city), \(city.state)",
                                detail: String(format: "%.1f violent · %.2f murder per 100k", city.violentRate, city.murderRate),
                                trailing: String(format: "%.0f", city.violentRate),
                                tint: GoodStyle.blue
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 28)
            }
        }
    }

    private func citySheet(_ city: GoodCrimeCity) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("\(city.city), \(city.state)")
                    .font(.system(size: 24, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                metricGrid([
                    ("Violent rate", String(format: "%.1f", city.violentRate)),
                    ("Murder rate", String(format: "%.2f", city.murderRate)),
                    ("Property rate", String(format: "%.1f", city.propertyRate)),
                    ("Population", city.population.formatted(.number.precision(.fractionLength(0)))),
                    ("Violent change", String(format: "%+.1f%%", city.violentChange)),
                    ("Year", "\(city.year)"),
                ])
                GoodSecondaryButton(title: "Close", symbol: "xmark") { selectedCity = nil }
            }
            .padding(18)
        }
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    // MARK: Map

    private var crimeMapView: some View {
        VStack(spacing: 8) {
            GoodSegmentedBar(items: ["Violent", "Homicide", "Property"], selection: $mapMetric)
                .padding(.horizontal, 16)
            CrimeRateMap(states: data.states, polygons: data.polygons, metric: mapMetric) { state in
                selectedMapState = state
            }
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .padding(.horizontal, 16)
            .overlay(alignment: .bottomLeading) {
                if let state = selectedMapState {
                    HStack(spacing: 8) {
                        Text(state.abbr)
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(.white)
                        Text(String(format: "%.1f violent · %.2f homicide per 100k", state.violentRate, state.homicideRate))
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(GoodStyle.ink)
                        Spacer(minLength: 4)
                        Button {
                            store.send(["type": "stateCities", "abbr": state.abbr])
                            selectedState = state
                            selectedMapState = nil
                        } label: {
                            Text("Details")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(GoodStyle.blue)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(GoodStyle.card)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                    .padding(24)
                }
            }
            Text("Circles colour states by \(metricName) per 100k. Tap a state for its figures.")
                .font(.system(size: 11))
                .foregroundStyle(GoodStyle.dim)
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
        }
    }

    private var metricName: String {
        switch mapMetric {
        case 1: return "homicide rate"
        case 2: return "property crime rate"
        default: return "violent crime rate"
        }
    }

    // MARK: Offenders

    private var offendersView: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                TextField("Search by name", text: $offenderQuery)
                    .autocorrectionDisabled()
                    .goodFieldChrome()
                    .onChange(of: offenderQuery) { value in
                        store.send(["type": "searchOffenders", "q": value])
                    }
                Button {
                    nearMe()
                } label: {
                    Image(systemName: "location.fill")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(GoodStyle.blue)
                        .frame(width: 42, height: 42)
                        .background(GoodStyle.card2)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Find offenders near me")
            }
            .padding(.horizontal, 16)
            if !locationNote.isEmpty {
                Text(locationNote)
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
            }
            OffendersMap(metros: data.metroMarkers, persons: data.persons) { metro in
                metroPick = metro
            }
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .padding(.horizontal, 16)
            .frame(height: 240)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    if !data.persons.isEmpty {
                        Text("\(data.persons.count) result\(data.persons.count == 1 ? "" : "s")")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(GoodStyle.dim)
                        ForEach(data.persons) { person in
                            Button {
                                selectedPerson = person
                            } label: {
                                listRow(
                                    title: person.name,
                                    detail: [person.city, person.state].filter { !$0.isEmpty }.joined(separator: ", "),
                                    trailing: person.risk,
                                    tint: GoodStyle.amber
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    } else {
                        GoodEmptyLine(text: "Search by name or use the location button to see nearby records.")
                    }
                    Text("Metro markers show where the pack holds records. Tap a marker for its count. Street addresses are never shown.")
                        .font(.system(size: 11))
                        .foregroundStyle(GoodStyle.dim)
                        .padding(.top, 4)
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
            }
        }
    }

    private func nearMe() {
        locationNote = "Finding your location…"
        requester.request { location in
            guard let location else {
                locationNote = "Location is not available. Turn it on in Settings and try again."
                return
            }
            locationNote = "Looking within 25 miles of you."
            store.send([
                "type": "nearbyOffenders",
                "lat": location.coordinate.latitude,
                "lon": location.coordinate.longitude,
                "radiusMiles": 25,
            ])
        }
    }

    private func metroSheet(_ metro: GoodCrimeMetro) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(metro.metro)
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
            Text("\(metro.count) record\(metro.count == 1 ? "" : "s") in this metro.")
                .font(.system(size: 14))
                .foregroundStyle(GoodStyle.dim)
            Text("Search by name or use the location button to open person cards.")
                .font(.system(size: 13))
                .foregroundStyle(GoodStyle.dim)
            GoodSecondaryButton(title: "Close", symbol: "xmark") { metroPick = nil }
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.medium])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    private func personSheet(_ person: GoodCrimePerson) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(person.name)
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
            metricGrid([
                ("City", person.city.isEmpty ? "—" : person.city),
                ("State", person.state.isEmpty ? "—" : person.state),
                ("Risk", person.risk.isEmpty ? "—" : person.risk),
            ])
            Text("No street address is shown.")
                .font(.system(size: 12))
                .foregroundStyle(GoodStyle.dim)
            GoodSecondaryButton(title: "Close", symbol: "xmark") { selectedPerson = nil }
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.medium])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    // MARK: Shared rows

    private func listRow(title: String, detail: String, trailing: String, tint: Color) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Circle().fill(tint.opacity(0.7)).frame(width: 8, height: 8).padding(.top, 6)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                    .multilineTextAlignment(.leading)
                if !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                        .multilineTextAlignment(.leading)
                }
            }
            Spacer(minLength: 4)
            if !trailing.isEmpty {
                Text(trailing)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                    .lineLimit(1)
            }
        }
        .padding(12)
        .background(GoodStyle.card)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
    }

    private func metricGrid(_ rows: [(String, String)]) -> some View {
        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.0)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(GoodStyle.dim)
                    Text(row.1)
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(GoodStyle.ink)
                        .minimumScaleFactor(0.7)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
                .padding(10)
                .background(GoodStyle.card)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
            }
        }
    }
}

// MARK: - Crime maps

private struct CrimeRateMap: View {
    let states: [GoodCrimeState]
    let polygons: [GoodCrimePolygon]
    let metric: Int
    let onSelect: (GoodCrimeState) -> Void

    @State private var position: MapCameraPosition = .region(
        MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: 39.5, longitude: -98.35), span: MKCoordinateSpan(latitudeDelta: 30, longitudeDelta: 56))
    )

    var body: some View {
        Map(position: $position) {
            ForEach(polygons, id: \.abbr) { polygon in
                ForEach(Array(polygon.rings.enumerated()), id: \.offset) { _, ring in
                    MapPolygon(coordinates: ring.map { CLLocationCoordinate2D(latitude: $0[1], longitude: $0[0]) })
                        .foregroundStyle(color(for: polygon).opacity(0.5))
                        .stroke(color(for: polygon), lineWidth: 0.6)
                }
            }
            ForEach(states) { state in
                if let point = goodStateCentroids[state.abbr] {
                    // The circle already says the abbreviation; an empty title
                    // keeps it from being printed a second time underneath.
                    Annotation("", coordinate: CLLocationCoordinate2D(latitude: point.lat, longitude: point.lon)) {
                        Button {
                            onSelect(state)
                        } label: {
                            Circle()
                                .fill(color(for: state))
                                .frame(width: 24, height: 24)
                                .overlay(Circle().strokeBorder(.white.opacity(0.7), lineWidth: 1))
                                .overlay(Text(state.abbr).font(.system(size: 8, weight: .bold)).foregroundStyle(.white))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(state.name), \(state.abbr)")
                    }
                }
            }
        }
        .mapStyle(.standard(elevation: .flat))
    }

    private func color(for polygon: GoodCrimePolygon) -> Color {
        let value: Double
        let values: [GoodCrimePolygon]
        switch metric {
        case 1:
            value = polygon.homicideRate
            values = polygons
        case 2:
            value = polygon.propertyRate
            values = polygons
        default:
            value = polygon.violentRate
            values = polygons
        }
        let maxValue = max(values.map { metric == 1 ? $0.homicideRate : metric == 2 ? $0.propertyRate : $0.violentRate }.max() ?? 1, 1)
        let t = min(max(value / maxValue, 0), 1)
        return Color(red: 0.15 + 0.8 * t, green: 0.45 * (1 - t) + 0.1, blue: 0.85 * (1 - t) + 0.1)
    }

    private func color(for state: GoodCrimeState) -> Color {
        let value: Double
        let maxValue: Double
        switch metric {
        case 1:
            value = state.homicideRate
            maxValue = max(states.map(\.homicideRate).max() ?? 1, 1)
        case 2:
            value = state.propertyRate
            maxValue = max(states.map(\.propertyRate).max() ?? 1, 1)
        default:
            value = state.violentRate
            maxValue = max(states.map(\.violentRate).max() ?? 1, 1)
        }
        let t = min(max(value / maxValue, 0), 1)
        return Color(red: 0.15 + 0.8 * t, green: 0.45 * (1 - t) + 0.1, blue: 0.85 * (1 - t) + 0.1)
    }
}

private struct OffendersMap: View {
    let metros: [GoodCrimeMetro]
    let persons: [GoodCrimePerson]
    let onMetro: (GoodCrimeMetro) -> Void

    @State private var position: MapCameraPosition = .region(
        MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: 39.5, longitude: -98.35), span: MKCoordinateSpan(latitudeDelta: 34, longitudeDelta: 60))
    )

    var body: some View {
        Map(position: $position) {
            ForEach(metros) { metro in
                // The pill says the count; the metro name stays for VoiceOver
                // only, instead of printing over its neighbours' markers.
                Annotation("", coordinate: CLLocationCoordinate2D(latitude: metro.lat, longitude: metro.lon)) {
                    Button {
                        onMetro(metro)
                    } label: {
                        Text("\(metro.count)")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 5)
                            .frame(minWidth: 22, minHeight: 22)
                            .background(GoodStyle.amber.opacity(0.85))
                            .clipShape(Capsule())
                            .overlay(Capsule().strokeBorder(.white.opacity(0.6), lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(metro.metro), \(metro.count) record\(metro.count == 1 ? "" : "s")")
                }
            }
            ForEach(persons.filter { $0.lat.isFinite && $0.lon.isFinite }) { person in
                Annotation(person.name, coordinate: CLLocationCoordinate2D(latitude: person.lat, longitude: person.lon)) {
                    Circle()
                        .fill(GoodStyle.blue)
                        .frame(width: 12, height: 12)
                        .overlay(Circle().strokeBorder(.white.opacity(0.8), lineWidth: 1))
                }
            }
        }
        .mapStyle(.standard(elevation: .flat))
    }
}

// MARK: - One-shot location

final class GoodLocationRequester: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var completion: ((CLLocation?) -> Void)?

    func request(_ completion: @escaping (CLLocation?) -> Void) {
        self.completion = completion
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
        switch manager.authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            manager.requestLocation()
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        default:
            finish(nil)
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus == .authorizedWhenInUse || manager.authorizationStatus == .authorizedAlways {
            if completion != nil { manager.requestLocation() }
        } else if manager.authorizationStatus != .notDetermined {
            finish(nil)
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        finish(locations.last)
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        finish(nil)
    }

    private func finish(_ location: CLLocation?) {
        let done = completion
        completion = nil
        DispatchQueue.main.async {
            done?(location)
        }
    }
}
