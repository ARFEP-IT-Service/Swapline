@file:OptIn(ExperimentalMaterial3Api::class)

package de.arfep.swapline.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ViewList
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import de.arfep.swapline.model.AppModel
import de.arfep.swapline.model.Chat
import de.arfep.swapline.model.HostState
import de.arfep.swapline.model.Limits
import de.arfep.swapline.model.LimitWindow
import de.arfep.swapline.model.Project
import de.arfep.swapline.model.within
import de.arfep.swapline.net.LinkState
import kotlin.math.roundToInt

@Composable
fun StatusDot(state: LinkState, busy: Boolean = false) {
    val c = when (state) { LinkState.CONNECTED -> if (busy) Accent else Ok; LinkState.OFF -> Color.Gray; else -> Warn }
    Box(Modifier.size(9.dp).background(c, CircleShape))
}

fun stateText(h: HostState) = when (h.state) {
    LinkState.CONNECTED -> if (h.parent != null) tr("SSH-Server über den Haupt-PC", "SSH server via the host PC") else if (h.link.via == "relay") tr("verbunden über Vermittler", "connected via relay") else tr("verbunden", "connected")
    LinkState.CONNECTING -> tr("verbinde …", "connecting …")
    LinkState.RECONNECTING -> tr("nicht erreichbar – neuer Versuch …", "unreachable – retrying …")
    LinkState.OFF -> tr("getrennt", "disconnected")
}

// Eine Zeile der Chatliste: eigener/beigetretener Chat oder offener Chat am Haupt-PC (noch nicht geöffnet)
internal data class ChatLine(val key: String, val title: String, val preview: String, val updated: Long, val cwd: String, val project: Project?, val waiting: Boolean, val running: Boolean, val unread: Boolean, val onPc: Boolean, val open: () -> Unit)
internal enum class ChatFilter { ALL, WAITING, WORKING, NEW }
internal fun ChatLine.matches(f: ChatFilter) = when (f) { ChatFilter.ALL -> true; ChatFilter.WAITING -> waiting; ChatFilter.WORKING -> running && !waiting; ChatFilter.NEW -> unread }

// Projekt eines Chats: Zuordnung am Haupt-PC geht vor, sonst der Ordner
internal fun projectOf(h: HostState, cwd: String, projectId: String?): Project? {
    val all = h.store?.projects.orEmpty()
    return if (projectId != null) all.firstOrNull { it.id == projectId } else all.firstOrNull { it.cwd.isNotEmpty() && within(cwd, it.cwd) }
}
private fun lines(model: AppModel, h: HostState, onOpen: (Chat) -> Unit): List<ChatLine> {
    val mine = model.chats.filter { it.hostId == h.id }
    return (mine.map { c ->
        val pid = c.hostTab?.let { ht -> h.openTabs.firstOrNull { it.id == ht }?.projectId }
        ChatLine("c" + c.id, c.title.ifBlank { tr("Neuer Chat", "New chat") }, c.preview, c.updated, c.cwd, projectOf(h, c.cwd, pid), c.waiting, c.running || c.tasksRunning, c.unread, c.mirror) { onOpen(c) }
    } + h.openTabs.filter { t -> mine.none { it.hostTab == t.id } }.map { t ->
        ChatLine("o" + t.id, t.title.ifBlank { tr("Chat", "Chat") }, t.preview, t.updated, t.cwd, projectOf(h, t.cwd, t.projectId), false, t.running, false, true) { onOpen(model.openMirror(h, t)) }
    }).sortedByDescending { it.updated }
}

private const val CHATS = 0
private const val PROJECTS = 1
private const val HISTORY = 2

@Composable
fun HomeScreen(model: AppModel, hostId: String?, onHost: (String) -> Unit, onOpen: (Chat) -> Unit, onDevices: () -> Unit, onPair: () -> Unit, onNewChat: (HostState) -> Unit, onSettings: () -> Unit) {
    val h = model.host(hostId ?: "") ?: model.hosts.firstOrNull()
    var tab by rememberSaveable { mutableStateOf(CHATS) }
    var loose by rememberSaveable { mutableStateOf(false) } // nur Chats ohne Projekt (Karte „Ohne Projekt“)
    var accounts by remember { mutableStateOf(false) }
    // aus einem Chat mit /resume: gleich den Verlauf zeigen
    LaunchedEffect(model.wantHistory, h?.id) { if (model.wantHistory && h != null) { tab = HISTORY; model.loadHistory(h); model.wantHistory = false } }
    BackHandler(tab != CHATS || loose || h?.projectFilter != null) { if (loose || h?.projectFilter != null) { loose = false; h?.projectFilter = null } else tab = CHATS }

    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        XmasBackground(model)
        Scaffold(
            containerColor = Color.Transparent,
            topBar = { if (h != null) HostHeader(model, h, onHost, onDevices, onNewChat) },
            bottomBar = {
                if (h != null) BottomBar(model, h, tab, waiting = model.chats.count { it.hostId == h.id && it.waiting }, onAccounts = { accounts = true }, onSettings = onSettings) {
                    if (it == CHATS && tab == CHATS) { loose = false; h.projectFilter = null }
                    tab = it
                    if (it == HISTORY) model.loadHistory(h)
                }
            },
        ) { pad ->
            if (h == null) {
                Column(Modifier.fillMaxSize().padding(pad).padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(tr("Noch kein Haupt-PC gekoppelt", "No host PC paired yet"), style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(8.dp))
                    Text(tr("Swapline auf dem Handy nutzt Claude Code auf deinem PC. Am PC in Swapline: Menü oben rechts → Fernzugriff → „Fernzugriff erlauben“ → „Gerät koppeln …“.",
                        "Swapline on the phone uses Claude Code on your PC. In Swapline on the PC: menu at the top right → Remote access → “Allow remote access” → “Pair device …”."),
                        color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                    Spacer(Modifier.height(20.dp))
                    Button(onClick = onPair) { Text(tr("Haupt-PC koppeln", "Pair host PC")) }
                    TextButton(onClick = onSettings) { Text(tr("Einstellungen", "Settings")) }
                }
                return@Scaffold
            }
            Column(Modifier.fillMaxSize().padding(pad)) {
                UpdateBanner(model)
                if (!h.connected && h.store == null) Offline(model, h)
                else when (tab) {
                    PROJECTS -> ProjectsPage(model, h) { p -> h.projectFilter = p.id; loose = false; tab = CHATS }
                    HISTORY -> HistoryList(model, h, onOpen)
                    else -> ChatsPage(model, h, loose, { loose = it }, onOpen)
                }
            }
        }
        if (h != null) XmasSleigh(model)
    }
    if (accounts && h != null) ModalBottomSheet(onDismissRequest = { accounts = false }, containerColor = MaterialTheme.colorScheme.surfaceContainer) { Accounts(model, h) { accounts = false } }
}

@Composable
private fun Offline(model: AppModel, h: HostState) = Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        if (h.state == LinkState.CONNECTING) CircularProgressIndicator()
        else Text(tr("Haupt-PC nicht erreichbar. Läuft Swapline dort mit eingeschaltetem Fernzugriff, und ist das Handy im selben Netz (oder per Tailscale/VPN verbunden)?",
            "Host PC unreachable. Is Swapline running there with remote access on, and is the phone on the same network (or connected via Tailscale/VPN)?"),
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        h.error?.let { Spacer(Modifier.height(8.dp)); Text(it, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        Spacer(Modifier.height(12.dp))
        TextButton(onClick = { model.connect(h) }) { Text(tr("Erneut verbinden", "Reconnect")) }
    }
}

// Kopf: Haupt-PC mit Verbindungsstatus (antippen: wechseln, verwalten) und „Neuer Chat“
@Composable
private fun HostHeader(model: AppModel, h: HostState, onHost: (String) -> Unit, onDevices: () -> Unit, onNewChat: (HostState) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    val all = model.hosts.flatMap { x -> listOf(x) + model.servers.filter { it.parent === x } }
    Row(Modifier.fillMaxWidth().statusPadding().padding(start = 18.dp, end = 16.dp, top = 12.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) {
            Row(Modifier.clip(RoundedCornerShape(10.dp)).clickable { menu = true }.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f, false)) {
                    Text(h.record.name, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold, fontSize = 21.sp)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        StatusDot(h.state)
                        Spacer(Modifier.width(6.dp))
                        Text(stateText(h), fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                Icon(Icons.Default.ArrowDropDown, tr("Haupt-PCs", "Host PCs"))
            }
            DropdownMenu(menu, { menu = false }) {
                for (x in all) DropdownMenuItem(
                    text = { Text(x.record.name) },
                    // SSH-Server eingerückt unter ihrem Haupt-PC
                    modifier = if (x.parent != null) Modifier.padding(start = 16.dp) else Modifier,
                    leadingIcon = { StatusDot(x.state, model.chats.any { it.hostId == x.id && it.running }) },
                    onClick = { menu = false; onHost(x.id) })
                HorizontalDivider()
                DropdownMenuItem(text = { Text(tr("Haupt-PCs verwalten", "Manage host PCs")) }, onClick = { menu = false; onDevices() })
            }
        }
        if (h.connected && h.store?.newChats != false && h.store?.profiles?.isNotEmpty() == true)
            Button(onClick = { onNewChat(h) }, shape = RoundedCornerShape(12.dp), contentPadding = PaddingValues(horizontal = 14.dp)) { Text(tr("Neuer Chat", "New chat")) }
    }
}

// Leiste unten: Verbrauch des gewählten Kontos (antippen: alle Konten) und die Seiten
@Composable
private fun BottomBar(model: AppModel, h: HostState, tab: Int, waiting: Int, onAccounts: () -> Unit, onSettings: () -> Unit, onTab: (Int) -> Unit) {
    val cs = MaterialTheme.colorScheme
    Column(Modifier.navigationBarsPadding().padding(start = 14.dp, end = 14.dp, bottom = 10.dp)) {
        XmasLights(model)
        Surface(color = cs.surfaceContainer, shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, cs.outlineVariant), shadowElevation = 6.dp) {
            Column(Modifier.padding(4.dp)) {
                val st = h.store
                val p = st?.profiles?.firstOrNull { it.id == (h.profileId ?: st.activeProfileId) } ?: st?.profiles?.firstOrNull()
                if (p != null) {
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClickLabel = tr("Konten und Verbrauch", "Accounts and usage"), onClick = onAccounts).heightIn(min = 48.dp).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Avatar(p.name, p.color, 22.dp)
                        Spacer(Modifier.width(8.dp))
                        Text(p.name, Modifier.weight(0.7f), maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        val u = h.usage[p.id]
                        Meter(tr("5 Std", "5 hrs"), u?.fiveHour, Modifier.weight(1f))
                        Spacer(Modifier.width(12.dp))
                        Meter(tr("Woche", "Week"), u?.sevenDay, Modifier.weight(1f))
                    }
                    HorizontalDivider(color = cs.outlineVariant, modifier = Modifier.padding(horizontal = 6.dp))
                }
                Row(Modifier.fillMaxWidth()) {
                    NavItem(Icons.Outlined.ChatBubbleOutline, tr("Chats", "Chats"), tab == CHATS, Modifier.weight(1f), waiting) { onTab(CHATS) }
                    NavItem(Icons.Outlined.GridView, tr("Projekte", "Projects"), tab == PROJECTS, Modifier.weight(1f)) { onTab(PROJECTS) }
                    NavItem(Icons.Outlined.History, tr("Verlauf", "History"), tab == HISTORY, Modifier.weight(1f)) { onTab(HISTORY) }
                    NavItem(Icons.Outlined.Settings, tr("Mehr", "More"), false, Modifier.weight(1f)) { onSettings() }
                }
            }
        }
    }
}

@Composable
private fun NavItem(ic: ImageVector, label: String, on: Boolean, modifier: Modifier, badge: Int = 0, onClick: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Column(modifier.clip(RoundedCornerShape(11.dp)).background(if (on) cs.surfaceContainerHighest else Color.Transparent).clickable(onClick = onClick).heightIn(min = 50.dp).padding(vertical = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box {
            Icon(ic, null, Modifier.size(20.dp), tint = if (on) cs.onSurface else cs.onSurfaceVariant)
            if (badge > 0) Text("$badge", Modifier.align(Alignment.TopEnd).padding(start = 22.dp).background(Warn, CircleShape).padding(horizontal = 5.dp), fontSize = 10.sp, lineHeight = 14.sp, fontWeight = FontWeight.Bold, color = cs.background)
        }
        Text(label, fontSize = 11.5.sp, maxLines = 1, color = if (on) cs.onSurface else cs.onSurfaceVariant, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal)
    }
}

// Abgelaufener Zeitraum: wieder 0 %
internal fun percent(w: LimitWindow, now: Long = System.currentTimeMillis()) = if (w.resetsAt != null && w.resetsAt * 1000 < now) 0 else (w.utilization * 100).roundToInt()

@Composable
private fun Meter(label: String, w: LimitWindow?, modifier: Modifier, long: Boolean = false) {
    val cs = MaterialTheme.colorScheme
    val pct = w?.let { percent(it) }
    Column(modifier) {
        Row {
            Text(label, fontSize = 11.5.sp, color = cs.onSurfaceVariant, modifier = Modifier.weight(1f), maxLines = 1)
            Text(pct?.let { "$it %" } ?: "–", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
        }
        LinearProgressIndicator(progress = { ((pct ?: 0) / 100f).coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth().padding(top = 3.dp).height(4.dp), gapSize = 0.dp, drawStopIndicator = {},
            color = if ((pct ?: 0) >= 95) Danger else if ((pct ?: 0) >= 80) Warn else cs.primary, trackColor = cs.outlineVariant)
        if (long) Text(w?.resetsAt?.takeIf { it * 1000 > System.currentTimeMillis() }?.let { resetIn(it) } ?: "", fontSize = 11.sp, color = cs.onSurfaceVariant)
    }
}

// Alle Konten des Haupt-PCs mit Limits und Gegenwert; antippen wählt das Konto für Verlauf und neue Chats
@Composable
private fun Accounts(model: AppModel, h: HostState, onDone: () -> Unit) {
    val st = h.store ?: return
    val cs = MaterialTheme.colorScheme
    val active = h.profileId ?: st.activeProfileId
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(bottom = 20.dp)) {
        for (p in st.profiles) {
            val u: Limits? = h.usage[p.id]
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable { h.profileId = p.id; model.loadHistory(h); onDone() }.padding(12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Avatar(p.name, p.color, 24.dp)
                    Spacer(Modifier.width(10.dp))
                    Text(p.name, Modifier.weight(1f), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(if (p.id == active) tr("Aktiv", "Active") else tr("Wechseln", "Switch"), fontSize = 12.sp, color = if (p.id == active) Accent else cs.onSurfaceVariant)
                }
                Row(Modifier.padding(top = 8.dp)) {
                    Meter(tr("5 Std", "5 hrs"), u?.fiveHour, Modifier.weight(1f), long = true)
                    Spacer(Modifier.width(18.dp))
                    Meter(tr("Woche", "Week"), u?.sevenDay, Modifier.weight(1f), long = true)
                }
                if (u?.fiveHour == null && u?.sevenDay == null) Text(tr("Limits erscheinen nach der ersten Nachricht", "Limits appear after the first message"), fontSize = 12.sp, color = cs.onSurfaceVariant)
                if (u?.costTotal != null) Row(Modifier.padding(top = 4.dp)) {
                    Text(tr("Gegenwert heute / gesamt", "Equivalent today / total"), fontSize = 12.sp, color = cs.onSurfaceVariant, modifier = Modifier.weight(1f))
                    Text(String.format(java.util.Locale.US, "$%.2f / $%.2f", u.costToday ?: 0.0, u.costTotal), fontSize = 12.sp)
                }
            }
        }
    }
}
// „in 2 Std 5 Min“ bis zum Zurücksetzen (Sekunden seit 1970)
internal fun resetIn(sec: Long): String {
    val m = maxOf(0L, (sec * 1000 - System.currentTimeMillis()) / 60000)
    if (m < 60) return tr("in $m Min", "in $m min", "$m dk içinde")
    val h = m / 60
    return if (h < 48) tr("in $h Std ${m % 60} Min", "in $h h ${m % 60} min", "$h sa ${m % 60} dk içinde") else tr("in ${h / 24} T", "in ${h / 24} d", "${h / 24} gün içinde")
}

// Projekt-Filter: Zuordnung vom Haupt-PC (projectId) geht vor, sonst der Ordner des Chats
internal fun inFilter(h: HostState, cwd: String, projectId: String? = null): Boolean {
    val pid = h.projectFilter ?: return true
    val p = h.store?.projects?.firstOrNull { it.id == pid } ?: return true
    if (projectId != null) return projectId == pid
    return p.cwd.isNotEmpty() && within(cwd, p.cwd)
}


@Composable
private fun SearchField(q: String, onQ: (String) -> Unit, label: String) = OutlinedTextField(q, onQ, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), singleLine = true, shape = RoundedCornerShape(12.dp),
    leadingIcon = { Icon(Icons.Outlined.Search, null) }, placeholder = { Text(label) })

@Composable
private fun ChipButton(label: String, n: Int?, on: Boolean, onClick: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.clip(RoundedCornerShape(10.dp)).background(if (on) cs.surfaceContainerHighest else Color.Transparent).clickable(onClick = onClick).heightIn(min = 40.dp).padding(horizontal = 11.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, fontSize = 13.5.sp, maxLines = 1, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal, color = if (on) cs.onSurface else cs.onSurfaceVariant)
        if (n != null) Text(" $n", fontSize = 13.sp, color = cs.onSurfaceVariant)
    }
}

@Composable
private fun ChatsPage(model: AppModel, h: HostState, loose: Boolean, onLoose: (Boolean) -> Unit, onOpen: (Chat) -> Unit) {
    var q by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf(ChatFilter.ALL) }
    val project = h.projectFilter?.let { id -> h.store?.projects?.firstOrNull { it.id == id } }
    val all = lines(model, h, onOpen).filter { if (loose) it.project == null else project == null || it.project?.id == project.id }
    val rows = all.filter { it.matches(filter) && (q.isBlank() || it.title.contains(q, true) || it.preview.contains(q, true) || it.project?.name?.contains(q, true) == true) }
    val sub = project != null || loose
    if (sub) Row(Modifier.fillMaxWidth().padding(start = 6.dp, end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = { h.projectFilter = null; onLoose(false) }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Zurück", "Back")) }
        if (project != null) { Avatar(project.name, project.color, 30.dp, icon = project.icon); Spacer(Modifier.width(10.dp)) }
        Column(Modifier.weight(1f)) {
            Text(project?.name ?: tr("Ohne Projekt", "No project"), fontWeight = FontWeight.SemiBold, fontSize = 17.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            h.store?.groups?.firstOrNull { it.id == project?.groupId }?.let { Text(it.name, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
    SearchField(q, { q = it }, tr("Chats durchsuchen", "Search chats"))
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).horizontalScroll(rememberScrollState())) {
            for ((f, l) in listOf(ChatFilter.ALL to tr("Alle", "All"), ChatFilter.WAITING to tr("Wartet", "Waiting"), ChatFilter.WORKING to tr("Arbeitet", "Working"), ChatFilter.NEW to tr("Neu", "New")))
                ChipButton(l, all.count { it.matches(f) }, filter == f) { filter = f }
        }
        if (!sub) IconButton(onClick = { model.changeFolderView(!model.folderView) }) {
            if (model.folderView) Icon(Icons.AutoMirrored.Outlined.ViewList, tr("Als Liste zeigen", "Show as list")) else Icon(Icons.Outlined.Folder, tr("Nach Ordnern zeigen", "Show by folder"))
        }
    }
    PullToRefreshBox(isRefreshing = false, onRefresh = { model.refresh(h) }, modifier = Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
            if (rows.isEmpty()) item {
                Text(if (q.isNotBlank() || filter != ChatFilter.ALL) tr("Hier ist gerade nichts.", "Nothing here right now.") else tr("Keine offenen Chats. Neuen Chat starten oder einen aus dem Verlauf fortsetzen.", "No open chats. Start a new chat or continue one from the history."),
                    Modifier.padding(24.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            else if (model.folderView && !sub) folders(rows, h) { p -> if (p == null) onLoose(true) else h.projectFilter = p.id }
            else {
                val waiting = rows.filter { it.waiting }; val working = rows.filter { it.running && !it.waiting }; val done = rows.filter { !it.running && !it.waiting }
                section(tr("Wartet auf dich", "Waiting for you"), waiting, true)
                section(tr("Arbeitet", "Working"), working)
                section(if (waiting.isEmpty() && working.isEmpty()) null else tr("Fertig", "Done"), done)
            }
        }
    }
}

private fun LazyListScope.section(title: String?, rows: List<ChatLine>, warn: Boolean = false) {
    if (rows.isEmpty()) return
    if (title != null) item(key = "s$title") { Text(title, Modifier.padding(start = 4.dp, top = 12.dp, bottom = 6.dp), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = if (warn) Warn else MaterialTheme.colorScheme.onSurfaceVariant) }
    items(rows.size, key = { rows[it].key }) { i -> Boxed(i, rows.size) { ChatRow(rows[i]) } }
}
// Zeilen als zusammenhängender Kasten: nur oben und unten abgerundet
@Composable
private fun Boxed(i: Int, n: Int, content: @Composable () -> Unit) {
    val top = if (i == 0) 14.dp else 0.dp; val bottom = if (i == n - 1) 14.dp else 0.dp
    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(top, top, bottom, bottom)).background(MaterialTheme.colorScheme.surfaceContainer)) { content() }
}

private fun LazyListScope.folders(rows: List<ChatLine>, h: HostState, onPick: (Project?) -> Unit) {
    val cards = rows.groupBy { it.project?.id }.values.sortedWith(compareByDescending<List<ChatLine>> { l -> l.any { it.waiting } }.thenByDescending { l -> l.any { it.running } }.thenByDescending { l -> l.any { it.unread } }.thenByDescending { l -> l.maxOf { it.updated } })
    items(cards.chunked(2)) { pair ->
        Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            for (l in pair) {
                val p = l.first().project
                Column(Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).background(MaterialTheme.colorScheme.surfaceContainer).clickable { onPick(p) }.padding(14.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        ProjectAvatar(p, 36)
                        Spacer(Modifier.weight(1f))
                        if (l.any { it.running && !it.waiting }) CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                    }
                    Text(p?.name ?: tr("Ohne Projekt", "No project"), Modifier.padding(top = 8.dp), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(h.store?.groups?.firstOrNull { it.id == p?.groupId }?.name ?: "", fontSize = 12.sp, maxLines = 1, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    val w = l.count { it.waiting }; val a = l.count { it.running && !it.waiting }; val n = l.count { it.unread }
                    Text(when { w > 0 -> tr("$w wartet", "$w waiting", "$w bekliyor"); a > 0 -> tr("$a arbeitet", "$a working", "$a çalışıyor"); n > 0 -> tr("$n neu", "$n new", "$n yeni"); l.size == 1 -> tr("1 Chat", "1 chat"); else -> tr("${l.size} Chats", "${l.size} chats", "${l.size} sohbet") },
                        fontSize = 12.5.sp, color = if (w > 0) Warn else if (n > 0 && a == 0) Accent else MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (pair.size == 1) Spacer(Modifier.weight(1f))
        }
    }
}

@Composable
private fun ProjectAvatar(p: Project?, size: Int) {
    if (p != null) Avatar(p.name, p.color, size.dp, icon = p.icon)
    else Box(Modifier.size(size.dp).background(MaterialTheme.colorScheme.surfaceContainerHighest, RoundedCornerShape((size * 0.3f).dp)), contentAlignment = Alignment.Center) {
        Icon(Icons.Outlined.ChatBubbleOutline, null, Modifier.size((size * 0.55f).dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun ChatRow(l: ChatLine) {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().clickable(onClick = l.open).heightIn(min = 56.dp).padding(horizontal = 13.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
        ProjectAvatar(l.project, 28)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(l.title, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = if (l.unread) FontWeight.Bold else FontWeight.Medium)
            val sub = listOfNotNull(l.project?.name ?: folderName(l.cwd).takeIf { l.cwd.isNotEmpty() }, if (l.onPc) tr("am PC offen", "open on PC") else null, l.preview.takeIf { it.isNotBlank() }).joinToString(" · ")
            if (sub.isNotEmpty()) Text(sub, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 12.5.sp, color = cs.onSurfaceVariant)
        }
        Spacer(Modifier.width(8.dp))
        Column(horizontalAlignment = Alignment.End) {
            Text(ago(l.updated), fontSize = 11.sp, color = cs.onSurfaceVariant)
            Spacer(Modifier.height(3.dp))
            if (l.waiting) Box(Modifier.size(10.dp).background(Warn, CircleShape))
            else if (l.running) CircularProgressIndicator(Modifier.size(13.dp), strokeWidth = 2.dp)
            else if (l.unread) Text(tr("Neu", "New"), fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = Accent)
        }
    }
}

// Alle Projekte nach Gruppen, mit Suche
@Composable
private fun ProjectsPage(model: AppModel, h: HostState, onPick: (Project) -> Unit) {
    var q by rememberSaveable { mutableStateOf("") }
    val st = h.store ?: return
    val chats = lines(model, h) {}
    val hits = st.projects.filter { p -> q.isBlank() || p.name.contains(q, true) || st.groups.any { it.id == p.groupId && it.name.contains(q, true) } }
    SearchField(q, { q = it }, tr("Projekt oder Gruppe", "Project or group"))
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
        if (hits.isEmpty()) item { Text(if (st.projects.isEmpty()) tr("Noch keine Projekte. Projekte legst du am Haupt-PC an.", "No projects yet. Create projects on the host PC.") else tr("Kein Projekt passt dazu.", "No matching project."), Modifier.padding(24.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        val groups = st.groups.map { g -> g to hits.filter { it.groupId == g.id } } + (null to hits.filter { p -> st.groups.none { it.id == p.groupId } })
        for ((g, list) in groups) if (list.isNotEmpty()) {
            if (g != null || st.groups.isNotEmpty()) item(key = "g" + g?.id) {
                Row(Modifier.padding(start = 4.dp, top = 14.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.Folder, null, Modifier.size(16.dp), tint = g?.let { parseColor(it.color) } ?: MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.width(7.dp))
                    Text(g?.name ?: tr("Ohne Gruppe", "No group"), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            items(list.size, key = { "p" + list[it].id }) { i ->
                val p = list[i]; val mine = chats.filter { it.project?.id == p.id }
                Boxed(i, list.size) {
                    Row(Modifier.fillMaxWidth().clickable { onPick(p) }.heightIn(min = 50.dp).padding(horizontal = 13.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        ProjectAvatar(p, 28)
                        Spacer(Modifier.width(12.dp))
                        Text(p.name, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.Medium)
                        val w = mine.count { it.waiting }
                        if (w > 0) Text("$w", Modifier.background(Warn, RoundedCornerShape(7.dp)).padding(horizontal = 7.dp), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.background)
                        else if (mine.any { it.running }) CircularProgressIndicator(Modifier.size(13.dp), strokeWidth = 2.dp)
                        else if (mine.any { it.unread }) Box(Modifier.size(8.dp).background(Accent, CircleShape))
                        Text("${mine.size}", Modifier.padding(start = 12.dp), fontSize = 12.5.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

@Composable
private fun HistoryList(model: AppModel, h: HostState, onOpen: (Chat) -> Unit) {
    var q by rememberSaveable { mutableStateOf("") }
    val list = h.history.filter { inFilter(h, it.cwd) && (q.isBlank() || it.title.contains(q, true) || it.cwd.contains(q, true)) }
    SearchField(q, { q = it }, tr("Verlauf durchsuchen", "Search history"))
    h.projectFilter?.let { id -> h.store?.projects?.firstOrNull { it.id == id } }?.let { p ->
        Row(Modifier.padding(horizontal = 12.dp)) { ChipButton(tr("Nur ${p.name}  ✕", "Only ${p.name}  ✕", "Yalnızca ${p.name}  ✕"), null, true) { h.projectFilter = null } }
    }
    PullToRefreshBox(isRefreshing = h.historyLoading, onRefresh = { model.loadHistory(h) }, modifier = Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 16.dp)) {
            items(list.size, key = { list[it].sessionId }) { i ->
                val e = list[i]; val tabs = h.openTabs.filter { it.sessionId == e.sessionId }
                Boxed(i, list.size) { ChatRow(ChatLine(e.sessionId, e.title.ifBlank { tr("Ohne Titel", "Untitled") }, "", e.mtime, e.cwd, projectOf(h, e.cwd, null), false, tabs.any { it.running }, false, tabs.isNotEmpty()) { onOpen(model.openHistory(h, e)) }) }
            }
        }
    }
}

@Composable
fun UpdateBanner(model: AppModel) {
    val u = model.update ?: return
    val ctx = androidx.compose.ui.platform.LocalContext.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)
        .background(MaterialTheme.colorScheme.secondaryContainer, androidx.compose.foundation.shape.RoundedCornerShape(12.dp))
        .padding(start = 14.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(tr("Swapline für Android ${u.version} ist verfügbar", "Swapline for Android ${u.version} is available", "Android için Swapline ${u.version} mevcut"), Modifier.weight(1f),
            fontSize = 13.sp, color = MaterialTheme.colorScheme.onSecondaryContainer)
        TextButton(onClick = { openUrl(ctx, u.apkUrl) }) { Text(tr("Herunterladen", "Download")) }
    }
}

// Links nur über https zu GitHub-Releases öffnen (Browser lädt die APK, Android fragt vor der Installation)
fun openUrl(ctx: android.content.Context, url: String) {
    if (!url.startsWith("https://github.com/ARFEP-IT-Service/Swapline/releases/")) return
    runCatching { ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url)).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
}
