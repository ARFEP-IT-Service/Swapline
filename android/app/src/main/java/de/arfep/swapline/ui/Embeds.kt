// Dateien aus Antworten direkt im Chat zeigen (wie embedFiles in Swapline am PC): Bilder, Videos, Ton, Markdown, Texte und
// PDF, auf die Claude verweist – als Link, als `Pfad` in Code oder als ausgeschriebener absoluter Pfad. Geladen wird über den
// Haupt-PC (files:media: nur aus freigegebenen Ordnern, Inhalt passend zur Endung, höchstens 25 MB). Texte (.txt, .json …)
// nur, wenn verlinkt. Video und PDF lassen sich auch in einer anderen App öffnen.
package de.arfep.swapline.ui

import android.content.Intent
import android.media.MediaPlayer
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.FileProvider
import java.io.File

data class MediaFile(val kind: String, val name: String, val size: Long, val media: String, val text: String? = null, val file: File? = null, val image: ImageBitmap? = null, val error: String? = null)

// Quelle für Dateien des offenen Chats (setzt der Chat-Bildschirm); null = nicht anzeigen
fun interface MediaSource { suspend fun load(path: String): MediaFile? }
val LocalMedia = staticCompositionLocalOf<MediaSource?> { null }

private const val MEDIA = "png|jpe?g|gif|webp|mp4|m4v|webm|mov|mp3|wav|ogg|oga|m4a|flac|md|markdown|pdf"
private val MEDIA_ONLY = Regex("\\.($MEDIA)$", RegexOption.IGNORE_CASE)
private val LINKED = Regex("\\.($MEDIA|txt|log|csv|tsv|json|ya?ml|xml|toml|ini)$", RegexOption.IGNORE_CASE)
private val MD_LINK = Regex("(!?)\\[[^\\]]*]\\(<?([^)>\\s]+)>?\\)")
private val CODE_SPAN = Regex("(?<!`)`([^`\\n]+)`(?!`)")
private val ABS_PATH = Regex("(?<=^|[\\s\"'(`])(?:[A-Za-z]:[\\\\/]|~/|/)[^\\s\"'`<>|*?()\\[\\]]+\\.(?:$MEDIA)(?!\\w)(?!\\.\\w)", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE))
private val SCHEME = Regex("^[a-z][a-z0-9+.-]*://", RegexOption.IGNORE_CASE)

// Bezüge in einer Antwort (ohne Code-Blöcke): Links, `Pfade`, absolute Pfade – Bilder im Markdown (![…](…)) zeigt schon MdImage
fun fileRefs(text: String): List<String> {
    val plain = text.replace(Regex("```[\\s\\S]*?```"), " ")
    val out = mutableListOf<String>()
    val images = mutableSetOf<String>()
    fun add(r: String) { val x = r.trim(); if (x.isNotEmpty() && x.length <= 1000 && out.none { it.equals(x, true) }) out += x }
    for (m in MD_LINK.findAll(plain)) {
        val target = runCatching { java.net.URLDecoder.decode(m.groupValues[2].replace("+", "%2B"), "UTF-8") }.getOrDefault(m.groupValues[2]).removePrefix("file:///").removePrefix("file://")
        if (m.groupValues[1] == "!") { images += target.lowercase(); continue }
        if (!SCHEME.containsMatchIn(target) && LINKED.containsMatchIn(target.substringBefore('?').substringBefore('#'))) add(target)
    }
    for (m in CODE_SPAN.findAll(plain)) if (MEDIA_ONLY.containsMatchIn(m.groupValues[1].trim())) add(m.groupValues[1])
    for (m in ABS_PATH.findAll(plain)) add(m.value)
    return out.filter { it.lowercase() !in images }.take(8)
}

private fun fmtSize(n: Long) = if (n >= 1048576) String.format("%.1f MB", n / 1048576.0) else "${maxOf(1, n / 1024)} KB"

@Composable
fun FileEmbeds(text: String) {
    val source = LocalMedia.current ?: return
    val refs = remember(text) { fileRefs(text) }
    if (refs.isEmpty()) return
    Column(Modifier.fillMaxWidth().padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (r in refs) FileEmbed(source, r)
    }
}

@Composable
private fun FileEmbed(source: MediaSource, ref: String) {
    val state by produceState<Pair<Boolean, MediaFile?>>(false to null, ref) { value = true to source.load(ref) }
    val (done, m) = state
    if (done && m == null) return // nicht vorhanden oder nicht freigegeben: nichts zeigen
    val cs = MaterialTheme.colorScheme
    val ctx = LocalContext.current
    Surface(color = cs.surfaceContainer, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth().border(1.dp, cs.outlineVariant, RoundedCornerShape(12.dp))) {
        Column {
            Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                val icon = when (m?.kind) { "image" -> "🖼"; "video" -> "🎬"; "audio" -> "🎵"; "pdf" -> "📕"; else -> "📄" }
                Text("$icon ${m?.name ?: ref.substringAfterLast('/').substringAfterLast('\\')}", Modifier.weight(1f), fontWeight = FontWeight.SemiBold, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (m != null && m.size > 0) Text(fmtSize(m.size), fontSize = 11.sp, color = cs.onSurfaceVariant)
                if (!done) CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                // Video und PDF in einer anderen App öffnen (über die eigene Freigabe im Zwischenspeicher)
                m?.file?.takeIf { m.kind == "video" || m.kind == "pdf" }?.let { f ->
                    TextButton(onClick = {
                        runCatching {
                            val u = FileProvider.getUriForFile(ctx, ctx.packageName + ".files", f)
                            ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_VIEW).setDataAndType(u, m.media).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), m.name))
                        }
                    }) { Text(tr("Öffnen", "Open", "Aç"), fontSize = 12.sp) }
                }
            }
            if (m == null) return@Column
            when {
                m.error != null -> Text(if (m.error == "zu groß") tr("Zu groß für die Vorschau (höchstens 25 MB)", "Too large for the preview (max. 25 MB)", "Önizleme için çok büyük (en fazla 25 MB)") else m.error,
                    Modifier.padding(start = 12.dp, end = 12.dp, bottom = 8.dp), fontSize = 12.sp, color = cs.onSurfaceVariant)
                m.kind == "image" && m.image != null -> ZoomableThumb(m.image, m.name, Modifier.fillMaxWidth().heightIn(max = 320.dp).padding(start = 8.dp, end = 8.dp, bottom = 8.dp))
                m.kind == "video" && m.file != null -> VideoPlayer(m.file)
                m.kind == "audio" && m.file != null -> AudioPlayer(m.file)
                m.kind == "markdown" && m.text != null -> Collapsible(m.text.length < 3000) { Markdown(m.text.take(200_000)) }
                m.kind == "text" && m.text != null -> Collapsible(false) { CodeBlock(m.text.take(20_000)) }
            }
        }
    }
}

@Composable
private fun Collapsible(initial: Boolean, content: @Composable () -> Unit) {
    var open by remember { mutableStateOf(initial) }
    Text((if (open) "▾ " else "▸ ") + tr("Inhalt", "Content", "İçerik"), Modifier.clickable { open = !open }.padding(horizontal = 12.dp, vertical = 4.dp), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    if (open) Column(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp).heightIn(max = 520.dp)) { content() }
}

@Composable
private fun VideoPlayer(file: File) {
    AndroidView(factory = { c ->
        VideoView(c).apply {
            val mc = MediaController(c)
            mc.setAnchorView(this)
            setMediaController(mc)
            setVideoPath(file.path)
            setOnPreparedListener { seekTo(1) } // erstes Bild zeigen, nicht abspielen
        }
    }, modifier = Modifier.fillMaxWidth().height(220.dp).padding(start = 8.dp, end = 8.dp, bottom = 8.dp), onRelease = { it.stopPlayback() })
}

@Composable
private fun AudioPlayer(file: File) {
    var playing by remember { mutableStateOf(false) }
    val player = remember(file) { runCatching { MediaPlayer().apply { setDataSource(file.path); prepare(); setOnCompletionListener { playing = false } } }.getOrNull() }
    DisposableEffect(player) { onDispose { player?.release() } }
    if (player == null) { Text(tr("nicht abspielbar", "cannot be played", "oynatılamıyor"), Modifier.padding(12.dp), fontSize = 12.sp); return }
    Row(Modifier.padding(start = 4.dp, end = 12.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        TextButton(onClick = { if (playing) player.pause() else player.start(); playing = !playing }) { Text(if (playing) "⏸ " + tr("Pause", "Pause", "Duraklat") else "▶ " + tr("Abspielen", "Play", "Oynat")) }
        Spacer(Modifier.weight(1f))
        Text("${player.duration / 60000}:${String.format("%02d", player.duration / 1000 % 60)}", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
