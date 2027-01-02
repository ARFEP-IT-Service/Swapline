package de.arfep.swapline.ui

import de.arfep.swapline.model.LimitWindow
import de.arfep.swapline.model.Parse
import de.arfep.swapline.net.json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate

class DesignTest {
    @Test fun projectIconsFromHostAreChecked() {
        fun icon(v: String) = Parse.store(json.parseToJsonElement("""{"profiles":[],"projects":[{"id":"a","name":"A","icon":"$v"}],"settings":{}}"""))!!.projects[0].icon
        assertNotNull(icon("data:image/png;base64,iVBORw0KGgo="))
        assertNotNull(icon("data:image/svg+xml;base64,PHN2Zz4="))
        assertNull(icon("https://example.org/x.png"))
        assertNull(icon("data:text/html;base64,PHN2Zz4="))
    }

    // Die Symbole der PC-App (shell.js): jedes wird vollständig gelesen
    @Test fun readsEverySymbolOfTheDesktopApp() {
        val src = File(System.getProperty("swapline.repo"), "src/renderer/shell.js").readText().substringAfter("const SYMBOLS = {").substringBefore("\n};")
        val symbols = Regex("""(?m)^  ([a-z]+): '(.*)',$""").findAll(src).toList()
        assertEquals(16, symbols.size)
        for (m in symbols) {
            val (name, body) = m.destructured
            val s = symbolSpec("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 40 40\" data-sym=\"$name\"><rect width=\"40\" height=\"40\" fill=\"#E3B04B\"/><g transform=\"translate(8 8)\" fill=\"none\" stroke=\"#fff\">$body</g></svg>")!!
            assertEquals("#E3B04B", s.color)
            assertEquals(name, Regex("<(path|circle|rect) ").findAll(body).count(), s.paths.size + s.circles.size + s.rects.size)
        }
        assertNull(symbolSpec("<svg><rect width=\"40\" height=\"40\" fill=\"#E3B04B\"/></svg>")) // fremdes SVG: Initialen
    }

    @Test fun expiredLimitCountsAsZero() {
        assertEquals(81, percent(LimitWindow(0.81, 2000), now = 1_000_000))
        assertEquals(0, percent(LimitWindow(0.81, 500), now = 1_000_000))
        assertEquals(34, percent(LimitWindow(0.34, null)))
    }

    @Test fun filtersKeepWaitingAndWorkingApart() {
        fun line(w: Boolean, r: Boolean, u: Boolean) = ChatLine("k", "t", "", 0, "", null, w, r, u, false) {}
        assertTrue(line(true, true, false).matches(ChatFilter.WAITING))
        assertFalse(line(true, true, false).matches(ChatFilter.WORKING))
        assertTrue(line(false, true, false).matches(ChatFilter.WORKING))
        assertTrue(line(false, false, true).matches(ChatFilter.NEW))
    }

    @Test fun christmasSeason() {
        assertTrue(Xmas.season(LocalDate.of(2026, 12, 1))); assertTrue(Xmas.season(LocalDate.of(2026, 12, 26)))
        assertFalse(Xmas.season(LocalDate.of(2026, 12, 27))); assertFalse(Xmas.season(LocalDate.of(2027, 1, 2)))
        assertTrue(Xmas.winter(LocalDate.of(2026, 12, 27))); assertTrue(Xmas.winter(LocalDate.of(2027, 2, 28))); assertFalse(Xmas.winter(LocalDate.of(2027, 3, 1)))
        assertFalse(Xmas.season(LocalDate.of(2026, 11, 30)))
    }
}
