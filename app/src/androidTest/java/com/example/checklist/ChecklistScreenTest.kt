package com.example.checklist

import androidx.compose.ui.geometry.Offset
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
        val circle = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Checkbox)
        rule.onNode(circle and hasAnyAncestor(hasTestTag("task-row") and hasAnyDescendant(hasText("task 15")))).performClick()
        rule.waitForIdle()
        assert(list.items[15].checked)
        rule.onNodeWithText("task 16").assertIsDisplayed()
    }

    @Test fun swipingDoesNothing() {
        val list = TaskList("t", listOf(Item("milk")))
        show(list)
        rule.onNodeWithTag("task-row").performTouchInput { swipeRight() }
        rule.onNodeWithTag("task-row").performTouchInput { swipeLeft() }
        rule.waitForIdle()
        assert(list.items.size == 1 && !list.items[0].checked)
    }

    private fun handle(task: String) = rule.onNode(hasTestTag("drag-handle") and hasAnyAncestor(hasTestTag("task-row") and hasAnyDescendant(hasText(task))))

    private fun top(task: String) = rule.onNodeWithText(task).getUnclippedBoundsInRoot().top

    @Test fun holdingTheHandleThenDraggingReorders() {
        val list = TaskList("t", listOf(Item("one"), Item("two"), Item("three")))
        show(list)
        val step = with(rule.density) { (top("two") - top("one")).toPx() }
        handle("one").performTouchInput { down(center); advanceEventTime(400); repeat(10) { moveBy(Offset(0f, step / 8)) }; up() }
        rule.waitForIdle()
        assert(list.items.map { it.text } == listOf("two", "one", "three")) { list.items.joinToString { it.text } }
    }

    @Test fun swipingFromTheHandleScrollsInsteadOfDragging() {
        val list = TaskList("t", (0 until 40).map { Item("task $it") })
        show(list)
        handle("task 1").performTouchInput { swipeUp(startY = centerY, endY = centerY - 600, durationMillis = 150) }
        rule.waitForIdle()
        assert(list.items.map { it.text } == (0 until 40).map { "task $it" })
        rule.onNodeWithText("task 0").assertIsNotDisplayed()
    }

    @Test fun aCancelledDragDoesNotLeaveTheRowStuck() {
        val list = TaskList("t", listOf(Item("one"), Item("two"), Item("three")))
        show(list)
        val before = top("one")
        handle("one").performTouchInput { down(center); advanceEventTime(400); repeat(3) { moveBy(Offset(0f, 15f)) } }
        rule.waitForIdle()
        assert(top("one") > before)
        handle("one").performTouchInput { cancel() }
        rule.waitForIdle()
        assert(top("one") == before) { "${top("one")} != $before" }
    }

    @Test fun draggingTheTopRowOfAScrolledListDoesNotMoveTheView() {
        val list = TaskList("t", (0 until 40).map { Item("task $it") })
        show(list)
        rule.onNode(hasScrollAction()).performScrollToIndex(10)
        val third = top("task 12")
        val step = with(rule.density) { (top("task 11") - top("task 10")).toPx() }
        handle("task 10").performTouchInput { down(center); advanceEventTime(400); repeat(10) { moveBy(Offset(0f, step / 8)) }; up() }
        rule.waitForIdle()
        assert(list.items[10].text == "task 11" && list.items[11].text == "task 10")
        assert(top("task 12") == third) { "view moved: ${top("task 12")} != $third" }
    }

    @Test fun aRowScrolledOffScreenMidDragDoesNotComeBackStuck() {
        val list = TaskList("t", (0 until 40).map { Item("task $it") })
        show(list)
        val before = top("task 0")
        handle("task 0").performTouchInput { down(center); advanceEventTime(400); repeat(3) { moveBy(Offset(0f, 12f)) } }
        rule.onNode(hasScrollAction()).performScrollToIndex(30)
        rule.onNode(hasScrollAction()).performScrollToIndex(0)
        rule.waitForIdle()
        assert(top("task 0") == before) { "stuck: ${top("task 0")} != $before" }
    }

    @Test fun checkCircleCompletesAndCompletedSectionShows() {
        val list = TaskList("t", listOf(Item("milk")))
        show(list)
        rule.onNode(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Checkbox)).performClick()
        rule.waitForIdle()
        assert(list.items[0].checked)
        rule.onNodeWithText("Completed", substring = true).assertExists().performClick()
        rule.waitForIdle()
        assert(list.showCompleted)
        rule.onNode(hasScrollAction()).performScrollToIndex(2) // small emulator screen: the row is below the fold
        rule.onNodeWithTag("task-row").assertExists()
    }
}
