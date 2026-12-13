// Antworten vorlesen: Android-Sprachausgabe (TextToSpeech), Satz für Satz, sobald ein Satz fertig gestreamt ist – wie
// Swapline am PC. Code-Blöcke werden nicht vorgelesen. Der Text bleibt auf dem Handy (Sprachausgabe des Systems).
package de.arfep.swapline.model

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.Locale

class Speaker(ctx: Context) {
    // spricht gerade (für den Gesprächsmodus: erst danach wieder zuhören)
    var speaking by mutableStateOf(false)
        private set
    private val main = Handler(Looper.getMainLooper())
    private var ready = false
    private var pending = 0
    private var next = 0
    private var spokenChat: String? = null
    private var spokenText = ""   // bereits vorgelesener Anfang der aktuellen Antwort
    private val queue = mutableListOf<String>()   // vor dem Start der Sprachausgabe angefallen
    var rate = 1f

    private val tts: TextToSpeech = TextToSpeech(ctx.applicationContext) { status ->
        ready = status == TextToSpeech.SUCCESS
        if (ready) {
            runCatching { tts.language = Locale.getDefault() }
            tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) {}
                override fun onDone(id: String?) = finished()
                @Deprecated("Deprecated in Java") override fun onError(id: String?) = finished()
                override fun onError(id: String?, errorCode: Int) = finished()
            })
            main.post { queue.forEach { say(it) }; queue.clear() }
        }
    }

    private fun finished() { main.post { pending = (pending - 1).coerceAtLeast(0); if (pending == 0) speaking = false } }

    private fun say(text: String) {
        if (!ready) { queue += text; speaking = true; return }
        pending++; speaking = true
        tts.setSpeechRate(rate)
        tts.speak(text, TextToSpeech.QUEUE_ADD, null, "sl" + next++)
    }

    // Antwort eines Chats (wächst beim Streamen); final = komplett → Rest vorlesen
    fun feed(chatId: String, text: String, final: Boolean) {
        if (chatId != spokenChat || !text.startsWith(spokenText)) { spokenChat = chatId; spokenText = "" }
        var upto = if (final) text.length else {
            var last = -1
            Regex("[.!?…:](?=\\s)|\\n").findAll(text).forEach { last = it.range.first + 1 }
            last
        }
        // nie mitten in einem offenen Code-Block abschneiden
        val fences = Regex("```").findAll(text.take(upto.coerceAtLeast(0))).toList()
        if (fences.size % 2 == 1) upto = fences.last().range.first
        if (upto > spokenText.length) {
            val chunk = speechText(text.substring(spokenText.length, upto), de.arfep.swapline.ui.tr("(Code-Block)", "(code block)", "(kod bloğu)"), de.arfep.swapline.ui.tr("Link", "link", "bağlantı"))
            spokenText = text.take(upto)
            if (chunk.isNotBlank()) say(chunk)
        }
    }

    fun stop() {
        queue.clear(); pending = 0; speaking = false; spokenText = ""
        runCatching { tts.stop() }
    }

    fun test(text: String) { stop(); say(text) }

    fun shutdown() = runCatching { tts.shutdown() }

    companion object {
        // Markdown → Sprechtext (gleiche Regeln wie am PC)
        fun speechText(s: String, codeWord: String = "(Code-Block)", linkWord: String = "Link"): String = s
            .replace(Regex("```[\\s\\S]*?```"), " $codeWord ")
            .replace(Regex("`([^`]*)`"), "$1")
            .replace(Regex("!\\[[^\\]]*\\]\\([^)]*\\)"), "")
            .replace(Regex("\\[([^\\]]+)\\]\\([^)]*\\)"), "$1")
            .replace(Regex("https?://\\S+"), linkWord)
            .replace(Regex("(?m)^\\s{0,3}(#{1,6}|>|[-*+]|\\d+\\.)\\s+"), "")
            .replace(Regex("[*_~|#]+"), " ")
            .replace(Regex("\\s+"), " ").trim()
    }
}
