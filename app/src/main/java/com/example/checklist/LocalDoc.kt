package com.example.checklist

import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray

/**
 * The stamped copy of the lists kept on this phone. Every change is recorded here when it is made, online or not,
 * so it keeps its real time when it is sent later. The server merges field by field, so sending the whole copy
 * again is always safe.
 */
class LocalDoc(private val prefs: SharedPreferences) {
    var doc: List<DList> = Doc.loadPrev(prefs) ?: emptyList()
        private set

    /** True while there are changes the server has not confirmed. */
    var dirty by mutableStateOf(prefs.getBoolean("dirty", false))
        private set

    private val neverSaved = !prefs.contains("doc")

    /** Picks up what is on screen at startup. Lists that predate this copy count as old, so the server's version wins. */
    fun start(lists: List<TaskList>) = record(lists, if (neverSaved) 1L else System.currentTimeMillis())

    fun record(lists: List<TaskList>, now: Long = System.currentTimeMillis()) {
        val next = Doc.build(doc, lists, now)
        if (Doc.same(doc, next)) return
        doc = next
        dirty = true
        save()
    }

    /**
     * One round with the server: send our copy, and if nothing changed here meanwhile, take the merged result.
     * Returns the number [send] gave back with the document.
     */
    suspend fun sync(lists: MutableList<TaskList>, send: suspend (JSONArray) -> Remote): Long {
        record(lists)
        val sent = doc
        val reply = send(Doc.toJson(sent))
        val merged = Doc.parse(reply.doc ?: throw ApiException(200, "Unexpected reply from server"))
        record(lists)
        if (doc === sent) {          // otherwise it was edited while waiting: stay dirty and send again
            doc = merged
            dirty = false
            save()
            Doc.apply(merged, lists)
        }
        return reply.rev
    }

    /** Forgets everything. Call before clearing the lists, or clearing them would be recorded as deleting them. */
    fun reset() {
        doc = emptyList()
        dirty = false
        prefs.edit().remove("doc").remove("dirty").remove("lists").remove("items").apply()
    }

    private fun save() {
        prefs.edit().putString("doc", Doc.toJson(doc).toString()).putBoolean("dirty", dirty).apply()
    }
}
