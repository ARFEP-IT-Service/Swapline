package de.arfep.swapline.ui

import org.junit.Assert.assertEquals
import org.junit.Test

// Dateien aus Antworten: dieselben Bezüge wie in Swapline am PC (tests/ui/ui.test.js „Dateien: …“)
class EmbedsTest {
    @Test fun refsLikePc() {
        val text = "Fertig: `notiz.md`, Video `clip.mp4`, [Ton](ton.mp3), `doku.pdf`, [Daten](daten.json), `fake.mp4`, `C:\\Windows\\win.ini` und `package.json`."
        assertEquals(listOf("ton.mp3", "daten.json", "notiz.md", "clip.mp4", "doku.pdf", "fake.mp4"), fileRefs(text))
    }
    @Test fun absolutePathsAndSkipped() {
        val text = "Bild: ![x](shot.png)\nGespeichert unter /home/me/out/video.webm und C:\\Users\\X\\bild.jpg.\n```\n/tmp/im-code.mp4\n```\nhttps://example.com/a.mp4 [Web](https://example.com/b.pdf)"
        assertEquals(listOf("/home/me/out/video.webm", "C:\\Users\\X\\bild.jpg"), fileRefs(text))
    }
    @Test fun atMostEight() {
        assertEquals(8, fileRefs((1..12).joinToString(" ") { "`f$it.png`" }).size)
    }
}
