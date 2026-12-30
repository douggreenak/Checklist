package com.example.checklist

import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Turns "example.com/checklist" into "https://example.com/checklist/api.php". Only https is allowed. */
fun normalizeServerUrl(raw: String): String {
    var s = raw.trim().trimEnd('/')
    if (s.isEmpty()) throw IllegalArgumentException("Enter the server address")
    if (s.startsWith("http://", ignoreCase = true)) throw IllegalArgumentException("The server address must start with https://")
    if (!s.startsWith("https://", ignoreCase = true)) s = "https://$s"
    if (!s.endsWith(".php", ignoreCase = true)) s += "/api.php"
    return s
}

/** The web pages that go with a server: the online checklist beside api.php, and Gear in the folder next to it. */
fun siteLinks(server: String): List<Pair<String, String>> = runCatching {
    val api = java.net.URI(normalizeServerUrl(server))
    listOf("Online checklist" to api.resolve(".").toString(), "Gear" to api.resolve("../gear/").toString())
}.getOrDefault(emptyList())

class ApiException(val code: Int, message: String) : IOException(message)

class Remote(val doc: JSONArray?, val rev: Long)

/** Talks to server/api.php. The app never sees the database or its password. */
class Api(server: String) {
    private val base = normalizeServerUrl(server)

    fun login(password: String): String =
        call("login", null, JSONObject().put("password", password)).getString("token")

    /** Returns a fresh token; the old one stops working. */
    fun changePassword(token: String, current: String, new: String): String =
        call("changepw", token, JSONObject().put("current", current).put("new", new)).getString("token")

    fun fetch(token: String): Remote {
        val o = call("get", token, null)
        return Remote(o.optJSONArray("doc"), o.optLong("rev"))
    }

    /** Cheap "has anything changed?" check; the number goes up whenever anyone saves. */
    fun rev(token: String): Long = call("rev", token, null).optLong("rev")

    /** Sends our copy; the server merges it with everyone else's and returns the combined document. */
    fun sync(token: String, doc: JSONArray): Remote {
        val o = call("sync", token, JSONObject().put("doc", doc))
        return Remote(o.getJSONArray("doc"), o.optLong("rev"))
    }

    private fun call(action: String, token: String?, body: JSONObject?): JSONObject {
        val c = URL("$base?action=$action").openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 10_000
            c.readTimeout = 15_000
            if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                c.requestMethod = "POST"
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            val code = c.responseCode
            val text = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            val obj = runCatching { JSONObject(text) }.getOrNull()
            if (code !in 200..299) throw ApiException(code, obj?.optString("error")?.ifBlank { null } ?: "Server error ($code)")
            return obj ?: throw ApiException(code, "Unexpected reply from server")
        } finally {
            c.disconnect()
        }
    }
}

/** Where the app is signed in (server address and token) plus a short sync status for the UI. */
class Session(private val prefs: SharedPreferences) {
    var server by mutableStateOf(prefs.getString("server", "") ?: "")
    var token by mutableStateOf(prefs.getString("token", null))
    var status by mutableStateOf("")
    var offline by mutableStateOf(false)

    fun signIn(server: String, token: String) {
        this.server = server; this.token = token
        prefs.edit().putString("server", server).putString("token", token).apply()
    }

    /** Ends the sign-in but leaves the lists, and any unsent changes, on the phone. */
    fun signOut() {
        token = null; status = ""; offline = false
        prefs.edit().remove("token").apply()
    }
}
