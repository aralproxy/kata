# KATA Panel — KataBump Edition

پنل مدیریت کانفیگ و اشتراک Xray با ظاهر و ساختار [Aral-Panel](https://github.com/aralproxy/Aral-Panel)، که مخصوص **پلن رایگان KataBump** سبک‌سازی و تک‌پورت شده است.

- **ظاهر:** همان طراحی Aral-Panel (مشکی / نارنجی آتشین / نئون سبز، فونت‌های Orbitron + JetBrains Mono + Vazirmatn، پس‌زمینه شطرنجی/گرید/اسکن، برش‌های گوشه‌دار و RTL کامل).
- **تم‌ها:** ۵ تم هم‌خانواده در نوار بالا: `Aral Fire` (پیش‌فرض)، `Neon Toxin`، `Ice Blue`، `Violet Pulse` و `Mono Chrome`. انتخاب تم در مرورگر ذخیره می‌شود.
- **معماری:** یک پروسه Python سبک روی همان **یک پورت عمومی** Katabump؛ SQLite در `./data`؛ بدون Docker، بدون nginx، بدون PostgreSQL.

> **نکته مهم درباره قوانین KataBump:** طبق [سیاست استفاده منصفانه](https://legal.katabump.com/acceptable-use)، استفاده از هاست به‌عنوان ترافیک‌رله/پروکسی/VPN/تانل، اسکن پورت، فروش یا واگذاری منابع Katabump و چند سرویس رایگان با یک حساب ممنوع است. به همین دلیل این نسخه **فقط کنترل‌پلین** است: روی کانتینر Katabump هیچ Xray، تانل، پروکسی یا اسکنری اجرا نمی‌شود و کانفیگ‌ها به **نود بیرونی خودتان (VPS)** اشاره می‌کنند. پنل به‌صورت پیش‌فرض اسکنر IP و اجرای محلی Xray را ندارد.

## تصاویر

![داشبورد KATA Panel](docs/screenshot-overview.png)

![صفحه Katabump و تم Ice Blue](docs/screenshot-theme-ice.png)

## امکانات

- ورود مدیر با توکن امضاشده HMAC، نقش‌های مالک / مدیر / نماینده، سقف مصرف نماینده، کلید API با دسترسی read/write
- مدیریت کاربران: سقف مصرف، انقضا، استراتژی ریست روزانه/هفتگی/ماهانه، `on_hold`، حذف خودکار، سقف دستگاه، یادداشت، ریست مصرف، ابطال لینک اشتراک
- گروه‌ها (پلن‌ها) با رابطه چندبه‌چند با کاربران و اینباندها
- اینباندهای Xray با پروتکل‌های `vless` / `vmess` / `trojan` / `shadowsocks` و شبکه‌های `tcp` / `ws` / `httpupgrade` / `grpc` / `xhttp` / `h2` و امنیت `none` / `tls` / `reality`
- ۱۲ کانفیگ آماده پیش‌فرض (VLESS WS سه مدل، VLESS HTTPUpgrade دو مدل، VLESS XHTTP، VMess WS/HTTPUpgrade/XHTTP، Trojan WS/HTTPUpgrade/XHTTP) روی پورت ۴۴۳/TLS
- هاست‌ها با آدرس `@node`: به‌صورت خودکار به آدرس نود بیرونی متصل به اینباند اشاره می‌کنند؛ قابل ویرایش دستی برای دامنه/SNI/مسیر اختصاصی
- لوکیشن‌ها: کاتالوگ ۸۶ کشور، پیش‌فرض سبک ۱۲ کشور و حالت چندلوکیشنی خاموش (قابل روشن کردن تا ۱۲۸ لوکیشن)
- نود بیرونی + عامل نود (agent) با امضای HMAC-SHA256: عامل روی VPS شما Xray را اجرا می‌کند، کانفیگ را از پنل می‌گیرد و مصرف را برمی‌گرداند
- تولید اشتراک در قالب‌های `links` (Base64)، Clash/Mihomo، Sing-box و Xray JSON با هدرهای استاندارد و برندینگ هر مدیر
- خروجی کامل Xray JSON برای هر نود و کانفیگ آماده Nginx لبه (TLS 443) برای VPS
- **ویژه KataBump:** نمایش زنده مصرف RAM نسبت به ۳۰۸ مگابایت، مصرف دیسک نسبت به ۷۱۶ مگابایت، شمارشگر تمدید ۴روزه با هشدار کمتر از ۲۴ ساعت، دکمه «تمدید کردم (+۴ روز)»، صفحه راهنما و قوانین Katabump
- رابط کاربری فارسی، واکنش‌گرا و بدون مرحله build

## تفاوت‌ها با Aral-Panel

| موضوع | Aral-Panel | KATA Panel (KataBump Edition) |
| --- | --- | --- |
| اجرا | Docker + nginx + Xray محلی | یک پروسه Python روی یک پورت عمومی |
| هسته Xray | داخل کانتینر اجرا می‌شود | فقط روی نود بیرونی شما (VPS) |
| اسکنر IP تمیز | دارد | حذف شده (اسکن پورت در Katabump ممنوع است) |
| دیتابیس | SQLite / PostgreSQL | فقط SQLite در `./data` |
| وابستگی‌ها | bcrypt، PyJWT، asyncpg و ... | فقط FastAPI، Uvicorn، SQLAlchemy، aiosqlite، Pydantic، python-dotenv |
| پورت | پورت پلتفرم + پورت‌های داخلی | تشخیص خودکار `SERVER_PORT` / `PORT` / `ALLOCATION_PORT` / `NODE_PORT` |
| پیش‌فرض‌ها | ۵۰ لوکیشن فعال | ۱۲ لوکیشن، چندلوکیشنی خاموش |
| تمدید | ندارد | شمارشگر ۴روزه + دکمه تمدید |
| ورود خودکار | پیش‌فرض روشن | پیش‌فرض خاموش (`KATA_AUTO_LOGIN=false`)؛ رمز اولیه تصادفی در کنسول |
| تم‌ها | یک تم | ۵ تم هم‌خانواده با همان طراحی |

## نصب سریع روی KataBump (خلاصه)

راهنمای کامل و قدم‌به‌قدم: **[docs/KATABUMP_GUIDE.md](docs/KATABUMP_GUIDE.md)**

1. در `dashboard.katabump.com` یک سرور **Python** بسازید.
2. فایل زیپ آپلود را بسازید: `python scripts/build_zip.py` (خروجی: `dist/kata-panel-katabump.zip`).
3. در `control.katabump.com` → تب **Files** زیپ را آپلود و Unarchive کنید. باید `app.py`، `main.py`، `requirements.txt`، `kata/` و `web/` مستقیماً در ریشه `/home/container` باشند (نه داخل پوشه `kata-main`).
4. در تب **Startup** مقدار **PY FILE** به‌صورت پیش‌فرض `app.py` است و نیازی به تغییر ندارد. (`main.py` هم به‌عنوان جایگزین کار می‌کند.) نسخه Python را ۳٫۱۱ یا ۳٫۱۲ (یا پیش‌فرض ۳٫۱۴) بگذارید.
5. (توصیه‌شده) فایل `.env` را از روی `.env.example` بسازید و `KATA_OWNER_PASSWORD` قوی بگذارید.
6. **Start** را بزنید. در کنسول منتظر نصب خودکار وابستگی‌ها و پیام `listening on 0.0.0.0:PORT` بمانید.
7. آدرس عمومی و پورت را از **Settings** سرور بردارید و `http://IP:PORT` را باز کنید.
8. وارد شوید، رمز را عوض کنید، یک **نود بیرونی** بسازید، عامل نود را روی VPS اجرا کنید و اینباندها را به آن وصل کنید.

## اجرای لوکال

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
KATA_DATA_DIR=./data PORT=3000 KATA_OWNER_PASSWORD=test-pass-123 .venv/bin/python main.py
```

سپس `http://localhost:3000` را باز کنید. اگر `KATA_OWNER_PASSWORD` ندهید، رمز تصادفی در ترمینال چاپ و در `data/initial_credentials.txt` ذخیره می‌شود.

## متغیرهای محیطی مهم

| متغیر | پیش‌فرض | توضیح |
| --- | --- | --- |
| `SERVER_PORT` / `PORT` / `ALLOCATION_PORT` / `NODE_PORT` | تشخیص خودکار، در غیر این صورت `3000` | پورت عمومی که کانتینر باید روی آن گوش بدهد |
| `KATA_DATA_DIR` | `./data` | محل SQLite، کلید امضا و کانفیگ خروجی |
| `KATA_OWNER_USERNAME` | `admin` | نام کاربری مالک در اولین اجرا |
| `KATA_OWNER_PASSWORD` | تصادفی | رمز مالک در اولین اجرا؛ اگر خالی باشد رمز تصادفی در کنسول چاپ می‌شود |
| `KATA_AUTO_LOGIN` | `false` | اگر `true` باشد، اولین بازدید به‌صورت خودکار وارد می‌شود (روی URL عمومی روشن نکنید) |
| `KATA_SERVER_ADDRESS` | `127.0.0.1` | آدرس پیش‌فرض کانفیگ‌ها فقط وقتی نودی متصل نیست |
| `KATA_PUBLIC_DOMAIN` | خالی | دامنه عمومی پنل برای نمایش (مثلاً `panel.kdns.fr`) |
| `KATA_RENEW_DAYS` | `4` | طول بازه تمدید پلن رایگان |
| `KATA_SECRET_KEY` | خودکار | کلید امضای توکن‌ها؛ در غیر این صورت در `data/secret.key` ساخته می‌شود |
| `KATA_AUTO_SETUP` | `true` | ساخت خودکار مالک، گروه، ۱۲ اینباند و کاربر نمونه در اولین اجرا |
| `KATA_FIRST_USER` | `kata_user1` | نام کاربر نمونه |
| `KATA_SUB_TITLE` | `KATA Subscription` | عنوان پیش‌فرض اشتراک |
| `KATA_SUB_PATH_PREFIX` | `/sub` | پیشوند مسیر اشتراک |
| `KATA_SCHEDULER_INTERVAL` | `30` | فاصله اجرای زمان‌بند (ثانیه) |

متغیرهای نود بیرونی (روی VPS، نه Katabump): `KATA_PANEL_URL`، `KATA_NODE_NAME`، `KATA_NODE_ID`، `KATA_NODE_SECRET`، `XRAY_BINARY`، `KATA_AGENT_DIR`، `KATA_AGENT_INTERVAL`.

## مسیرهای API

- `GET /health` ، `GET /healthz`
- `POST /api/auth/login` ، `POST /api/auth/logout` ، `POST /api/auth/password` ، `GET /api/auth/me`
- `GET/POST/PATCH/DELETE /api/users...` ، `/api/groups...` ، `/api/inbounds...` ، `/api/hosts...` ، `/api/locations` ، `/api/nodes...` ، `/api/admins...` ، `/api/api-keys...`
- `GET/PATCH /api/settings` ، `GET /api/system/stats`
- `GET /api/runtime` ، `POST /api/runtime/renew` (مالک) ، `GET /api/core/config` ، `POST /api/core/refresh` ، `GET /api/nodes/{id}/edge`
- `GET /sub/{token}` و `/sub/{token}/clash` ، `/sing-box` ، `/xray` ، `/links_plain` ، `/info`
- عامل نود: `GET /agent/v1/config` ، `POST /agent/v1/usage` ، `POST /agent/v1/heartbeat` (با هدرهای `X-Kata-Node`، `X-Kata-Timestamp`، `X-Kata-Signature`)
- کلید API: هدر `X-API-Key: kata_...` یا `Authorization: Bearer kata_...`
- مسیر `/api/scanner` وجود ندارد و ۴۰۴ برمی‌گرداند.

## ساختار پروژه

```
app.py                   نقطه ورود پیش‌فرض Katabump (PY FILE = app.py)
main.py                  نقطه ورود جایگزین (همان کار را می‌کند)
kata/
  config.py              تنظیمات، تشخیص پورت و سقف‌های پلن رایگان
  security.py            PBKDF2، توکن HMAC، کلید API و امضای نود (بدون bcrypt/PyJWT)
  db.py                  مدل‌های SQLAlchemy (SQLite)
  scheduler.py           ریست مصرف، انقضا، حذف خودکار، وضعیت نودها
  main.py                اپ FastAPI، یادگیری آدرس پنل، اجرای تک‌پورت
  api/                   مسیرهای REST، اشتراک، عامل نود و runtime
  core/
    autoboot.py          راه‌اندازی اولیه، ۱۲ اینباند، ۱۲ لوکیشن پیش‌فرض
    endpoints.py         ساخت Endpoint از اینباند/هاست/نود
    links.py             خروجی VLESS/VMess/Trojan/SS و Clash/Sing-box/Xray
    subscription.py      ساخت اشتراک و هدرها
    locations.py         مدیریت لوکیشن‌ها و هاست‌های @node
    xray.py              ساخت JSON کامل Xray برای نود بیرونی
    agent.py             عامل نود روی VPS (اجرای Xray و گزارش مصرف)
web/                     رابط کاربری مستقل (HTML/CSS/JS)
docs/KATABUMP_GUIDE.md   راهنمای کامل استقرار و نود بیرونی
scripts/build_zip.py     ساخت زیپ آپلود برای تب Files
```

## امنیت

- روی URL عمومی `KATA_AUTO_LOGIN=true` نگذارید.
- رمز قوی با `KATA_OWNER_PASSWORD` بدهید یا رمز تصادفی کنسول را بردارید و بلافاصله از تنظیمات عوض کنید.
- `.env`، `data/` و کلیدهای API را در گیت‌هاب قرار ندهید (در `.gitignore` هستند).
- پورت خام Katabump معمولاً HTTP است؛ رمز قوی و عدم اشتراک لینک پنل را جدی بگیرید. برای دسترسی مطمئن‌تر می‌توانید پنل را پشت دامنه/HTTPS خودتان قرار دهید، ولی خود پنل را روی Katabump به تانل وصل نکنید.
- هیچ‌وقت Xray، TUIC/Hysteria/WireGuard یا تانل روی Katabump اجرا نکنید؛ طبق AUP ممنوع است.

## اعتبار و لایسنس

ساختار، داده‌ها و طراحی ظاهری از [aralproxy/Aral-Panel](https://github.com/aralproxy/Aral-Panel) الگو گرفته است. این نسخه مستقل برای KataBump بازنویسی و سبک‌سازی شده و تحت لایسنس MIT منتشر می‌شود؛ فایل [LICENSE.md](LICENSE.md).
