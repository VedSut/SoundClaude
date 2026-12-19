package app.soundclaude.android

import android.app.Application
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.Store
import app.soundclaude.android.features.Account
import app.soundclaude.android.features.Blocked
import app.soundclaude.android.features.Folders
import app.soundclaude.android.features.LastFm
import app.soundclaude.android.features.Lists
import app.soundclaude.android.features.Offline
import app.soundclaude.android.features.Radio
import app.soundclaude.android.features.Stats
import app.soundclaude.android.features.Taste
import app.soundclaude.android.features.Together
import app.soundclaude.android.features.Tones
import app.soundclaude.android.service.Lookout
import app.soundclaude.android.service.Notices
import app.soundclaude.android.service.Overlay
import app.soundclaude.android.service.Widget

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Store.init(this); Prefs.init(this); Api.init(); Offline.init(this)
        Folders.init(); Lists.init(); Blocked.init()
        Player.init(this)
        Taste.init(); Stats.init(); Tones.init(); Account.init(); Together.init(); Radio.init(); LastFm.init()
        Overlay.init(this); Widget.watch(this); Notices.channels(this)
        Account.boot()
        Lookout.schedule(this)
    }
}
