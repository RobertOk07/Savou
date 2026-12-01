import AVFoundation
import Vision

// Advisory preview analysis only. Photo capture and backend OCR do not consume its results.
final class SavouPreviewGuidance: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  private static let sampleInterval = 0.25
  private static let minimumFill = 0.27
  private static let maximumMotion = 0.13
  private static let minimumLight = 0.30
  private static let minimumDetail = 0.016
  private static let maximumTilt = 1.65
  private static let framingAllowance = 0.11
  private static let imageBounds = CGRect(x: 0, y: 0, width: 1, height: 1)
  private static let evidenceWindow = 0.75
  private static let readyCueGrace = 0.55
  private static let header = try! NSRegularExpression(pattern: #"^\s*(?:energ(?:y|ie|ia|i|g)?|enerq|enea[gq]|eneg)[\W0-9]{0,7}(?:[!?*]\s*[a-z]{1,3}[.?!]*)?$"#, options: .caseInsensitive)
  private static let readingDigits = try! NSRegularExpression(pattern: #"^\s*\d{2,4}"#)
  private static let energy = try! NSRegularExpression(pattern: #"k\s*[wv]\s*h|\b(?:hdr|sdr)\b"#, options: .caseInsensitive)
  private static let power = try! NSRegularExpression(pattern: #"\d{2,4}\s*w\b"#, options: .caseInsensitive)
  private static let voltage = try! NSRegularExpression(pattern: #"\d{2,3}\s*v\b"#, options: .caseInsensitive)
  private static let frequency = try! NSRegularExpression(pattern: #"[56]0\s*hz"#, options: .caseInsensitive)
  private static let marking = try! NSRegularExpression(pattern: #"\b(?:rated|input|model|serial|ip\d{2})\b"#, options: .caseInsensitive)

  private struct Cues: OptionSet {
    let rawValue: Int
    static let header = Cues(rawValue: 1 << 0)
    static let energy = Cues(rawValue: 1 << 1)
    static let scale = Cues(rawValue: 1 << 2)
    static let power = Cues(rawValue: 1 << 3)
    static let voltage = Cues(rawValue: 1 << 4)
    static let frequency = Cues(rawValue: 1 << 5)
    static let marking = Cues(rawValue: 1 << 6)
    static let structure = Cues(rawValue: 1 << 7)
    static let readingLayout = Cues(rawValue: 1 << 8)

    var names: [String] {
      [(Self.header, "header"), (.energy, "energy"), (.scale, "scale"), (.power, "power"),
       (.voltage, "voltage"), (.frequency, "frequency"), (.marking, "marking"), (.structure, "structure"),
       (.readingLayout, "reading below scale")]
        .compactMap { contains($0.0) ? $0.1 : nil }
    }

    var indicatesLabel: Bool {
      (contains(.scale) && !intersection([.header, .energy, .readingLayout]).isEmpty)
        || contains([.header, .energy, .structure])
        || (contains(.structure) && (contains([.voltage, .frequency])
          || (contains(.power) && !intersection([.voltage, .frequency, .marking]).isEmpty)))
    }
  }

  private struct Evidence {
    let time: Double
    let cues: Cues
  }

  private struct Region {
    let boundary: Boundary
    let cues: Cues
    let score: Double
    let lines: Int
    let sizeMeasuredFromOutline: Bool
  }

  private static func matches(_ pattern: NSRegularExpression, _ text: String) -> Bool {
    pattern.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
  }

  private struct Boundary {
    let topLeft: CGPoint
    let topRight: CGPoint
    let bottomLeft: CGPoint
    let bottomRight: CGPoint

    init(_ observation: VNRectangleObservation) {
      topLeft = observation.topLeft; topRight = observation.topRight
      bottomLeft = observation.bottomLeft; bottomRight = observation.bottomRight
    }

    init(bounds: CGRect) {
      self.init([CGPoint(x: bounds.minX, y: bounds.maxY), CGPoint(x: bounds.maxX, y: bounds.maxY),
                 CGPoint(x: bounds.minX, y: bounds.minY), CGPoint(x: bounds.maxX, y: bounds.minY)])
    }

    init(_ corners: [CGPoint]) {
      topLeft = corners[0]; topRight = corners[1]
      bottomLeft = corners[2]; bottomRight = corners[3]
    }

    var bounds: CGRect {
      let points = [topLeft, topRight, bottomLeft, bottomRight]
      let xs = points.map(\.x), ys = points.map(\.y)
      return CGRect(x: xs.min()!, y: ys.min()!, width: xs.max()! - xs.min()!, height: ys.max()! - ys.min()!)
    }

    func point(_ u: Double, _ v: Double) -> CGPoint {
      let left = CGPoint(x: topLeft.x * (1-v) + bottomLeft.x * v, y: topLeft.y * (1-v) + bottomLeft.y * v)
      let right = CGPoint(x: topRight.x * (1-v) + bottomRight.x * v, y: topRight.y * (1-v) + bottomRight.y * v)
      return CGPoint(x: left.x * (1-u) + right.x * u, y: left.y * (1-u) + right.y * u)
    }
  }

  // Coordinates are normalized with origin at bottom left.
  static func framingAction(_ box: CGRect, in guide: CGRect) -> String? {
    // The corners are an aiming aid. Only intervene for substantial overflow
    // or when the detected label approaches an actual image or preview edge.
    let safeArea = guide.insetBy(dx: -guide.width * framingAllowance, dy: -guide.height * framingAllowance)
      .intersection(imageBounds.insetBy(dx: 0.02, dy: 0.02))
    if box.width > safeArea.width || box.height > safeArea.height { return "farther" }
    let overflow = [(safeArea.minX - box.minX, "right"), (box.maxX - safeArea.maxX, "left"),
                    (safeArea.minY - box.minY, "up"), (box.maxY - safeArea.maxY, "down")]
    return overflow.filter { $0.0 > 0 }.max(by: { $0.0 < $1.0 })?.1
  }

  let queue = DispatchQueue(label: "savou.preview-guidance", qos: .utility)
  private let emit: (String, CGRect?, [String: Any]) -> Void
  private let geometry = NSLock()
  private var metadataGuide: CGRect = .null
  private var previousGuide: CGRect = .null
  private var lastFrame = -Double.infinity
  private var lastEmit = -Double.infinity
  private var previous: CGRect?
  private var trackOrigin: CGRect?
  private var evidence: [Evidence] = []
  private var lastQualifiedQuality: Double?
  private var previousFrameSize: CGSize = .zero

  private func clearEvidence() {
    previous = nil
    trackOrigin = nil
    lastQualifiedQuality = nil
    evidence.removeAll(keepingCapacity: true)
  }
  private var pending = "position"
  private var streak = 0
  private var published = "position"

  init(emit: @escaping (String, CGRect?, [String: Any]) -> Void) {
    self.emit = emit
  }

  func setGuide(_ guide: CGRect) {
    geometry.lock()
    metadataGuide = guide
    geometry.unlock()
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    let time = CMSampleBufferGetPresentationTimeStamp(sampleBuffer).seconds
    guard let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    geometry.lock()
    let metadata = metadataGuide
    geometry.unlock()
    guard !metadata.isNull, metadata.width > 0, metadata.height > 0 else { return }
    let full = output.outputRectConverted(fromMetadataOutputRect: CGRect(x: 0, y: 0, width: 1, height: 1))
    let rect = output.outputRectConverted(fromMetadataOutputRect: metadata)
    guard full.width > 0, full.height > 0 else { return }
    let guide = CGRect(x: (rect.minX - full.minX) / full.width, y: (full.maxY - rect.maxY) / full.height,
                       width: rect.width / full.width, height: rect.height / full.height)
    analyse(pixels, guide: guide, time: time) { bounds in
      output.metadataOutputRectConverted(fromOutputRect: CGRect(
        x: full.minX + bounds.minX * full.width, y: full.minY + (1 - bounds.maxY) * full.height,
        width: bounds.width * full.width, height: bounds.height * full.height))
    }
  }

  // Vision coordinates: normalized, origin bottom left, in the oriented analysis output.
  func analyse(_ pixels: CVPixelBuffer, guide: CGRect, time: Double, toMetadata: (CGRect) -> CGRect = { $0 }) {
    guard time.isFinite, time - lastFrame >= Self.sampleInterval, guide.width > 0, guide.height > 0 else { return }
    let frameSize = CGSize(width: CVPixelBufferGetWidth(pixels), height: CVPixelBufferGetHeight(pixels))
    if time - lastFrame > Self.evidenceWindow || previousFrameSize != frameSize || Self.drift(guide, previousGuide) > 0.035 {
      clearEvidence()
      streak = 0
      lastEmit = -Double.infinity
    }
    previousFrameSize = frameSize
    previousGuide = guide
    lastFrame = time
    let started = CFAbsoluteTimeGetCurrent()
    let unit = Self.imageBounds
    let region = guide.insetBy(dx: -guide.width * 0.14, dy: -guide.height * 0.14).intersection(unit)
    let rectangle = VNDetectRectanglesRequest()
    rectangle.regionOfInterest = region
    rectangle.maximumObservations = 8
    rectangle.minimumConfidence = 0.60
    rectangle.minimumSize = 0.10
    rectangle.minimumAspectRatio = 0.24
    rectangle.quadratureTolerance = 35
    let handler = VNImageRequestHandler(cvPixelBuffer: pixels, options: [:])

    func show(_ status: String, _ stage: String, _ reason: String, _ box: CGRect? = nil,
              _ metrics: [String: Any] = [:]) {
      var diagnostic = metrics
      let duration = (CFAbsoluteTimeGetCurrent() - started) * 1000
      let late = duration > 220
      if late { clearEvidence() }
      diagnostic["reason"] = late ? "analysis too old" : reason
      diagnostic["stage"] = late ? "latency" : stage
      diagnostic["candidate"] = late ? "position" : status
      diagnostic["processingMs"] = duration
      diagnostic["frameWidth"] = Int(frameSize.width)
      diagnostic["frameHeight"] = Int(frameSize.height)
      diagnostic["guide"] = [guide.minX, guide.minY, guide.width, guide.height]
      diagnostic["thresholds"] = ["fill": Self.minimumFill, "motion": Self.maximumMotion, "light": Self.minimumLight,
                                   "detail": Self.minimumDetail, "tilt": Self.maximumTilt]
      publish(late ? "position" : status, time: time, box: box.map(toMetadata), diagnostic: diagnostic)
    }

    let text = VNRecognizeTextRequest()
    text.recognitionLevel = .fast
    text.usesLanguageCorrection = false
    text.minimumTextHeight = 0.012
    text.regionOfInterest = region
    try? handler.perform([rectangle, text])
    let lines = (text.results ?? []).compactMap { observation -> (box: CGRect, cues: Cues, startsWithDigits: Bool)? in
      guard let candidate = observation.topCandidates(1).first, candidate.confidence >= 0.42 else { return nil }
      var cues: Cues = []
      for (expression, cue) in [(Self.header, Cues.header), (Self.energy, .energy), (Self.power, .power),
                                (Self.voltage, .voltage), (Self.frequency, .frequency), (Self.marking, .marking)]
        where Self.matches(expression, candidate.string) { cues.insert(cue) }
      return (observation.boundingBox, cues, Self.matches(Self.readingDigits, candidate.string))
    }

    // Keep geometric candidates with incomplete evidence so a later frame can
    // corroborate them. A structured region or colour pattern alone is never Ready.
    var boundaries = (rectangle.results ?? []).map(Boundary.init)
    for (headerBox, cues, _) in lines where cues.contains(.header) {
      // Bright label paper can be isolated even when Vision misses its outline.
      let height = min(region.height, max(headerBox.width * 3, headerBox.height * 12))
      let probe = CGRect(x: headerBox.minX - headerBox.width * 0.75, y: headerBox.maxY - height,
                         width: headerBox.width * 2.65, height: height + headerBox.height * 2)
      let visibleProbe = probe.intersection(region)
      if !visibleProbe.isEmpty { boundaries.append(Boundary(bounds: visibleProbe)) }
    }
    if boundaries.isEmpty {
      for (reading, cues, _) in lines where cues.contains(.energy) {
        // The consumption line can anchor a search for the surrounding label
        // when neither its outline nor its heading was independently detected.
        let height = min(region.height, max(reading.width * 3, reading.height * 12))
        let width = min(region.width, reading.width * 2.6)
        let probe = CGRect(x: reading.midX - width * 0.5, y: reading.midY - height * 0.30,
                           width: width, height: height).intersection(region)
        if !probe.isEmpty { boundaries.append(Boundary(bounds: probe)) }
      }
    }
    if let last = previous {
      // Re-evaluate a known area in the current frame. Its previous cues alone
      // cannot keep a track or make a new frame Ready.
      boundaries.append(Boundary(bounds: last))
    }
    var candidates = boundaries.enumerated().compactMap { index, outline -> Region? in
      let synthetic = index >= (rectangle.results?.count ?? 0)
      let paper = Self.paperBoundary(pixels, in: outline)
      if synthetic && paper == nil { return nil }
      let boundary = paper?.0 ?? outline
      let box = boundary.bounds
      let nearby = lines.filter { box.contains(CGPoint(x: $0.0.midX, y: $0.0.midY)) }
      var cues = nearby.reduce(into: Cues()) { $0.formUnion($1.1) }
      if nearby.count >= 2 || paper != nil && !cues.isEmpty { cues.insert(.structure) }
      if let scaleEnd = Self.energyScaleEnd(pixels, in: boundary) {
        cues.insert(.scale)
        let bottomOfScale = boundary.point(0.30, scaleEnd).y
        // A separate, visible figure below ordered bands corroborates the
        // standard layout even when its printed unit is too small for preview OCR.
        if paper != nil && nearby.contains(where: { line in
          line.startsWithDigits && line.box.midY < bottomOfScale - box.height * 0.025
            && line.box.midY > box.minY + box.height * 0.10
            && abs(line.box.midX - box.midX) < box.width * 0.40
        }) { cues.insert(.readingLayout) }
      }
      let identity = cues.subtracting(.structure)
      guard !identity.isEmpty else { return nil }
      let overlap = previous.map { Self.overlap($0, box) } ?? 0
      let score = Double(identity.rawValue.nonzeroBitCount) * 0.25 + (cues.indicatesLabel ? 0.6 : 0)
        + (paper == nil ? 0 : 0.18) + overlap * 0.22 - Self.drift(box, guide) * 0.30
      return Region(boundary: boundary, cues: cues, score: score, lines: nearby.count, sizeMeasuredFromOutline: !synthetic)
    }
    // Closely grouped label text also provides a region on labels whose
    // edges cannot be separated from the background.
    for (origin, cues, _) in lines where !cues.intersection([.energy, .power, .voltage, .frequency]).isEmpty {
      let nearby = lines.filter {
        !($0.1.isEmpty) && abs($0.0.midX - origin.midX) < guide.width * 0.30
          && abs($0.0.midY - origin.midY) < guide.height * 0.70
      }
      let flags = nearby.reduce(into: Cues.structure) { $0.formUnion($1.1) }
      guard flags.indicatesLabel else { continue }
      let box = nearby.reduce(origin) { $0.union($1.0) }.insetBy(dx: -0.018, dy: -0.022)
      candidates.append(Region(boundary: Boundary(bounds: box), cues: flags, score: 0.88, lines: nearby.count, sizeMeasuredFromOutline: false))
    }
    candidates.sort { $0.score > $1.score }

    guard let selected = candidates.first else {
      clearEvidence()
      let observed = lines.reduce(into: Cues()) { $0.formUnion($1.1) }
      show("position", "evidence", "no supported label region", nil, ["frameCues": observed.names])
      return
    }
    let box = selected.boundary.bounds
    if candidates.dropFirst().contains(where: {
      $0.cues.indicatesLabel && selected.score - $0.score < 0.14 && Self.overlap($0.boundary.bounds, box) < 0.10
    }) {
      clearEvidence()
      show("position", "evidence", "competing label regions", box)
      return
    }

    let prior = previous
    let size = max(0.12, max(box.width, box.height))
    // Changes in the proposed rectangle's height can be detector jitter.
    // Only use displacement of a still-overlapping region as evidence of motion.
    let overlap = prior.map { Self.overlap($0, box) } ?? 0
    let displacement = prior.map { Self.centreDistance($0, box) / size } ?? 0
    let cumulative = trackOrigin.map { Self.centreDistance($0, box) / size } ?? 0
    let lostTrack = prior != nil && overlap < 0.60
    let motion = !lostTrack && max(displacement, cumulative) > Self.maximumMotion
    if lostTrack || motion { clearEvidence() }
    if trackOrigin == nil { trackOrigin = box }
    previous = box
    evidence.removeAll { time - $0.time > Self.evidenceWindow }
    evidence.append(Evidence(time: time, cues: selected.cues))
    let combined = evidence.reduce(into: Cues()) { $0.formUnion($1.cues) }
    let fill = max(box.width / guide.width, box.height / guide.height)
    let tilt = Self.perspectiveRatio(selected.boundary, width: Int(frameSize.width), height: Int(frameSize.height))
    var metrics: [String: Any] = ["frameCues": selected.cues.names, "windowCues": combined.names,
      "evidenceAgeMs": (time - (evidence.first?.time ?? time)) * 1000, "evidenceSamples": evidence.count,
      "regionWidth": box.width, "regionHeight": box.height, "lines": selected.lines,
      "fill": fill, "motion": displacement, "trackOverlap": overlap, "tilt": tilt]
    guard let visual = Self.measure(pixels, in: selected.boundary) else {
      clearEvidence()
      show("position", "quality", "quality measurement unavailable", box, metrics)
      return
    }
    metrics["light"] = visual.brightness
    metrics["detail"] = visual.sharpness
    let qualifies = combined.indicatesLabel
    let graceAge = lastQualifiedQuality.map { time - $0 }
    let holdReady = !qualifies && published == "ready" && overlap >= 0.65 && !lostTrack && !motion
      && graceAge.map { $0 <= Self.readyCueGrace } == true
    if let graceAge { metrics["qualityEvidenceAgeMs"] = graceAge * 1000 }
    guard qualifies || holdReady else {
      show("position", "evidence", "label cues incomplete", box, metrics)
      return
    }
    if let adjustment = Self.framingAction(box, in: guide) {
      clearEvidence()
      show(adjustment, "quality", "label approaches framing limit", box, metrics)
    } else if motion {
      show("steady", "tracking", "tracked label centre moved", box, metrics)
    } else if fill < Self.minimumFill && selected.sizeMeasuredFromOutline {
      lastQualifiedQuality = nil
      show("closer", "quality", "detected label outline occupies little of guide", box, metrics)
    } else if visual.brightness < Self.minimumLight {
      lastQualifiedQuality = nil
      show("light", "quality", "dark label interior", box, metrics)
    } else if visual.sharpness < Self.minimumDetail {
      lastQualifiedQuality = nil
      // Soft detail alone does not establish that the phone is moving.
      show("position", "quality", "insufficient local detail", box, metrics)
    } else if evidence.count < 2 {
      show("position", "tracking", "waiting for a fresh matching sample", box, metrics)
    } else {
      if qualifies { lastQualifiedQuality = time }
      show("ready", "ready", holdReady ? "retained Ready through cue dropout" : "tracked label with usable capture quality", box, metrics)
    }
  }

  private static func centreDistance(_ a: CGRect, _ b: CGRect) -> Double {
    hypot(a.midX - b.midX, a.midY - b.midY)
  }

  private static func overlap(_ a: CGRect, _ b: CGRect) -> Double {
    let shared = a.intersection(b)
    guard !shared.isNull else { return 0 }
    let area = shared.width * shared.height
    return area / (a.width * a.height + b.width * b.height - area)
  }

  // Look for the ordered green, yellow and red bands crossing a shared
  // column in the left portion of a proposed label. Sample native YUV directly.
  private static func energyScaleEnd(_ pixels: CVPixelBuffer, in label: Boundary) -> Double? {
    guard CVPixelBufferGetPlaneCount(pixels) == 2,
          CVPixelBufferLockBaseAddress(pixels, .readOnly) == kCVReturnSuccess else { return nil }
    defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
    guard let chroma = CVPixelBufferGetBaseAddressOfPlane(pixels, 1) else { return nil }
    let bytes = chroma.assumingMemoryBound(to: UInt8.self)
    let width = CVPixelBufferGetWidthOfPlane(pixels, 1)
    let height = CVPixelBufferGetHeightOfPlane(pixels, 1)
    let stride = CVPixelBufferGetBytesPerRowOfPlane(pixels, 1)
    for column in [0.11, 0.19, 0.27, 0.35, 0.43] {
      var order = 0
      var hits = 0
      for row in 4..<54 {
        let point = label.point(column, Double(row) / 60)
        let x = min(width - 1, max(0, Int(point.x * Double(width))))
        let y = min(height - 1, max(0, Int((1 - point.y) * Double(height))))
        let index = y * stride + 2 * x
        let blue = Int(bytes[index]), red = Int(bytes[index + 1])
        let band = blue < 125 && red < 123 ? 1 : blue < 118 && red >= 123 && red < 149 ? 2
          : blue < 137 && red >= 149 ? 3 : 0
        if band == order + 1 {
          hits += 1
          if hits >= 2 {
            order = band
            hits = 0
            if order == 3 { return Double(row) / 60 }
          }
        } else if band != 0 { hits = 0 }
      }
    }
    return nil
  }

  private func publish(_ next: String, time: Double, box: CGRect?, diagnostic: [String: Any]) {
    if next == pending { streak += 1 } else { pending = next; streak = 1 }
    let prior = published
    if published == "ready" && next != "ready" { published = "position" }
    if streak >= 2 { published = next }
    // Heartbeats let the UI clear a stale state if frames or Vision results stop arriving.
    if prior != published || time - lastEmit >= 0.42 {
      lastEmit = time
      var details = diagnostic
      if prior != published { details["transition"] = "\(prior) → \(published)" }
      emit(published, box, details)
    }
  }

  private static func drift(_ a: CGRect, _ b: CGRect) -> CGFloat {
    guard !b.isNull else { return .infinity }
    return hypot(a.midX - b.midX, a.midY - b.midY) + 0.4 * (abs(a.width - b.width) + abs(a.height - b.height))
  }

  private static func perspectiveRatio(_ rectangle: Boundary, width: Int, height: Int) -> CGFloat {
    func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat {
      hypot((a.x - b.x) * CGFloat(width), (a.y - b.y) * CGFloat(height))
    }
    func ratio(_ a: CGFloat, _ b: CGFloat) -> CGFloat {
      max(a, b) / max(1, min(a, b))
    }
    return max(ratio(distance(rectangle.topLeft, rectangle.topRight), distance(rectangle.bottomLeft, rectangle.bottomRight)),
               ratio(distance(rectangle.topLeft, rectangle.bottomLeft), distance(rectangle.topRight, rectangle.bottomRight)))
  }

  // Find the dominant light surface inside a detected quadrilateral.
  // Separate the paper face from dark viewer chrome without assuming every plate is white.
  private static func paperBoundary(_ pixels: CVPixelBuffer, in boundary: Boundary) -> (Boundary, Double)? {
    guard CVPixelBufferGetPlaneCount(pixels) > 0, CVPixelBufferLockBaseAddress(pixels, .readOnly) == kCVReturnSuccess else { return nil }
    defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
    guard let address = CVPixelBufferGetBaseAddressOfPlane(pixels, 0) else { return nil }
    let width = CVPixelBufferGetWidthOfPlane(pixels, 0), height = CVPixelBufferGetHeightOfPlane(pixels, 0)
    let bytes = address.assumingMemoryBound(to: UInt8.self)
    let stride = CVPixelBufferGetBytesPerRowOfPlane(pixels, 0)
    let divisions = 48
    let grid = (0..<divisions).map { row in
      (0..<divisions).map { column in
        let p = boundary.point((Double(column) + 0.5) / Double(divisions), (Double(row) + 0.5) / Double(divisions))
        let x = min(width - 1, max(0, Int(p.x * Double(width))))
        let y = min(height - 1, max(0, Int((1 - p.y) * Double(height))))
        return bytes[y * stride + x] >= 145
      }
    }
    func longest(_ values: [Bool]) -> Range<Int> {
      var start = 0, best = 0..<0
      for i in 0...values.count {
        if i == values.count || !values[i] {
          if i - start > best.count { best = start..<i }
          start = i + 1
        }
      }
      return best
    }
    let rows = longest(grid.map { $0.filter { $0 }.count >= 24 })
    guard rows.count >= 24 else { return nil }
    let columns = longest((0..<divisions).map { column in rows.filter { grid[$0][column] }.count * 2 >= rows.count })
    let coverage = Double(rows.count * columns.count) / Double(divisions * divisions)
    guard columns.count >= 24, coverage >= 0.46 else { return nil }
    let x = Double(columns.lowerBound) / Double(divisions), right = Double(columns.upperBound) / Double(divisions)
    let y = Double(rows.lowerBound) / Double(divisions), bottom = Double(rows.upperBound) / Double(divisions)
    return (Boundary([boundary.point(x, y), boundary.point(right, y), boundary.point(x, bottom), boundary.point(right, bottom)]), coverage)
  }

  private static func measure(_ pixels: CVPixelBuffer, in label: Boundary) -> (brightness: Double, sharpness: Double)? {
    guard CVPixelBufferGetPlaneCount(pixels) > 0, CVPixelBufferLockBaseAddress(pixels, .readOnly) == kCVReturnSuccess else { return nil }
    defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddressOfPlane(pixels, 0) else { return nil }
    let width = CVPixelBufferGetWidthOfPlane(pixels, 0)
    let height = CVPixelBufferGetHeightOfPlane(pixels, 0)
    let stride = CVPixelBufferGetBytesPerRowOfPlane(pixels, 0)
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    var luminance = 0
    var detail = 0
    for row in 1...36 {
      let v = 0.09 + 0.82 * Double(row) / 37
      for column in 1...36 {
        let u = 0.09 + 0.82 * Double(column) / 37
        let point = label.point(u, v)
        let x = min(width - 3, max(2, Int(point.x * Double(width))))
        let y = min(height - 3, max(2, Int((1 - point.y) * Double(height))))
        let i = y * stride + x
        let value = Int(bytes[i])
        luminance += value
        detail += abs(4 * value - Int(bytes[i-2]) - Int(bytes[i+2]) - Int(bytes[i-2*stride]) - Int(bytes[i+2*stride]))
      }
    }
    return (Double(luminance) / (36 * 36 * 255), Double(detail) / (36 * 36 * 255))
  }
}
