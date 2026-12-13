# CLAUDE.md — SoundClaude

Десктоп-клиент SoundCloud для Windows. Rust + Tauri 2, фронтенд — чистый HTML/CSS/JS без сборщика.
Репозиторий: `C:\Users\User\SoundClaude`, remote `github.com/VedSut/SoundClaude` (ветка `main`).
Проект изначально назывался «SoundCloud», переименован в **SoundClaude** (бренд приложения; текст про сам сервис по-прежнему пишется «SoundCloud»).

## Что это и чего хочет пользователь
- Красивый десктоп-клиент — альтернатива версии из Microsoft Store. Разделы: лента, лайки, плейлисты, поиск + плеер.
- Дизайн: **без градиентов** (особенно фиолетового), без эмодзи-иконок. Холодный бетонный фон `#E6E8EB`, чистый чёрный заголовочный шрифт, плоский сигнальный оранжевый `#FF5500` только для сыгранной части волны и главных действий. Шрифты Unbounded (заголовки) + Onest (интерфейс), оба с кириллицей, лежат в `ui/fonts/`. Общие правила вкуса пользователя — в авто-памяти `design-no-ai-slop`.
- Заставка (`ui/js/intro.js`): линия → волна → логотип → раскрытие окна кругом. По просьбе пользователя играет при КАЖДОМ запуске: первый раз (`sc.introSeen` нет) в полной длине, дальше `speed: 1.35`. Не играет при старте в мини-плеере и при «Сдержанных анимациях»; выключается настройкой `sc.intro`. Пропускается любой клавишей.
- Использован официальный скилл frontend-design (установлен в `~/.claude/skills/frontend-design`).

## Вход — ВАЖНО (главная тема последних итераций)
Пользователь категорически хочет вход как на сайте (**«Continue with Google»**) через СВОЙ браузер (Firefox/Chrome/…), НЕ через встроенное окно и НЕ через ключи API.

Что НЕ работает и почему (уже проверено на живую, не повторять):
- Официальный OAuth API SoundCloud — требует **Artist Pro** и регистрации приложения с ключами. Пользователю не подходит. Убрано полностью.
- Запуск Chromium с `--remote-debugging-port` / чтение cookie по DevTools — **Google блокирует** вход («браузер может быть небезопасен»). Убрано.
- Отдельный изолированный `-profile` Firefox — конфликтует с уже запущенным Firefox и не содержит Google-сессию пользователя. Убрано.

Текущий (рабочий) подход — `src-tauri/src/auth.rs`: НИКАКОЙ автоматизации браузера. Приложение читает уже готовую сессию SoundCloud (`oauth_token` cookie) прямо из **реального профиля** браузера:
- Firefox: профиль из `%APPDATA%\Mozilla\Firefox\profiles.ini`, cookie — открытый SQLite `cookies.sqlite` (`moz_cookies`).
- Chromium (Chrome/Edge/Brave/Opera/OperaGX/Яндекс): `encrypted_value` из `…\User Data\<profile>\Network\Cookies`, расшифровка AES-256-GCM ключом из `Local State` (`os_crypt.encrypted_key`, DPAPI). Префиксы `v10/v11`. Внимание: современный Chrome (App-Bound, `v20`) может не расшифроваться через DPAPI — там вход может не сработать, Firefox надёжнее.
- Логика: при «Войти» сначала пытаемся прочитать сессию → если есть, вход мгновенный, браузер не открывается. Если нет — открываем `soundcloud.com/signin` в обычном браузере и опрашиваем реальный профиль, пока не появится cookie (таймаут 15 мин, есть «Отменить»).

Статус (2026-12-07): **вход через Firefox подтверждён пользователем, работает.**
- Найденная cookie проверяется запросом `/me` (`Sc::token_works`); отвергнутая — открываем браузер и ждём другую.
- Нечитаемая cookie (`v20` app-bound, файл заблокирован) → сразу ошибка `cookie_unreadable` / `cookies_locked`, а не 15 минут ожидания. Для БД cookie версии ≥ 24 (Chrome/Edge 130+) перед значением 32 байта SHA-256(host) — отрезаем по версии из таблицы `meta`.
- Чтение профиля идёт в `spawn_blocking`.
- **Запасной вход по коду** (2026-12-08, для Chrome `v20`): ссылка «Войти по коду сессии» на экране входа, форма раскрывается сама при `cookie_unreadable`/`cookies_locked`. Команда `login_token` → `auth::login_with_token` (чистит `oauth_token=`/`OAuth `/кавычки, проверяет `/me`). Ошибки `token_bad`, `token_rejected`.

## API
Работаем через `api-v2.soundcloud.com` — тот же, что у сайта. Публичный `client_id` веб-приложения достаётся автоматически из скриптов `a-v2.sndcdn.com` (`src-tauri/src/api.rs`, кешируется в `client.json`). **Всё ниже проверено на живом аккаунте 2026-12-07:**
- Лента (`renderFeed`): `/stream` (новинки подписок; у аккаунта без подписок пусто) + `/me/play-history/tracks` («Недавно слушали», элементы `{track}`) + `/mixed-selections` (полки подборок, как главная сайта; `items.collection` — `system-playlist` или `playlist`). Названия подборок переведены по ключу из `id` (`SELECTION_TITLES`); SoundCloud повторяет карточки внутри подборки — дедуп по названию.
- Лайки: `/users/{id}/track_likes` (элементы `{track}`).
- Плейлисты: свои `/users/{id}/playlists_without_albums` + лайкнутые `/me/library/all` (элементы `{playlist}` / `{system_playlist}`).
- Плейлист: `/playlists/{id}`, системный (миксы, станции, Daily Drops) — `/system-playlists/{urn}`; маршрут `#/playlist/<id или urn>` (`pid()`). Треки приходят заглушками `{id}` → `hydrate` через `/tracks?ids=` (до 50).
- Поиск `/search/tracks`.
- Потоки: `/tracks/{id}` → `media.transcodings`. Реально отдаются только HLS: AAC 160k/96k (`audio/mp4`) — работают; `audio/mpegurl` (abr) часто 404 → ранжируем AAC 160k первым, `snipped` (30-сек превью) последним. Играет `ui/js/player.js` через hls.light — проверено, звук идёт.

Данные приложения (сессия/кеш): `%APPDATA%\app.soundclaude.desktop\` (`session.json`, `client.json`). В репозиторий не коммитить (есть в `.gitignore`).

## Интерфейс (переделка 2026-12-07)
Пользователь был разочарован «пустым» интерфейсом и простой нижней панелью, хвалил анимации заставки, жаловался на долгое переключение вкладок. Сделано:
- **Скорость:** `navigate()` в `app.js` — колбэк `startViewTransition` синхронный (раньше он возвращал промис маршрута, и переход ждал сеть — экран замирал). Данные — через `cached(key, fn, ttl)`; лайк сбрасывает `likes`.
- **Нижняя панель:** волна трека во всю ширину сверху (это и есть прогресс), под ней строка: обложка/название/лайк — перемешать/назад/play/вперёд/повтор — очередь/мини-плеер/громкость. Перемешивание и повтор (off/all/one) — в `player.js`.
- **Правая панель** `.rail`: обложка + «Далее» (очередь), видна только во время воспроизведения и при ширине > 1180.
- **Страницы:** лента с подборками, лайки/плейлисты с шапкой «Слушать / Перемешать» (`bigHead`), исполнитель `#/user/<id>` (баннер `visuals`, toptracks, альбомы, плейлисты), поиск (исполнители + треки; пустой — жанры и недавние запросы), настройки `#/settings`.
- **Анимации:** заголовки поднимаются по буквам (`title()`, как слово заставки), кнопка «играть» на обложках (`.pl-go` играет без перехода), вспышка лайка, подсветка цветом обложки (`--ambient`, плоский цвет), смена трека. Настройка «Сдержанные анимации» → `body.calm`.
- **Мини-плеер (переписан по просьбе пользователя):** отдельное прозрачное окно `mini` (`ui/mini.html`, `mini.css`, `js/mini.js`), создаётся в Rust `mini_show` (команда ОБЯЗАТЕЛЬНО async — создание окна из синхронной команды в Windows не показывает окно). Главное окно прячется и продолжает играть; обмен событиями Tauri: главное → `np`/`pstate`/`ptime`/`pvol`, мини → `mini-cmd`, `mini-ready`; Rust шлёт `mini-shown`/`mini-hidden`. Позиция в `sc.miniPos`. Закрытие любого окна прячет приложение в трей (`CLOSE_TO_TRAY`, настройка `sc.tray`, по умолчанию вкл.; без неё закрытие главного окна завершает приложение). Трей: левый клик — открыть, меню: открыть / мини-плеер / пауза / следующий / выход (`build_tray` в `lib.rs`, пункты кроме open/quit уходят в UI событием `tray`). Подсказка трея — текущий трек (`set_tray_tooltip`). Главное окно стартует скрытым (`visible:false`), UI сам вызывает `show_main` или `mini_show`; через 6 с Rust покажет главное окно, если никто не показал.
- **Консоль:** `main.rs` — `#![windows_subsystem = "windows"]` всегда (пользователь жаловался на cmd при запуске debug-сборки).
- **Проверка мини-плеера:** `CopyFromScreen`/`PrintWindow` ненадёжны для прозрачного окна; надёжно — запустить с `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` и смотреть через CDP. Скриншоты README сняты headless Chrome с мок-бэкендом на публичных данных (демо-профиль «Алекс») — личные данные пользователя в репозиторий не класть.
- **Ресурсы (оптимизация 2026-12-08):** окна прятать/показывать ТОЛЬКО через `park(w, hidden)` в `lib.rs`. Обычный `hide()` Tauri прячет лишь окно, а страница продолжает рисоваться (в трее при музыке было 5,3 % CPU); `park` ещё ставит `controller.SetIsVisible(false)` и `MemoryUsageTargetLevel` Low (webview2-com 0.39 / windows-core 0.62 — версии как у wry). Итог в трее при игре: 0,4 % CPU и 108 МБ вместо 5,3 % и 128 МБ; звук идёт (проверено пиковым уровнем аудиовыхода). hls.js: буфер 30 с назад и вперёд (по умолчанию назад — бесконечно). Строки треков вне экрана — `content-visibility: auto`.
- **Замеры:** в debug-сборке `SC_TEST=play` (или `play,hide`) через 12 с включает воспроизведение (и прячет окно) — без кликов мышью по экрану пользователя (он в это время работает, клик однажды попал в чужое окно). Память считать как Диспетчер задач — private working set всего дерева процессов (`soundclaude.exe` + все `msedgewebview2.exe`-потомки).
- **Анимации и `prefers-reduced-motion`:** системный флаг Windows «Показывать анимацию» НЕ учитывается (`reduceMotion()` в `wave.js` = только `sc.calm`). У пользователя его выключила «оптимизация ПК», и приложение осталось вовсе без анимаций — он счёл это поломкой. Отключать движение — только настройкой «Сдержанные анимации».
- **Поиск браузеров:** кроме стандартных папок — `App Paths` в реестре (HKCU/HKLM), установка Firefox «для одного пользователя» и Firefox из Microsoft Store (псевдоним в `WindowsApps` — reparse point, профиль в `Packages\Mozilla.Firefox_*\LocalCache\Roaming\Mozilla\Firefox`).
- **Один экземпляр:** `tauri-plugin-single-instance` — повторный запуск возвращает окно из трея.
- **client_id:** обновляется только на 401 и не чаще раза в минуту, без удержания мьютекса во время загрузки; 403 — обычный ответ. Выход из сессии только если сохранён тот же токен (`clear_session_if`).
- **Автозапуск:** `tauri-plugin-autostart` (аргумент `--autostart`), команда `autostart(on?)`.
- **Темы:** `ui/js/theme.js` (обычный скрипт в `<head>`, до отрисовки) ставит `data-theme` = light/dark по `sc.theme` (system/light/dark). Тёмная — `:root[data-theme="dark"]` в начале `styles.css`. Цвета волн на canvas берутся из CSS-переменных в `applyWaveTheme()` по событию `themechange`.
- Настройки в localStorage: `sc.theme`, `sc.calm`, `sc.rail`, `sc.pin`, `sc.startMini`, `sc.tray`, `sc.shuffle`, `sc.repeat`, `sc.recentQ`, `sc.autoplay`, `sc.discord`.
- Проверка кликами: `SetForegroundWindow` + `mouse_event` иногда тратит первый клик на активацию окна — это не баг приложения.

## Версия 0.2.0 (2026-12-13)
- **Discord** (`src-tauri/src/discord.rs`): свой клиент локального канала `\\.\pipe\discord-ipc-N`, без зависимостей; приложение «SoundClaude» на discord.com/developers в аккаунте пользователя, ID `1581458923372945510` (публичный). По умолчанию ВЫКЛЮЧЕН (`sc.discord`), пока выключен — канал не открывается. Проверено на живом Discord. Приватные треки не отправляются (в ссылке может быть ключ). Кнопка и название ведут на трек с `#t=м%3Aсс` (с обычным двоеточием сайт метку не понимает); секунду считает Rust и обновляет раз в 10 с.
- **Очередь** (`player.js`): `queue` всегда в порядке воспроизведения, при перемешивании исходный порядок в `original`. `startAt != null` — поток ещё не подключён, позиция ждёт; `attached` — поток подключён. `lost()` заново берёт ссылку при обрыве (подписанные ссылки истекают после долгой паузы).
- **Похожие треки**: `player.refill` (в `app.js`) сначала догружает страницу списка (`tracks.loadMore`), потом `/tracks/{id}/related` (запасной — `system-playlists/soundcloud:system-playlists:track-stations:{id}`); оба адреса проверены.
- **Место** хранится в `resume-queue.json` / `resume-position.json` через Rust: WebView2 держит localStorage в памяти до минуты, и при резком завершении он теряется.
- **Таймер сна** — множитель `player.fade`; громкость пользователя — `player.volume`, не `audio.volume`.
- Перетаскивание в очереди — на pointer-событиях: HTML5 drag and drop в Tauri на Windows не работает.
- **Тестовая копия рядом с рабочей:** собрать с `TAURI_CONFIG` (другой `identifier`, у окна `additionalBrowserArgs` с `--remote-debugging-port`) и отдельным `CARGO_TARGET_DIR`. `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` больше не действует. Заглушённый звук Chromium в скрытом окне останавливает — для проверки в трее ставить тихо, а не mute.

## Версия 0.5.0 (2026-12-13)
- **Звук** (`audio.js`, `player.js`): две деки (`deck`, `spare`) → общий `Engine` (эквалайзер, лимитер, громкость). Следующий трек готовится на запасной деке: стык без паузы (около 24 мс), смешивание — `setCrossfade`. Элементы `<audio>` всегда на полной громкости, громкость и mute — на мастер-усилителе. На паузе `AudioContext` засыпает.
- **Ровная громкость**: громкость трека измеряется на ходу, запоминается в `loudness.json`, цель −12 LUFS.
- **Плейлисты** (`playlists.js`) — ЛОКАЛЬНЫЕ, `playlists.json`, id `local-…`. `POST /playlists` в api-v2 отвечает 403 с капчей DataDome (проверено 2026-12-13). Не обходить. Такой ответ в `api.rs` → `needs_site`, UI открывает страницу на сайте.
- **Подписка** (`/me/followings/{id}` POST/DELETE) на живом аккаунте НЕ проверена; при капче сработает `needs_site`.
- **Горячие клавиши**: `tauri-plugin-global-shortcut`, по умолчанию выключены. `Ctrl+Alt+Пробел` на ПК пользователя занят, поэтому пауза — `Ctrl+Alt+P`.
- **Статистика** (`stats.js`) — `stats.json`, только локально. Комментарии на волне — только чтение.
- Файлы данных — команды `data_load` / `data_save`, имена перечислены в `data_path`.
- Новые ключи localStorage: `sc.even`, `sc.crossfade`, `sc.eq`, `sc.comments`, `sc.hotkeys`, `sc.hotkeyMap`.

## Сборка и инструментарий
- Rust stable MSVC в `~/.cargo/bin` — **не в PATH у Git Bash**, добавлять: `export PATH="$HOME/.cargo/bin:$PATH"`.
- MSVC 14.52 (VS 18), Node 26. WebView2 уже стоит.
- Debug: `cd src-tauri && cargo build` → `src-tauri/target/debug/soundclaude.exe`.
- Релиз/установщик: `npx tauri build` → NSIS в `src-tauri/target/release/bundle/nsis/SoundClaude_<ver>_x64-setup.exe`.
- **Выпуск версии:** поднять версию в `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `package.json`, `package-lock.json` → задать `TAURI_SIGNING_PRIVATE_KEY` (путь к `~/.tauri/soundclaude.key`, вне репозитория) и пустой `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` → `npx tauri build --config src-tauri/tauri.release.conf.json` → GitHub Release `v<ver>` с ДВУМЯ файлами: установщик и `latest.json` (version, notes, pub_date, platforms.windows-x86_64: signature из `.sig`, url установщика). Без `latest.json` кнопка «Обновить» не сработает и откроет страницу релиза. Ключ терять нельзя: без него установленные копии не примут обновление.
- Проверка обновления без установки: debug-сборка с `SC_TEST=update` и меньшей версией — скачивает, проверяет подпись и останавливается.
- `open_external` пускает только soundcloud.com и `github.com/VedSut/SoundClaude/…`.
- Лицензия: **GPL-3.0-only** (`LICENSE`, выбрана пользователем 2026-12-08, чтобы код не забрали в закрытые проекты).
- Перед пересборкой/запуском убить процесс: `Stop-Process -Name soundclaude -EA SilentlyContinue`.

## Как проверять UI (важно)
- Headless Chrome троттлит `requestAnimationFrame` → заставку и анимации им не проверить корректно. Для интро запускать реальный `.exe` и снимать экран PowerShell’ом (`CopyFromScreen` по таймеру).
- Для статики удобно: есть мок-превью — копия `ui/` + `mock.js` (отдаёт `status/browsers/api_get/waveform`), поднять `python -m http.server` и снять headless-скриншот. Мок переписывать под текущую форму API.
- Сбросить сессию/заставку для теста: удалить `session.json`/`client.json` и (для интро) ключ `sc.introSeen` в профиле WebView2 (`%LOCALAPPDATA%\app.soundclaude.desktop\EBWebView`), затем запустить.
- Пользователь не любит долгую повторную проверку — проверять точечно и быстро отдавать сборку (память `short-verification`).

## Структура
```
src-tauri/src/  lib.rs (команды Tauri) · discord.rs · auth.rs (вход: чтение cookie) · api.rs (api-v2, потоки, волны) · store.rs
ui/             index.html · styles.css · js/{app,player,audio,sound,wave,intro,api,theme,menu,resume,playlists,comments,hotkeys,stats}.js · fonts/ · vendor/hls.light.min.js
docs/           скриншоты для README
```

## Правила git
Коммитить/пушить — когда просит пользователь. Атрибуция коммитов — строкой `Co-Authored-By: Claude …` по актуальному системному напоминанию текущей сессии. Секреты (`session.json`, `.env`) не коммитить.
