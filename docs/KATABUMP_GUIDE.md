# راهنمای کامل KATA Panel روی Katabump (نسخه پایتون و Node.js)

این راهنما برای هر دو نسخه است:
- **نسخه پایتون** → سرور نوع **Python** → زیپ `releases/kata-panel-python-server.zip`
- **نسخه Node.js** → سرور نوع **Node.js** → زیپ `releases/kata-panel-nodejs-server.zip`

در هر دو نسخه، هسته محلی `sing-box` داخل همان سرور Katabump اجرا می‌شود و کانفیگ‌ها روی پورت عمومی پنل کار می‌کنند. نیازی به VPS یا دامنه نیست.

---

## ۱) ساخت سرور در Katabump

1. وارد `https://dashboard.katabump.com/auth/login` شوید.
2. یک سرور رایگان بسازید و نوع آن را متناسب با نسخه انتخابی انتخاب کنید:
   - **Python** برای نسخه پایتون
   - **Node.js** برای نسخه Node.js (نسخه Node حداقل ۱۸)
3. وارد `https://control.katabump.com` شوید.

## ۲) آپلود سورس (زیپ)

فایل زیپ مناسب را از پوشه `releases/` ریپو بردارید:

| نسخه | فایل | فایل‌های ریشه بعد از آنزیپ |
| --- | --- | --- |
| پایتون | `releases/kata-panel-python-server.zip` | `app.py`, `main.py`, `requirements.txt`, `kata/`, `web/`, `assets/` |
| Node.js | `releases/kata-panel-nodejs-server.zip` | `index.js`, `package.json`, `.env.example`, `web/`, `assets/` |

در `control.katabump.com` → تب **Files**:
1. زیپ را آپلود کنید.
2. روی زیپ **Unarchive** بزنید.
3. مطمئن شوید فایل‌ها مستقیم در `/home/container` هستند، نه داخل یک پوشه اضافه مثل `kata-main`.

> زیپ‌های `releases/` مسطح هستند. اگر خودتان از گیت‌هاب Code → Download ZIP بگیرید، فایل‌ها داخل پوشه `kata-main` می‌آیند و باید محتویات آن را به ریشه `/home/container` منتقل کنید.

## ۳) Startup

- **پایتون:** در تب **Startup** مقدار **PY FILE** به‌صورت پیش‌فرض `app.py` است. وابستگی‌ها از `requirements.txt` خودکار نصب می‌شوند.
- **Node.js:** نقطه ورود `index.js` است و `package.json` اسکریپت `start` را دارد. هیچ وابستگی npm لازم نیست. هر دو نسخه فایل `.env` را می‌خوانند.

> **مهم برای Node.js:** پنل بلافاصله بعد از استارت روی پورت عمومی (`SERVER_PORT` یا پورت داخل `.env`) بالا می‌آید و دانلود `sing-box` در پس‌زمینه انجام می‌شود. اگر پنل باز نمی‌شود، در تب Startup مقدار **JS FILE** باید `index.js` باشد و پورت عمومی در لاگ کنسول چاپ شود (`port=... (from SERVER_PORT)`).

## ۴) Start و اولین ورود

1. در تب **Console** دکمه **Start** را بزنید.
2. در اولین اجرا پنل `sing-box` نسخه `1.11.15` را از GitHub دانلود و در `data/bin/sing-box` نصب می‌کند. چند ثانیه صبر کنید. در نسخه Node.js پنل همان لحظه باز می‌شود و هسته در پس‌زمینه آماده می‌شود (چند دقیقه در اولین اجرا). در لاگ باید خطوطی شبیه این ببینید:

```text
[kata] downloading sing-box 1.11.15 (amd64) ...
[kata] sing-box installed at /home/container/data/bin/sing-box
[kata] sing-box started (pid=..., inbounds=11)
KATA Panel ... listening on 0.0.0.0:PORT
```

3. از تب **Settings** سرور، آدرس عمومی (IP) و پورت عمومی را بردارید و در مرورگر باز کنید:

```text
http://SERVER_IP:PORT
```

4. نام کاربری و رمز پیش‌فرض:
   - نام کاربری: `admin`
   - رمز عبور: `admin`

5. **فوراً** از منوی **تنظیمات** رمز را عوض کنید. اگر می‌خواهید از اول رمز دیگری بگذارید، قبل از اولین Start فایل `.env` را با `KATA_OWNER_PASSWORD=...` بسازید.

## ۵) کانفیگ‌ها و پروتکل‌ها

در اولین اجرا گروه «Kata Default» با ۱۰ اینباند و یک کاربر نمونه `kata_user1` ساخته می‌شود:

| تگ | پروتکل | شبکه | توضیح |
| --- | --- | --- | --- |
| `kata-vless-ws` | VLESS | WS | مسیر تصادفی روی پورت عمومی |
| `kata-vmess-ws` | VMess | WS | |
| `kata-vless-hu` | VLESS | HTTPUpgrade | |
| `kata-vless-grpc` | VLESS | gRPC | |
| `kata-trojan-ws` | Trojan | WS | |
| `kata-hysteria2` | Hysteria2 | UDP | روی UDP پورت عمومی + obfs salamander |
| `kata-shadowtls` | ShadowTLS v3 + VLESS | TCP/TLS | handshake با `www.microsoft.com` |
| `kata-shadowsocks` | Shadowsocks | TCP | aes-256-gcm |
| `kata-socks` | SOCKS5 | TCP | نام کاربری و رمز کاربر |
| `kata-http` | HTTP Proxy | TCP | نام کاربری و رمز کاربر |

### چطور کانفیگ بگیریم؟

1. صفحه **کاربران** → روی دکمه **ساب** کاربر بزنید.
2. یکی از لینک‌های اشتراک را کپی کنید:
   - `لینک اصلی` → Base64 لینک‌ها (v2rayN، v2rayNG، Hiddify، ...)
   - `Clash / Mihomo`
   - `Sing-box`
3. کاربر جدید بسازید و آن را در گروه «Kata Default» بگذارید تا همه ۱۰ کانفیگ را بگیرد.

### چطور اتصال کار می‌کند؟

یک پورت عمومی در سرور وجود دارد. مسیریاب TCP بر اساس اولین بایت‌های اتصال تصمیم می‌گیرد:

- درخواست HTTP معمولی → خود پنل
- مسیر `/kata-ws/...`، `/kata-vmess/...`، `/kata-trojan/...`، `/kata-hu/...` → اینباند مربوطه در `sing-box`
- شروع HTTP/2 (`PRI * HTTP/2.0`) → VLESS gRPC
- ClientHello مربوط به TLS → ShadowTLS
- بایت `0x05` → SOCKS5
- درخواست‌های پروکسی HTTP (`CONNECT` یا URL کامل) → HTTP Proxy
- بقیه اتصال‌ها → Shadowsocks
- Hysteria2 روی UDP همان پورت توسط خود `sing-box` پاسخ داده می‌شود

### نکات کانفیگ‌ها

- آدرس و پورت پیش‌فرض کانفیگ‌ها `@auto` است؛ یعنی همان آدرس و پورتی که پنل را با آن باز می‌کنید. پس اگر سرور Katabump آدرس یا پورت جدیدی داد، کافی است پنل را با آدرس جدید باز کنید تا هاست‌ها به‌روز شوند.
- پروتکل‌های WS/HTTPUpgrade/gRPC/Trojan/SS/SOCKS/HTTP عمداً بدون TLS هستند (چون گواهی و دامنه ندارید). برای همین در برنامه کلاینت باید `security=none` باشد؛ لینک‌های ساخته‌شده همین را دارند.
- Hysteria2 و ShadowTLS گواهی self-signed دارند و در لینک `insecure=1` / `allow_insecure` تنظیم شده است.
- برای ShadowTLS از کلاینتی استفاده کنید که آن را پشتیبانی کند (Hiddify، sing-box، Clash Meta جدید).
- اگر شبکه‌تان UDP را می‌بندد، Hysteria2 وصل نمی‌شود؛ از VLESS/VMess/Trojan استفاده کنید.
- در صورت نیاز به کانفیگ دستی، از صفحه **اینباندها** و **هاست‌ها** استفاده کنید. هاست با آدرس `@auto` و پورت `0` به پورت عمومی اشاره می‌کند.

## ۶) فایل `.env` (اختیاری)

در ریشه `/home/container` یک فایل `.env` بسازید (در هر دو نسخه پایتون و Node.js خوانده می‌شود):

```env
KATA_OWNER_USERNAME=admin
KATA_OWNER_PASSWORD=یک-رمز-قوی
KATA_SERVER_ADDRESS=
KATA_HY2_SNI=www.google.com
KATA_SHADOWTLS_SNI=www.microsoft.com
KATA_RENEW_DAYS=4
```

اگر پنل پورت عمومی را خودکار تشخیص نداد، خط `SERVER_PORT=پورت‌عمومی` را به `.env` اضافه کنید. خط `# PORT=3000` در `.env.example` کامنت است؛ آن را بدون تغییر رها کنید.

بعد از هر تغییر در `.env`، سرور را از تب **Console** دوباره Restart کنید.

## ۷) تمدید ۴روزه و محدودیت‌های پلن رایگان

پلن رایگان Katabump: ۳۰۸ مگابایت رم، ۷۱۶ مگابایت دیسک، ۲۵٪ CPU و ۱ سرویس رایگان برای هر حساب/خانوار. سرور باید هر ۴ روز از داشبورد Katabump تمدید شود. بعد از تمدید، در صفحه **Katabump** دکمه «تمدید کردم (+۴ روز)» را بزنید.

## ۸) به‌روزرسانی و پاک کردن داده

- برای شروع کاملاً تازه: سرور را Stop کنید، پوشه `data/` را از تب Files حذف کنید و دوباره Start بزنید. پنل دوباره مالک `admin/admin`، ۱۰ اینباند و کاربر نمونه را می‌سازد.
- اگر از نسخه قدیمی این پروژه آپدیت می‌کنید، اینباندهای پیش‌فرض قدیمی خودکار به حالت هسته محلی منتقل می‌شوند. اگر رفتار عجیبی دیدید، پوشه `data/` را پاک کنید.
- فایل‌های `app.py` (پایتون) یا `index.js` و `package.json` (Node.js) را جایگزین کنید و Restart بزنید.
- کد Node.js در `nodejs/` و کد پایتون در ریشه است. با `python scripts/build_zip.py` هر دو زیپ `releases/` دوباره ساخته می‌شوند.

## ۹) رفع اشکال

| مشکل | علت | راه‌حل |
| --- | --- | --- |
| `Your app.py file was not found` | فایل‌ها داخل پوشه اضافه‌اند یا زیپ اشتباه آپلود شده | محتویات را به ریشه `/home/container` منتقل کنید یا از زیپ‌های `releases/` استفاده کنید |
| `Cannot find module` یا خطای اجرای Node | فایل‌ها در ریشه نیستند | `index.js` و `package.json` باید مستقیم در `/home/container` باشند |
| نسخه Node.js استارت می‌شود ولی پنل باز نمی‌شود | `JS FILE` اشتباه است یا پورت عمومی تشخیص داده نشده | JS FILE را `index.js` بگذارید؛ در کنسول خط `listening on 0.0.0.0:PORT` را ببینید. اگر پورت اشتباه بود، `SERVER_PORT=پورت‌عمومی` را در `.env` بگذارید و Restart کنید |
| `sing-box download failed` | دسترسی به GitHub قطع است یا دیسک پر است | از پنل دوباره Restart کنید؛ یا `sing-box` را دستی در `data/bin/sing-box` بگذارید و `KATA_SINGBOX_BINARY` را تنظیم کنید |
| پنل باز می‌شود ولی کانفیگ وصل نمی‌شود | هسته اجرا نشده یا پورت اشتباه است | در صفحه Katabump وضعیت «هسته محلی» باید `RUNNING` باشد. لاگ `data/sing-box.log` و کنسول را ببینید |
| `Wrong username or password` | رمز عوض شده | با حذف `data/` به حالت `admin/admin` برگردید (داده‌ها پاک می‌شود) |
| همه کانفیگ‌ها کار می‌کنند ولی Hysteria2 نه | UDP روی پورت عمومی بسته است | از پروتکل‌های TCP مثل VLESS WS استفاده کنید |
| ShadowTLS وصل نمی‌شود | کلاینت پشتیبانی نمی‌کند یا SNI فرق دارد | Hiddify یا sing-box را امتحان کنید و SNI را `www.microsoft.com` بگذارید |
| در Clash کانفیگ ShadowTLS نیست | Clash Meta پشتیبانی محدودی دارد | از لینک Sing-box یا لینک اصلی استفاده کنید |

## ۱۰) نکته حقوقی

طبق [AUP کاتابامپ](https://legal.katabump.com/acceptable-use)، استفاده از هاست به‌عنوان ترافیک‌رله/پروکسی/تانل، اسکن پورت، فروش یا واگذاری منابع و چند سرویس رایگان با یک حساب ممنوع است. اجرای هسته پروکسی روی Katabump ممکن است خلاف این قوانین باشد؛ مسئولیت رعایت قوانین ارائه‌دهنده با شماست. اسکنر IP در این پنل حذف شده است.

## ۱۱) متغیرهای محیطی

| متغیر | پیش‌فرض | توضیح |
| --- | --- | --- |
| `SERVER_PORT` / `PORT` / `ALLOCATION_PORT` / `NODE_PORT` | تشخیص خودکار، سپس `3000` | پورت عمومی پنل و کانفیگ‌ها |
| `KATA_DATA_DIR` | `./data` | محل داده، هسته و لاگ‌ها |
| `KATA_OWNER_USERNAME` | `admin` | نام کاربری مالک در اولین اجرا |
| `KATA_OWNER_PASSWORD` | `admin` | رمز مالک در اولین اجرا |
| `KATA_HY2_SNI` | `www.google.com` | SNI و گواهی Hysteria2 |
| `KATA_SHADOWTLS_SNI` | `www.microsoft.com` | SNI و handshake مربوط به ShadowTLS |
| `KATA_SINGBOX_VERSION` | `1.11.15` | نسخه `sing-box` |
| `KATA_SINGBOX_URL` | آدرس رسمی GitHub | آدرس جایگزین دانلود `sing-box` |
| `KATA_SINGBOX_BINARY` | خالی | مسیر دستی فایل `sing-box` |
| `KATA_RENEW_DAYS` | `4` | طول بازه تمدید |
| `KATA_FIRST_USER` | `kata_user1` | نام کاربر نمونه |
