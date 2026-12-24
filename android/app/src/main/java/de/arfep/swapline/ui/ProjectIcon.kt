package de.arfep.swapline.ui

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp

// Formen eines Symbols aus dem SVG, das Swapline am PC speichert (data-sym, Feld 40×40, Symbol 24×24 ab 8/8).
// Gelesen werden nur path, circle und rect – andere SVG-Bilder zeigt das Handy als Initialen.
internal data class SymbolSpec(val color: String, val paths: List<String>, val circles: List<List<Float>>, val rects: List<List<Float>>)
internal fun symbolSpec(svg: String): SymbolSpec? {
    if (svg.length > 5000 || !Regex("data-sym=\"[a-z]{1,12}\"").containsMatchIn(svg)) return null
    val color = Regex("<rect width=\"40\" height=\"40\" fill=\"(#[0-9a-fA-F]{6})\"/>").find(svg)?.groupValues?.get(1) ?: return null
    val body = svg.substringAfter("<g ", "")
    fun attrs(tag: String, vararg names: String) = Regex("<$tag ([^>]*)/>").findAll(body).mapNotNull { m ->
        names.map { n -> Regex("(?:^| )$n=\"([0-9.]+)\"").find(m.groupValues[1])?.groupValues?.get(1)?.toFloatOrNull() ?: return@mapNotNull null }
    }.toList()
    return SymbolSpec(color, Regex("<path d=\"([^\"]+)\"/>").findAll(body).map { it.groupValues[1] }.toList(), attrs("circle", "cx", "cy", "r"), attrs("rect", "x", "y", "width", "height", "rx"))
}

private class IconData(val image: ImageBitmap?, val color: Color, val shapes: List<Path>)
private fun load(icon: String): IconData? = runCatching {
    val bytes = Base64.decode(icon.substringAfter("base64,"), Base64.DEFAULT)
    if (icon.startsWith("data:image/svg")) {
        val s = symbolSpec(String(bytes)) ?: return null
        IconData(null, parseColor(s.color), s.paths.map { PathParser().parsePathString(it).toPath() } +
            s.circles.map { (x, y, r) -> Path().apply { addOval(Rect(Offset(x, y), r)) } } +
            s.rects.map { (x, y, w, h, r) -> Path().apply { addRoundRect(RoundRect(x, y, x + w, y + h, CornerRadius(r))) } })
    } else {
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
        if (o.outWidth <= 0 || o.outHeight <= 0) return null
        var k = 1; while (minOf(o.outWidth, o.outHeight) / (k * 2) >= 128) k *= 2
        IconData(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = k })?.asImageBitmap() ?: return null, Color.Transparent, emptyList())
    }
}.getOrNull()

// Eigenes Bild oder Symbol eines Projekts; false, wenn es sich nicht zeigen lässt (dann Initialen)
@Composable
fun ProjectIcon(icon: String, size: Dp, modifier: Modifier = Modifier): Boolean {
    val d = remember(icon) { load(icon) } ?: return false
    val m = modifier.size(size).clip(RoundedCornerShape(size * 0.3f))
    if (d.image != null) Image(d.image, null, m, contentScale = ContentScale.Crop)
    else Canvas(m) {
        drawRect(d.color)
        scale(this.size.width / 40f, Offset.Zero) { translate(8f, 8f) { for (p in d.shapes) drawPath(p, Color.White, style = Stroke(2f, cap = StrokeCap.Round, join = StrokeJoin.Round)) } }
    }
    return true
}
