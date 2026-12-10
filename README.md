# FreeChart server

Сервер для сайту [FreeChart](https://soniuchok.github.io/FreeChart/):

- цінові алерти в Telegram 24/7, навіть коли сайт закритий;
- вхід через Telegram і синхронізація малюнків, розкладок і налаштувань між телефоном і комп'ютером;
- кеш Twelve Data, щоб форекс, золото й акції працювали для всіх відвідувачів без їхнього ключа;
- прийом сигналів від торгового бота: показ на графіку й публікація в Telegram-каналі.

Без залежностей, Node 20+. Запуск: `npm start`.

## Змінні середовища (Railway → Variables)

| Змінна | Обов'язкова | Що це |
|---|---|---|
| `BOT_TOKEN` | так | токен бота від @BotFather |
| `TD_KEY` | бажано | ключ Twelve Data (форекс, метали, акції для всіх) |
| `SIGNAL_KEY` | ні | секретне слово, з яким бот надсилає сигнали |
| `CHANNEL_ID` | ні | `@назва_каналу` — куди публікувати сигнали (бот має бути адміном каналу) |
| `SITE_URL` | ні | адреса сайту, за замовчуванням GitHub Pages |
| `DATA_DIR` | ні | папка для даних; на Railway підключи Volume з шляхом `/data` |

## Дані

Усе зберігається в `/data/data.json`. Щоб дані не зникали після оновлень, на Railway потрібен **Volume** з Mount path `/data`.

## API коротко

- `GET /api/health` — перевірка
- `POST /api/link {uid, lang}` → посилання на бота для підключення
- `GET /api/me?uid=` — статус підключення
- `GET|POST|DELETE /api/alerts` — алерти
- `GET|PUT /api/sync` — синхронізація
- `GET /api/td/time_series|quote|price|symbol_search` — кеш Twelve Data
- `POST /api/signal {key, sym, side, price, sl, tp, tf, note}` — сигнал від бота
- `GET /api/signals?sym=` — сигнали для графіка

Приклад сигналу з Python-бота:

```python
import requests
requests.post("https://ТВОЯ-АДРЕСА.up.railway.app/api/signal", json={
    "key": "ТВІЙ_SIGNAL_KEY", "sym": "EUR/USD", "side": "buy",
    "price": 1.0850, "sl": 1.0820, "tp": 1.0910, "tf": "1h", "note": "Пробій рівня"
})
```
