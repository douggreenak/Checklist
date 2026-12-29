package com.example.checklist

import android.content.Context
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import androidx.work.WorkManager
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** The whole app, signed in to a server that cannot be reached. */
class OfflineTest {
    @get:Rule val rule = createEmptyComposeRule()

    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val prefs = context.getSharedPreferences("checklist", Context.MODE_PRIVATE)

    @Before fun signIn() {
        prefs.edit().clear().putString("server", "https://127.0.0.1:9/checklist/api.php").putString("token", "t").commit()
    }

    @After fun cleanUp() {
        WorkManager.getInstance(context).cancelAllWork()
        prefs.edit().clear().commit()
    }

    private fun waitFor(text: String) = rule.waitUntil(15_000) { rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty() }

    @Test fun changesAreKeptAcrossRestartsAndQueuedToSend() {
        ActivityScenario.launch(MainActivity::class.java).use {
            waitFor("New list")
            rule.onNodeWithText("New list").performClick()
            waitFor("Add task")
            rule.onNodeWithText("Add task").performClick()
            waitFor("Type task")
            rule.onNode(hasSetTextAction() and hasText("Type task…")).performTextInput("oat milk")
            waitFor("Offline · saved on this phone")
        }
        assert(prefs.getBoolean("dirty", false))
        assert("oat milk" in prefs.getString("doc", "")!!)
        assert(WorkManager.getInstance(context).getWorkInfosForUniqueWork("sync").get().isNotEmpty()) // will send once back online

        ActivityScenario.launch(MainActivity::class.java).use {
            waitFor("New list")
            rule.onAllNodesWithText("New list")[0].performClick()
            waitFor("oat milk")
        }
    }
}
