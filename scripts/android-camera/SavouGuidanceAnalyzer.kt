package expo.modules.camera.analyzers

import android.graphics.Rect
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.Closeable
import java.util.concurrent.Executor
import kotlin.math.abs
import kotlin.math.hypot

/** Samples one frame at a time. Neither the preview image nor its text leaves this analyser. */
@OptIn(ExperimentalGetImage::class)
internal class SavouGuidanceAnalyzer(private val emit: (Map<String, Any>) -> Unit) : ImageAnalysis.Analyzer, Closeable {
  private val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
  private val direct = Executor { it.run() }
  @Volatile private var active = false
  @Volatile private var generation = 0
  @Volatile private var closed = false
  private var sampledGeneration = -1
  private var sampledRotation = -1
  private var lastFrame = 0L
  private var previous: Rect? = null
  private var previousTime = 0L
  private var goodSince = 0L
  private var lastQualified = 0L
  private val evidence = ArrayDeque<Pair<Long, Int>>()

  fun setActive(value: Boolean) {
    if (active == value) return
    active = value
    generation++
  }

  override fun analyze(frame: ImageProxy) {
    val now = SystemClock.elapsedRealtime()
    if (closed || !active || now - lastFrame < 300) { frame.close(); return }
    val ticket = generation
    val rotation = frame.imageInfo.rotationDegrees
    if (ticket != sampledGeneration || rotation != sampledRotation) {
      reset()
      sampledGeneration = ticket
      sampledRotation = rotation
    }
    lastFrame = now
    val image = frame.image
    if (image == null) { frame.close(); return }
    try {
      recognizer.process(InputImage.fromMediaImage(image, rotation)).addOnCompleteListener(direct) { result ->
        try {
          if (!closed && active && ticket == generation) {
            if (result.isSuccessful && SystemClock.elapsedRealtime() - now < 450) {
              val lines = result.result.textBlocks.flatMap { it.lines }.mapNotNull { line ->
                line.boundingBox?.let { it to cues(line.text) }
              }
              inspect(frame, rotation, lines, now)
            } else {
              reset()
              report("position", "evidence")
            }
          }
        } catch (_: Exception) {
          reset()
          if (!closed && active && ticket == generation) report("position", "evidence")
        } finally {
          frame.close()
        }
      }
    } catch (_: Exception) {
      frame.close()
      reset()
      if (!closed && active && ticket == generation) report("position", "evidence")
    }
  }

  private fun inspect(frame: ImageProxy, rotation: Int, lines: List<Pair<Rect, Int>>, now: Long) {
    val w = if (rotation % 180 == 0) frame.width else frame.height
    val h = if (rotation % 180 == 0) frame.height else frame.width
    val candidates = lines.filter { (box, flag) ->
      flag != 0 && box.exactCenterX().toDouble() in (w * .17)..(w * .83) && box.exactCenterY().toDouble() in (h * .12)..(h * .88)
    }
    val anchor = candidates.minByOrNull { (box, _) -> abs(box.exactCenterX() - w / 2.0) }
    if (anchor == null) { reset(); report("position", "evidence"); return }
    val (anchorBox, _) = anchor
    val nearby = candidates.filter { (box, _) ->
      abs(box.exactCenterX() - anchorBox.exactCenterX()) < w * .24 &&
        abs(box.exactCenterY() - anchorBox.exactCenterY()) < h * .44
    }
    val box = Rect(anchorBox)
    nearby.forEach { box.union(it.first) }
    val flags = nearby.fold(0) { acc, line -> acc or line.second }
    val motion = previous?.let { prior ->
      hypot((box.exactCenterX() - prior.exactCenterX()).toDouble(), (box.exactCenterY() - prior.exactCenterY()).toDouble()) /
        maxOf(box.width(), box.height(), w / 6)
    } ?: 0.0
    val disjoint = previous?.let { !Rect.intersects(it, box) } ?: false
    if (motion > .18 || disjoint || now - previousTime > 850) reset()
    previous = box
    previousTime = now
    while (evidence.isNotEmpty() && now - evidence.first().first > 750) evidence.removeFirst()
    evidence.addLast(now to flags)
    val combined = evidence.fold(0) { acc, sample -> acc or sample.second }
    val digital = combined and HEADER != 0 && combined and ENERGY != 0
    val electrical = combined and VOLTAGE != 0 && combined and (FREQUENCY or WATTS) != 0
    val scale = (combined and (HEADER or ENERGY) != 0) && hasScale(frame, rotation, anchorBox, w, h)
    val credible = digital || electrical || scale
    val quality = quality(frame, rotation, box)
    val clip = box.left <= w * .04 || box.top <= h * .04 || box.right >= w * .96 || box.bottom >= h * .96
    val suitable = !clip && quality.first >= .30 && quality.second >= .016
    when {
      credible && suitable && motion <= .18 && !disjoint -> {
        lastQualified = now
        if (goodSince == 0L) goodSince = now
        report(if (now - goodSince >= 280) "ready" else "position", "ready")
      }
      !credible && suitable && motion <= .18 && !disjoint && goodSince != 0L && now - lastQualified <= 550 ->
        report("ready", "ready")
      else -> {
        goodSince = 0
        lastQualified = 0
        if (credible && quality.first < .27) report("light", "quality", "light" to quality.first)
        else if (credible && !disjoint && motion >= .18) report("steady", "tracking", "motion" to motion)
        else report("position", "evidence")
      }
    }
  }

  // Sample ordered green, yellow and red bands near appliance-related text.
  private fun hasScale(frame: ImageProxy, rotation: Int, anchor: Rect, w: Int, h: Int): Boolean {
    for (offset in listOf(-.20, -.10, 0.0, .10)) {
      val x = (anchor.exactCenterX() + w * offset).toInt().coerceIn(0, w - 1)
      var ordered = 0
      var count = 0
      val start = (anchor.top - h * .42).toInt().coerceAtLeast(h / 9)
      val end = (anchor.bottom + h * .44).toInt().coerceAtMost(h * 8 / 9)
      for (y in start until end step maxOf(1, h / 64)) {
        val (u, v) = coordinates(frame, rotation, x, y)
        val cb = read(frame.planes[1], u / 2, v / 2)
        val cr = read(frame.planes[2], u / 2, v / 2)
        val band = when {
          cb < 123 && cr < 119 -> 1
          cb < 117 && cr in 119..146 -> 2
          cb < 137 && cr >= 150 -> 3
          else -> 0
        }
        if (band == ordered + 1 && ++count >= 2) {
          ordered = band
          count = 0
          if (ordered == 3) return true
        } else if (band != ordered + 1 && band != 0) count = 0
      }
    }
    return false
  }

  private fun quality(frame: ImageProxy, rotation: Int, box: Rect): Pair<Double, Double> {
    val yPlane = frame.planes[0]
    var brightness = 0
    var detail = 0
    for (row in 1..16) for (col in 1..16) {
      val (x, y) = coordinates(frame, rotation, box.left + box.width() * col / 17, box.top + box.height() * row / 17)
      val luma = read(yPlane, x, y)
      brightness += luma
      detail += abs(luma - read(yPlane, (x + 2).coerceAtMost(frame.width - 1), y)) +
        abs(luma - read(yPlane, x, (y + 2).coerceAtMost(frame.height - 1)))
    }
    return brightness / (256.0 * 255) to detail / (256.0 * 255)
  }

  private fun coordinates(frame: ImageProxy, rotation: Int, x: Int, y: Int): Pair<Int, Int> {
    val raw = when (rotation) {
      90 -> y to frame.height - 1 - x
      180 -> frame.width - 1 - x to frame.height - 1 - y
      270 -> frame.width - 1 - y to x
      else -> x to y
    }
    return raw.first.coerceIn(0, frame.width - 1) to raw.second.coerceIn(0, frame.height - 1)
  }

  private fun read(plane: ImageProxy.PlaneProxy, x: Int, y: Int): Int {
    val index = y * plane.rowStride + x * plane.pixelStride
    return if (index in 0 until plane.buffer.limit()) plane.buffer.get(index).toInt() and 255 else 128
  }

  private fun report(status: String, stage: String, vararg measurement: Pair<String, Double>) {
    emit(mapOf("status" to status, "details" to (mapOf("candidate" to status, "stage" to stage) + measurement)))
  }

  private fun reset() {
    previous = null
    previousTime = 0
    goodSince = 0
    lastQualified = 0
    evidence.clear()
  }

  override fun close() {
    closed = true
    setActive(false)
    recognizer.close()
  }

  private companion object {
    const val HEADER = 1
    const val ENERGY = 2
    const val VOLTAGE = 4
    const val FREQUENCY = 8
    const val WATTS = 16
    val rules = listOf(
      Regex("^\\s*energ[\\w!?*]{0,4}\\s*$", RegexOption.IGNORE_CASE) to HEADER,
      Regex("k\\s*[wv]\\s*h|\\b(?:sdr|hdr)\\b", RegexOption.IGNORE_CASE) to ENERGY,
      Regex("\\d{2,3}\\s*v\\b", RegexOption.IGNORE_CASE) to VOLTAGE,
      Regex("[56]0\\s*hz", RegexOption.IGNORE_CASE) to FREQUENCY,
      Regex("\\d{2,4}\\s*w\\b", RegexOption.IGNORE_CASE) to WATTS
    )
    fun cues(text: String) = rules.fold(0) { flags, (pattern, flag) ->
      if (pattern.containsMatchIn(text)) flags or flag else flags
    }
  }
}
