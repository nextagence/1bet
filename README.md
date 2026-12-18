# 1BET — MVP соцказино

Веб, монеты без денежной ценности (вывода нет). Слоты (Cosmic Fruits, Atlantis Gold), Crash, Plinko, покупка монет за крипту, 10 языков.

## Запуск
    npm install
    cp .env.example .env   # заполнить, затем: export $(cat .env | xargs)
    npm start              # http://localhost:3000
    npm run sim            # симуляция RTP

Без NOWPAYMENTS_API_KEY работает тестовая оплата (кнопка «Simulate payment»). В проде: NODE_ENV=production и ключи NOWPayments.

## Крипта (NOWPayments)
1. Аккаунт NOWPayments, API key и IPN secret.
2. IPN callback URL: PUBLIC_URL/api/ipn/nowpayments (подпись HMAC-SHA512 проверяется, зачисление идемпотентное).
3. Монеты зачисляются при статусе `finished`.

## Математика (симуляция)
- Слоты ~93.8% RTP, Plinko ~96.2%, Crash ~96% (edge 4%).
- Provably fair: HMAC-SHA256, хеш серверного сида виден игроку, сид раскрывается при ротации.

## Структура
- server/index.js — API, платежи, админка (GET /api/admin/stats, заголовок x-admin-key)
- server/slots.js, plinko.js, crash.js — математика игр; sim.js — RTP; test.js — API-тест
- server/wallet.js — леджер (баланс = сумма записей), db.js — SQLite
- public/ — фронт (vanilla JS), i18n/ — переводы

## Перед запуском трафика
- Проверить закон по каждому гео и правила Meta Ads для игр.
- Монеты нельзя выводить/обменивать — иначе это уже настоящее казино.
- SQLite хватит для MVP; при росте перейти на PostgreSQL.
