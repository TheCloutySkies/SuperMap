import SwiftUI
import MapKit
import CoreLocation

// MARK: - Maps data

struct GoodMapPin: Identifiable, Equatable {
    let id: String
    let title: String
    let summary: String
    let category: String
    let icon: String
    let ownerName: String
    let url: String
    let lat: Double
    let lon: Double
    let mine: Bool
}

struct GoodMapCamera: Identifiable, Equatable {
    let id: String
    let name: String
    let lat: Double
    let lon: Double
    let direction: Double
    let image: String
    let stream: String
    let url: String
    let source: String
    let brand: String
    let operatorName: String
    let directionCardinal: String
    let mountType: String
    let surveillanceZone: String
    let osmId: String
    let osmType: String
}

struct GoodMapCluster: Identifiable, Equatable {
    let id: String
    let lat: Double
    let lon: Double
    let count: Int
    let brands: [String]
    let operators: [String]
}

struct GoodMapWebcam: Identifiable, Equatable {
    let id: String
    let name: String
    let city: String
    let region: String
    let image: String
    let url: String
    let source: String
    let lat: Double
    let lon: Double
}

struct GoodMapHazard: Identifiable, Equatable {
    let id: String
    let title: String
    let magnitude: Double
    let timeMs: Double
    let lat: Double
    let lon: Double
}

struct GoodMapPlace: Identifiable, Equatable {
    let id: String
    let name: String
    let lat: Double
    let lon: Double
}

struct GoodMapFeature: Identifiable, Equatable {
    let id: String
    let layer: String
    let title: String
    let url: String
    let kind: String
    let lat: Double
    let lon: Double
    let rings: [[[Double]]]
}

struct GoodMapAircraftField: Identifiable, Equatable {
    let id: Int
    let label: String
    let value: String
}

struct GoodMapAircraft: Identifiable, Equatable {
    let id: String
    let hex: String
    let flight: String
    let title: String
    let family: String
    let emergency: Bool
    let heading: Double?
    let lat: Double
    let lon: Double
    let fields: [GoodMapAircraftField]
    let link: String
}

struct GoodMapAircraftPhoto: Equatable {
    let src: String
    let link: String
    let credit: String
}

struct GoodMapAircraftLine: Identifiable, Equatable {
    let id: String
    let kind: String
    let points: [[Double]]
}

struct GoodMapsData: Equatable {
    var pins: [GoodMapPin] = []
    var cameras: [GoodMapCamera] = []
    var clusters: [GoodMapCluster] = []
    var clustered = false
    var cameraTotal = 0
    var attribution = ""
    var printRequest = 0.0
    var webcams: [GoodMapWebcam] = []
    var hazards: [GoodMapHazard] = []
    var places: [GoodMapPlace] = []
    var features: [GoodMapFeature] = []
    var aircraft: [GoodMapAircraft] = []
    var aircraftPhoto: GoodMapAircraftPhoto?
    var aircraftLines: [GoodMapAircraftLine] = []
    var aircraftBusy = false
    var layersOn: [String] = ["aoi"]
    var mode = "community"
    var hazardsOn = false
    var signedIn = false
    var message = ""
    var focusLat: Double?
    var focusLon: Double?
    var focusTitle = ""

    static let empty = GoodMapsData()

    static func parse(_ raw: [String: Any]?) -> GoodMapsData {
        guard let raw else { return .empty }
        var data = GoodMapsData()
        data.mode = gpString(raw["mode"]).isEmpty ? "community" : gpString(raw["mode"])
        let layers = (raw["layersOn"] as? [Any] ?? []).map { gpString($0) }.filter { !$0.isEmpty }
        data.layersOn = layers.isEmpty ? ["aoi"] : layers
        data.features = (raw["features"] as? [[String: Any]] ?? []).compactMap { row in
            let id = gpString(row["id"])
            let kind = gpString(row["kind"])
            guard !id.isEmpty, ["point", "line", "area"].contains(kind) else { return nil }
            let rings: [[[Double]]] = (row["rings"] as? [[Any]] ?? []).compactMap { ring in
                let points: [[Double]] = ring.compactMap { pair in
                    guard let pair = pair as? [Any], pair.count >= 2,
                          let lon = gpDouble(pair[0]), let lat = gpDouble(pair[1]) else { return nil }
                    return [lon, lat]
                }
                return points.count >= 2 ? points : nil
            }
            return GoodMapFeature(
                id: id,
                layer: gpString(row["layer"]),
                title: gpString(row["title"]).isEmpty ? "Record" : gpString(row["title"]),
                url: gpString(row["url"]),
                kind: kind,
                lat: gpDouble(row["lat"]) ?? 0,
                lon: gpDouble(row["lon"]) ?? 0,
                rings: rings
            )
        }
        data.hazardsOn = gpBool(raw["hazardsOn"])
        data.signedIn = gpBool(raw["signedIn"])
        data.message = gpString(raw["message"])
        if let focus = raw["focus"] as? [String: Any] {
            data.focusLat = gpDouble(focus["lat"])
            data.focusLon = gpDouble(focus["lon"])
            data.focusTitle = gpString(focus["title"])
        }
        data.pins = (raw["pins"] as? [[String: Any]] ?? []).compactMap { row in
            let lat = gpDouble(row["lat"]) ?? .nan
            let lon = gpDouble(row["lon"]) ?? .nan
            guard lat.isFinite, lon.isFinite else { return nil }
            return GoodMapPin(
                id: gpString(row["id"]),
                title: gpString(row["title"]).isEmpty ? "Community pin" : gpString(row["title"]),
                summary: gpString(row["summary"]),
                category: gpString(row["category"]),
                icon: gpString(row["icon"]).isEmpty ? "📍" : gpString(row["icon"]),
                ownerName: gpString(row["ownerName"]),
                url: gpString(row["url"]),
                lat: lat,
                lon: lon,
                mine: gpBool(row["mine"])
            )
        }
        data.clustered = gpBool(raw["clustered"])
        data.cameraTotal = Int(gpDouble(raw["cameraTotal"]) ?? 0)
        data.attribution = gpString(raw["attribution"])
        data.printRequest = gpDouble(raw["printRequest"]) ?? 0
        data.clusters = (raw["clusters"] as? [[String: Any]] ?? []).compactMap { row in
            let lat = gpDouble(row["lat"]) ?? .nan
            let lon = gpDouble(row["lon"]) ?? .nan
            guard lat.isFinite, lon.isFinite else { return nil }
            let brands = (row["brands"] as? [Any] ?? []).map { gpString($0) }.filter { !$0.isEmpty }
            let operators = (row["operators"] as? [Any] ?? []).map { gpString($0) }.filter { !$0.isEmpty }
            return GoodMapCluster(
                id: gpString(row["id"]).isEmpty ? "cluster-\(lat)-\(lon)" : gpString(row["id"]),
                lat: lat,
                lon: lon,
                count: Int(gpDouble(row["count"]) ?? 0),
                brands: brands,
                operators: operators
            )
        }
        data.cameras = (raw["cameras"] as? [[String: Any]] ?? []).compactMap { row in
            let lat = gpDouble(row["lat"]) ?? .nan
            let lon = gpDouble(row["lon"]) ?? .nan
            guard lat.isFinite, lon.isFinite else { return nil }
            let brand = gpString(row["brand"])
            let operatorName = gpString(row["operator"])
            let name = gpString(row["name"])
            return GoodMapCamera(
                id: gpString(row["id"]),
                name: name.isEmpty ? (brand.isEmpty ? (operatorName.isEmpty ? "ALPR camera" : operatorName) : brand) : name,
                lat: lat,
                lon: lon,
                direction: gpDouble(row["direction"]) ?? .nan,
                image: gpString(row["image"]),
                stream: gpString(row["stream"]),
                url: gpString(row["url"]),
                source: gpString(row["source"]),
                brand: brand,
                operatorName: operatorName,
                directionCardinal: gpString(row["directionCardinal"]),
                mountType: gpString(row["mountType"]),
                surveillanceZone: gpString(row["surveillanceZone"]),
                osmId: gpString(row["osmId"]),
                osmType: gpString(row["osmType"])
            )
        }
        data.webcams = (raw["webcams"] as? [[String: Any]] ?? []).compactMap { row in
            let lat = gpDouble(row["lat"]) ?? .nan
            let lon = gpDouble(row["lon"]) ?? .nan
            guard lat.isFinite, lon.isFinite else { return nil }
            return GoodMapWebcam(
                id: gpString(row["id"]),
                name: gpString(row["name"]).isEmpty ? "Webcam" : gpString(row["name"]),
                city: gpString(row["city"]),
                region: gpString(row["region"]),
                image: gpString(row["image"]),
                url: gpString(row["url"]),
                source: gpString(row["source"]),
                lat: lat,
                lon: lon
            )
        }
        data.hazards = (raw["hazards"] as? [[String: Any]] ?? []).compactMap { row in
            let lat = gpDouble(row["lat"]) ?? .nan
            let lon = gpDouble(row["lon"]) ?? .nan
            guard lat.isFinite, lon.isFinite else { return nil }
            return GoodMapHazard(
                id: gpString(row["id"]),
                title: gpString(row["title"]).isEmpty ? "Earthquake" : gpString(row["title"]),
                magnitude: gpDouble(row["magnitude"]) ?? 0,
                timeMs: gpDouble(row["timeMs"]) ?? 0,
                lat: lat,
                lon: lon
            )
        }
        data.places = (raw["places"] as? [[String: Any]] ?? []).compactMap { row in
            let lat = gpDouble(row["lat"]) ?? .nan
            let lon = gpDouble(row["lon"]) ?? .nan
            guard lat.isFinite, lon.isFinite else { return nil }
            return GoodMapPlace(id: gpString(row["id"]).isEmpty ? gpString(row["name"]) : gpString(row["id"]), name: gpString(row["name"]), lat: lat, lon: lon)
        }
        data.aircraft = (raw["aircraft"] as? [[String: Any]] ?? []).compactMap { row in
            let lat = gpDouble(row["lat"]) ?? .nan
            let lon = gpDouble(row["lon"]) ?? .nan
            guard lat.isFinite, lon.isFinite else { return nil }
            let hex = gpString(row["hex"])
            let fields = (row["fields"] as? [[Any]] ?? []).enumerated().compactMap { index, pair -> GoodMapAircraftField? in
                guard pair.count >= 2 else { return nil }
                let label = gpString(pair[0])
                let value = gpString(pair[1])
                guard !label.isEmpty, !value.isEmpty else { return nil }
                return GoodMapAircraftField(id: index, label: label, value: value)
            }
            let heading = gpDouble(row["heading"])
            let title = gpString(row["title"])
            return GoodMapAircraft(
                id: gpString(row["id"]).isEmpty ? (hex.isEmpty ? "mil-\(index)" : hex) : gpString(row["id"]),
                hex: hex,
                flight: gpString(row["flight"]),
                title: title.isEmpty ? (hex.isEmpty ? "Military aircraft" : hex) : title,
                family: gpString(row["family"]),
                emergency: gpBool(row["emergency"]),
                heading: heading?.isFinite == true ? heading : nil,
                lat: lat,
                lon: lon,
                fields: fields,
                link: gpString(row["link"])
            )
        }
        if let photo = raw["aircraftPhoto"] as? [String: Any], !gpString(photo["src"]).isEmpty {
            data.aircraftPhoto = GoodMapAircraftPhoto(
                src: gpString(photo["src"]),
                link: gpString(photo["link"]),
                credit: gpString(photo["credit"])
            )
        }
        data.aircraftLines = (raw["aircraftLines"] as? [[String: Any]] ?? []).compactMap { row in
            let points: [[Double]] = (row["points"] as? [[Any]] ?? []).compactMap { pair in
                guard pair.count >= 2, let lat = gpDouble(pair[0]), let lon = gpDouble(pair[1]), lat.isFinite, lon.isFinite else { return nil }
                return [lat, lon]
            }
            guard points.count >= 2 else { return nil }
            return GoodMapAircraftLine(id: gpString(row["id"]), kind: gpString(row["kind"]), points: points)
        }
        data.aircraftBusy = gpBool(raw["aircraftBusy"])
        return data
    }
}

final class GoodMapsStore: ObservableObject {
    static let shared = GoodMapsStore()
    @Published var data: GoodMapsData = .empty
    var onAction: (([String: Any]) -> Void)?

    func send(_ action: [String: Any]) { onAction?(action) }
}

// MARK: - Maps page

private enum GoodMapMode: Int {
    case community = 0
    case flock = 1
    case webcams = 2
}

struct GoodMapsRoot: View {
    @ObservedObject var store: GoodMapsStore
    @AppStorage("goodpalantir.maps.type.v1") private var savedType = 0
    @AppStorage("goodpalantir.maps.layers.v1") private var savedLayers = "aoi,aircraft"
    @State private var mode: GoodMapMode = .community
    @State private var flockRecenter = 0
    @State private var mapType = 0
    @State private var position: MapCameraPosition = .region(
        MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: 39.5, longitude: -98.35), span: MKCoordinateSpan(latitudeDelta: 30, longitudeDelta: 56))
    )
    @State private var region = MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: 39.5, longitude: -98.35),
        span: MKCoordinateSpan(latitudeDelta: 30, longitudeDelta: 56)
    )
    @State private var showSwitcher = false
    @State private var showLayers = false
    @State private var showSearch = false
    @State private var showPrint = false
    @State private var addPin = false
    @State private var editPin: GoodMapPin?
    @State private var selectedPin: GoodMapPin?
    @State private var selectedCamera: GoodMapCamera?
    @State private var selectedWebcam: GoodMapWebcam?
    @State private var fullWebcam: GoodMapWebcam?
    @State private var searchQuery = ""
    @State private var requester = GoodLocationRequester()
    @State private var appliedFocus = false
    @State private var pinDraftTitle = ""
    @State private var pinDraftSummary = ""
    @State private var pinDraftCategory = ""
    @State private var layersOn: Set<String> = ["aoi", "aircraft"]
    @State private var selectedFeature: GoodMapFeature?
    @State private var selectedAircraft: GoodMapAircraft?
    @State private var testAircraftDone = false
    @State private var drawing = false
    @State private var drawPoints: [CLLocationCoordinate2D] = []

    private let allLayers: [(key: String, title: String, detail: String)] = [
        ("aoi", "Saved areas", "Areas you drew on this phone"),
        ("hazards", "Earthquakes", "Recent earthquakes on the live feeds"),
        ("conflicts", "Conflicts", "ACLED events and GDELT reports"),
        ("frontline", "Frontline", "The Ukraine frontline"),
        ("aircraft", "Military aircraft", "Live military aircraft"),
        ("x", "X posts", "Posts that carry a place"),
        ("news", "News", "News and reports that carry a place"),
    ]

    private var data: GoodMapsData { store.data }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodTopBar(title: "Maps", subtitle: modeTitle) {
                    HStack(spacing: 4) {
                        GoodBarButton(symbol: "square.stack.3d.up.fill", label: "Switch map") { showSwitcher = true }
                        GoodBarButton(symbol: "square.3.layers.3d", label: "Layers and map type") { showLayers = true }
                        GoodBarButton(symbol: "location.fill", label: "Center on me") { locate() }
                    }
                }
                ZStack(alignment: .topLeading) {
                    mapCanvas
                    if drawing {
                        drawBar
                    } else {
                    Button {
                        showSearch = true
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "magnifyingglass")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(GoodStyle.dim)
                            Text("Search places")
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(GoodStyle.dim)
                        }
                        .padding(.horizontal, 12)
                        .frame(minHeight: 38)
                        .background(GoodStyle.panel.opacity(0.94))
                        .clipShape(Capsule())
                        .overlay(Capsule().strokeBorder(GoodStyle.line, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .padding(12)
                    }
                    if !data.message.isEmpty {
                        Text(data.message)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(GoodStyle.ink)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(GoodStyle.amber.opacity(0.9))
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .padding(.horizontal, 12)
                            .padding(.top, 58)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .overlay(alignment: .bottomTrailing) {
                    if mode == .community {
                        Button {
                            startAddPin()
                        } label: {
                            Image(systemName: "plus")
                                .font(.system(size: 18, weight: .bold))
                                .foregroundStyle(.white)
                                .frame(width: 48, height: 48)
                                .background(GoodStyle.blue)
                                .clipShape(Circle())
                                .shadow(color: .black.opacity(0.3), radius: 6, y: 2)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Add a community pin")
                        .padding(16)
                    }
                }
                .overlay(alignment: .bottomLeading) {
                    if mode == .community && !data.aircraft.isEmpty {
                        HStack(spacing: 6) {
                            Image(systemName: "airplane")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(GoodStyle.green)
                            Text("\(data.aircraft.count) military aircraft")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(GoodStyle.ink)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(GoodStyle.panel.opacity(0.92))
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                        .padding(.leading, 12)
                        .padding(.bottom, 18)
                        .accessibilityElement(children: .combine)
                    }
                }
                GoodAppTabBar(selectedId: "maps") { tab in
                    store.send(["type": "go", "path": tab.path])
                }
            }
        }
        .onAppear {
            mapType = savedType
            if data.mode == "flock" { mode = .flock }
            if data.mode == "webcams" { mode = .webcams }
            // The phone remembers which layers were on, so an aircraft layer
            // does not have to be turned on again at every launch.
            let saved = Set(savedLayers.split(separator: ",").map(String.init))
            layersOn = saved.isEmpty ? ["aoi"] : saved
            store.send(["type": "layers", "on": Array(layersOn)])
            // A print request can arrive before this page's first render, when
            // onChange has nothing to compare it with yet.
            if data.printRequest > 0 { showPrint = true }
        }
        .onAppear { applyFocus() }
        .onChange(of: store.data.focusLat) { _ in applyFocus() }
        .onChange(of: mode) { _, next in
            if next != .flock { position = .region(region) }
        }
        .onChange(of: store.data.mode) { _, next in
            if next == "flock" { mode = .flock }
            else if next == "webcams" { mode = .webcams }
            else if next == "community" { mode = .community }
        }
        .onChange(of: store.data.printRequest) { _, next in
            if next > 0 { showPrint = true }
        }
        .onChange(of: store.data.layersOn) { next in
            let wanted = Set(next.isEmpty ? ["aoi"] : next)
            if wanted != layersOn { layersOn = wanted }
        }
        .onChange(of: store.data.aircraft) { _, rows in
            // Test hook: `-aircraftSelect` opens the first aircraft that has a
            // callsign, as a tap on its plane does.
            guard !testAircraftDone, ProcessInfo.processInfo.arguments.contains("-aircraftSelect") else { return }
            guard let first = rows.first(where: { !$0.hex.isEmpty && !$0.flight.isEmpty }) ?? rows.first else { return }
            testAircraftDone = true
            selectedAircraft = first
            store.send([
                "type": "aircraftSelect",
                "hex": first.hex,
                "flight": first.flight,
                "lat": first.lat,
                "lon": first.lon,
            ])
        }
        .onChange(of: store.data.aircraftLines) { _, lines in
            let points = lines.flatMap(\.points)
            guard points.count >= 2 else { return }
            let lats = points.map { $0[0] }
            let lons = points.map { $0[1] }
            guard let minLat = lats.min(), let maxLat = lats.max(), let minLon = lons.min(), let maxLon = lons.max() else { return }
            let target = MKCoordinateRegion(
                center: CLLocationCoordinate2D(latitude: (minLat + maxLat) / 2, longitude: (minLon + maxLon) / 2),
                span: MKCoordinateSpan(latitudeDelta: max((maxLat - minLat) * 1.4, 0.8), longitudeDelta: max((maxLon - minLon) * 1.4, 0.8))
            )
            position = .region(target)
            region = target
        }
        .sheet(isPresented: $showSwitcher) { switcherSheet }
        .sheet(isPresented: $showLayers) { layersSheet }
        .sheet(isPresented: $showSearch) { searchSheet }
        .sheet(isPresented: $showPrint) {
            GoodPrintSheet(region: region, title: "Good Palantir Map")
                .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
        }
        .sheet(isPresented: $addPin) { pinForm(existing: nil) }
        .sheet(item: $editPin) { pin in pinForm(existing: pin) }
        .sheet(item: $selectedPin) { pin in pinSheet(pin) }
        .sheet(item: $selectedCamera) { camera in cameraSheet(camera) }
        .sheet(item: $selectedWebcam) { webcam in webcamSheet(webcam) }
        .sheet(item: $fullWebcam) { webcam in webcamViewer(webcam) }
        .sheet(item: $selectedFeature) { feature in featureSheet(feature) }
        .sheet(item: $selectedAircraft, onDismiss: { store.send(["type": "aircraftClear"]) }) { aircraft in
            GoodAircraftSheet(store: store, aircraft: aircraft)
        }
    }

    private var modeTitle: String {
        switch mode {
        case .community: return "Community pins"
        case .flock: return "Flock cameras"
        case .webcams: return "Live webcams"
        }
    }

    private var mapStyle: MapStyle {
        switch mapType {
        case 1: return .imagery(elevation: .flat)
        case 2: return .hybrid(elevation: .flat)
        default: return .standard(elevation: data.hazardsOn ? .realistic : .flat)
        }
    }

    @ViewBuilder
    private var mapCanvas: some View {
        if mode == .flock {
            flockMap
        } else {
        MapReader { proxy in
            Map(position: $position) {
                if mode == .community {
                    ForEach(data.pins) { pin in
                        Annotation(pin.title, coordinate: CLLocationCoordinate2D(latitude: pin.lat, longitude: pin.lon)) {
                            Button {
                                selectedPin = pin
                            } label: {
                                Text(pin.icon)
                                    .font(.system(size: 16))
                                    .frame(width: 32, height: 32)
                                    .background(GoodStyle.panel.opacity(0.92))
                                    .clipShape(Circle())
                                    .overlay(Circle().strokeBorder(pin.mine ? GoodStyle.blue : GoodStyle.line, lineWidth: 2))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                if mode == .webcams {
                    ForEach(data.webcams) { webcam in
                        Annotation(webcam.name, coordinate: CLLocationCoordinate2D(latitude: webcam.lat, longitude: webcam.lon)) {
                            Button {
                                selectedWebcam = webcam
                            } label: {
                                Image(systemName: "video.fill")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(.white)
                                    .frame(width: 28, height: 28)
                                    .background(GoodStyle.blue)
                                    .clipShape(Circle())
                                    .overlay(Circle().strokeBorder(.white.opacity(0.7), lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                if data.hazardsOn {
                    ForEach(data.hazards) { hazard in
                        Annotation(hazard.title, coordinate: CLLocationCoordinate2D(latitude: hazard.lat, longitude: hazard.lon)) {
                            Text(String(format: "M%.1f", hazard.magnitude))
                                .font(.system(size: 9, weight: .bold))
                                .foregroundStyle(.white)
                                .padding(.horizontal, 5)
                                .frame(minHeight: 22)
                                .background(GoodStyle.amber)
                                .clipShape(Capsule())
                        }
                    }
                }
                // Military aircraft: a plane points along its track; a tap opens
                // every field, the track and the filed route.
                if mode == .community {
                    ForEach(data.aircraft) { aircraft in
                        Annotation(aircraft.title, coordinate: CLLocationCoordinate2D(latitude: aircraft.lat, longitude: aircraft.lon)) {
                            Button {
                                selectedAircraft = aircraft
                                store.send([
                                    "type": "aircraftSelect",
                                    "hex": aircraft.hex,
                                    "flight": aircraft.flight,
                                    "lat": aircraft.lat,
                                    "lon": aircraft.lon,
                                ])
                            } label: {
                                AircraftMark(aircraft: aircraft)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Military aircraft \(aircraft.title)")
                            .accessibilityHint("Shows its details, track and route")
                        }
                    }
                    ForEach(data.aircraftLines) { line in
                        MapPolyline(coordinates: line.points.map { CLLocationCoordinate2D(latitude: $0[0], longitude: $0[1]) })
                            .stroke(
                                line.kind == "traveled" ? GoodStyle.blue : GoodStyle.amber,
                                style: StrokeStyle(
                                    lineWidth: line.kind == "traveled" ? 3 : 2.5,
                                    lineCap: .round,
                                    lineJoin: .round,
                                    dash: line.kind == "current" ? [7, 5] : []
                                )
                            )
                    }
                }
                // The OSINT layers: points, lines and areas from the services.
                ForEach(data.features) { feature in
                    if feature.kind == "point" {
                        Annotation(feature.title, coordinate: CLLocationCoordinate2D(latitude: feature.lat, longitude: feature.lon)) {
                            Button {
                                selectedFeature = feature
                            } label: {
                                Circle()
                                    .fill(layerColor(feature.layer))
                                    .frame(width: 15, height: 15)
                                    .overlay(Circle().strokeBorder(.white.opacity(0.75), lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                ForEach(data.features.filter { $0.kind != "point" }) { feature in
                    ForEach(Array(feature.rings.enumerated()), id: \.offset) { _, ring in
                        if feature.kind == "line" {
                            MapPolyline(coordinates: ring.map { CLLocationCoordinate2D(latitude: $0[1], longitude: $0[0]) })
                                .stroke(layerColor(feature.layer), lineWidth: 2.5)
                        } else {
                            MapPolygon(coordinates: ring.map { CLLocationCoordinate2D(latitude: $0[1], longitude: $0[0]) })
                                .foregroundStyle(layerColor(feature.layer).opacity(0.22))
                                .stroke(layerColor(feature.layer), lineWidth: 1.5)
                        }
                    }
                }
                if drawing {
                    ForEach(Array(drawPoints.enumerated()), id: \.offset) { index, point in
                        Annotation("Point \(index + 1)", coordinate: point) {
                            Circle()
                                .fill(GoodStyle.blue)
                                .frame(width: 10, height: 10)
                                .overlay(Circle().strokeBorder(.white, lineWidth: 1))
                        }
                    }
                    if drawPoints.count >= 2 {
                        MapPolyline(coordinates: drawPoints)
                            .stroke(GoodStyle.blue, lineWidth: 2.5)
                    }
                    if drawPoints.count >= 3 {
                        MapPolygon(coordinates: drawPoints)
                            .foregroundStyle(GoodStyle.blue.opacity(0.18))
                            .stroke(GoodStyle.blue, lineWidth: 1.5)
                    }
                }
            }
            .mapStyle(mapStyle)
            .mapControls {
                MapCompass()
                MapScaleView()
            }
            .onMapCameraChange(frequency: .onEnd) { context in
                region = context.region
                let lonDelta = max(context.region.span.longitudeDelta, 0.0001)
                let zoom = min(20, max(0, log2(360 * 390 / (256 * lonDelta))))
                store.send([
                    "type": "viewport",
                    "minLat": context.region.center.latitude - context.region.span.latitudeDelta / 2,
                    "maxLat": context.region.center.latitude + context.region.span.latitudeDelta / 2,
                    "minLon": context.region.center.longitude - context.region.span.longitudeDelta / 2,
                    "maxLon": context.region.center.longitude + context.region.span.longitudeDelta / 2,
                    "zoom": zoom,
                ])
            }
            .onTapGesture { point in
                guard drawing, let coordinate = proxy.convert(point, from: .local) else { return }
                drawPoints.append(coordinate)
            }
        }
        }
    }

    private var flockMap: some View {
        ZStack(alignment: .bottomLeading) {
            GoodFlockMap(
                cameras: data.cameras,
                clusters: data.clusters,
                selectedCamera: $selectedCamera,
                initialRegion: region,
                recenterToken: flockRecenter,
                onRegionChange: { next, zoom in
                    region = next
                    store.send(["type": "flockViewport", "box": regionBox(next), "zoom": zoom])
                }
            )
            flockSummary
                .padding(.horizontal, 12)
                .padding(.bottom, 26)
        }
    }

    private var flockSummary: some View {
        VStack(alignment: .leading, spacing: 2) {
            if data.clustered {
                Text("\(data.clusters.count) cluster\(data.clusters.count == 1 ? "" : "s") · \(flockCount) camera\(flockCount == 1 ? "" : "s") in view")
            } else {
                Text("\(flockCount) camera\(flockCount == 1 ? "" : "s") in view")
            }
            Text(data.attribution.isEmpty ? "DeFlock / FlockHopper, OpenStreetMap contributors" : data.attribution)
        }
        .font(.system(size: 11, weight: .semibold))
        .foregroundStyle(GoodStyle.ink)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(GoodStyle.panel.opacity(0.92))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }

    private var flockCount: Int {
        if data.cameraTotal > 0 { return data.cameraTotal }
        return data.clustered ? data.clusters.reduce(0) { $0 + $1.count } : data.cameras.count
    }

    private func regionBox(_ region: MKCoordinateRegion) -> [String: Double] {
        [
            "minLat": min(90, max(-90, region.center.latitude - region.span.latitudeDelta / 2)),
            "maxLat": min(90, max(-90, region.center.latitude + region.span.latitudeDelta / 2)),
            "minLon": min(180, max(-180, region.center.longitude - region.span.longitudeDelta / 2)),
            "maxLon": min(180, max(-180, region.center.longitude + region.span.longitudeDelta / 2)),
        ]
    }

    private func layerColor(_ layer: String) -> Color {
        switch layer {
        case "hazards": return GoodStyle.amber
        case "conflicts": return GoodStyle.red
        case "frontline": return GoodStyle.violet
        case "aircraft": return GoodStyle.green
        case "news": return GoodStyle.blueDeep
        case "x": return GoodStyle.blue
        default: return GoodStyle.blue
        }
    }

    private func layerTitle(_ layer: String) -> String {
        allLayers.first(where: { $0.key == layer })?.title ?? "Layer"
    }

    // MARK: Drawing

    private var drawBar: some View {
        HStack(spacing: 8) {
            Text(drawPoints.isEmpty ? "Tap the map to draw an area" : "\(drawPoints.count) point\(drawPoints.count == 1 ? "" : "s")")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(GoodStyle.ink)
                .lineLimit(2)
            Spacer(minLength: 4)
            Button("Undo") {
                if !drawPoints.isEmpty { drawPoints.removeLast() }
            }
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(drawPoints.isEmpty ? GoodStyle.dim : GoodStyle.blue)
            .buttonStyle(.plain)
            .disabled(drawPoints.isEmpty)
            Button("Clear") {
                drawPoints = []
            }
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(drawPoints.isEmpty ? GoodStyle.dim : GoodStyle.red)
            .buttonStyle(.plain)
            .disabled(drawPoints.isEmpty)
            Button("Cancel") {
                drawing = false
                drawPoints = []
            }
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(GoodStyle.dim)
            .buttonStyle(.plain)
            Button("Save") {
                let ring = drawPoints.map { [$0.longitude, $0.latitude] }
                store.send(["type": "saveAoi", "ring": ring])
                drawing = false
                drawPoints = []
            }
            .font(.system(size: 12, weight: .bold))
            .foregroundStyle(drawPoints.count >= 3 ? GoodStyle.blue : GoodStyle.dim)
            .buttonStyle(.plain)
            .disabled(drawPoints.count < 3)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(GoodStyle.panel.opacity(0.96))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
        .padding(12)
    }

    private func featureSheet(_ feature: GoodMapFeature) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(layerTitle(feature.layer))
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(GoodStyle.dim)
            Text(feature.title)
                .font(.system(size: 21, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
            if !feature.url.isEmpty {
                GoodSecondaryButton(title: "Open link", symbol: "safari.fill") { GoodLinks.open(feature.url) }
            }
            GoodSecondaryButton(title: "Close", symbol: "xmark") { selectedFeature = nil }
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.medium])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    private func applyFocus() {
        guard !appliedFocus, let lat = data.focusLat, let lon = data.focusLon, lat.isFinite, lon.isFinite else { return }
        appliedFocus = true
        let target = MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: lat, longitude: lon), span: MKCoordinateSpan(latitudeDelta: 2.5, longitudeDelta: 2.5))
        position = .region(target)
        region = target
        if mode == .flock { flockRecenter += 1 }
    }

    private func selectMode(_ next: GoodMapMode) {
        mode = next
        let name: String
        switch next {
        case .community: name = "community"
        case .flock: name = "flock"
        case .webcams: name = "webcams"
        }
        store.send(["type": "segment", "mode": name])
        showSwitcher = false
    }

    private func locate() {
        requester.request { location in
            guard let location else { return }
            let target = MKCoordinateRegion(center: location.coordinate, span: MKCoordinateSpan(latitudeDelta: 0.25, longitudeDelta: 0.25))
            position = .region(target)
            region = target
            if mode == .flock { flockRecenter += 1 }
        }
    }

    // MARK: Sheets

    private var switcherSheet: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                GoodSectionTitle(title: "Maps")
                mapChoice(title: "Community", subtitle: "Community pins, hazards and OSINT layers", symbol: "mappin.and.ellipse", active: mode == .community) { selectMode(.community) }
                mapChoice(title: "Flock cameras", subtitle: "Camera locations with direction", symbol: "camera.fill", active: mode == .flock) { selectMode(.flock) }
                mapChoice(title: "Live Webcams", subtitle: "Traffic and city cameras with previews", symbol: "video.fill", active: mode == .webcams) { selectMode(.webcams) }
                mapChoice(title: "Print", subtitle: "Sheet sizes, grid, labels and PDF", symbol: "printer.fill", active: false) {
                    showSwitcher = false
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { showPrint = true }
                }
                GoodSecondaryButton(title: "Close", symbol: "xmark") { showSwitcher = false }
            }
            .padding(18)
        }
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    private func mapChoice(title: String, subtitle: String, symbol: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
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
                    Text(subtitle)
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                }
                Spacer(minLength: 4)
                if active { GoodPill(text: "On", tint: GoodStyle.blue) }
            }
            .padding(12)
            .background(GoodStyle.card)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(active ? GoodStyle.blue : GoodStyle.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private var layersSheet: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                GoodSectionTitle(title: "Map type")
                GoodSegmentedBar(items: ["Standard", "Satellite", "Hybrid"], selection: $mapType)
                    .onChange(of: mapType) { value in savedType = value }
                GoodGroupCard {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(allLayers.enumerated()), id: \.offset) { index, row in
                            Toggle(isOn: Binding(
                                get: { layersOn.contains(row.key) },
                                set: { on in
                                    var next = layersOn
                                    if on { next.insert(row.key) } else { next.remove(row.key) }
                                    layersOn = next
                                    let keys = allLayers.map(\.key).filter { next.contains($0) }
                                    savedLayers = keys.joined(separator: ",")
                                    store.send(["type": "layers", "on": keys])
                                }
                            )) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(row.title)
                                        .font(.system(size: 15, weight: .semibold))
                                        .foregroundStyle(GoodStyle.ink)
                                    Text(row.detail)
                                        .font(.system(size: 12))
                                        .foregroundStyle(GoodStyle.dim)
                                }
                            }
                            .tint(GoodStyle.blue)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            if index < allLayers.count - 1 { GoodSettingsDivider() }
                        }
                    }
                    .padding(.vertical, 4)
                }
                GoodSecondaryButton(title: "Draw an area", symbol: "pencil.tip.crop.circle") {
                    showLayers = false
                    drawPoints = []
                    drawing = true
                }
                GoodSecondaryButton(title: "Military ships (web map)", symbol: "ferry.fill") {
                    GoodLinks.open("https://good-palantir.vercel.app/maps/conflict")
                }
                if layersOn.contains("aoi") {
                    GoodSecondaryButton(title: "Clear saved areas", symbol: "trash") {
                        store.send(["type": "clearAoi"])
                    }
                }
                Text("Flock cameras and Live Webcams are chosen in the map switcher. The ship layer draws from vector tiles on the web map.")
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
                GoodSecondaryButton(title: "Close", symbol: "xmark") { showLayers = false }
            }
            .padding(18)
        }
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    private var searchSheet: some View {
        VStack(spacing: 0) {
            GoodTopBar(title: "Search places", onDone: { showSearch = false })
            TextField("Town, city, or country", text: $searchQuery)
                .autocorrectionDisabled()
                .goodFieldChrome()
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .onChange(of: searchQuery) { value in
                    store.send(["type": "search", "q": value])
                }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    ForEach(data.places) { place in
                        Button {
                            let target = MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: place.lat, longitude: place.lon), span: MKCoordinateSpan(latitudeDelta: 0.6, longitudeDelta: 0.6))
                            position = .region(target)
                            region = target
                            showSearch = false
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "mappin.and.ellipse")
                                    .foregroundStyle(GoodStyle.green)
                                Text(place.name)
                                    .font(.system(size: 14, weight: .medium))
                                    .foregroundStyle(GoodStyle.ink)
                                    .multilineTextAlignment(.leading)
                                Spacer(minLength: 4)
                            }
                            .padding(12)
                            .background(GoodStyle.card)
                            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                    if searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).count >= 2 && data.places.isEmpty {
                        GoodEmptyLine(text: "No places matched that search.")
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 24)
            }
        }
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.large])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    private func pinForm(existing: GoodMapPin?) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                GoodTopBar(title: existing == nil ? "Add a pin" : "Edit pin", onDone: {
                    addPin = false
                    editPin = nil
                })
                TextField("Title", text: $pinDraftTitle)
                    .goodFieldChrome()
                TextField("What is here", text: $pinDraftSummary, axis: .vertical)
                    .lineLimit(2...4)
                    .goodFieldChrome()
                TextField("Category", text: $pinDraftCategory)
                    .goodFieldChrome()
                if !data.signedIn {
                    Text("Sign in from Settings to pin to the community map.")
                        .font(.system(size: 13))
                        .foregroundStyle(GoodStyle.amber)
                }
                Text(existing == nil ? String(format: "Placed at %.4f, %.4f", region.center.latitude, region.center.longitude) : "The pin keeps its place on the map.")
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                GoodPrimaryButton(title: existing == nil ? "Add pin" : "Save pin", symbol: "mappin.and.ellipse") {
                    let title = pinDraftTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !title.isEmpty else { return }
                    if let existing {
                        store.send([
                            "type": "updatePin", "id": existing.id, "title": title,
                            "summary": pinDraftSummary, "category": pinDraftCategory,
                            "lat": existing.lat, "lon": existing.lon,
                        ])
                        editPin = nil
                    } else {
                        store.send([
                            "type": "addPin", "title": title,
                            "summary": pinDraftSummary, "category": pinDraftCategory,
                            "lat": region.center.latitude, "lon": region.center.longitude,
                        ])
                        addPin = false
                    }
                }
                .disabled(pinDraftTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .opacity(pinDraftTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.55 : 1)
            }
            .padding(18)
        }
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.large])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    private func startAddPin() {
        pinDraftTitle = ""
        pinDraftSummary = ""
        pinDraftCategory = ""
        addPin = true
    }

    private func pinSheet(_ pin: GoodMapPin) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(pin.icon) \(pin.title)")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
            if !pin.summary.isEmpty {
                Text(pin.summary)
                    .font(.system(size: 15))
                    .foregroundStyle(GoodStyle.ink)
            }
            Text([pin.category.isEmpty ? "" : pin.category, pin.ownerName.isEmpty ? "" : "by \(pin.ownerName)"].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.system(size: 12))
                .foregroundStyle(GoodStyle.dim)
            if !pin.url.isEmpty {
                GoodSecondaryButton(title: "Open link", symbol: "safari.fill") { GoodLinks.open(pin.url) }
            }
            if pin.mine {
                HStack(spacing: 8) {
                    GoodPrimaryButton(title: "Edit", symbol: "pencil") {
                        pinDraftTitle = pin.title
                        pinDraftSummary = pin.summary
                        pinDraftCategory = pin.category
                        selectedPin = nil
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { editPin = pin }
                    }
                    GoodSecondaryButton(title: "Delete", symbol: "trash") {
                        store.send(["type": "deletePin", "id": pin.id])
                        selectedPin = nil
                    }
                }
            }
            GoodSecondaryButton(title: "Close", symbol: "xmark") { selectedPin = nil }
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    private func cameraSheet(_ camera: GoodMapCamera) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("Flock / ALPR camera")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(GoodStyle.dim)
                Text(camera.name)
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                VStack(alignment: .leading, spacing: 8) {
                    if !camera.brand.isEmpty { cameraRow("Brand", camera.brand) }
                    if !camera.operatorName.isEmpty { cameraRow("Operator", camera.operatorName) }
                    if camera.direction.isFinite {
                        cameraRow("Facing", "\(Int(camera.direction.rounded()))°")
                    }
                    if !camera.mountType.isEmpty { cameraRow("Mounted on", camera.mountType.capitalized) }
                    if !camera.surveillanceZone.isEmpty { cameraRow("Zone", camera.surveillanceZone.capitalized) }
                }
                if !camera.source.isEmpty || !camera.url.isEmpty {
                    Text([camera.source, camera.url].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                        .lineLimit(2)
                }
                if !camera.image.isEmpty, let url = URL(string: camera.image) {
                    AsyncImage(url: url) { image in
                        image.resizable().scaledToFit()
                    } placeholder: {
                        ProgressView().tint(GoodStyle.blue)
                    }
                    .frame(maxWidth: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                if !camera.stream.isEmpty {
                    GoodPrimaryButton(title: "Play stream", symbol: "play.fill") { GoodLinks.open(camera.stream) }
                }
                if !camera.url.isEmpty {
                    GoodSecondaryButton(title: "Open camera page", symbol: "safari.fill") { GoodLinks.open(camera.url) }
                }
                if !camera.osmId.isEmpty {
                    let type = camera.osmType.isEmpty ? "node" : camera.osmType
                    GoodSecondaryButton(title: "Open on OpenStreetMap", symbol: "map.fill") {
                        GoodLinks.open("https://www.openstreetmap.org/\(type)/\(camera.osmId)")
                    }
                }
                Text("Camera data: DeFlock / FlockHopper, OpenStreetMap contributors.")
                    .font(.system(size: 11))
                    .foregroundStyle(GoodStyle.dim)
                GoodSecondaryButton(title: "Close", symbol: "xmark") { selectedCamera = nil }
            }
            .padding(18)
        }
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    private func cameraRow(_ label: String, _ value: String) -> some View {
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

    private func webcamSheet(_ webcam: GoodMapWebcam) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(webcam.name)
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(GoodStyle.ink)
                Text([webcam.city, webcam.region, webcam.source].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                if !webcam.image.isEmpty, let url = URL(string: webcam.image) {
                    Button {
                        fullWebcam = webcam
                    } label: {
                        AsyncImage(url: url) { image in
                            image.resizable().scaledToFit()
                        } placeholder: {
                            ProgressView().tint(GoodStyle.blue)
                        }
                        .frame(maxWidth: .infinity)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
                if !webcam.url.isEmpty {
                    GoodPrimaryButton(title: "Open camera page", symbol: "safari.fill") { GoodLinks.open(webcam.url) }
                }
                GoodSecondaryButton(title: "Close", symbol: "xmark") { selectedWebcam = nil }
            }
            .padding(18)
        }
        .background(GoodStyle.bg.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    private func webcamViewer(_ webcam: GoodMapWebcam) -> some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let url = URL(string: webcam.image) {
                AsyncImage(url: url) { image in
                    image.resizable().scaledToFit()
                } placeholder: {
                    ProgressView().tint(.white)
                }
            }
            VStack {
                HStack {
                    Spacer()
                    GoodDoneButton(title: "Done") { fullWebcam = nil }
                }
                .padding(.horizontal, 12)
                .padding(.top, 8)
                Spacer()
            }
        }
        .preferredColorScheme(.dark)
    }
}

private func goodAircraftColor(_ family: String) -> Color {
    switch family {
    case "fighter": return GoodStyle.red
    case "heli": return GoodStyle.amber
    case "transport": return GoodStyle.blue
    case "bizjet": return GoodStyle.violet
    case "prop": return GoodStyle.green
    default: return GoodStyle.ink
    }
}

private struct AircraftMark: View {
    let aircraft: GoodMapAircraft

    var body: some View {
        ZStack {
            if aircraft.emergency {
                Circle()
                    .strokeBorder(GoodStyle.red, lineWidth: 2)
                    .frame(width: 32, height: 32)
            }
            Image(systemName: "airplane")
                .font(.system(size: 18, weight: .heavy))
                .foregroundStyle(goodAircraftColor(aircraft.family))
                .shadow(color: .black.opacity(0.85), radius: 1.5, x: 0, y: 0)
                .rotationEffect(.degrees((aircraft.heading ?? 0) - 90))
        }
        .frame(width: 32, height: 32)
        .contentShape(Rectangle())
    }
}

private struct GoodAircraftSheet: View {
    @ObservedObject var store: GoodMapsStore
    let aircraft: GoodMapAircraft

    private var data: GoodMapsData { store.data }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(alignment: .top, spacing: 10) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Military aircraft")
                                .font(.system(size: 11, weight: .heavy))
                                .tracking(1)
                                .foregroundStyle(GoodStyle.dim)
                            Text(aircraft.title)
                                .font(.system(size: 24, weight: .bold))
                                .foregroundStyle(GoodStyle.ink)
                            if let typeName = aircraft.fields.first(where: { $0.label == "Type" })?.value, !typeName.isEmpty {
                                Text(typeName)
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(GoodStyle.dim)
                            }
                        }
                        Spacer(minLength: 4)
                        Button {
                            store.send(["type": "aircraftClear"])
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 14, weight: .bold))
                                .foregroundStyle(GoodStyle.ink)
                                .frame(width: 36, height: 36)
                                .background(GoodStyle.card2)
                                .clipShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Close aircraft details")
                    }
                    aircraftPhotoView
                    aircraftTrackView
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(aircraft.fields) { field in
                            HStack(alignment: .top, spacing: 10) {
                                Text(field.label)
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(GoodStyle.dim)
                                Spacer(minLength: 8)
                                Text(field.value)
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .multilineTextAlignment(.trailing)
                                    .textSelection(.enabled)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(GoodStyle.card)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                    }
                    if !aircraft.link.isEmpty {
                        GoodSecondaryButton(title: "Open on adsb.lol", symbol: "safari.fill") {
                            GoodLinks.open(aircraft.link)
                        }
                    }
                }
                .padding(18)
                .padding(.bottom, 24)
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
    }

    @ViewBuilder
    private var aircraftPhotoView: some View {
        if let photo = data.aircraftPhoto, let url = URL(string: photo.src) {
            VStack(alignment: .leading, spacing: 4) {
                AsyncImage(url: url) { phase in
                    switch phase {
                    case .success(let image):
                        image.resizable().scaledToFill()
                    case .failure:
                        aircraftPhotoFallback
                    default:
                        ZStack {
                            GoodStyle.card2
                            ProgressView().tint(GoodStyle.blue)
                        }
                    }
                }
                .frame(maxWidth: .infinity)
                .frame(height: 170)
                .background(GoodStyle.card2)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                let credit = photo.credit.isEmpty ? "Photograph: planespotters.net" : "Photograph: \(photo.credit)"
                if let link = URL(string: photo.link.isEmpty ? photo.src : photo.link) {
                    Link(credit, destination: link)
                        .font(.system(size: 11))
                        .foregroundStyle(GoodStyle.dim)
                } else {
                    Text(credit)
                        .font(.system(size: 11))
                        .foregroundStyle(GoodStyle.dim)
                }
            }
        }
    }

    private var aircraftPhotoFallback: some View {
        ZStack {
            GoodStyle.card2
            Image(systemName: "airplane")
                .font(.system(size: 28, weight: .semibold))
                .foregroundStyle(GoodStyle.dim)
        }
    }

    @ViewBuilder
    private var aircraftTrackView: some View {
        let hasTrack = data.aircraftLines.contains(where: { $0.kind == "traveled" })
        let hasRoute = data.aircraftLines.contains(where: { $0.kind == "current" })
        HStack(spacing: 8) {
            if data.aircraftBusy {
                ProgressView().tint(GoodStyle.blue)
                Text("Looking up the track, route and photograph…")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(GoodStyle.dim)
            } else if hasTrack || hasRoute {
                if hasTrack {
                    HStack(spacing: 5) {
                        Capsule().fill(GoodStyle.blue).frame(width: 16, height: 4)
                        Text("Recent track").font(.system(size: 12, weight: .semibold)).foregroundStyle(GoodStyle.blue)
                    }
                }
                if hasRoute {
                    HStack(spacing: 5) {
                        Capsule().fill(GoodStyle.amber).frame(width: 16, height: 4)
                        Text("Filed route").font(.system(size: 12, weight: .semibold)).foregroundStyle(GoodStyle.amber)
                    }
                }
            } else {
                Text("No recent track or filed route came back for this aircraft.")
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(GoodStyle.card)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

private struct CameraMark: View {
    let direction: Double

    var body: some View {
        ZStack {
            if direction.isFinite {
                Triangle()
                    .fill(GoodStyle.blue.opacity(0.35))
                    .frame(width: 14, height: 26)
                    .rotationEffect(.degrees(direction + 180))
                    .offset(y: -14)
            }
            Image(systemName: "camera.fill")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 26, height: 26)
                .background(GoodStyle.blue)
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(.white.opacity(0.7), lineWidth: 1))
        }
    }
}

struct Triangle: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
        path.closeSubpath()
        return path
    }
}

// MARK: - Flock camera map (MapKit clustering)

private enum GoodFlockPalette {
    static func color(for brand: String) -> UIColor {
        let lower = brand.lowercased()
        if lower.contains("motorola") { return .systemGreen }
        if lower.contains("genetec") { return .systemPurple }
        if lower.contains("leonardo") { return .systemOrange }
        if lower.contains("rekor") { return .systemRed }
        if lower.contains("neology") || lower.contains("ekin") { return .systemTeal }
        return .systemBlue
    }
}

private final class GoodFlockCameraAnnotation: NSObject, MKAnnotation {
    let camera: GoodMapCamera
    let coordinate: CLLocationCoordinate2D

    init(camera: GoodMapCamera) {
        self.camera = camera
        coordinate = CLLocationCoordinate2D(latitude: camera.lat, longitude: camera.lon)
        super.init()
    }

    var title: String? { camera.name }
}

private final class GoodFlockClusterAnnotation: NSObject, MKAnnotation {
    let cluster: GoodMapCluster
    let coordinate: CLLocationCoordinate2D

    init(cluster: GoodMapCluster) {
        self.cluster = cluster
        coordinate = CLLocationCoordinate2D(latitude: cluster.lat, longitude: cluster.lon)
        super.init()
    }

    var title: String? { "\(cluster.count) cameras" }
}

private final class GoodFlockCameraAnnotationView: MKAnnotationView {
    private let coneLayer = CAShapeLayer()
    private let dotLayer = CAShapeLayer()
    private let haloLayer = CAShapeLayer()
    private var camera: GoodMapCamera?

    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        frame = CGRect(x: 0, y: 0, width: 36, height: 36)
        backgroundColor = .clear
        clusteringIdentifier = "flock"
        collisionMode = .circle
        displayPriority = .defaultHigh
        canShowCallout = false
        isAccessibilityElement = true
        accessibilityTraits = .button

        coneLayer.fillColor = UIColor.systemBlue.withAlphaComponent(0.28).cgColor
        layer.addSublayer(coneLayer)
        dotLayer.fillColor = UIColor.systemBlue.cgColor
        layer.addSublayer(dotLayer)
        haloLayer.fillColor = UIColor.clear.cgColor
        haloLayer.strokeColor = UIColor.white.withAlphaComponent(0.85).cgColor
        haloLayer.lineWidth = 1.5
        layer.addSublayer(haloLayer)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        camera = nil
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let bounds = self.bounds
        let center = CGPoint(x: bounds.midX, y: bounds.midY)
        let radius = min(bounds.width, bounds.height) / 2

        dotLayer.frame = bounds
        dotLayer.path = UIBezierPath(ovalIn: CGRect(x: center.x - 5, y: center.y - 5, width: 10, height: 10)).cgPath
        haloLayer.frame = bounds
        haloLayer.path = UIBezierPath(ovalIn: CGRect(x: center.x - 6.5, y: center.y - 6.5, width: 13, height: 13)).cgPath

        coneLayer.bounds = bounds
        coneLayer.position = center
        coneLayer.anchorPoint = CGPoint(x: 0.5, y: 0.5)
        let halfAngle = CGFloat.pi / 7
        let path = UIBezierPath()
        path.move(to: center)
        path.addArc(
            withCenter: center,
            radius: radius,
            startAngle: -.pi / 2 - halfAngle,
            endAngle: -.pi / 2 + halfAngle,
            clockwise: true
        )
        path.close()
        coneLayer.path = path.cgPath
    }

    func configure(camera: GoodMapCamera) {
        self.camera = camera
        let color = GoodFlockPalette.color(for: camera.brand)
        coneLayer.fillColor = color.withAlphaComponent(0.30).cgColor
        dotLayer.fillColor = color.cgColor

        let direction = camera.direction.isFinite ? camera.direction : 0
        coneLayer.setAffineTransform(CGAffineTransform(rotationAngle: CGFloat(direction) * .pi / 180))

        let name = camera.name
        let brand = camera.brand.isEmpty ? "" : ", \(camera.brand)"
        accessibilityLabel = "\(name)\(brand)"
        accessibilityHint = camera.operatorName.isEmpty ? "ALPR camera" : camera.operatorName
        setNeedsLayout()
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        bounds.insetBy(dx: -4, dy: -4).contains(point)
    }
}

struct GoodFlockMap: UIViewRepresentable {
    let cameras: [GoodMapCamera]
    let clusters: [GoodMapCluster]
    @Binding var selectedCamera: GoodMapCamera?
    let initialRegion: MKCoordinateRegion
    let recenterToken: Int
    let onRegionChange: (MKCoordinateRegion, Double) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIView(context: Context) -> MKMapView {
        let map = MKMapView()
        map.delegate = context.coordinator
        map.mapType = .standard
        map.isRotateEnabled = false
        map.isPitchEnabled = false
        map.showsCompass = false
        map.showsScale = false
        map.showsUserLocation = false
        map.pointOfInterestFilter = .excludingAll
        map.register(GoodFlockCameraAnnotationView.self, forAnnotationViewWithReuseIdentifier: "flockCamera")
        map.setRegion(initialRegion, animated: false)
        context.coordinator.syncAnnotations(map: map, cameras: cameras, clusters: clusters, force: true)
        DispatchQueue.main.async {
            context.coordinator.scheduleEmit(map, delay: 0.2)
        }
        return map
    }

    func updateUIView(_ map: MKMapView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.syncAnnotations(map: map, cameras: cameras, clusters: clusters, force: false)
        if context.coordinator.lastRecenter != recenterToken {
            context.coordinator.lastRecenter = recenterToken
            map.setRegion(initialRegion, animated: true)
        }
    }

    static func dismantleUIView(_ map: MKMapView, coordinator: Coordinator) {
        coordinator.cancel()
        map.delegate = nil
    }

    final class Coordinator: NSObject, MKMapViewDelegate {
        var parent: GoodFlockMap
        var lastRecenter: Int
        private var signature = ""
        private var pendingEmit: DispatchWorkItem?

        init(parent: GoodFlockMap) {
            self.parent = parent
            lastRecenter = parent.recenterToken
        }

        func cancel() {
            pendingEmit?.cancel()
            pendingEmit = nil
        }

        func syncAnnotations(map: MKMapView, cameras: [GoodMapCamera], clusters: [GoodMapCluster], force: Bool) {
            let cameraKey = cameras.map { "\($0.id):\($0.brand):\($0.direction)" }.joined(separator: ",")
            let clusterKey = clusters.map { "\($0.id):\($0.count)" }.joined(separator: ",")
            let next = "\(cameraKey)|\(clusterKey)"
            guard force || next != signature else { return }
            signature = next
            map.removeAnnotations(map.annotations)
            var added: [MKAnnotation] = []
            added.reserveCapacity(cameras.count + clusters.count)
            for camera in cameras {
                added.append(GoodFlockCameraAnnotation(camera: camera))
            }
            for cluster in clusters {
                added.append(GoodFlockClusterAnnotation(cluster: cluster))
            }
            if !added.isEmpty { map.addAnnotations(added) }
        }

        func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
            if let cameraAnnotation = annotation as? GoodFlockCameraAnnotation {
                let view = mapView.dequeueReusableAnnotationView(withIdentifier: "flockCamera", for: cameraAnnotation) as? GoodFlockCameraAnnotationView
                    ?? GoodFlockCameraAnnotationView(annotation: cameraAnnotation, reuseIdentifier: "flockCamera")
                view.annotation = cameraAnnotation
                view.configure(camera: cameraAnnotation.camera)
                return view
            }
            if let clusterAnnotation = annotation as? MKClusterAnnotation {
                let view = mapView.dequeueReusableAnnotationView(withIdentifier: "flockCluster") as? MKMarkerAnnotationView
                    ?? MKMarkerAnnotationView(annotation: clusterAnnotation, reuseIdentifier: "flockCluster")
                view.annotation = clusterAnnotation
                view.glyphText = "\(clusterAnnotation.memberAnnotations.count)"
                view.glyphTintColor = .white
                view.markerTintColor = .systemBlue
                view.titleVisibility = .hidden
                view.subtitleVisibility = .hidden
                view.displayPriority = .required
                view.clusteringIdentifier = nil
                view.accessibilityLabel = "\(clusterAnnotation.memberAnnotations.count) cameras"
                return view
            }
            if let clusterAnnotation = annotation as? GoodFlockClusterAnnotation {
                let view = mapView.dequeueReusableAnnotationView(withIdentifier: "flockCluster") as? MKMarkerAnnotationView
                    ?? MKMarkerAnnotationView(annotation: clusterAnnotation, reuseIdentifier: "flockCluster")
                view.annotation = clusterAnnotation
                view.glyphText = "\(clusterAnnotation.cluster.count)"
                view.glyphTintColor = .white
                view.markerTintColor = .systemBlue
                view.titleVisibility = .hidden
                view.subtitleVisibility = .hidden
                view.displayPriority = .required
                view.clusteringIdentifier = nil
                view.accessibilityLabel = "\(clusterAnnotation.cluster.count) cameras"
                return view
            }
            return nil
        }

        func mapView(_ mapView: MKMapView, didSelect annotation: MKAnnotation) {
            if let cameraAnnotation = annotation as? GoodFlockCameraAnnotation {
                parent.selectedCamera = cameraAnnotation.camera
                mapView.deselectAnnotation(annotation, animated: false)
                return
            }
            let clusterCoordinate: CLLocationCoordinate2D?
            if let clusterAnnotation = annotation as? MKClusterAnnotation {
                clusterCoordinate = clusterAnnotation.coordinate
            } else if let clusterAnnotation = annotation as? GoodFlockClusterAnnotation {
                clusterCoordinate = clusterAnnotation.coordinate
            } else {
                clusterCoordinate = nil
            }
            if let coordinate = clusterCoordinate {
                let current = mapView.region
                let region = MKCoordinateRegion(
                    center: coordinate,
                    span: MKCoordinateSpan(
                        latitudeDelta: max(current.span.latitudeDelta / 3, 0.004),
                        longitudeDelta: max(current.span.longitudeDelta / 3, 0.004)
                    )
                )
                mapView.setRegion(region, animated: true)
                mapView.deselectAnnotation(annotation, animated: false)
            }
        }

        func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
            scheduleEmit(mapView, delay: 0.25)
        }

        func scheduleEmit(_ map: MKMapView, delay: TimeInterval) {
            pendingEmit?.cancel()
            let work = DispatchWorkItem { [weak self, weak map] in
                guard let self, let map else { return }
                let region = map.region
                let zoom = Self.zoom(for: map, region: region)
                self.parent.onRegionChange(region, zoom)
            }
            pendingEmit = work
            DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
        }

        static func zoom(for map: MKMapView, region: MKCoordinateRegion) -> Double {
            let width = Double(max(map.bounds.width, 1))
            let lonDelta = max(Double(region.span.longitudeDelta), 0.0001)
            let byRegion = log2(360 * width / (256 * lonDelta))
            return min(20, max(0, byRegion > 0 ? byRegion : 0))
        }
    }
}

