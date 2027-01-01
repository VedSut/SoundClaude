# Исходники Android-клиента

Проверено 18 декабря 2026 года.

## Основная база

[SoundClaude 0.12.0](https://github.com/VedSut/SoundClaude/tree/v0.12.0/android)
уже содержит самостоятельное Android-приложение на Kotlin и Jetpack Compose.
Исходники добавлены в нашу ветку при объединении с оригиналом.

- Вход через сайт получает cookie сессии из WebView и проверяет профиль через API.
  Реализация находится в `android/app/src/main/java/app/soundclaude/android/ui/Login.kt`.
- Воспроизведение использует Media3. Системное управление реализовано в
  `android/app/src/main/java/app/soundclaude/android/service/Service.kt`.
- Код аккаунта и библиотеки находится в `features/Account.kt` и `features/Library.kt`.
- Лицензия проекта — GPL-3.0-only.

Для дальнейшей мобильной разработки рекомендуется эта база.
Она сохраняет связь с оригиналом и его дизайном.
Наличие реализации ещё не подтверждает работу входа и синхронизации на устройстве.

Предыдущий перенос сохранён в `scripts/android/` и мобильных модулях `ui/`.
Тема Liquid Glass относится к этому переносу. В нативный интерфейс её ещё не переносили.
Нативное приложение имеет другой applicationId, поэтому сессия и библиотека старого
приложения автоматически в него не переходят.

## Дополнительные проекты для изучения

| Проект | Что можно изучить | Лицензия |
|---|---|---|
| [SoundCloud-Android](https://github.com/okeydw/SoundCloud-Android) | Kotlin, Compose, Media3, Glass-интерфейс и интеграция собственного SoundCloud Core | MIT |
| [KittyTune](https://github.com/alan7383/kittytune) | Плеер, Compose, Media3, локальная библиотека и DSP | GPL-3.0 |
| [Resona](https://github.com/savo-o/resona) | Мобильный клиент SoundCloud, офлайн и синхронизация лайков | GPL-3.0 |

Работоспособность сторонних клиентов на нашем телефоне не проверялась.
Код этих проектов в SoundClaude не копировался.
