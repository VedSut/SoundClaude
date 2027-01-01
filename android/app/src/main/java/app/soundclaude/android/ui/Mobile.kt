package app.soundclaude.android.ui

import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.fmtTime
import app.soundclaude.android.features.Journey
import app.soundclaude.android.features.Moments
import app.soundclaude.android.features.Offline
import app.soundclaude.android.features.Say

fun journeyMenu() {
    if (Offline.tracks.isEmpty()) {
        Say("Сначала сохраните музыку через меню трека → Сохранить офлайн")
        return
    }
    menu("Микс в дорогу · только скачанное", listOf(15, 30, 60).map { minutes ->
        Item("Примерно на $minutes минут") {
            confirm("Микс в дорогу", "Новая очередь заменит текущую. Музыка будет играть без сети и остановится в конце списка.", "Слушать") {
                Journey.start(minutes)
            }
        }
    })
}

fun momentsMenu() {
    val saved = Moments.all
    val items = listOfNotNull(
        if (Player.current != null) Item("Сохранить ${fmtTime(Player.time)} текущего трека") { Moments.add() } else null,
    ) + saved.map { moment ->
        Item("${fmtTime(moment.seconds)} · ${moment.track.title}") {
            menu(moment.track.title, listOf(
                Item("Слушать с ${fmtTime(moment.seconds)}") { Moments.play(moment); Nav.stage = true },
                Item("Удалить отметку", sep = true) { Moments.remove(moment.id); Say("Отметка удалена") },
            ))
        }
    }
    if (items.isEmpty()) Say("В плеере нажмите «Сохранить момент», чтобы запомнить любимую секунду")
    else menu("Любимые моменты · ${saved.size}", items)
}
