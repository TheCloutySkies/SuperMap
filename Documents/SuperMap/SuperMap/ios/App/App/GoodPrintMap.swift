import SwiftUI
import MapKit
import UIKit
import CoreImage

private struct GoodPrintState: Equatable {
    var sheetSize = 0
    var quality = 1
    var source = 0
    var scalePreset = 0
    var pageLayout = 0
    var units = 0
    var labels = true
    var inkBW = false
    var hillshade = true
    var contours = false
    var grid = true
    var order: [Int] = [0]
}

private struct GoodPrintTopoSource {
    let name: String
    let template: String
    let maxZoom: Int
    let attribution: String

    static let usgs = GoodPrintTopoSource(
        name: "USGS The National Map",
        template: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}",
        maxZoom: 16,
        attribution: "Topographic map: USGS The National Map"
    )

    static let openTopo = GoodPrintTopoSource(
        name: "OpenTopoMap",
        template: "https://a.tile.opentopomap.org/{z}/{x}/{y}.png",
        maxZoom: 17,
        attribution: "Topographic map: OpenTopoMap (CC-BY-SA), OpenStreetMap contributors"
    )
}

private struct GoodPrintPagePlan {
    let region: MKCoordinateRegion
    let requestedScale: Double?
    let effectiveScale: Double
    let effectiveMetersPerPixel: Double
    let topoSource: GoodPrintTopoSource?
    let topoZoom: Int
    let tileDetailShort: Bool
    let attribution: String
}

private let goodPrintScalePresets: [(label: String, denominator: Double?)] = [
    ("Auto fit", nil),
    ("1:24,000", 24000),
    ("1:50,000", 50000),
    ("1:100,000", 100000),
    ("1:250,000", 250000),
]

private struct GoodPrintHistoryEntry: Identifiable {
    let id = UUID()
    let label: String
    let state: GoodPrintState
}

/// The native Print sheet: a page is a snapshot of the visible map, then the
/// chosen grid, labels, ink, hillshade and contours are drawn onto the page.
/// Pages are sized like the web sheet and exported as a PDF to the share sheet.
struct GoodPrintSheet: View {
    let region: MKCoordinateRegion
    let title: String

    @Environment(\.dismiss) private var dismiss
    @State private var sheetSize = 0
    @State private var quality = 1
    @State private var source = 0
    @State private var scalePreset = 0
    @State private var pageLayout = 0
    @State private var units = 0
    @State private var labels = true
    @State private var inkBW = false
    @State private var hillshade = true
    @State private var contours = false
    @State private var grid = true
    @State private var busy = false
    @State private var error = ""
    @State private var shareItem: GoodShareItem?
    @State private var pageOrder: [Int] = [0]
    @State private var past: [GoodPrintHistoryEntry] = []
    @State private var future: [GoodPrintHistoryEntry] = []

    private var sheet: (name: String, width: Double, height: Double) {
        switch sheetSize {
        case 1: return ("A4", 8.27, 11.69)
        case 2: return ("Legal", 8.5, 14)
        default: return ("Letter", 8.5, 11)
        }
    }

    private var dpi: Double {
        switch quality {
        case 0: return 96
        case 2: return 220
        case 3: return 300
        case 4: return 600
        default: return 150
        }
    }

    private var pagePointSize: CGSize {
        CGSize(width: sheet.width * 72, height: sheet.height * 72)
    }

    private var pagePixelSize: CGSize {
        CGSize(width: sheet.width * dpi, height: sheet.height * dpi)
    }

    private var printGeometry: (pageRect: CGRect, mapArea: CGRect, pixels: CGSize) {
        let pageRect = CGRect(origin: .zero, size: pagePointSize)
        let margin: CGFloat = 26
        let mapArea = CGRect(
            x: margin,
            y: margin + 26,
            width: pageRect.width - margin * 2,
            height: pageRect.height - margin * 2 - 56
        )
        let pixels = CGSize(width: mapArea.width * dpi / 72, height: mapArea.height * dpi / 72)
        return (pageRect, mapArea, pixels)
    }

    private var scalePresetLabel: String {
        goodPrintScalePresets[min(max(scalePreset, 0), goodPrintScalePresets.count - 1)].label
    }

    private var requestedScale: Double? {
        goodPrintScalePresets[min(max(scalePreset, 0), goodPrintScalePresets.count - 1)].denominator
    }

    private func metersPerPixel(scale: Double) -> Double {
        0.0254 * scale / dpi
    }

    private func groundWidthMeters(for region: MKCoordinateRegion) -> Double {
        let cosLat = max(0.15, abs(cos(region.center.latitude * .pi / 180)))
        return region.span.longitudeDelta * 111320 * cosLat
    }

    private func pageRegion(center: CLLocationCoordinate2D, scale: Double) -> MKCoordinateRegion {
        let geometry = printGeometry
        let cosLat = max(0.15, abs(cos(center.latitude * .pi / 180)))
        let widthMeters = Double(geometry.mapArea.width / 72) * 0.0254 * scale
        let heightMeters = Double(geometry.mapArea.height / 72) * 0.0254 * scale
        let lonSpan = min(360, max(0.0001, widthMeters / (111320 * cosLat)))
        let latSpan = min(170, max(0.0001, heightMeters / 110540))
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(
                latitude: min(80, max(-80, center.latitude)),
                longitude: center.longitude
            ),
            span: MKCoordinateSpan(latitudeDelta: latSpan, longitudeDelta: lonSpan)
        )
    }

    private func topoChoice(region: MKCoordinateRegion, pixels: CGSize) -> (source: GoodPrintTopoSource, zoom: Int, detailShort: Bool) {
        let mpp = groundWidthMeters(for: region) / max(Double(pixels.width), 1)
        let cosLat = max(0.15, abs(cos(region.center.latitude * .pi / 180)))
        let needed = log2(156543.03392 * cosLat / max(mpp, 0.0001))
        let source: GoodPrintTopoSource = needed <= Double(GoodPrintTopoSource.usgs.maxZoom) ? .usgs : .openTopo
        var zoom = min(source.maxZoom, max(0, Int(ceil(needed))))
        zoom = fitTileBudget(region: region, zoom: zoom)
        let detailShort = Double(zoom) + 0.01 < needed
        return (source, zoom, detailShort)
    }

    private func fitTileBudget(region: MKCoordinateRegion, zoom: Int) -> Int {
        var next = zoom
        while next > 0 && estimatedTiles(region: region, zoom: next) > 220 {
            next -= 1
        }
        return next
    }

    private func estimatedTiles(region: MKCoordinateRegion, zoom: Int) -> Int {
        let lonDelta = max(region.span.longitudeDelta, 0.0001)
        let latDelta = max(region.span.latitudeDelta, 0.0001)
        let scale = pow(2.0, Double(zoom))
        func lonToX(_ lon: Double) -> Double { (lon + 180) / 360 * scale }
        func latToY(_ lat: Double) -> Double {
            let clamped = min(max(lat, -85.0511), 85.0511)
            let rad = clamped * .pi / 180
            return (1 - log(tan(rad) + 1 / cos(rad)) / .pi) / 2 * scale
        }
        let x0 = Int(floor(lonToX(region.center.longitude - lonDelta / 2)))
        let x1 = Int(floor(lonToX(region.center.longitude + lonDelta / 2)))
        let y0 = Int(floor(latToY(region.center.latitude + latDelta / 2)))
        let y1 = Int(floor(latToY(region.center.latitude - latDelta / 2)))
        return max(1, (x1 - x0 + 1) * (y1 - y0 + 1))
    }

    private func pagePlans() -> [GoodPrintPagePlan] {
        let geometry = printGeometry
        let pixels = geometry.pixels
        if let requested = requestedScale {
            let topo: (source: GoodPrintTopoSource, zoom: Int, detailShort: Bool)?
            if source == 1 {
                let probeRegion = pageRegion(center: region.center, scale: requested)
                let choice = topoChoice(region: probeRegion, pixels: pixels)
                topo = choice
            } else {
                topo = nil
            }
            let singlePageRegion = pageRegion(center: region.center, scale: requested)
            if pageLayout == 1 {
                let fullRegion = MKCoordinateRegion(
                    center: singlePageRegion.center,
                    span: MKCoordinateSpan(
                        latitudeDelta: min(170, singlePageRegion.span.latitudeDelta * 2),
                        longitudeDelta: min(360, singlePageRegion.span.longitudeDelta * 2)
                    )
                )
                let pages = paginate(fullRegion)
                let mpp = metersPerPixel(scale: requested)
                return pages.map { page in
                    var planTopo: (source: GoodPrintTopoSource, zoom: Int, detailShort: Bool)?
                    if source == 1 {
                        planTopo = topoChoice(region: page, pixels: pixels)
                    }
                    let attribution = source == 1
                        ? (planTopo?.source.attribution ?? GoodPrintTopoSource.usgs.attribution)
                        : appleAttribution
                    return GoodPrintPagePlan(
                        region: page,
                        requestedScale: requested,
                        effectiveScale: requested,
                        effectiveMetersPerPixel: mpp,
                        topoSource: planTopo?.source,
                        topoZoom: planTopo?.zoom ?? 0,
                        tileDetailShort: planTopo?.detailShort ?? false,
                        attribution: attribution
                    )
                }
            }
            let mpp = metersPerPixel(scale: requested)
            let attribution = source == 1
                ? (topo?.source.attribution ?? GoodPrintTopoSource.usgs.attribution)
                : appleAttribution
            return [GoodPrintPagePlan(
                region: singlePageRegion,
                requestedScale: requested,
                effectiveScale: requested,
                effectiveMetersPerPixel: mpp,
                topoSource: topo?.source,
                topoZoom: topo?.zoom ?? 0,
                tileDetailShort: topo?.detailShort ?? false,
                attribution: attribution
            )]
        }
        let pages = paginate(region)
        return pages.map { page in
            let mpp = groundWidthMeters(for: page) / max(Double(pixels.width), 1)
            let scale = mpp * dpi / 0.0254
            var planTopo: (source: GoodPrintTopoSource, zoom: Int, detailShort: Bool)?
            if source == 1 {
                planTopo = topoChoice(region: page, pixels: pixels)
            }
            let attribution = source == 1
                ? (planTopo?.source.attribution ?? GoodPrintTopoSource.usgs.attribution)
                : appleAttribution
            return GoodPrintPagePlan(
                region: page,
                requestedScale: nil,
                effectiveScale: scale,
                effectiveMetersPerPixel: mpp,
                topoSource: planTopo?.source,
                topoZoom: planTopo?.zoom ?? 0,
                tileDetailShort: planTopo?.detailShort ?? false,
                attribution: attribution
            )
        }
    }

    private var appleAttribution: String {
        var parts = ["Map data Apple Maps"]
        if hillshade { parts.append("Hillshade Esri") }
        if contours { parts.append("Contours OpenTopoMap") }
        return parts.joined(separator: " · ")
    }

    private var scaleText: String {
        guard let first = pagePlans().first else { return "" }
        let scale = first.effectiveScale
        let center = first.region.center
        let acrossMeters = Double(printGeometry.mapArea.width / 72) * 0.0254 * scale
        let across = units == 0 ? acrossMeters / 1609.344 : acrossMeters / 1000
        let unit = units == 0 ? "miles" : "kilometers"
        // Group the digits: an auto-fit page of the whole map is in the millions.
        let scaleText = scale.formatted(.number.precision(.fractionLength(0)))
        let scaleLine = first.requestedScale == nil
            ? "Auto fit: prints at 1:\(scaleText)"
            : "Prints at 1:\(scaleText)"
        var lines = [
            scaleLine,
            String(format: "Center %.3f°, %.3f°, about %.1f %@ across each page", center.latitude, center.longitude, across, unit),
        ]
        if source == 1 {
            let sourceName = first.topoSource?.name ?? GoodPrintTopoSource.usgs.name
            lines.append("\(sourceName), zoom \(first.topoZoom)")
            if first.tileDetailShort {
                lines.append("Tile detail is coarser than the page at this size and quality")
            }
        }
        if let requested = first.requestedScale, abs(first.effectiveScale - requested) / requested > 0.01 {
            lines.append(String(format: "Requested 1:%.0f", requested))
        }
        return lines.joined(separator: "\n")
    }

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodTopBar(title: "Print", subtitle: "\(sheet.name) · \(Int(dpi)) dpi", onDone: { dismiss() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        GoodGroupCard {
                            VStack(alignment: .leading, spacing: 12) {
                                textLabel("Sheet size")
                                GoodSegmentedBar(items: ["Letter", "A4", "Legal"], selection: Binding(get: { sheetSize }, set: { setSheetSize($0) }))
                                textLabel("Map style")
                                GoodSegmentedBar(items: ["Apple Maps", "Topographic"], selection: Binding(get: { source }, set: { setSource($0) }))
                                textLabel("Scale")
                                GoodSegmentedBar(items: goodPrintScalePresets.map(\.label), selection: Binding(get: { scalePreset }, set: { setScalePreset($0) }))
                                textLabel("Quality")
                                GoodSegmentedBar(items: ["Draft", "Standard", "High", "300 dpi", "600 dpi"], selection: Binding(get: { quality }, set: { setQuality($0) }))
                                textLabel("Pages")
                                GoodSegmentedBar(items: ["One page", "Four pages"], selection: Binding(get: { pageLayout }, set: { setPageLayout($0) }))
                                textLabel("Units")
                                GoodSegmentedBar(items: ["Miles", "Kilometers"], selection: Binding(get: { units }, set: { setUnits($0) }))
                                Text(scaleText)
                                    .font(.system(size: 12))
                                    .foregroundStyle(GoodStyle.dim)
                                    .lineSpacing(2)
                            }
                            .padding(14)
                        }
                        GoodGroupCard {
                            VStack(alignment: .leading, spacing: 0) {
                                toggleRow("Labels and place names", isOn: Binding(get: { labels }, set: { setToggle("Labels", key: "labels", value: $0) }))
                                GoodSettingsDivider()
                                toggleRow("Grid lines", isOn: Binding(get: { grid }, set: { setToggle("Grid lines", key: "grid", value: $0) }))
                                GoodSettingsDivider()
                                toggleRow("Hillshade", isOn: Binding(get: { hillshade }, set: { setToggle("Hillshade", key: "hillshade", value: $0) }))
                                GoodSettingsDivider()
                                toggleRow("Contours", isOn: Binding(get: { contours }, set: { setToggle("Contours", key: "contours", value: $0) }))
                                GoodSettingsDivider()
                                toggleRow("Black and white ink", isOn: Binding(get: { inkBW }, set: { setToggle("Black and white ink", key: "inkBW", value: $0) }))
                            }
                            .padding(.vertical, 4)
                        }
                        if pageLayout == 1 {
                            pageOrderCard
                        }
                        historyCard
                        Text(source == 1
                            ? "Topographic draws USGS The National Map tiles, with OpenTopoMap as the fallback, at the chosen scale. Those tiles carry their own contours and shading, so the Hillshade and Contours switches apply to Apple Maps only. The PDF carries \(pageLayout == 0 ? "one page" : "four pages") of \(sheet.name)."
                            : "Apple Maps draws the visible center at the chosen scale. Hillshade and contours come from the same public tiles the web Print sheet uses. A scale preset sets the page area; Auto fit keeps the visible view. The PDF carries \(pageLayout == 0 ? "one page" : "four pages") of \(sheet.name).")
                            .font(.system(size: 12))
                            .foregroundStyle(GoodStyle.dim)
                            .lineSpacing(2)
                        if !error.isEmpty {
                            Text(error)
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(GoodStyle.red)
                        }
                        GoodPrimaryButton(title: busy ? "Building the PDF…" : "Build PDF", symbol: "doc.fill") {
                            Task { await buildPDF() }
                        }
                        .disabled(busy)
                        .opacity(busy ? 0.55 : 1)
                        if shareItem != nil {
                            GoodSecondaryButton(title: "Share or print the PDF", symbol: "square.and.arrow.up") {
                                if let existing = shareItem { shareItem = GoodShareItem(url: existing.url) }
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .padding(.bottom, 30)
                }
            }
        }
        .sheet(item: $shareItem, onDismiss: { shareItem = nil }) { item in
            GoodShareSheet(items: [item.url])
        }
        .preferredColorScheme(GoodLayoutPrefs.shared.theme == "light" ? .light : .dark)
        // Test hook: `-printBuild` builds the PDF on open, as Build PDF does.
        .task {
            guard ProcessInfo.processInfo.arguments.contains("-printBuild") else { return }
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            await buildPDF()
        }
    }

    private var pageOrderCard: some View {
        GoodGroupCard {
            VStack(alignment: .leading, spacing: 10) {
                Text("Page order")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(Array(pageOrder.enumerated()), id: \.element) { position, pageIndex in
                            pageChip(position: position, pageIndex: pageIndex)
                                .draggable("\(pageIndex)")
                                .dropDestination(for: String.self) { items, _ in
                                    guard let text = items.first, let source = Int(text) else { return false }
                                    movePage(source, onto: pageIndex)
                                    return true
                                }
                        }
                    }
                }
                Text("Drag a page onto another to change its place in the PDF.")
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
            }
            .padding(14)
        }
    }

    private func pageChip(position: Int, pageIndex: Int) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Page \(pageIndex + 1)")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(GoodStyle.ink)
            Text("Sheet \(position + 1)")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(GoodStyle.dim)
            Image(systemName: "line.3.horizontal")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(GoodStyle.dim)
        }
        .frame(width: 96, height: 78, alignment: .topLeading)
        .padding(10)
        .background(GoodStyle.card2)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
        .accessibilityLabel("Page \(pageIndex + 1), sheet \(position + 1). Drag to reorder.")
    }

    private var historyCard: some View {
        GoodGroupCard {
            VStack(alignment: .leading, spacing: 10) {
                Text("History")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(GoodStyle.ink)
                HStack(spacing: 8) {
                    GoodSecondaryButton(title: "Undo", symbol: "arrow.uturn.backward") { undo() }
                        .disabled(past.isEmpty)
                        .opacity(past.isEmpty ? 0.5 : 1)
                    GoodSecondaryButton(title: "Redo", symbol: "arrow.uturn.forward") { redo() }
                        .disabled(future.isEmpty)
                        .opacity(future.isEmpty ? 0.5 : 1)
                }
                if past.isEmpty {
                    Text("Changes to the settings and the page order appear here so you can go back.")
                        .font(.system(size: 12))
                        .foregroundStyle(GoodStyle.dim)
                        .lineSpacing(2)
                } else {
                    ForEach(Array(past.suffix(6).reversed())) { entry in
                        Button {
                            restore(entry)
                        } label: {
                            HStack(spacing: 8) {
                                Text(entry.label)
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(GoodStyle.ink)
                                    .lineLimit(1)
                                Spacer(minLength: 4)
                                Text("Restore")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(GoodStyle.blue)
                            }
                            .padding(.vertical, 6)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Restore \(entry.label)")
                    }
                }
            }
            .padding(14)
        }
    }

    private func snapshot() -> GoodPrintState {
        GoodPrintState(
            sheetSize: sheetSize,
            quality: quality,
            source: source,
            scalePreset: scalePreset,
            pageLayout: pageLayout,
            units: units,
            labels: labels,
            inkBW: inkBW,
            hillshade: hillshade,
            contours: contours,
            grid: grid,
            order: pageOrder
        )
    }

    private func apply(_ state: GoodPrintState) {
        sheetSize = state.sheetSize
        quality = state.quality
        source = state.source
        scalePreset = state.scalePreset
        pageLayout = state.pageLayout
        units = state.units
        labels = state.labels
        inkBW = state.inkBW
        hillshade = state.hillshade
        contours = state.contours
        grid = state.grid
        pageOrder = state.order
    }

    private func record(_ label: String) {
        past.append(GoodPrintHistoryEntry(label: label, state: snapshot()))
        if past.count > 12 { past.removeFirst(past.count - 12) }
        future.removeAll()
    }

    private func setSheetSize(_ next: Int) {
        guard next != sheetSize else { return }
        record("Sheet size")
        sheetSize = next
    }

    private func setSource(_ next: Int) {
        guard next != source else { return }
        record("Map style")
        source = next
    }

    private func setScalePreset(_ next: Int) {
        guard next != scalePreset else { return }
        record("Scale")
        scalePreset = next
    }

    private func setQuality(_ next: Int) {
        guard next != quality else { return }
        record("Quality")
        quality = next
    }

    private func setPageLayout(_ next: Int) {
        guard next != pageLayout else { return }
        record("Pages")
        pageLayout = next
        pageOrder = next == 1 ? [0, 1, 2, 3] : [0]
    }

    private func setUnits(_ next: Int) {
        guard next != units else { return }
        record("Units")
        units = next
    }

    private func setToggle(_ label: String, key: String, value: Bool) {
        switch key {
        case "labels":
            guard value != labels else { return }
            record(label)
            labels = value
        case "grid":
            guard value != grid else { return }
            record(label)
            grid = value
        case "hillshade":
            guard value != hillshade else { return }
            record(label)
            hillshade = value
        case "contours":
            guard value != contours else { return }
            record(label)
            contours = value
        default:
            guard value != inkBW else { return }
            record(label)
            inkBW = value
        }
    }

    private func undo() {
        guard let last = past.popLast() else { return }
        future.append(GoodPrintHistoryEntry(label: "Undo \(last.label)", state: snapshot()))
        apply(last.state)
    }

    private func redo() {
        guard let last = future.popLast() else { return }
        past.append(GoodPrintHistoryEntry(label: "Redo \(last.label)", state: snapshot()))
        apply(last.state)
    }

    private func restore(_ entry: GoodPrintHistoryEntry) {
        record("Restore \(entry.label)")
        apply(entry.state)
    }

    private func movePage(_ source: Int, onto target: Int) {
        guard source != target,
              let from = pageOrder.firstIndex(of: source),
              let to = pageOrder.firstIndex(of: target) else { return }
        record("Reorder pages")
        var next = pageOrder
        let moved = next.remove(at: from)
        next.insert(moved, at: to)
        pageOrder = next
    }

    private func textLabel(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(GoodStyle.dim)
    }

    private func toggleRow(_ title: String, isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            Text(title)
                .font(.system(size: 15))
                .foregroundStyle(GoodStyle.ink)
        }
        .tint(GoodStyle.blue)
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
    }

    private func paginate(_ source: MKCoordinateRegion) -> [MKCoordinateRegion] {
        if pageLayout == 0 { return [source] }
        let halfLat = source.span.latitudeDelta / 2
        let halfLon = source.span.longitudeDelta / 2
        var pages: [MKCoordinateRegion] = []
        for row in 0..<2 {
            for col in 0..<2 {
                let center = CLLocationCoordinate2D(
                    latitude: source.center.latitude + (row == 0 ? halfLat / 2 : -halfLat / 2),
                    longitude: source.center.longitude + (col == 0 ? -halfLon / 2 : halfLon / 2)
                )
                pages.append(MKCoordinateRegion(center: center, span: MKCoordinateSpan(latitudeDelta: halfLat, longitudeDelta: halfLon)))
            }
        }
        return pages
    }

    @MainActor
    private func buildPDF() async {
        busy = true
        error = ""
        defer { busy = false }
        let plans = pagePlans()
        guard !plans.isEmpty else {
            error = "The map could not be drawn just now. Try again in a moment."
            return
        }
        let geometry = printGeometry
        let pageRect = geometry.pageRect
        let mapArea = geometry.mapArea
        let pixels = geometry.pixels
        let margin: CGFloat = 26
        let validOrder = pageOrder.filter { plans.indices.contains($0) }
        let order = validOrder.count == plans.count ? validOrder : Array(plans.indices)

        let pdfData = NSMutableData()
        guard let consumer = CGDataConsumer(data: pdfData as CFMutableData) else {
            error = "The PDF could not be saved. Try again."
            return
        }
        var mediaBox = pageRect
        guard let pdf = CGContext(consumer: consumer, mediaBox: &mediaBox, nil) else {
            error = "The PDF could not be saved. Try again."
            return
        }
        var drawn = 0
        let titleAttributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 11, weight: .semibold),
            .foregroundColor: UIColor.black,
        ]
        let smallAttributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 8, weight: .regular),
            .foregroundColor: UIColor(white: 0.25, alpha: 1),
        ]

        // One page bitmap at a time: 600 dpi pages are large, so each image is
        // released before the next page is drawn.
        for (position, index) in order.enumerated() {
            let plan = plans[index]
            guard let rendered = await renderPage(plan, pixels: pixels) else { continue }
            let image = rendered.image
            let attribution = rendered.attribution
            let detailShort = rendered.detailShort

            pdf.beginPDFPage(nil)
            UIKit.UIGraphicsPushContext(pdf)
            UIColor.white.setFill()
            UIRectFill(pageRect)
            image.draw(in: mapArea)
            if grid {
                drawGrid(in: mapArea, region: plan.region)
            }
            drawScaleBar(in: mapArea, page: plan)
            "\(title) · \(sheet.name) · page \(position + 1) of \(order.count)"
                .draw(at: CGPoint(x: margin, y: 14), withAttributes: titleAttributes)
            let scaleLine = String(format: "Scale 1:%.0f", plan.effectiveScale)
            let detailNote = detailShort ? " · tile detail is coarser than the page" : ""
            let footer = "\(scaleLine)\(detailNote) · \(Date().formatted(date: .abbreviated, time: .omitted)) · \(attribution)"
            footer.draw(at: CGPoint(x: margin, y: pageRect.height - 22), withAttributes: smallAttributes)
            UIKit.UIGraphicsPopContext()
            pdf.endPDFPage()
            drawn += 1
        }
        pdf.closePDF()

        if drawn == 0 {
            error = "The map could not be drawn just now. Try again in a moment."
            return
        }
        let stamp = Int(Date().timeIntervalSince1970)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("good-palantir-map-\(stamp).pdf")
        do {
            try (pdfData as Data).write(to: url, options: .atomic)
            shareItem = GoodShareItem(url: url)
        } catch {
            self.error = "The PDF could not be saved. Try again."
        }
    }

    @MainActor
    private func renderPage(_ plan: GoodPrintPagePlan, pixels: CGSize) async -> (image: UIImage, attribution: String, detailShort: Bool)? {
        if source == 1, let topo = await topoImage(plan: plan, pixels: pixels) {
            let image = inkBW ? inkBWImage(topo.image) : topo.image
            return (image, topo.attribution, plan.tileDetailShort)
        }
        let snapshot = try? await GoodPrintSnapshot.image(region: plan.region, size: pixels, labels: labels)
        var hillImage: UIImage?
        var contourImage: UIImage?
        if source == 0 {
            if hillshade {
                hillImage = await GoodPrintTiles.image(
                    template: "https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}",
                    region: plan.region,
                    size: pixels,
                    maxZoom: 17,
                    maxTiles: 120
                )
            }
            if contours {
                contourImage = await GoodPrintTiles.image(
                    template: "https://a.tile.opentopomap.org/{z}/{x}/{y}.png",
                    region: plan.region,
                    size: pixels,
                    maxZoom: 17,
                    maxTiles: 120
                )
            }
        }
        guard snapshot != nil || hillImage != nil || contourImage != nil else { return nil }
        let composed = compose(base: snapshot, hill: hillImage, contour: contourImage, pixels: pixels, inkBW: inkBW)
        let attribution = source == 1 ? "Map data Apple Maps" : plan.attribution
        return (composed, attribution, false)
    }

    private func topoImage(plan: GoodPrintPagePlan, pixels: CGSize) async -> (image: UIImage, attribution: String)? {
        if let chosen = plan.topoSource,
           let image = await GoodPrintTiles.image(
            template: chosen.template,
            region: plan.region,
            size: pixels,
            zoom: plan.topoZoom,
            maxZoom: chosen.maxZoom,
            maxTiles: 260
           ) {
            return (image, chosen.attribution)
        }
        for fallback in [GoodPrintTopoSource.usgs, GoodPrintTopoSource.openTopo] where fallback.template != plan.topoSource?.template {
            let zoom = min(fallback.maxZoom, max(0, plan.topoZoom == 0 ? fallback.maxZoom : plan.topoZoom))
            let budgetZoom = fitTileBudget(region: plan.region, zoom: zoom)
            if let image = await GoodPrintTiles.image(
                template: fallback.template,
                region: plan.region,
                size: pixels,
                zoom: budgetZoom,
                maxZoom: fallback.maxZoom,
                maxTiles: 260
            ) {
                return (image, fallback.attribution)
            }
        }
        return nil
    }

    private func inkBWImage(_ image: UIImage) -> UIImage {
        guard let cis = CIImage(image: image), let filter = CIFilter(name: "CIColorControls") else { return image }
        filter.setValue(cis, forKey: kCIInputImageKey)
        filter.setValue(0, forKey: kCIInputSaturationKey)
        if let out = filter.outputImage, let cg = CIContext().createCGImage(out, from: out.extent) {
            return UIImage(cgImage: cg)
        }
        return image
    }

    private func compose(base: UIImage?, hill: UIImage?, contour: UIImage?, pixels: CGSize, inkBW: Bool) -> UIImage {
        let renderer = UIGraphicsImageRenderer(size: pixels)
        let composed = renderer.image { _ in
            if let base {
                base.draw(in: CGRect(origin: .zero, size: pixels))
            } else {
                UIColor(white: 0.93, alpha: 1).setFill()
                UIRectFill(CGRect(origin: .zero, size: pixels))
            }
            if let hill {
                hill.draw(in: CGRect(origin: .zero, size: pixels), blendMode: .normal, alpha: 0.35)
            }
            if let contour {
                contour.draw(in: CGRect(origin: .zero, size: pixels), blendMode: .normal, alpha: 0.45)
            }
        }
        return inkBW ? inkBWImage(composed) : composed
    }

    private func drawScaleBar(in rect: CGRect, page: GoodPrintPagePlan) {
        guard let ctx = UIGraphicsGetCurrentContext() else { return }
        let pixels = printGeometry.pixels
        let mpp = groundWidthMeters(for: page.region) / max(Double(pixels.width), 1)
        let metersPerPoint = mpp * dpi / 72
        guard metersPerPoint > 0 else { return }
        let useMiles = units == 0
        let values: [Double] = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500]
        let metres = values.map { useMiles ? $0 * 1609.344 : $0 * 1000 }
        let maxLength = max(40, min(150, rect.width - 80))
        var chosenMetres = metres[0]
        var chosenLength = CGFloat(chosenMetres / metersPerPoint)
        var found = false
        for candidate in metres {
            let length = CGFloat(candidate / metersPerPoint)
            if length >= 40 && length <= maxLength {
                chosenMetres = candidate
                chosenLength = length
                found = true
                break
            }
        }
        if !found {
            var best = metres[0]
            var bestDiff = Double.infinity
            for candidate in metres {
                let length = Double(CGFloat(candidate / metersPerPoint))
                let diff = abs(length - Double(maxLength) * 0.8)
                if diff < bestDiff {
                    bestDiff = diff
                    best = candidate
                }
            }
            chosenMetres = best
            chosenLength = CGFloat(best / metersPerPoint)
        }
        chosenLength = min(max(chosenLength, 24), maxLength)

        let x0 = rect.minX + 12
        let y0 = rect.maxY - 26
        let barHeight: CGFloat = 6
        let panel = CGRect(x: x0 - 8, y: y0 - 22, width: chosenLength + 16, height: 42)
        ctx.saveGState()
        ctx.setFillColor(UIColor.white.withAlphaComponent(0.86).cgColor)
        ctx.addPath(UIBezierPath(roundedRect: panel, cornerRadius: 4).cgPath)
        ctx.fillPath()
        let segments = 4
        for index in 0..<segments {
            let seg = CGRect(
                x: x0 + chosenLength * CGFloat(index) / CGFloat(segments),
                y: y0,
                width: chosenLength / CGFloat(segments),
                height: barHeight
            )
            ctx.setFillColor((index % 2 == 0 ? UIColor.black : UIColor.white).cgColor)
            ctx.fill(seg)
            ctx.setStrokeColor(UIColor.black.cgColor)
            ctx.setLineWidth(0.6)
            ctx.stroke(seg)
        }
        let labelAttributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 7, weight: .semibold),
            .foregroundColor: UIColor.black,
        ]
        let distanceText: String
        if useMiles {
            let miles = chosenMetres / 1609.344
            distanceText = miles >= 10 ? String(format: "%.0f mi", miles) : String(format: "%.1f mi", miles)
        } else {
            let km = chosenMetres / 1000
            distanceText = km >= 10 ? String(format: "%.0f km", km) : String(format: "%.1f km", km)
        }
        "0".draw(at: CGPoint(x: x0, y: y0 - 16), withAttributes: labelAttributes)
        distanceText.draw(at: CGPoint(x: x0 + chosenLength - 24, y: y0 - 16), withAttributes: labelAttributes)
        let scaleText = String(format: "1:%.0f", page.effectiveScale)
        scaleText.draw(at: CGPoint(x: x0, y: y0 + barHeight + 3), withAttributes: labelAttributes)
        ctx.restoreGState()
    }

    private func drawGrid(in rect: CGRect, region: MKCoordinateRegion) {
        guard let ctx = UIGraphicsGetCurrentContext() else { return }
        ctx.saveGState()
        ctx.setStrokeColor(UIColor.black.withAlphaComponent(0.45).cgColor)
        ctx.setLineWidth(0.6)
        ctx.setLineDash(phase: 0, lengths: [4, 3])
        let divisions = 4
        let attributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 7, weight: .medium),
            .foregroundColor: UIColor.black.withAlphaComponent(0.8),
        ]
        for step in 1..<divisions {
            let t = CGFloat(step) / CGFloat(divisions)
            let x = rect.minX + rect.width * t
            ctx.move(to: CGPoint(x: x, y: rect.minY))
            ctx.addLine(to: CGPoint(x: x, y: rect.maxY))
            ctx.strokePath()
            let lon = region.center.longitude - region.span.longitudeDelta / 2 + region.span.longitudeDelta * Double(t)
            String(format: "%.2f°", lon).draw(at: CGPoint(x: x + 2, y: rect.minY + 4), withAttributes: attributes)
            let y = rect.minY + rect.height * t
            ctx.move(to: CGPoint(x: rect.minX, y: y))
            ctx.addLine(to: CGPoint(x: rect.maxX, y: y))
            ctx.strokePath()
            let lat = region.center.latitude + region.span.latitudeDelta / 2 - region.span.latitudeDelta * Double(t)
            String(format: "%.2f°", lat).draw(at: CGPoint(x: rect.minX + 4, y: y + 2), withAttributes: attributes)
        }
        ctx.restoreGState()
    }
}

enum GoodPrintSnapshot {
    static func image(region: MKCoordinateRegion, size: CGSize, labels: Bool) async throws -> UIImage {
        let options = MKMapSnapshotter.Options()
        options.region = region
        options.size = size
        options.mapType = .standard
        options.showsBuildings = labels
        options.traitCollection = UITraitCollection(userInterfaceStyle: .light)
        let snapshotter = MKMapSnapshotter(options: options)
        return try await withCheckedThrowingContinuation { continuation in
            snapshotter.start(with: DispatchQueue.global(qos: .userInitiated)) { snapshot, error in
                if let snapshot {
                    continuation.resume(returning: snapshot.image)
                } else {
                    continuation.resume(throwing: error ?? NSError(domain: "GoodPrint", code: 1))
                }
            }
        }
    }
}

enum GoodPrintTiles {
    private static let cache = NSCache<NSString, UIImage>()

    static func image(
        template: String,
        region: MKCoordinateRegion,
        size: CGSize,
        zoom explicitZoom: Int? = nil,
        maxZoom: Int = 17,
        maxTiles: Int = 160
    ) async -> UIImage? {
        let lonDelta = max(region.span.longitudeDelta, 0.0001)
        let latDelta = max(region.span.latitudeDelta, 0.0001)

        func lonToX(_ lon: Double, _ scale: Double) -> Double { (lon + 180.0) / 360.0 * scale }
        func latToY(_ lat: Double, _ scale: Double) -> Double {
            let clamped = min(max(lat, -85.0511), 85.0511)
            let rad = clamped * .pi / 180
            return (1 - log(tan(rad) + 1 / cos(rad)) / .pi) / 2 * scale
        }
        func countTiles(_ zoom: Int) -> Int {
            let scale = pow(2.0, Double(zoom))
            let x0 = Int(floor(lonToX(region.center.longitude - lonDelta / 2, scale)))
            let x1 = Int(floor(lonToX(region.center.longitude + lonDelta / 2, scale)))
            let y0 = Int(floor(latToY(region.center.latitude + latDelta / 2, scale)))
            let y1 = Int(floor(latToY(region.center.latitude - latDelta / 2, scale)))
            return max(0, x1 - x0 + 1) * max(0, y1 - y0 + 1)
        }

        let budget = max(1, maxTiles)
        var zoom: Int
        if let explicitZoom {
            zoom = min(max(explicitZoom, 0), max(0, maxZoom))
        } else {
            let target = Double(max(size.width, size.height))
            zoom = min(max(Int(floor(log2(360.0 * target / (256.0 * lonDelta)))), 0), max(0, maxZoom))
        }
        while zoom > 0 && countTiles(zoom) > budget {
            zoom -= 1
        }
        let scale = pow(2.0, Double(zoom))

        let minLon = region.center.longitude - lonDelta / 2
        let maxLon = region.center.longitude + lonDelta / 2
        let maxLat = region.center.latitude + latDelta / 2
        let minLat = region.center.latitude - latDelta / 2
        let x0 = Int(floor(lonToX(minLon, scale)))
        let x1 = Int(floor(lonToX(maxLon, scale)))
        let y0 = Int(floor(latToY(maxLat, scale)))
        let y1 = Int(floor(latToY(minLat, scale)))
        let countX = x1 - x0 + 1
        let countY = y1 - y0 + 1
        if countX <= 0 || countY <= 0 || countX * countY > budget * 3 { return nil }

        let tileXMin = lonToX(minLon, scale)
        let tileXMax = lonToX(maxLon, scale)
        let tileYMin = latToY(maxLat, scale)
        let tileYMax = latToY(minLat, scale)
        let pxPerTileX = Double(size.width) / max(tileXMax - tileXMin, 0.0001)
        let pxPerTileY = Double(size.height) / max(tileYMax - tileYMin, 0.0001)

        var coordinates: [(Int, Int)] = []
        coordinates.reserveCapacity(countX * countY)
        for ty in y0...y1 {
            for tx in x0...x1 {
                coordinates.append((tx, ty))
            }
        }
        let found = await fetchTiles(coordinates: coordinates) { tx, ty in
            template
                .replacingOccurrences(of: "{z}", with: "\(zoom)")
                .replacingOccurrences(of: "{x}", with: "\(tx)")
                .replacingOccurrences(of: "{y}", with: "\(ty)")
        }
        if found.isEmpty { return nil }
        return UIGraphicsImageRenderer(size: size).image { _ in
            for tile in found {
                let dx = (Double(tile.0) - tileXMin) * pxPerTileX
                let dy = (Double(tile.1) - tileYMin) * pxPerTileY
                tile.2.draw(in: CGRect(x: dx, y: dy, width: pxPerTileX, height: pxPerTileY))
            }
        }
    }

    private static func fetchTiles(
        coordinates: [(Int, Int)],
        address: (Int, Int) -> String
    ) async -> [(Int, Int, UIImage)] {
        var found: [(Int, Int, UIImage)] = []
        let batchSize = 8
        var index = 0
        while index < coordinates.count {
            let end = min(index + batchSize, coordinates.count)
            let batch = Array(coordinates[index..<end])
            let results = await withTaskGroup(of: (Int, Int, UIImage?).self) { group -> [(Int, Int, UIImage?)] in
                for (tx, ty) in batch {
                    let urlText = address(tx, ty)
                    let key = urlText as NSString
                    group.addTask {
                        if let cached = cache.object(forKey: key) {
                            return (tx, ty, cached)
                        }
                        guard let url = URL(string: urlText) else { return (tx, ty, nil) }
                        if let (data, response) = try? await URLSession.shared.data(from: url),
                           (response as? HTTPURLResponse)?.statusCode ?? 0 < 400,
                           let image = UIImage(data: data) {
                            cache.setObject(image, forKey: key)
                            return (tx, ty, image)
                        }
                        return (tx, ty, nil)
                    }
                }
                var collected: [(Int, Int, UIImage?)] = []
                for await result in group {
                    collected.append(result)
                }
                return collected
            }
            for (tx, ty, image) in results {
                if let image { found.append((tx, ty, image)) }
            }
            index = end
        }
        return found
    }
}
