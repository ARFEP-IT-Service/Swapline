package de.arfep.swapline.model

import de.arfep.swapline.net.json
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// Limits vom Haupt-PC (usage aus store:get bzw. Ereignis „usage“), wie Swapline am PC sie speichert
class UsageTest {
    @Test fun limitsAndCost() {
        val today = java.time.LocalDate.now(java.time.ZoneOffset.UTC).toString()
        val u = Parse.usage(json.parseToJsonElement("""{"default":{"limits":{"unifiedWindows":{"five_hour":{"utilization":0.42,"resetsAt":1800000000},"seven_day":{"utilization":0.1}},"seenAt":1},"costUsd":3.5,"days":{"$today":1.25}},"leer":{}}""") as JsonElement)
        val d = u["default"]!!
        assertEquals(0.42, d.fiveHour!!.utilization, 1e-9)
        assertEquals(1800000000L, d.fiveHour!!.resetsAt)
        assertNull(d.sevenDay!!.resetsAt)
        assertEquals(1.25, d.costToday!!, 1e-9)
        assertEquals(3.5, d.costTotal!!, 1e-9)
        assertNull(u["leer"]!!.fiveHour)
        assertEquals(emptyMap<String, Limits>(), Parse.usage(null))
    }
}
