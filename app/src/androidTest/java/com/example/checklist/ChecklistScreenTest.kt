package com.example.checklist

import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import org.junit.Rule
import org.junit.Test

class ChecklistScreenTest {
    @get:Rule val rule = createComposeRule()

    private fun show(list: TaskList) = rule.setContent { ChecklistTheme(false) { ListScreen(list, {}, {}) } }

    @Test fun addButtonCreatesItem() {
        val list = TaskList("t")
        show(list)
        rule.onNodeWithText("Add task").performClick()
        rule.waitForIdle()
        assert(list.items.size == 1)
    }

    @Test fun enterAddsNextItem() {
        val list = TaskList("t", listOf(Item("milk")))
        show(list)
        rule.onNodeWithText("milk").performImeAction()
        rule.waitForIdle()
        assert(list.items.size == 2 && list.items[1].text.isEmpty())
    }

    @Test fun deleteRemovesImmediately() {
        val list = TaskList("t", listOf(Item("milk")))
        show(list)
        rule.onNodeWithContentDescription("Delete task").performClick()
        rule.waitForIdle()
        assert(list.items.isEmpty())
    }

    @Test fun checkingOffTheTopRowKeepsThePlaceInALongList() {
        val list = TaskList("t", (0 until 40).map { Item("task $it") })
        list.showCompleted = true
        show(list)
        rule.onNode(hasScrollAction()).performScrollToIndex(15)
        rule.onNode(hasTestTag("task-row") and hasAnyDescendant(hasText("task 15"))).performTouchInput { swipeRight() }
        rule.waitForIdle()
        assert(list.items[15].checked)
        rule.onNodeWithText("task 16").assertIsDisplayed() // the view did not follow task 15 to the bottom
    }

    @Test fun tappingTheCircleOnTheTopRowKeepsThePlaceToo() {
        val list = TaskList("t", (0 until 40).map { Item("task $it") })
        list.showCompleted = true
        show(list)
        rule.onNode(hasScrollAction()).performScrollToIndex(15)
        val circle = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Checkbox)
        rule.onNode(circle and hasAnyAncestor(hasTestTag("task-row") and hasAnyDescendant(hasText("task 15")))).performClick()
        rule.waitForIdle()
        assert(list.items[15].checked)
        rule.onNodeWithText("task 16").assertIsDisplayed()
    }

    @Test fun swipeRightCompletesAndCompletedSectionShows() {
        val list = TaskList("t", listOf(Item("milk")))
        show(list)
        rule.onNodeWithTag("task-row").performTouchInput { swipeRight() }
        rule.waitForIdle()
        assert(list.items[0].checked)
        rule.onNodeWithText("Completed", substring = true).assertExists().performClick()
        rule.waitForIdle()
        assert(list.showCompleted)
        rule.onNode(hasScrollAction()).performScrollToIndex(2) // small emulator screen: the row is below the fold
        rule.onNodeWithTag("task-row").assertExists()
    }
}
