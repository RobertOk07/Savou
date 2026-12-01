const { readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

const source = join(dirname(require.resolve('expo-camera/package.json')), 'ios', 'Current');

function patch(file, changes) {
  const path = join(source, file);
  let code = readFileSync(path, 'utf8');
  for (const [before, after] of changes) {
    if (code.includes(after)) continue;
    if (code.split(before).length !== 2) {
      throw new Error(`Review Savou's Expo Camera patch for the installed SDK: ${file}`);
    }
    code = code.replace(before, after);
  }
  writeFileSync(path, code);
}

patch('CameraSessionManager.swift', [
  [
    '      device.videoZoomFactor = minZoomFactor * pow(device.activeFormat.videoMaxZoomFactor / minZoomFactor, delegate.zoom)',
    `      let isPhysicalScannerLens = delegate.selectedLens == device.deviceType.rawValue
        && (device.deviceType == .builtInUltraWideCamera || device.deviceType == .builtInWideAngleCamera)
      if isPhysicalScannerLens {
        // Savou uses 0...1 for a physical-lens factor of 1...2.
        let target = 1 + min(1, max(0, delegate.zoom))
        device.videoZoomFactor = min(device.maxAvailableVideoZoomFactor, max(device.minAvailableVideoZoomFactor, target))
      } else {
        device.videoZoomFactor = minZoomFactor * pow(device.activeFormat.videoMaxZoomFactor / minZoomFactor, delegate.zoom)
      }`,
  ],
  [
    '      session.commitConfiguration()\n      delegate.emitAvailableLenses()\n      delegate.configurePreviewRotation()',
    '      session.commitConfiguration()\n      setFocusMode()\n      enableTorch()\n      delegate.emitAvailableLenses()\n      delegate.configurePreviewRotation()',
  ],
]);

patch('CameraView.swift', [
  [
    '      self.onAvailableLensesChanged([\n        "lenses": self.getAvailableLenses().map { $0.toDictionary() }\n      ])',
    `      let activeDevice = self.sessionManager.currentDevice
      self.onAvailableLensesChanged([
        "lenses": self.getAvailableLenses().map { $0.toDictionary() },
        "activeDeviceType": activeDevice?.deviceType.rawValue ?? "",
        "canUseTorch": activeDevice?.hasTorch == true && activeDevice?.isTorchModeSupported(.on) == true,
        "maxPhysicalZoom": min(2, activeDevice?.maxAvailableVideoZoomFactor ?? 1)
      ])`,
  ],
]);

// Preview assistance is separately enabled by the scanner and does not supply the captured photo.
patch('CameraView.swift', [
  ['  let onRecordingProgress = EventDispatcher()', `  let onRecordingProgress = EventDispatcher()
  let onSavouGuidance = EventDispatcher()
  private var savouGuidanceOutput: AVCaptureVideoDataOutput?
  private var savouGuidance: SavouPreviewGuidance?

  func setSavouGuidance(_ enabled: Bool) {
    sessionQueue.async { [weak self] in
      guard let self else { return }
      if enabled && self.savouGuidanceOutput == nil {
        let output = AVCaptureVideoDataOutput()
        output.alwaysDiscardsLateVideoFrames = true
        output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange]
        output.automaticallyConfiguresOutputBufferDimensions = false
        output.deliversPreviewSizedOutputBuffers = true
        guard self.session.canAddOutput(output) else { return }
        let observer = SavouPreviewGuidance { [weak self] status, box, details in
          DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            var body: [String: Any] = ["status": status, "details": details]
            if let box, self.bounds.width > 0, self.bounds.height > 0 {
              let shown = self.previewLayer.layerRectConverted(fromMetadataOutputRect: box)
              body["box"] = ["x": shown.minX / self.bounds.width, "y": shown.minY / self.bounds.height,
                             "width": shown.width / self.bounds.width, "height": shown.height / self.bounds.height]
              if status == "ready" {
                let displayed = CGRect(x: shown.minX / self.bounds.width, y: 1 - shown.maxY / self.bounds.height,
                                       width: shown.width / self.bounds.width, height: shown.height / self.bounds.height)
                let guide = CGRect(x: 0.12, y: 0.14, width: 0.76, height: 0.72)
                if let adjustment = SavouPreviewGuidance.framingAction(displayed, in: guide) {
                  body["status"] = adjustment
                  var projected = details
                  projected["reason"] = "projected label crosses visible guide"
                  body["details"] = projected
                }
              }
            }
            self.onSavouGuidance(body)
          }
        }
        self.session.beginConfiguration()
        self.session.addOutput(output)
        self.session.commitConfiguration()
        output.setSampleBufferDelegate(observer, queue: observer.queue)
        self.savouGuidance = observer
        self.savouGuidanceOutput = output
        self.updateSavouGuide()
      } else if !enabled, let output = self.savouGuidanceOutput {
        output.setSampleBufferDelegate(nil, queue: nil)
        self.session.beginConfiguration()
        self.session.removeOutput(output)
        self.session.commitConfiguration()
        self.savouGuidanceOutput = nil
        self.savouGuidance = nil
      }
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    updateSavouGuide()
  }

  private func updateSavouGuide() {
    DispatchQueue.main.async { [weak self] in
      guard let self, self.bounds.width > 0, self.bounds.height > 0,
            let preview = self.previewLayer.connection else { return }
      let guide = self.bounds.insetBy(dx: self.bounds.width * 0.12, dy: self.bounds.height * 0.14)
      let metadata = self.previewLayer.metadataOutputRectConverted(fromLayerRect: guide)
      let mirrored = preview.isVideoMirrored
      let angle: CGFloat
      if #available(iOS 17.0, *) {
        angle = (preview.videoRotationAngle / 90).rounded() * 90
      } else {
        switch preview.videoOrientation {
        case .portrait: angle = 90
        case .portraitUpsideDown: angle = 270
        case .landscapeLeft: angle = 180
        default: angle = 0
        }
      }
      self.sessionQueue.async { [weak self] in
        guard let self, let connection = self.savouGuidanceOutput?.connection(with: .video) else { return }
        if #available(iOS 17.0, *) {
          if connection.videoRotationAngle != angle && connection.isVideoRotationAngleSupported(angle) {
            connection.videoRotationAngle = angle
          }
        } else if connection.isVideoOrientationSupported {
          let next: AVCaptureVideoOrientation = angle == 90 ? .portrait : angle == 270 ? .portraitUpsideDown :
            angle == 180 ? .landscapeLeft : .landscapeRight
          if connection.videoOrientation != next { connection.videoOrientation = next }
        }
        if connection.isVideoMirroringSupported && connection.isVideoMirrored != mirrored {
          connection.automaticallyAdjustsVideoMirroring = false
          connection.isVideoMirrored = mirrored
        }
        self.savouGuidance?.setGuide(metadata)
      }
    }
  }`],
  ['      connection.videoRotationAngle = angle\n    }', '      connection.videoRotationAngle = angle\n      updateSavouGuide()\n    }'],
  ['        previewLayer.connection?.videoOrientation = videoOrientation', '        previewLayer.connection?.videoOrientation = videoOrientation\n        updateSavouGuide()'],
]);
const guidancePath = join(source, 'CameraView.swift');
const guidanceBoundary = '\n// BEGIN SAVOU PREVIEW GUIDANCE\n';
const cameraSource = readFileSync(guidancePath, 'utf8').split(guidanceBoundary)[0];
writeFileSync(guidancePath, cameraSource + guidanceBoundary + readFileSync(join(__dirname, 'experimental-camera', 'PreviewGuidance.swift'), 'utf8'));

const path = join(source, '..', 'CameraViewModule.swift');
const moduleCode = readFileSync(path, 'utf8');
const eventHook = '      Events(cameraEvents)';
const guidanceHook = `      Events(cameraEvents + ["onSavouGuidance"])

      Prop("savouGuidanceEnabled") { (view, enabled: Bool?) in
        view.setSavouGuidance(enabled == true)
      }`;
if (!moduleCode.includes(guidanceHook)) {
  if (moduleCode.split(eventHook).length !== 2) throw new Error('Review the Expo Camera guidance event hook');
  writeFileSync(path, moduleCode.replace(eventHook, guidanceHook));
}

require('./patch-expo-camera-android.cjs');
