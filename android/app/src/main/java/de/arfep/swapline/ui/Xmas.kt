package de.arfep.swapline.ui

import android.provider.Settings
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import de.arfep.swapline.model.AppModel
import java.time.LocalDate
import kotlin.math.sin
import kotlin.random.Random

internal fun Modifier.statusPadding() = statusBarsPadding()

// Deko wie am PC, abschaltbar: Lichterkette und Schlitten vom 1. bis 26. Dezember, leichter Schnee von Dezember bis Februar
object Xmas {
    fun season(d: LocalDate = LocalDate.now()) = d.monthValue == 12 && d.dayOfMonth <= 26
    fun winter(d: LocalDate = LocalDate.now()) = d.monthValue == 12 || d.monthValue <= 2
    fun shows(model: AppModel, part: String) = (if (part == "schnee") winter() else season()) && "alles" !in model.xmasOff && part !in model.xmasOff
}
// „Animationen entfernen“ in Android: kein Schnee, kein Schlitten, Lichter leuchten ruhig
@Composable
private fun motion(): Boolean {
    val ctx = LocalContext.current
    return remember { Settings.Global.getFloat(ctx.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f }
}
// Uhr der Deko in Millisekunden, gebremst auf rund 30 Bilder je Sekunde; steht, solange die App nicht zu sehen ist
@Composable
private fun clock(step: Long): Long {
    var t by remember { mutableLongStateOf(0L) }
    LaunchedEffect(Unit) { while (true) withFrameMillis { if (it - t >= step) t = it } }
    return t
}

private class Flake(val x: Float, val y: Float, val z: Float, val phase: Float)
@Composable
fun XmasBackground(model: AppModel) {
    if (!Xmas.shows(model, "schnee") || !motion()) return
    val flakes = remember { List(16) { Flake(Random.nextFloat(), Random.nextFloat(), Random.nextFloat(), Random.nextFloat() * 6.3f) } }
    val t = clock(32)
    val c = if (Look.dark) Color(0xFFE1ECFA) else Color(0xFF78A0CD)
    Canvas(Modifier.fillMaxSize()) {
        val s = t / 1000f
        for (f in flakes) {
            val y = (f.y * size.height + s * (14 + f.z * 30).dp.toPx()) % (size.height + 16.dp.toPx()) - 8.dp.toPx()
            drawCircle(c.copy(alpha = 0.2f + f.z * 0.3f), (1 + f.z * 2).dp.toPx(), Offset(f.x * size.width + sin(s + f.phase) * 9.dp.toPx(), y))
        }
    }
}

private val BULBS = listOf(Color(0xFFE5484D), Color(0xFFF0B94A), Color(0xFF46A758), Color(0xFF5BA6FF))
@Composable
fun XmasLights(model: AppModel) {
    if (!Xmas.shows(model, "lichter")) return
    val t = if (motion()) clock(120) else 0L
    Canvas(Modifier.fillMaxWidth().height(17.dp)) {
        val n = (size.width / 60.dp.toPx()).toInt().coerceAtLeast(1); val w = size.width / n
        val top = 1.dp.toPx(); val sag = 14.dp.toPx()
        val wire = Path().apply { moveTo(0f, top); for (i in 0 until n) quadraticTo(w * (i + 0.5f), sag, w * (i + 1), top) }
        drawPath(wire, Color(0xFF5F646A), style = Stroke(1.2.dp.toPx()))
        for (i in 0 until n) for (k in 0..2) {
            val u = 0.2f + k * 0.3f; val y = top + 2 * u * (1 - u) * (sag - top); val c = (i * 3 + k) % 4
            val glow = if (t == 0L) 1f else 0.65f + 0.35f * sin(t / 450f + c * 1.57f)
            drawOval(BULBS[c].copy(alpha = glow), Offset(w * (i + u) - 2.5.dp.toPx(), y), Size(5.dp.toPx(), 7.dp.toPx()))
        }
    }
}

@Composable
fun XmasSleigh(model: AppModel) {
    if (!Xmas.shows(model, "schlitten") || !motion()) return
    val x = remember { Animatable(1f) }
    LaunchedEffect(Unit) { kotlinx.coroutines.delay(4000); while (true) { x.snapTo(1f); x.animateTo(0f, tween(11000, easing = LinearEasing)); kotlinx.coroutines.delay(45000) } }
    if (x.value == 0f || x.value == 1f) return
    BoxWithConstraints(Modifier.fillMaxWidth().clearAndSetSemantics {}) {
        val w = maxWidth
        val bar = WindowInsets.statusBars.getTop(androidx.compose.ui.platform.LocalDensity.current).toFloat()
        Text("🦌🦌🛷🎅", Modifier.graphicsLayer { translationX = (w + 90.dp).toPx() * x.value - 90.dp.toPx(); translationY = bar + sin(x.value * 14) * 3.dp.toPx() }, fontSize = 17.sp, maxLines = 1, softWrap = false)
    }
}
