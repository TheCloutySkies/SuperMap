import SwiftUI
import PhotosUI
import UniformTypeIdentifiers
import UIKit
import ImageIO

// MARK: - Forensics data

struct GoodForensicsData: Equatable {
    var audioBenchUrl = "https://good-palantir.vercel.app/forensics?tab=audio"

    static let empty = GoodForensicsData()

    static func parse(_ raw: [String: Any]?) -> GoodForensicsData {
        var data = GoodForensicsData()
        let url = gpString(raw?["audioBenchUrl"])
        if !url.isEmpty { data.audioBenchUrl = url }
        return data
    }
}

final class GoodForensicsStore: ObservableObject {
    static let shared = GoodForensicsStore()
    @Published var data: GoodForensicsData = .empty
    var onAction: (([String: Any]) -> Void)?

    func send(_ action: [String: Any]) { onAction?(action) }
}

// MARK: - Image lab

enum GoodImageLab {
    static func resized(_ image: UIImage, maxEdge: CGFloat) -> UIImage {
        let longest = max(image.size.width, image.size.height)
        if longest <= maxEdge { return image }
        let scale = maxEdge / longest
        let target = CGSize(width: max(1, image.size.width * scale), height: max(1, image.size.height * scale))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
    }

    static func pixels(_ image: UIImage) -> (data: [UInt8], width: Int, height: Int)? {
        let width = Int(image.size.width.rounded())
        let height = Int(image.size.height.rounded())
        guard width > 0, height > 0 else { return nil }
        var data = [UInt8](repeating: 0, count: width * height * 4)
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
        let ok = data.withUnsafeMutableBytes { pointer -> Bool in
            guard let context = CGContext(
                data: pointer.baseAddress,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: width * 4,
                space: colorSpace,
                bitmapInfo: bitmapInfo
            ) else { return false }
            UIGraphicsPushContext(context)
            image.draw(in: CGRect(x: 0, y: 0, width: width, height: height))
            UIGraphicsPopContext()
            return true
        }
        return ok ? (data, width, height) : nil
    }

    static func image(from data: [UInt8], width: Int, height: Int) -> UIImage? {
        let provider = CGDataProvider(data: Data(data) as CFData)
        let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)
        guard let provider, let cg = CGImage(
            width: width,
            height: height,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: bitmapInfo,
            provider: provider,
            decode: nil,
            shouldInterpolate: true,
            intent: .defaultIntent
        ) else { return nil }
        return UIImage(cgImage: cg)
    }

    static func histogram(_ image: UIImage) -> UIImage? {
        guard let source = pixels(resized(image, maxEdge: 400)) else { return nil }
        var bins = [Int](repeating: 0, count: 256)
        let data = source.data
        var index = 0
        while index + 3 < data.count {
            let luma = Int(0.299 * Double(data[index]) + 0.587 * Double(data[index + 1]) + 0.114 * Double(data[index + 2]))
            bins[min(255, max(0, luma))] += 1
            index += 4
        }
        let peak = max(bins.max() ?? 1, 1)
        let size = CGSize(width: 320, height: 170)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor(white: 0.97, alpha: 1).setFill()
            UIRectFill(CGRect(origin: .zero, size: size))
            let cg = context.cgContext
            cg.setFillColor(UIColor(white: 0.12, alpha: 1).cgColor)
            let barWidth = size.width / 256
            for (value, count) in bins.enumerated() where count > 0 {
                let height = CGFloat(count) / CGFloat(peak) * (size.height - 16)
                cg.fill(CGRect(x: CGFloat(value) * barWidth, y: size.height - height, width: max(1, barWidth), height: height))
            }
        }
    }

    static func ela(_ image: UIImage) -> UIImage? {
        let small = resized(image, maxEdge: 700)
        guard let jpeg = small.jpegData(compressionQuality: 0.72), let again = UIImage(data: jpeg),
              let a = pixels(small), let b = pixels(resized(again, maxEdge: 700)), a.width == b.width, a.height == b.height else {
            return nil
        }
        var out = [UInt8](repeating: 255, count: a.data.count)
        var index = 0
        while index + 3 < a.data.count {
            let dr = abs(Int(a.data[index]) - Int(b.data[index]))
            let dg = abs(Int(a.data[index + 1]) - Int(b.data[index + 1]))
            let db = abs(Int(a.data[index + 2]) - Int(b.data[index + 2]))
            let diff = min(255, (dr + dg + db) / 3 * 10)
            out[index] = UInt8(diff)
            out[index + 1] = UInt8(diff)
            out[index + 2] = UInt8(diff)
            out[index + 3] = 255
            index += 4
        }
        return GoodImageLab.image(from: out, width: a.width, height: a.height)
    }

    static func noise(_ image: UIImage) -> UIImage? {
        guard let source = pixels(resized(image, maxEdge: 400)) else { return nil }
        let width = source.width
        let height = source.height
        let data = source.data
        var luma = [Int](repeating: 0, count: width * height)
        for i in 0..<(width * height) {
            let p = i * 4
            luma[i] = Int(0.299 * Double(data[p]) + 0.587 * Double(data[p + 1]) + 0.114 * Double(data[p + 2]))
        }
        var out = [UInt8](repeating: 255, count: data.count)
        for y in 0..<height {
            for x in 0..<width {
                var sum = 0
                var count = 0
                for dy in -1...1 {
                    for dx in -1...1 {
                        let xx = min(max(x + dx, 0), width - 1)
                        let yy = min(max(y + dy, 0), height - 1)
                        sum += luma[yy * width + xx]
                        count += 1
                    }
                }
                let average = sum / max(count, 1)
                let residual = min(255, max(0, 128 + (luma[y * width + x] - average) * 5))
                let p = (y * width + x) * 4
                out[p] = UInt8(residual)
                out[p + 1] = UInt8(residual)
                out[p + 2] = UInt8(residual)
                out[p + 3] = 255
            }
        }
        return GoodImageLab.image(from: out, width: width, height: height)
    }

    static func cloneMap(_ image: UIImage) -> UIImage? {
        let small = resized(image, maxEdge: 240)
        guard let source = pixels(small) else { return nil }
        let width = source.width
        let height = source.height
        let data = source.data
        let block = 16
        if width < block || height < block { return nil }

        // The same grouping as the web bench: blocks with the same average
        // colour are clones, unless the colour repeats all over the picture
        // (a sky or a wall is texture, not a copy).
        var groups: [String: [CGPoint]] = [:]
        for y in stride(from: 0, to: height - block + 1, by: block) {
            for x in stride(from: 0, to: width - block + 1, by: block) {
                var r = 0
                var g = 0
                var b = 0
                var n = 0
                for yy in stride(from: 0, to: block, by: 2) {
                    for xx in stride(from: 0, to: block, by: 2) {
                        let i = ((y + yy) * width + (x + xx)) * 4
                        r += Int(data[i])
                        g += Int(data[i + 1])
                        b += Int(data[i + 2])
                        n += 1
                    }
                }
                let key = "\(Int(round(Double(r) / Double(n) / 6)))-\(Int(round(Double(g) / Double(n) / 6)))-\(Int(round(Double(b) / Double(n) / 6)))"
                groups[key, default: []].append(CGPoint(x: x, y: y))
            }
        }
        var hits: [CGPoint] = []
        for (_, list) in groups {
            if list.count < 2 || list.count > 16 { continue }
            hits.append(contentsOf: list)
            if hits.count >= 500 { break }
        }
        let size = small.size
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            small.draw(in: CGRect(origin: .zero, size: size))
            let cgContext = context.cgContext
            cgContext.setStrokeColor(UIColor.red.withAlphaComponent(0.9).cgColor)
            cgContext.setLineWidth(1.5)
            cgContext.setFillColor(UIColor.red.withAlphaComponent(0.22).cgColor)
            for point in hits.prefix(500) {
                let rect = CGRect(x: point.x, y: point.y, width: CGFloat(block), height: CGFloat(block))
                cgContext.fill(rect)
                cgContext.stroke(rect)
            }
        }
    }

    static func metadataRows(_ data: Data) -> [(String, String)] {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any] else {
            return [("metadata", "No EXIF or image tags were found.")]
        }
        var rows: [(String, String)] = []
        flatten(properties, prefix: "", into: &rows, depth: 0)
        rows.sort { $0.0.localizedCaseInsensitiveCompare($1.0) == .orderedAscending }
        return rows.isEmpty ? [("metadata", "No EXIF or image tags were found.")] : Array(rows.prefix(100))
    }

    private static func flatten(_ value: Any, prefix: String, into rows: inout [(String, String)], depth: Int) {
        if depth > 3 || rows.count >= 140 { return }
        if let dict = value as? [String: Any] {
            for key in dict.keys.sorted() {
                let label = prefix.isEmpty ? key : "\(prefix).\(key)"
                flatten(dict[key] as Any, prefix: label, into: &rows, depth: depth + 1)
            }
            return
        }
        if let array = value as? [Any] {
            for (index, item) in array.prefix(12).enumerated() {
                flatten(item, prefix: "\(prefix)[\(index)]", into: &rows, depth: depth + 1)
            }
            return
        }
        let text = "\(value)"
        if text.count <= 300, !prefix.isEmpty {
            rows.append((prefix, text))
        }
    }

    static func jpegRows(_ data: Data) -> [(String, String)] {
        let bytes = [UInt8](data)
        guard bytes.count > 4, bytes[0] == 0xFF, bytes[1] == 0xD8 else {
            return [("jpeg", "This is not a JPEG file. Only JPEG structure can be read.")]
        }
        let names: [UInt8: String] = [
            0xC0: "SOF0 Baseline", 0xC1: "SOF1 Extended", 0xC2: "SOF2 Progressive",
            0xC4: "DHT Huffman", 0xD8: "SOI Start", 0xD9: "EOI End", 0xDA: "SOS Scan",
            0xDB: "DQT Quantization", 0xDD: "DRI Restart", 0xE0: "APP0 JFIF",
            0xE1: "APP1 EXIF or XMP", 0xE2: "APP2 ICC", 0xED: "APP13 IPTC",
            0xEE: "APP14 Adobe", 0xFE: "COM Comment",
        ]
        var rows: [(String, String)] = []
        var index = 2
        while index + 3 < bytes.count && rows.count < 80 {
            if bytes[index] != 0xFF { index += 1; continue }
            var marker = bytes[index + 1]
            if marker == 0xFF { index += 1; continue }
            if marker == 0xD9 { rows.append(("EOI End", "offset \(index)")); break }
            if marker == 0xDA {
                rows.append(("SOS Scan", "offset \(index), image data follows"))
                break
            }
            let length = (Int(bytes[index + 2]) << 8) | Int(bytes[index + 3])
            let name = names[marker] ?? String(format: "Marker 0xFF%02X", marker)
            var detail = "offset \(index), \(length) bytes"
            if (0xC0...0xC2).contains(marker), index + 9 < bytes.count {
                let height = (Int(bytes[index + 5]) << 8) | Int(bytes[index + 6])
                let width = (Int(bytes[index + 7]) << 8) | Int(bytes[index + 8])
                detail += ", \(width)×\(height)"
            }
            rows.append((name, detail))
            if length < 2 { break }
            index += 2 + length
        }
        return rows
    }
}

// MARK: - Forensics page

struct GoodForensicsRoot: View {
    @ObservedObject var store: GoodForensicsStore
    let onClose: () -> Void
    @AppStorage("goodpalantir.forensics.tool.v1") private var tool = 0
    @State private var photoItem: PhotosPickerItem?
    @State private var showFileImporter = false
    @State private var image: UIImage?
    @State private var fileName = ""
    @State private var byteCount = 0
    @State private var outputImage: UIImage?
    @State private var rows: [(String, String)] = []
    @State private var zoom: CGFloat = 2
    @State private var busy = false
    @State private var message = ""
    @FocusState private var focused: Bool

    private let tools = ["Magnifier", "Clone map", "Error level", "Noise", "Histogram", "Metadata", "JPEG"]

    var body: some View {
        ZStack {
            GoodStyle.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                GoodTopBar(title: "Media Forensics", subtitle: "Image and metadata tools", onDone: { onClose() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(spacing: 8) {
                            PhotosPicker(selection: $photoItem, matching: .images) {
                                Label("Choose photo", systemImage: "photo.on.rectangle")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(.white)
                                    .frame(maxWidth: .infinity, minHeight: 44)
                                    .background(GoodStyle.blue)
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                            Button {
                                showFileImporter = true
                            } label: {
                                Label("Choose file", systemImage: "folder")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(GoodStyle.ink)
                                    .frame(maxWidth: .infinity, minHeight: 44)
                                    .background(GoodStyle.card2)
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                        }
                        GoodSegmentedBar(items: tools, selection: $tool)
                            .onChange(of: tool) { _ in refresh() }
                        if !message.isEmpty {
                            Text(message)
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(GoodStyle.amber)
                        }
                        if let image {
                            preview(image)
                        } else {
                            Text("Pick a photo or an image file. Files stay on this phone. Audio files open the waveform and spectrogram bench in the in-app browser.")
                                .font(.system(size: 14))
                                .foregroundStyle(GoodStyle.dim)
                                .lineSpacing(3)
                                .padding(.top, 4)
                        }
                        if !rows.isEmpty {
                            GoodGroupCard {
                                VStack(alignment: .leading, spacing: 0) {
                                    ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(row.0)
                                                .font(.system(size: 11, weight: .semibold))
                                                .foregroundStyle(GoodStyle.dim)
                                            Text(row.1)
                                                .font(.system(size: 13, design: .monospaced))
                                                .foregroundStyle(GoodStyle.ink)
                                                .textSelection(.enabled)
                                        }
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 7)
                                        if index < rows.count - 1 { GoodSettingsDivider() }
                                    }
                                }
                                .padding(.vertical, 4)
                            }
                        }
                        GoodSecondaryButton(title: "Audio bench: waveform and spectrogram", symbol: "waveform") {
                            GoodLinks.open(store.data.audioBenchUrl)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .padding(.bottom, 32)
                }
            }
        }
        .fileImporter(isPresented: $showFileImporter, allowedContentTypes: [.image, .audio], allowsMultipleSelection: false) { result in
            guard case .success(let urls) = result, let url = urls.first else { return }
            let didStart = url.startAccessingSecurityScopedResource()
            let data = try? Data(contentsOf: url)
            if didStart { url.stopAccessingSecurityScopedResource() }
            guard let data else {
                message = "That file could not be read."
                return
            }
            let type = UTType(filenameExtension: url.pathExtension.lowercased())
            if type?.conforms(to: .audio) == true || url.pathExtension.lowercased() == "wav" || url.pathExtension.lowercased() == "mp3" || url.pathExtension.lowercased() == "m4a" {
                message = "Audio opens in the Audio bench at the bottom of this page."
                GoodLinks.open(store.data.audioBenchUrl)
                rows = []
                return
            }
            if let picture = UIImage(data: data) {
                load(picture, name: url.lastPathComponent, bytes: data.count, raw: data)
            } else {
                message = "That file is not an image this phone can read."
            }
        }
        .onChange(of: photoItem) { item in
            guard let item else { return }
            busy = true
            Task {
                let data = try? await item.loadTransferable(type: Data.self)
                await MainActor.run {
                    busy = false
                    if let data, let picture = UIImage(data: data) {
                        load(picture, name: "Photo", bytes: data.count, raw: data)
                    } else {
                        message = "That photo could not be opened."
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func preview(_ image: UIImage) -> some View {
        if tool == 5 || tool == 6 {
            EmptyView()
        } else if tool == 0 {
            VStack(alignment: .leading, spacing: 8) {
                Text("\(fileName) · \(Int(image.size.width))×\(Int(image.size.height)) · \(ByteCountFormatter.string(fromByteCount: Int64(byteCount), countStyle: .file))")
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                GeometryReader { proxy in
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .scaleEffect(zoom)
                        .frame(width: proxy.size.width, height: proxy.size.height)
                        .clipped()
                }
                .frame(height: 320)
                .background(GoodStyle.card2)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                HStack(spacing: 8) {
                    Text("Zoom \(String(format: "%.1f", zoom))×")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(GoodStyle.dim)
                        .frame(width: 74, alignment: .leading)
                    Slider(value: $zoom, in: 1...8)
                        .tint(GoodStyle.blue)
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 8) {
                Text("\(fileName) · \(Int(image.size.width))×\(Int(image.size.height))")
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                Group {
                    if let outputImage {
                        Image(uiImage: outputImage)
                            .resizable()
                            .scaledToFit()
                    } else if busy {
                        ProgressView().tint(GoodStyle.blue)
                    } else {
                        Text("Nothing to show for this tool yet.")
                            .font(.system(size: 13))
                            .foregroundStyle(GoodStyle.dim)
                            .padding()
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 220)
                .padding(8)
                .background(GoodStyle.card2)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GoodStyle.line, lineWidth: 1))
                Text(toolNote)
                    .font(.system(size: 12))
                    .foregroundStyle(GoodStyle.dim)
                    .lineSpacing(2)
            }
        }
    }

    private var toolNote: String {
        switch tool {
        case 1: return "Clone map marks matching blocks in red. Matching colour blocks can be repeated texture as well as copies."
        case 2: return "Error level analysis recompresses the image at 72 percent and shows where the difference is strongest."
        case 3: return "Noise residual subtracts the local average, so edited patches stand out from the camera noise."
        case 4: return "Histogram of brightness across the image."
        default: return ""
        }
    }

    private func load(_ picture: UIImage, name: String, bytes: Int, raw: Data) {
        message = ""
        image = picture
        fileName = name
        byteCount = bytes
        outputImage = nil
        rows = []
        if tool == 5 {
            rows = GoodImageLab.metadataRows(raw)
        } else if tool == 6 {
            rows = GoodImageLab.jpegRows(raw)
        } else {
            refresh()
        }
    }

    private func refresh() {
        guard let image else {
            rows = []
            outputImage = nil
            return
        }
        message = ""
        switch tool {
        case 5, 6:
            outputImage = nil
        case 1:
            outputImage = GoodImageLab.cloneMap(image)
        case 2:
            outputImage = GoodImageLab.ela(image)
        case 3:
            outputImage = GoodImageLab.noise(image)
        case 4:
            outputImage = GoodImageLab.histogram(image)
        default:
            outputImage = nil
        }
    }
}
