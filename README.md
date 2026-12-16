# KATA Panel — KataBump Edition (Python و Node.js)

پنل کانفیگ با ظاهر و ۵ تم Aral / KATA، متناسب با پلن رایگان **katabump.com**.
این پروژه در دو نسخه آماده است و کانفیگ‌ها بدون VPS بیرونی روی همان سرور Katabump کار می‌کنند:

| نسخه | نوع سرور Katabump | فایل آماده آپلود | نقطه ورود |
| --- | --- | --- | --- |
| پایتون (اصلی) | Python | `releases/kata-panel-python-server.zip` | `app.py` |
| Node.js | Node.js | `releases/kata-panel-nodejs-server.zip` | `index.js` + `package.json` |

سورس Node.js در پوشه [`nodejs/`](nodejs) است. سورس پایتون در ریشه ریپو است.
هر دو زیپ **مسطح** هستند؛ مستقیم در `/home/container` آنزیپ شوند تا فایل‌ها در ریشه قرار بگیرند.

## پروتکل‌های پشتیبانی‌شده (پیش‌فرض فعال)

- VLESS روی WS
- VMess روی WS
- VLESS روی HTTPUpgrade
- VLESS روی gRPC
- Trojan روی WS
- Hysteria2 (روی UDP همان پورت عمومی، با obfs salamander و گواهی self-signed)
- ShadowTLS v3 + VLESS
- Shadowsocks (aes-256-gcm)
- SOCKS5 با نام کاربری و رمز
- HTTP Proxy با نام کاربری و رمز

روش اتصال مثل پروژه [parham-01/panel-vps](https://github.com/parham-01/panel-vps): یک پورت عمومی، یک هسته محلی `sing-box` و یک مسیریاب TCP که بر اساس مسیر/بایت اول هر اتصال، آن را به اینباند درست می‌فرستد.
`sing-box` در اولین اجرا خودکار از GitHub دانلود و در `data/bin/sing-box` نصب می‌شود (حدود ۱۵ مگابایت).

## ورود پیش‌فرض

نام کاربری: `admin` — رمز عبور: `admin`
بعد از اولین ورود از **تنظیمات** رمز را عوض کنید. اگر در `.env` متغیر `KATA_OWNER_PASSWORD` بگذارید، همان رمز در اولین اجرا استفاده می‌شود.

## نصب سریع روی Katabump

1. در `dashboard.katabump.com` یک سرور رایگان بسازید:
   - برای نسخه پایتون: نوع **Python**
   - برای نسخه Node.js: نوع **Node.js**
2. در `control.katabump.com` → تب **Files** فایل زیپ مربوطه را آپلود کنید:
   - `releases/kata-panel-python-server.zip` برای سرور Python
   - `releases/kata-panel-nodejs-server.zip` برای سرور Node.js
3. روی زیپ **Unarchive** بزنید. باید `app.py` (نسخه پایتون) یا `index.js` و `package.json` (نسخه Node.js) مستقیماً در `/home/container` باشند.
4. تب **Startup**:
   - پایتون: مقدار **PY FILE** پیش‌فرض `app.py` است؛ نیازی به تغییر نیست.
   - Node.js: نقطه ورود `index.js` است (`npm start` هم همان را اجرا می‌کند). هر دو نسخه فایل `.env` را می‌خوانند؛ نسخه Node.js پنل را فوراً بالا می‌آورد و `sing-box` را در پس‌زمینه آماده می‌کند.
5. **Start** را بزنید و چند ثانیه صبر کنید تا `sing-box` دانلود شود و پنل بالا بیاید.
6. از تب **Settings** سرور، IP و پورت عمومی را بردارید و باز کنید: `http://IP:PORT`
7. با `admin` / `admin` وارد شوید. ۱۰ کانفیگ پیش‌فرض از قبل ساخته شده‌اند و کاربر نمونه `kata_user1` هم آماده است.
8. در صفحه **کاربران** روی «ساب» بزنید و لینک اشتراک (links / Clash / Sing-box) را در v2rayN، v2rayNG، Hiddify، Clash Meta یا Sing-box وارد کنید.

راهنمای کامل: **[docs/KATABUMP_GUIDE.md](docs/KATABUMP_GUIDE.md)**

## اجرای لوکال

پایتون:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
KATA_DATA_DIR=./data PORT=3000 .venv/bin/python main.py
```

Node.js (بدون هیچ وابستگی npm):

```bash
cd nodejs
KATA_DATA_DIR=../data PORT=3000 node index.js
```

سپس `http://localhost:3000` را باز کنید. ورود: `admin` / `admin`.

## ساخت دوباره زیپ‌ها

```bash
python scripts/build_zip.py
```

خروجی‌ها در پوشه `releases/` ساخته می‌شوند.

## متغیرهای محیطی مهم

| متغیر | پیش‌فرض | توضیح |
| --- | --- | --- |
| `SERVER_PORT` / `PORT` / `ALLOCATION_PORT` / `NODE_PORT` | تشخیص خودکار، در غیر این صورت `3000` | پورت عمومی که پنل و کانفیگ‌ها روی آن کار می‌کنند |
| `KATA_DATA_DIR` | `./data` | محل SQLite (پایتون) یا `kata.json` (Node.js)، هسته و گواهی |
| `KATA_OWNER_USERNAME` | `admin` | نام کاربری مالک در اولین اجرا |
| `KATA_OWNER_PASSWORD` | `admin` | رمز مالک در اولین اجرا |
| `KATA_SECRET_KEY` | خودکار | کلید امضای توکن‌ها (فقط نسخه پایتون؛ Node.js خودش می‌سازد) |
| `KATA_SERVER_ADDRESS` | خالی | آدرس جایگزین؛ هاست‌های `@auto` از آدرس و پورت باز کردن پنل استفاده می‌کنند |
| `KATA_HY2_SNI` | `www.google.com` | SNI کانفیگ Hysteria2 |
| `KATA_SHADOWTLS_SNI` | `www.microsoft.com` | SNI کانفیگ ShadowTLS |
| `KATA_SINGBOX_VERSION` | `1.11.15` | نسخه هسته دانلودی |
| `KATA_SINGBOX_BINARY` | خالی | مسیر دستی فایل `sing-box` (اختیاری) |
| `KATA_RENEW_DAYS` | `4` | طول بازه تمدید پلن رایگان |

## نکات مهم

- **Katabump داده را بعد از ری‌بیلد نگه نمی‌دارد**؛ در صورت ساخت دوباره سرور، داده‌ها و `data/` پاک می‌شوند. کانفیگ‌ها با `@auto` آدرس و پورت فعلی پنل را می‌گیرند.
- اگر از نسخه قدیمی (کنترل‌پلین با نود بیرونی) آپدیت می‌کنید، هسته محلی اینباندهای پیش‌فرض را خودکار به حالت جدید منتقل می‌کند. برای شروع تمیز، پوشه `data/` را حذف و سرور را Restart کنید.
- کانفیگ‌های WS، HTTPUpgrade، gRPC، Trojan-WS، Shadowsocks، SOCKS5 و HTTP بدون TLS روی پورت عمومی کار می‌کنند (چون دامنه و گواهی ندارید). Hysteria2 و ShadowTLS از TLS استفاده می‌کنند.
- برای Hysteria2 باید UDP روی پورت عمومی در دسترس باشد؛ اگر شبکه شما UDP را می‌بندد، از VLESS/VMess/Trojan استفاده کنید.
- طبق AUP کاتابامپ، استفاده از هاست به‌عنوان ترافیک‌رله/پروکسی ممکن است خلاف قوانین آن باشد؛ مسئولیت رعایت قوانین ارائه‌دهنده با شماست.
- صفحه «نودها» برای نود بیرونی Xray (اختیاری) باقی مانده است؛ برای کار عادی نیازی به آن نیست.

## ساختار پروژه

```text
app.py / main.py / kata/ / web/ / assets/   نسخه پایتون (ریشه)
nodejs/index.js / nodejs/package.json       نسخه Node.js (تک‌فایلی، بدون وابستگی npm)
releases/kata-panel-python-server.zip       زیپ آماده سرور پایتون
releases/kata-panel-nodejs-server.zip       زیپ آماده سرور Node.js
scripts/build_zip.py                        ساخت هر دو زیپ
docs/KATABUMP_GUIDE.md                      راهنمای کامل
```
