import AVFoundation
import CoreImage

// Run from the repository root with the macOS Swift compiler:
// swiftc scripts/experimental-camera/PreviewGuidance.swift tests/camera-guidance/Readiness.swift -o /tmp/savou-readiness
// /tmp/savou-readiness
@main struct ReadinessRegression {
  static func main() {
    let context = CIContext()
    let frame = CGRect(x: 0, y: 0, width: 576, height: 768)
    let guide = CGRect(x: 0.12, y: 0.14, width: 0.76, height: 0.72)
    let background = CIImage(color: CIColor(red: 0.32, green: 0.32, blue: 0.32)).cropped(to: frame)
    func pixels(_ image: CIImage) -> CVPixelBuffer {
      var buffer: CVPixelBuffer?
      CVPixelBufferCreate(nil, 576, 768, kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
                          [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &buffer)
      context.render(image, to: buffer!)
      return buffer!
    }
    func observe(_ frames: [CIImage]) -> [(Int, String, [String: Any])] {
      var index = 0
      var results: [(Int, String, [String: Any])] = []
      let analyser = SavouPreviewGuidance { status, _, details in results.append((index, status, details)) }
      for (step, image) in frames.enumerated() {
        index = step
        analyser.analyse(pixels(image), guide: guide, time: Double(step) / 4)
      }
      return results
    }
    func card(_ strings: [String]) -> CIImage {
      let area = CGRect(x: 86, y: 240, width: 408, height: 270)
      var image = CIImage(color: .white).cropped(to: area)
      for (index, line) in strings.enumerated() {
        let text = CIImage.empty().applyingFilter("CITextImageGenerator", parameters: [
          "inputText": line, "inputFontName": "Helvetica-Bold", "inputFontSize": 32
        ])
        image = text.transformed(by: CGAffineTransform(translationX: 112, y: 450 - CGFloat(index) * 52))
          .composited(over: image)
      }
      return image.composited(over: background).cropped(to: frame)
    }
    for (name, image, expected) in [
      ("shop sign", card(["ENERGY SAVINGS", "WEEKEND SALE", "Rs 3,700"]), false),
      ("unrelated document", card(["DELIVERY NOTE", "ITEM 6", "ROOM 230"]), false),
      ("rating plate", card(["ELECTRICAL INPUT", "230 V   50 Hz", "1500 W"]), true)
    ] {
      let result = observe(Array(repeating: image, count: 5))
      precondition(result.contains { $0.1 == "ready" } == expected, "\(name): unexpected readiness")
      print("\(name): passed")
    }
    let voltageOnly = card(["ELECTRICAL", "230 V", "INDOOR USE"])
    let frequencyOnly = card(["ELECTRICAL", "50 Hz", "INDOOR USE"])
    for single in [voltageOnly, frequencyOnly] {
      precondition(!observe(Array(repeating: single, count: 5)).contains { $0.1 == "ready" })
    }
    let complementary = observe([voltageOnly, voltageOnly, frequencyOnly, frequencyOnly, background])
    precondition(complementary.contains { $0.1 == "ready" }, "complementary cues did not accumulate")
    precondition(complementary.last?.0 == 4 && complementary.last?.1 != "ready", "lost label kept Ready")
    print("complementary evidence and discharge on visibility loss: passed")

    let both = card(["ELECTRICAL", "230 V   50 Hz", "INDOOR USE"])
    let held = observe(Array(repeating: both, count: 4) + Array(repeating: voltageOnly, count: 8))
    precondition(held.contains { $0.1 == "ready" && ($0.2["reason"] as? String) == "retained Ready through cue dropout" })
    precondition(held.last?.1 == "position", "outdated label evidence kept Ready")
    let dim = voltageOnly.applyingFilter("CIExposureAdjust", parameters: [kCIInputEVKey: -4])
    let darkDuringHold = observe(Array(repeating: both, count: 4) + Array(repeating: voltageOnly, count: 4) + [dim])
    precondition(darkDuringHold.last?.0 == 8 && darkDuringHold.last?.1 != "ready", "dark frame kept Ready")
    print("bounded Ready retention and degraded-quality invalidation: passed")

    // Public EPREL labels at /labels/electronicdisplays/Label_<id>.pdf.
    for id in ["2571818", "1469047"] {
      let label = CIImage(contentsOf: URL(fileURLWithPath: "tests/camera-guidance/fixtures/\(id).png"))!
      let scale = min(frame.width / label.extent.width, frame.height / label.extent.height) * 0.63
      let scaled = label.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
      let centred = scaled.transformed(by: CGAffineTransform(
        translationX: (frame.width - scaled.extent.width) / 2,
        y: (frame.height - scaled.extent.height) / 2))
      let clear = centred.composited(over: background).cropped(to: frame)
      let clipped = centred.transformed(by: CGAffineTransform(translationX: 0, y: 360))
        .composited(over: background).cropped(to: frame)
      let samples: [(String, CIImage, Bool)] = [
        ("clear", clear, true),
        ("dark", clear.applyingFilter("CIExposureAdjust", parameters: [kCIInputEVKey: -4]), false),
        ("blurred", clear.clampedToExtent().applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: 5])
          .cropped(to: frame), false),
        ("clipped", clipped, false),
        ("blank", background, false)
      ]
      for (name, image, expectedReady) in samples {
        let sequence = observe(Array(repeating: image, count: 4))
        let reachedReady = sequence.contains { $0.1 == "ready" }
        precondition(reachedReady == expectedReady, "\(id) \(name): unexpected readiness")
        print("\(id) \(name): passed")
      }
      let moving = centred.transformed(by: CGAffineTransform(translationX: 95, y: 0))
        .composited(over: background).cropped(to: frame)
      let changing = observe([clear, clear, clear, clear, moving, background])
      precondition(changing.contains { $0.0 <= 3 && $0.1 == "ready" })
      precondition(changing.contains { $0.0 == 4 && $0.1 != "ready" }, "\(id): movement kept Ready")
      print("\(id) movement invalidation: passed")
    }
  }
}
