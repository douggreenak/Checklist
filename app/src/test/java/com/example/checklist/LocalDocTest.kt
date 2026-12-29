package com.example.checklist

import android.content.SharedPreferences
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

private class FakePrefs : SharedPreferences {
    val map = HashMap<String, Any?>()
    override fun getAll() = map
    override fun getString(k: String, d: String?) = map[k] as String? ?: d
    override fun getStringSet(k: String, d: MutableSet<String>?) = d
    override fun getInt(k: String, d: Int) = map[k] as Int? ?: d
    override fun getLong(k: String, d: Long) = map[k] as Long? ?: d
    override fun getFloat(k: String, d: Float) = map[k] as Float? ?: d
    override fun getBoolean(k: String, d: Boolean) = map[k] as Boolean? ?: d
    override fun contains(k: String) = k in map
    override fun registerOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) {}
    override fun unregisterOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) {}
    override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
        override fun putString(k: String, v: String?) = apply { map[k] = v }
        override fun putStringSet(k: String, v: MutableSet<String>?) = apply { map[k] = v }
        override fun putInt(k: String, v: Int) = apply { map[k] = v }
        override fun putLong(k: String, v: Long) = apply { map[k] = v }
        override fun putFloat(k: String, v: Float) = apply { map[k] = v }
        override fun putBoolean(k: String, v: Boolean) = apply { map[k] = v }
        override fun remove(k: String) = apply { map.remove(k) }
        override fun clear() = apply { map.clear() }
        override fun commit() = true
        override fun apply() {}
        private fun apply(block: () -> Unit): SharedPreferences.Editor { block(); return this }
    }
}

class LocalDocTest {
    private fun echo(doc: JSONArray) = Remote(doc, 1)

    @Test fun offlineChangesKeepTheTimeTheyWereMadeAndSurviveARestart() {
        val prefs = FakePrefs()
        val lists = mutableListOf(TaskList("L", listOf(Item("milk"))))
        LocalDoc(prefs).apply {
            record(lists, 100)
            lists[0].items[0].checked = true
            record(lists, 200)
        }
        val reopened = LocalDoc(prefs)
        reopened.start(lists)
        assertTrue(reopened.dirty)
        assertEquals(200, reopened.doc[0].items[0].cu)   // not the time of sending
    }

    @Test fun aFailedSendKeepsEverythingAndTheNextOneDelivers() = runBlocking {
        val local = LocalDoc(FakePrefs())
        val lists = mutableListOf(TaskList("L", listOf(Item("milk"))))
        try { local.sync(lists) { throw IOException("offline") }; fail() } catch (e: IOException) { }
        assertTrue(local.dirty)
        var sent = 0
        local.sync(lists) { sent = it.getJSONObject(0).getJSONArray("items").length(); echo(it) }
        assertEquals(1, sent)
        assertFalse(local.dirty)
    }

    @Test fun anEditMadeWhileSendingIsNotLost() = runBlocking {
        val local = LocalDoc(FakePrefs())
        val lists = mutableListOf(TaskList("L", listOf(Item("milk"))))
        local.sync(lists) { lists[0].items.add(Item("eggs")); echo(it) }
        assertTrue(local.dirty)
        assertEquals(2, lists[0].items.size)
    }

    @Test fun deletionsMadeOfflineAreRemembered() {
        val prefs = FakePrefs()
        val lists = mutableListOf(TaskList("L"), TaskList("M"))
        val local = LocalDoc(prefs)
        local.record(lists, 100)
        val gone = lists.removeAt(1).id
        local.record(lists, 200)
        assertEquals(200L, LocalDoc(prefs).doc.single { it.id == gone }.dead)
    }

    @Test fun signingOutDoesNotTurnIntoDeletingEveryList() {
        val prefs = FakePrefs()
        val lists = mutableListOf(TaskList("L"))
        val local = LocalDoc(prefs)
        local.record(lists, 100)
        local.reset(); lists.clear()
        local.record(lists, 200)
        assertTrue(local.doc.isEmpty())
        assertFalse(local.dirty)
    }

    @Test fun nothingToRecordLeavesItClean() = runBlocking {
        val prefs = FakePrefs()
        val lists = mutableListOf(TaskList("L", listOf(Item("a"), Item("b"))))
        val local = LocalDoc(prefs)
        local.sync(lists, ::echo)
        lists[0].items.removeAt(0); local.sync(lists, ::echo)
        val again = LocalDoc(prefs)
        again.start(lists)
        assertFalse(again.dirty)
    }
}
