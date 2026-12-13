package de.arfep.swapline.model

import de.arfep.swapline.net.json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Vorlesen (Sprechtext wie am PC) und „Bearbeiten“ (Anker = letzte Nachricht vor der eigenen)
class SpeechEditTest {
    @Test fun markdownBecomesSpeech() {
        assertEquals("Titel fett und Link-Text code", Speaker.speechText("## Titel\n- **fett** und [Link-Text](https://x.y) `code`"))
        assertEquals("Hier: (Code-Block) fertig", Speaker.speechText("Hier:\n```js\nconst x = 1;\n```\nfertig"))
        assertEquals("siehe Link", Speaker.speechText("siehe https://example.com/a"))
    }

    private fun chat() = Chat("c1", "h1", null, "p1", "C:\\work", "11111111-1111-4111-8111-111111111111")
    private fun msg(s: String) = json.parseToJsonElement(s).jsonObject

    @Test fun anchorsFromHistory() {
        val c = chat()
        c.ingest(msg("""{"type":"user","uuid":"u1","message":{"role":"user","content":"Erste Frage"}}"""), fromHistory = true)
        c.ingest(msg("""{"type":"assistant","uuid":"a1","message":{"content":[{"type":"text","text":"Antwort"}]}}"""), fromHistory = true)
        c.ingest(msg("""{"type":"user","uuid":"u2","message":{"role":"user","content":"Zweite Frage"}}"""), fromHistory = true)
        val mes = c.items.filterIsInstance<Item.Me>()
        assertTrue(mes.all { it.editable })
        assertNull(mes[0].anchor)                 // erste Nachricht: ganz neu
        assertEquals("a1", mes[1].anchor)         // zweite: nach der ersten Antwort
        c.addOwn("Dritte")
        assertEquals("u2", c.items.filterIsInstance<Item.Me>().last().anchor)
    }

    @Test fun truncateFromDropsLaterMessages() {
        val c = chat()
        c.ingest(msg("""{"type":"user","uuid":"u1","message":{"role":"user","content":"A"}}"""), fromHistory = true)
        c.ingest(msg("""{"type":"assistant","uuid":"a1","message":{"content":[{"type":"text","text":"B"}]}}"""), fromHistory = true)
        c.ingest(msg("""{"type":"user","uuid":"u2","message":{"role":"user","content":"C"}}"""), fromHistory = true)
        c.ingest(msg("""{"type":"assistant","uuid":"a2","message":{"content":[{"type":"text","text":"D"}]}}"""), fromHistory = true)
        val second = c.items.filterIsInstance<Item.Me>()[1]
        c.truncateFrom(second)
        assertEquals(2, c.items.size)
        assertFalse(c.items.any { it is Item.Me && it.text == "C" })
    }
}
