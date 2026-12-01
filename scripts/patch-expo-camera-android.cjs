const { readFileSync, writeFileSync, copyFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const android = join(dirname(require.resolve('expo-camera/package.json')), 'android');
const source = join(android, 'src/main/java/expo/modules/camera');

function patch(file, pairs) {
  const original = readFileSync(file, 'utf8');
  let result = original;
  for (const [before, after] of pairs) {
    if (result.includes(after)) continue;
    if (result.split(before).length !== 2) throw new Error(`Review the Savou Android camera patch for ${file}`);
    result = result.replace(before, after);
  }
  if (result !== original) writeFileSync(file, result);
}

patch(join(android, 'build.gradle'), [
  ['dependencies {', 'dependencies {\n  implementation "com.google.mlkit:text-recognition:16.0.1"'],
]);
patch(join(source, 'CameraViewModule.kt'), [
  ['      Events(cameraEvents)', `      Events(cameraEvents + listOf("onSavouGuidance"))

      Prop("savouAssistance") { view, enabled: Boolean? ->
        view.savouAssistance = enabled == true
      }

      Prop("savouGuidanceEnabled") { view, enabled: Boolean? ->
        view.setSavouGuidanceEnabled(enabled == true)
      }`],
]);
patch(join(source, 'ExpoCameraView.kt'), [
  ['import expo.modules.camera.analyzers.BarcodeAnalyzer',
    'import expo.modules.camera.analyzers.BarcodeAnalyzer\nimport expo.modules.camera.analyzers.SavouGuidanceAnalyzer'],
  ['  private var barcodeAnalyzer: BarcodeAnalyzer? = null', `  private var barcodeAnalyzer: BarcodeAnalyzer? = null
  private val onSavouGuidance by EventDispatcher<Map<String, Any>>()
  private var savouAnalyzer: SavouGuidanceAnalyzer? = null
  private var savouGuidanceEnabled = false
  var savouAssistance = false
    set(value) {
      if (field == value) return
      field = value
      shouldCreateCamera = true
    }

  fun setSavouGuidanceEnabled(enabled: Boolean) {
    savouGuidanceEnabled = enabled
    savouAnalyzer?.setActive(enabled)
  }`],
  ['    imageAnalysisUseCase = if (shouldScanBarcodes) {\n      createImageAnalyzer()\n    } else {\n      null\n    }',
    `    imageAnalysisUseCase = when {
      shouldScanBarcodes -> createImageAnalyzer()
      savouAssistance && cameraMode == CameraMode.PICTURE -> createSavouAnalyzer()
      else -> null
    }`],
  ['    val useCases = UseCaseGroup.Builder().apply {', '    fun useCases(includeAnalysis: Boolean) = UseCaseGroup.Builder().apply {'],
  ['        imageAnalysisUseCase?.let {\n          addUseCase(it)\n        }',
    '        if (includeAnalysis) imageAnalysisUseCase?.let { addUseCase(it) }'],
  ['    camera = cameraProvider.bindToLifecycle(currentActivity, cameraSelector, useCases)', `    camera = try {
      cameraProvider.bindToLifecycle(currentActivity, cameraSelector, useCases(true))
    } catch (error: IllegalArgumentException) {
      if (savouAnalyzer == null) throw error
      // Some devices cannot combine preview, full-resolution capture and analysis.
      releaseBarcodeAnalyzer()
      imageAnalysisUseCase = null
      cameraProvider.unbindAll()
      cameraProvider.bindToLifecycle(currentActivity, cameraSelector, useCases(false))
    }`],
  ['  private fun releaseBarcodeAnalyzer() {', `  private fun createSavouAnalyzer(): ImageAnalysis? = try {
    val analysis = ImageAnalysis.Builder()
      .setResolutionSelector(ResolutionSelector.Builder()
        .setResolutionStrategy(ResolutionStrategy(Size(640, 480), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER))
        .build())
      .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
      .build()
    val observer = SavouGuidanceAnalyzer { payload ->
      post {
        if (isAttachedToWindow && savouAnalyzer != null && savouGuidanceEnabled) onSavouGuidance(payload)
      }
    }
    savouAnalyzer = observer
    observer.setActive(savouGuidanceEnabled)
    analysis.setAnalyzer(ContextCompat.getMainExecutor(context), observer)
    analysis
  } catch (_: Exception) {
    savouAnalyzer?.close()
    savouAnalyzer = null
    null
  }

  private fun releaseBarcodeAnalyzer() {
    savouAnalyzer?.close()
    savouAnalyzer = null`],
  ['  fun takePicture(options: PictureOptions, promise: Promise, cacheDirectory: File, runtime: Runtime) {',
    '  fun takePicture(options: PictureOptions, promise: Promise, cacheDirectory: File, runtime: Runtime) {\n    savouAnalyzer?.setActive(false)'],
]);
copyFileSync(join(__dirname, 'android-camera/SavouGuidanceAnalyzer.kt'), join(source, 'analyzers/SavouGuidanceAnalyzer.kt'));
