# Сервер «Слушать вместе»

Cloudflare Worker с одной комнатой на Durable Object, хватает бесплатного тарифа. Через него идёт только «какой трек, играет или нет, какая секунда», музыка каждый берёт с SoundCloud сам.

1. `npx wrangler login`
2. `cd cloudflare` и `npx wrangler deploy`
3. Адрес вида `https://soundclaude-together.<аккаунт>.workers.dev` записать в `together.json` в корне репозитория и запушить. Новый релиз приложения не нужен.
