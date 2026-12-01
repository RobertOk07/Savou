import AVFoundation
import CoreImage

@main struct Acquisition {
  struct TestCase: Decodable {
    let id: String
    let file: String
    let category: String
    let split: String
    let condition: String
    let expected: String
  }

  static func main() throws {
    let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    let split = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "all"
    let cases = try JSONDecoder().decode([TestCase].self, from: Data(contentsOf: root.appendingPathComponent("cases.json")))
    let context = CIContext()
    let extent = CGRect(x: 0, y: 0, width: 480, height: 640)
    let guide = CGRect(x: 0.12, y: 0.14, width: 0.76, height: 0.72)

    func pixels(_ image: CIImage) -> CVPixelBuffer {
      var pixels: CVPixelBuffer?
      CVPixelBufferCreate(nil, 480, 640, kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
                          [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pixels)
      context.render(image, to: pixels!)
      return pixels!
    }

    let blank = pixels(CIImage(color: .black).cropped(to: extent))
    for item in cases where split == "all" || item.split == split {
      try autoreleasepool {
        let image = CIImage(contentsOf: root.appendingPathComponent(item.file))!
        let frame = pixels(image)
        var step = 0
        var statuses: [String] = []
        var durations: [Double] = []
        var firstReady: Int?
        var reason = ""
        var cues: [String] = []
        var readyDrops = 0
        var blankReady = false
        let analyser = SavouPreviewGuidance { status, _, data in
          if step == 5 {
            blankReady = status == "ready"
            return
          }
          if status == "ready" && firstReady == nil { firstReady = step * 250 }
          if statuses.last == "ready" && status != "ready" { readyDrops += 1 }
          statuses.append(status)
          if let duration = data["processingMs"] as? Double { durations.append(duration) }
          reason = data["reason"] as? String ?? ""
          cues = data["frameCues"] as? [String] ?? []
        }
        for index in 0..<5 {
          step = index
          analyser.analyse(frame, guide: guide, time: Double(step) / 4)
        }
        step = 5
        analyser.analyse(blank, guide: guide, time: 1.25)
        let result: [String: Any] = [
          "id": item.id, "split": item.split, "category": item.category, "condition": item.condition,
          "expected": item.expected, "firstReadyMs": firstReady.map { $0 as Any } ?? NSNull(),
          "last": statuses.last ?? "position", "reason": reason, "statuses": statuses, "cues": cues,
          "readyDrops": readyDrops, "processingMs": durations, "blankReady": blankReady
        ]
        let data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
        print(String(decoding: data, as: UTF8.self))
      }
    }
  }
}
