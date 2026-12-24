package de.arfep.swapline.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.Locale

// Oberfläche Deutsch, Englisch oder Türkisch nach Systemsprache (wie tr() in src/main.js). Türkisch: dritter Wert (Texte
// mit eingesetzten Werten) oder TR_TEXTS (Schlüssel = deutscher Text); fehlt beides, Englisch.
fun tr(de: String, en: String, tk: String? = null): String = when (Locale.getDefault().language) {
    "de" -> de
    "tr" -> tk ?: TR_TEXTS[de] ?: en
    else -> en
}

// Akzentfarben wie am PC (blau, gruen, violett, grau), je hell und dunkel: Farbe und Schrift darauf
class AccentColors(val dark: Color, val onDark: Color, val light: Color, val onLight: Color)
val ACCENTS = linkedMapOf(
    "blau" to AccentColors(Color(0xFF5BA6FF), Color(0xFF071A30), Color(0xFF0A5FCC), Color.White),
    "gruen" to AccentColors(Color(0xFF4CC38A), Color(0xFF06210F), Color(0xFF14794F), Color.White),
    "violett" to AccentColors(Color(0xFFA99BFF), Color(0xFF150C3D), Color(0xFF5B47C9), Color.White),
    "grau" to AccentColors(Color(0xFFE8E9EA), Color(0xFF1C1D1F), Color(0xFF26292C), Color.White),
)
// Gewählte Akzentfarbe und hell/dunkel – von SwaplineTheme gesetzt
object Look {
    var accent by mutableStateOf("blau")
    var dark by mutableStateOf(true)
    private val set get() = ACCENTS[accent] ?: ACCENTS.getValue("blau")
    val color get() = if (dark) set.dark else set.light
    val on get() = if (dark) set.onDark else set.onLight
}
val Accent: Color get() = Look.color
val Danger: Color get() = if (Look.dark) Color(0xFFFF7A85) else Color(0xFFC2263A)
val Warn: Color get() = if (Look.dark) Color(0xFFF0B94A) else Color(0xFF9A6700)
val Ok: Color get() = if (Look.dark) Color(0xFF5CCB95) else Color(0xFF14794F)

private fun dark(a: Color, on: Color) = darkColorScheme(
    primary = a, onPrimary = on, primaryContainer = a, onPrimaryContainer = on,
    background = Color(0xFF1C1D1F), onBackground = Color(0xFFEDEEEF), surface = Color(0xFF1C1D1F), onSurface = Color(0xFFEDEEEF),
    surfaceVariant = Color(0xFF2E3033), onSurfaceVariant = Color(0xFFA2A6AB),
    surfaceContainerLow = Color(0xFF242628), surfaceContainer = Color(0xFF242628), surfaceContainerHigh = Color(0xFF2A2C2F), surfaceContainerHighest = Color(0xFF2E3033),
    secondaryContainer = Color(0xFF2E3033), onSecondaryContainer = Color(0xFFEDEEEF), outline = Color(0xFF4A4E53), outlineVariant = Color(0xFF3B3E42), error = Color(0xFFFF7A85),
)
private fun light(a: Color, on: Color) = lightColorScheme(
    primary = a, onPrimary = on, primaryContainer = a, onPrimaryContainer = on,
    background = Color.White, onBackground = Color(0xFF1C1E21), surface = Color.White, onSurface = Color(0xFF1C1E21),
    surfaceVariant = Color(0xFFE9EBED), onSurfaceVariant = Color(0xFF5F646A),
    surfaceContainerLow = Color(0xFFF3F4F5), surfaceContainer = Color(0xFFF3F4F5), surfaceContainerHigh = Color(0xFFEEF0F1), surfaceContainerHighest = Color(0xFFE4E6E9),
    secondaryContainer = Color(0xFFE4E6E9), onSecondaryContainer = Color(0xFF1C1E21), outline = Color(0xFFB9BDC2), outlineVariant = Color(0xFFD8DADD), error = Color(0xFFC2263A),
)

@Composable
fun SwaplineTheme(accent: String = "blau", content: @Composable () -> Unit) {
    val d = isSystemInDarkTheme()
    if (Look.dark != d) Look.dark = d
    if (Look.accent != accent) Look.accent = accent
    MaterialTheme(colorScheme = if (d) dark(Look.color, Look.on) else light(Look.color, Look.on)) {
        // ohne Surface (durchsichtiges Scaffold) bliebe die Schrift sonst schwarz – im dunklen Design unlesbar
        androidx.compose.runtime.CompositionLocalProvider(androidx.compose.material3.LocalContentColor provides MaterialTheme.colorScheme.onBackground, content = content)
    }
}

fun parseColor(hex: String): Color = runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrDefault(Color(0xFF1581FF))

// Initialen auf Farbfläche – wie die Projekt- und Konto-Symbole in Swapline
@Composable
fun Avatar(name: String, color: String, size: Dp = 36.dp, modifier: Modifier = Modifier, icon: String? = null) {
    if (icon != null && ProjectIcon(icon, size, modifier)) return
    val initials = name.split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1).uppercase() }.ifEmpty { "?" }
    Box(modifier.size(size).background(parseColor(color), RoundedCornerShape(size * 0.3f)), contentAlignment = Alignment.Center) {
        Text(initials, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = (size.value * 0.38f).sp)
    }
}

fun ago(ms: Long): String {
    if (ms <= 0) return ""
    val d = (System.currentTimeMillis() - ms) / 1000
    return when {
        d < 60 -> tr("gerade eben", "just now")
        d < 3600 -> tr("vor ${d / 60} Min.", "${d / 60} min ago", "${d / 60} dk önce")
        d < 86400 -> tr("vor ${d / 3600} Std.", "${d / 3600} h ago", "${d / 3600} sa önce")
        else -> tr("vor ${d / 86400} T.", "${d / 86400} d ago", "${d / 86400} gün önce")
    }
}

fun folderName(p: String) = p.replace('\\', '/').trimEnd('/').substringAfterLast('/').ifEmpty { p }
