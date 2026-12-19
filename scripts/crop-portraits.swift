// Run from the repository root. Optional character IDs limit which square crops are regenerated.
import CoreGraphics
import CoreML
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

struct Artwork: Decodable {
    let portraits: [String: Portrait]
}

struct Portrait: Decodable {
    let path: String
    let kind: String
}

func number(_ value: CGFloat) -> String {
    String(format: "%.3f", Double(value))
}

func box(_ rect: CGRect) -> String {
    [rect.midX, rect.midY, rect.width, rect.height].map(number).joined(separator: " ")
}

// Find the photograph inside scans with nearly white framing.
func contentBounds(_ image: CGImage) -> CGRect {
    let width = image.width
    let height = image.height
    let full = CGRect(x: 0, y: 0, width: width, height: height)
    guard let buffer = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                 bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                                 bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
          let pixels = buffer.data?.assumingMemoryBound(to: UInt8.self) else { return full }
    buffer.draw(image, in: full)
    func white(_ x: Int, _ y: Int) -> Bool {
        let index = (y * width + x) * 4
        let red = Int(pixels[index]), green = Int(pixels[index + 1]), blue = Int(pixels[index + 2])
        return min(red, green, blue) >= 240 && max(red, green, blue) - min(red, green, blue) <= 12
    }
    func border(_ length: Int, _ samples: Int, _ point: (Int, Int) -> (Int, Int)) -> Int {
        let step = max(1, samples / 240)
        let values = stride(from: 0, to: samples, by: step)
        let maxDark = Double((samples + step - 1) / step) * 0.035
        for edge in 0..<(length / 3) {
            let dark = values.reduce(0) { count, along in
                let (x, y) = point(edge, along)
                return count + (white(x, y) ? 0 : 1)
            }
            if Double(dark) > maxDark { return edge }
        }
        return length / 3
    }
    let top = border(height, width) { ($1, $0) }
    let bottom = border(height, width) { ($1, height - 1 - $0) }
    let left = border(width, height) { ($0, $1) }
    let right = border(width, height) { (width - 1 - $0, $1) }
    return CGRect(x: left, y: top, width: width - left - right, height: height - top - bottom)
}

func detect(_ image: CGImage, with landmarks: Bool) throws -> [CGRect] {
    let request: VNRequest = landmarks ? VNDetectFaceLandmarksRequest() : VNDetectFaceRectanglesRequest()
    if #available(macOS 14.0, *) {
        for (stage, devices) in try request.supportedComputeStageDevices {
            request.setComputeDevice(devices.first { if case .cpu = $0 { true } else { false } }, for: stage)
        }
    }
    try VNImageRequestHandler(cgImage: image, orientation: .up).perform([request])
    return (request.results as? [VNFaceObservation] ?? []).map { result in
        // Vision measures from the bottom. The crop and manual overrides measure from the top.
        let face = result.boundingBox
        return CGRect(x: face.minX, y: 1 - face.maxY, width: face.width, height: face.height)
    }
}

// Favor prominent faces near the center when a photo includes several people.
func faceScore(_ face: CGRect) -> Double {
    let offset = pow(face.midX - 0.5, 2) + pow(face.midY - 0.42, 2)
    return face.width * face.height / (1 + 4 * offset)
}

func pixelFace(_ face: CGRect, in image: CGImage) -> CGRect {
    let scale = CGAffineTransform(scaleX: CGFloat(image.width), y: CGFloat(image.height))
    return face.applying(scale)
}

func square(around face: CGRect, within bounds: CGRect, margin: CGFloat) -> CGRect {
    let side = (max(face.width, face.height) / (1 - 2 * margin)).rounded(.up)
    // A face near the edge can require extending the canvas to preserve its framing.
    if side > min(bounds.width, bounds.height) {
        return CGRect(x: (face.midX - side / 2).rounded(), y: (face.midY - side / 2).rounded(),
                      width: side, height: side)
    }
    let x = min(max((face.midX - side / 2).rounded(), bounds.minX), bounds.maxX - side)
    let y = min(max((face.midY - side / 2).rounded(), bounds.minY), bounds.maxY - side)
    return CGRect(x: x, y: y, width: side, height: side)
}

func exportSquare(_ image: CGImage, at crop: CGRect, within content: CGRect, to url: URL) throws {
    let box = crop.intersection(content)
    let resolution = Int(min(crop.width, 640))
    let factor = CGFloat(resolution) / crop.width
    guard let source = image.cropping(to: box),
          let context = CGContext(data: nil, width: resolution, height: resolution, bitsPerComponent: 8,
                                  bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
          let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
    else { throw CocoaError(.fileWriteUnknown, userInfo: [NSURLErrorKey: url]) }
    context.setFillColor(red: 0.07, green: 0.09, blue: 0.12, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: resolution, height: resolution))
    context.interpolationQuality = .high
    context.draw(source, in: CGRect(x: (box.minX - crop.minX) * factor, y: (crop.maxY - box.maxY) * factor,
                                    width: box.width * factor, height: box.height * factor))
    guard let result = context.makeImage() else { throw CocoaError(.fileWriteUnknown) }
    CGImageDestinationAddImage(destination, result, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
}

// Optional overrides give a reviewed center x/y and width/height, normalized from the top-left.
let publicFolder = URL(fileURLWithPath: "public", isDirectory: true)
let artwork = try JSONDecoder().decode(Artwork.self, from: Data(contentsOf: publicFolder.appending(path: "data/artwork.json")))
let overrides = try JSONDecoder().decode([String: [CGFloat]].self,
    from: Data(contentsOf: URL(fileURLWithPath: "scripts/portrait-face-overrides.json")))
let outputPath = "assets/portraits-face-cropped"
let output = publicFolder.appending(path: outputPath, directoryHint: .isDirectory)
try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
let requested = Set(CommandLine.arguments.dropFirst())
var failures = 0

for (id, portrait) in artwork.portraits.sorted(by: { Int($0.key)! < Int($1.key)! }) {
    guard portrait.kind == "photo", requested.isEmpty || requested.contains(id) else { continue }
    let url = publicFolder.appending(path: portrait.path)
    do {
        guard let input = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(input, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 2400,
              ] as CFDictionary) else { throw CocoaError(.fileReadCorruptFile, userInfo: [NSURLErrorKey: url]) }
        let faces = if overrides[id] == nil { try detect(image, with: false) } else { [] as [CGRect] }
        let candidates = if faces.isEmpty && overrides[id] == nil { try detect(image, with: true) } else { faces }
        let override = overrides[id].map { (frame: [CGFloat]) in
            CGRect(x: frame[0] - frame[2] / 2, y: frame[1] - frame[3] / 2, width: frame[2], height: frame[3])
        }
        guard let chosen = override ?? candidates.max(by: { faceScore($0) < faceScore($1) }) else {
            print("\(id) missing")
            failures += 1
            continue
        }
        let content = contentBounds(image)
        let frame = square(around: pixelFace(chosen, in: image), within: content, margin: 0.1)
        try exportSquare(image, at: frame, within: content, to: output.appending(path: "\(id).jpg"))
        let method = override != nil ? "reviewed" : "detected:\(candidates.count)"
        let alternatives = candidates.filter { $0 != chosen }.map(box)
        print((["\(id) \(method) \(box(chosen))"] + alternatives).joined(separator: " | "))
    } catch {
        print("\(id) error \(error)")
        failures += 1
    }
}
if failures > 0 { exit(EXIT_FAILURE) }
