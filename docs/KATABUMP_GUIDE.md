# راهنمای کامل نصب KATA Panel روی KataBump (پلن رایگان)

این راهنما از صفر تا صد را پوشش می‌دهد: ساخت سرور، آپلود کد، اجرای پنل، ورود، امن‌سازی، ساخت نود بیرونی (VPS) برای اجرای واقعی Xray، اتصال اینباندها، کاربر و اشتراک، تمدید ۴روزه، پشتیبان‌گیری، به‌روزرسانی و رفع اشکال.

> **قبل از شروع، این را بخوانید:** KATA Panel روی Katabump فقط **پنل مدیریت و سرویس اشتراک** است. طبق [Acceptable Use Policy](https://legal.katabump.com/acceptable-use) استفاده از هاست به‌عنوان ترافیک‌رله/پروکسی/VPN/تانل، اسکن پورت، فروش یا واگذاری منابع Katabump و داشتن چند سرویس رایگان با یک حساب/خانوار ممنوع است. بنابراین روی Katabump هیچ Xray، تانل، پروکسی یا اسکنری اجرا نمی‌کنیم؛ Xray روی **سرور بیرونی خودتان (VPS)** اجرا می‌شود و پنل فقط کانفیگ و اشتراک را می‌سازد.

---

## ۱) معماری در یک نگاه

```
مرورگر شما ──▶ http://IP-KATABUMP:PORT  (KATA Panel: FastAPI + SQLite، فقط پنل و اشتراک)
                                      │
                                      │ API امضاشده (خروجی از VPS به سمت پنل)
                                      ▼
                        VPS شما (نود بیرونی): agent + Xray + Nginx TLS روی 443
                                      ▲
کاربران ── vless://...@node.example.com:443 (اشتراک از پنل) ──┘
```

- **روی Katabump:** پنل، دیتابیس SQLite، API اشتراک و API عامل نود. هیچ ترافیک پروکسی از Katabump عبور نمی‌کند.
- **روی VPS شما:** Xray، Nginx برای TLS روی ۴۴۳ و عامل نود (`kata.core.agent`).
- **لینک اشتراک** روی آدرس پنل Katabump می‌ماند (`http://IP:PORT/sub/<token>`) و محتوای آن به دامنه VPS شما اشاره می‌کند.

محدودیت‌های پلن رایگان که پنل برایشان طراحی شده است:

| منبع | محدودیت |
| --- | --- |
| RAM | ۳۰۸ مگابایت |
| دیسک | ۷۱۶ مگابایت (NVMe) |
| CPU | ۲۵٪ |
| I/O | ۱۰۰ |
| دیتابیس مدیریت‌شده | ۰ (SQLite خود پنل در `./data`) |
| بکاپ | ۰ |
| تمدید | دستی، هر ۴ روز |
| تعداد سرویس رایگان | ۱ سرویس برای هر حساب و هر خانوار |

مصرف واقعی پنل در تست: حدود **۹۰ تا ۱۰۰ مگابایت RAM** و کمتر از **۱ مگابایت دیسک** برای داده‌ها (به‌جز وابستگی‌های پایتون).

---

## ۲) پیش‌نیازها

- حساب در [KataBump](https://dashboard.katabump.com/auth/login)
- یک حساب GitHub (برای دریافت سورس) — اختیاری اگر زیپ آماده دارید
- **برای کانفیگ‌های واقعی:** یک VPS ارزان/رایگان با Ubuntu 22.04/24.04 یا Debian 11/12، یک دامنه که به IP همان VPS اشاره کند (مثلاً `node.example.com`)، و دسترسی root/sudo
- رمز قوی برای مالک پنل

> اگر فقط می‌خواهید پنل و رابط کاربری را ببینید، مراحل ۳ تا ۹ کافی است. برای اینکه کانفیگ‌ها واقعاً وصل شوند، مرحله ۱۰ (نود بیرونی) لازم است.

---

## ۳) ساخت سرور در KataBump

1. وارد [dashboard.katabump.com](https://dashboard.katabump.com/auth/login) شوید.
2. روی **Create a server** بزنید.
3. زبان را **Python** انتخاب کنید (این پنل با Python نوشته شده؛ Node.js لازم نیست).
4. یک نام مثل `kata-panel` بگذارید و **Create** را بزنید.
5. صبر کنید سرور ساخته شود، سپس وارد [control.katabump.com](https://control.katabump.com/) شوید و همان سرور را باز کنید.

> هر حساب در پلن رایگان فقط یک سرویس رایگان دارد؛ سرویس اضافه نسازید.

---

## ۴) آماده‌سازی و آپلود سورس

### ۴-۱) ساخت زیپ آپلود (روی کامپیوتر خودتان)

```bash
git clone https://github.com/aralproxy/kata.git
cd kata
python3 scripts/build_zip.py
```

خروجی: `dist/kata-panel-katabump.zip` (چند ده کیلوبایت). این زیپ فقط فایل‌های لازم را دارد و `.venv`، `data/`، `.git` و `dist/` را حذف می‌کند.

### ۴-۲) روش الف — آپلود از تب Files (ساده‌ترین)

1. در `control.katabump.com` وارد سرور شوید و تب **Files** را باز کنید.
2. زیپ `kata-panel-katabump.zip` را با drag & drop آپلود کنید (سقف آپلود ۱۰۰ مگابایت).
3. روی فایل زیپ راست‌کلیک کنید و **Unarchive** را بزنید.
4. مطمئن شوید این موارد **در ریشه `/home/container`** هستند (نه داخل یک پوشه تودرتو):
   - `app.py`
   - `requirements.txt`
   - پوشه `kata/`
   - پوشه `web/`
5. فایل زیپ را بعد از استخراج پاک کنید تا دیسک هدر نرود.

**نکته مهم درباره ZIP گیت‌هاب:** فایل ZIP که با دکمه **Code → Download ZIP** گیت‌هاب می‌گیرید، همه فایل‌ها را داخل یک پوشه به نام `kata-main` می‌گذارد. اگر همان ZIP را در KataBump آپلود و Unarchive کنید، فایل‌ها در `/home/container/kata-main` قرار می‌گیرند و پنل خطای `Your app.py file was not found` می‌دهد. بعد از Unarchive وارد پوشه `kata-main` شوید، همه فایل‌ها و پوشه‌ها را انتخاب کنید و با **Move** به مسیر `/home/container` منتقل کنید؛ سپس پوشه خالی `kata-main` را حذف کنید. یا در کامپیوتر خودتان محتویات داخل `kata-main` را انتخاب و ZIP کنید (نه خود پوشه را) و همان را آپلود کنید.

اگر از قبل پوشه‌هایی داخل `kata/` یا `kata-panel/` استخراج شده‌اند، آن‌ها را یک سطح بالا بیاورید تا `app.py` مستقیماً در ریشه باشد.

### ۴-۳) روش ب — آپلود با SFTP

1. در `control.katabump.com` → **Settings**، این مقادیر را بردارید:
   - Server Address: چیزی شبیه `sftp://fr-node-xx.katabump.fr:2022`
   - Username: شناسه سرور (مثل `16a1bf28f279784.8te7827`)
   - Password: همان رمز حساب پنل
2. در FileZilla (یا هر کلاینت SFTP) با پروتکل **SFTP** و پورت **2022** وصل شوید.
3. محتویات پوشه پروژه (نه خود پوشه والا) را در `/home/container` آپلود کنید:
   `app.py`، `main.py`، `requirements.txt`، `kata/`، `web/`، `docs/` و در صورت نیاز `.env`.
4. `.venv`، `data/`، `.git/` و `dist/` را آپلود نکنید.

---

## ۵) تنظیم Startup

در `control.katabump.com` به تب **Startup** بروید:

| تنظیم | مقدار |
| --- | --- |
| Runtime / Python Version | **3.11** یا **3.12** (پیش‌فرض ۳٫۱۴ هم باید کار کند) |
| **PY FILE** (Entry point) | `app.py` (مقدار پیش‌فرض؛ نیازی به تغییر نیست) |
| Additional Python Packages | خالی بگذارید (از `requirements.txt` نصب می‌شود) |

**Save** را بزنید.

اگر PY FILE را قبلاً روی `main.py` گذاشته‌اید، آن هم کار می‌کند. اگر پنل شما به‌جای PY FILE «Startup Command» می‌خواهد، این را بگذارید:

```bash
python /home/container/app.py
```

Katabump در اولین Start وابستگی‌های `requirements.txt` را خودکار با pip نصب می‌کند. این کار ممکن است ۱ تا ۳ دقیقه طول بکشد.

---

## ۶) فایل `.env` و رمز مالک

در ریشه `/home/container` یک فایل به نام `.env` بسازید (از تب Files → New File یا با ویرایشگر آنلاین). نمونه:

```env
KATA_OWNER_USERNAME=admin
KATA_OWNER_PASSWORD=یک-رمز-قوی-و-طولانی-اینجا
KATA_PUBLIC_DOMAIN=
KATA_SERVER_ADDRESS=node.example.com
KATA_AUTO_LOGIN=false
KATA_RENEW_DAYS=4
```

نکات:

- `KATA_OWNER_PASSWORD` را حتماً عوض کنید. اگر این خط را نگذارید یا خالی بگذارید، پنل در اولین اجرا یک رمز تصادفی می‌سازد، آن را در **Console** چاپ می‌کند و در `data/initial_credentials.txt` ذخیره می‌کند.
- `KATA_PUBLIC_DOMAIN` اختیاری است و فقط برای نمایش آدرس پنل استفاده می‌شود.
- `KATA_SERVER_ADDRESS` آدرس پیش‌فرض کانفیگ‌هاست و فقط وقتی استفاده می‌شود که اینباند به نود بیرونی وصل نباشد یا هاست آدرس `@node` نداشته باشد. برای شروع می‌توانید دامنه VPS خودتان را بگذارید.
- `KATA_AUTO_LOGIN` را روی URL عمومی `true` نگذارید؛ ورود خودکار اولین بازدیدکننده را مالک می‌کند.
- `.env` را در گیت‌هاب commit نکنید.

بعد از هر تغییر در `.env`، از تب **Console** دکمه **Restart** را بزنید.

---

## ۷) اجرا و اولین ورود

1. در تب **Console** دکمه **Start** را بزنید.
2. لاگ‌ها را دنبال کنید. در اولین اجرا باید خطوطی شبیه این ببینید:

```text
INFO: pip install ...
INFO kata.autoboot: Auto-created owner 'admin' from KATA_OWNER_PASSWORD.
INFO kata.autoboot: auto-seeded defaults: group, kata-vless-ws, ...
INFO kata: KATA Panel 1.0.0 (KataBump Free Edition) listening on 0.0.0.0:PORT — data=/home/container/data
INFO: Application startup complete.
```

اگر رمز را در `.env` نگذاشته بودید، خط `Auto-created owner 'admin' with generated password: ...` را در کنسول پیدا کنید (یا فایل `data/initial_credentials.txt` را از Files ببینید).

3. در **Settings** سرور، آدرس عمومی (IP) و **Port** (یک عدد پنج‌رقمی) را پیدا کنید. این همان پورت عمومی است که پنل روی آن گوش می‌دهد.
4. در مرورگر باز کنید:

```text
http://SERVER_IP:PORT
```

> پورت خام Katabump معمولاً HTTP است، نه HTTPS. اگر آدرس را با `https://` باز کنید ممکن است خطا بدهید؛ با `http://` باز کنید. (می‌توانید دامنه رایگان `kdns.fr` هم بگیرید و به همین سرویس وصل کنید و از آدرس نمایش‌داده‌شده در داشبورد استفاده کنید.)
>
> نام کاربری پیش‌فرض `admin` است و صفحه ورود محل پیدا کردن رمز اولیه (کنسول یا `data/initial_credentials.txt`) را نشان می‌دهد.

5. وارد شوید. اگر همه‌چیز درست باشد، داشبورد با کارت‌های RAM، دیسک و شمارشگر تمدید ۴روزه باز می‌شود.

### تم‌ها

در نوار بالا ۵ دکمه لوزی‌شکل برای تم وجود دارد: **Aral Fire** (نارنجی پیش‌فرض)، **Neon Toxin**، **Ice Blue**، **Violet Pulse** و **Mono Chrome**. تم انتخابی در مرورگر ذخیره می‌شود و روی صفحه ورود هم در دسترس است.

---

## ۸) امن‌سازی اولیه (حتماً انجام دهید)

1. از منوی **تنظیمات** → «تغییر رمز عبور» رمز مالک را عوض کنید. با این کار فایل `data/initial_credentials.txt` هم حذف می‌شود.
2. اگر رمز اولیه را در `.env` گذاشته بودید، بعد از تغییر رمز در پنل، مقدار `KATA_OWNER_PASSWORD` را از `.env` حذف کنید (فقط در اولین ساخت مالک استفاده می‌شود) و سرور را Restart کنید.
3. در صورت نیاز یک **کلید API** با دسترسی محدود (`read` یا `write`) بسازید. کلید فقط یک بار نمایش داده می‌شود.
4. لینک پنل را عمومی نکنید. پنل روی HTTP است؛ رمز قوی و عدم اشتراک آدرس پنل مهم است.
5. هرگز Xray، تانل یا تونل Cloudflare را داخل Katabump اجرا نکنید (هم خلاف قوانین است، هم رم ۳۰۸ مگابایتی را می‌خورد).

---

## ۹) نود بیرونی (VPS) — برای کانفیگ‌های واقعی

پنل به‌تنهایی کانفیگ می‌سازد، ولی Xray باید روی سرور شما اجرا شود. این بخش را روی **VPS** انجام دهید، نه در Katabump.

### ۹-۱) آماده‌سازی VPS

روی Ubuntu/Debian با دسترسی sudo:

```bash
sudo apt update
sudo apt install -y python3 python3-venv python3-pip git curl nginx certbot python3-certbot-nginx
bash -c "$(curl -L https://github.com/XTLS/Xray-install/raw/main/install-release.sh)" @ install
```

بررسی نصب Xray:

```bash
xray version
```

اگر VPS شما Ubuntu 24.04 است و با `pip` مشکل خورد، `python3-venv` را نصب کنید (در دستور بالا هست).

### ۹-۲) قرار دادن کد پنل روی VPS (برای اجرای عامل نود)

عامل نود از همان پکیج `kata` استفاده می‌کند. کد را روی VPS هم بگیرید:

```bash
sudo git clone https://github.com/aralproxy/kata.git /opt/kata-panel
sudo chown -R $USER:$USER /opt/kata-panel
cd /opt/kata-panel
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

### ۹-۳) ساخت نود در پنل

1. در پنل وارد صفحه **نودها** شوید.
2. روی **+ نود جدید** بزنید:
   - نام: مثلاً `edge-1`
   - آدرس عمومی: دامنه VPS شما، مثلاً `node.example.com` (یا IP آن)
   - پورت: `443` (اختیاری، فقط برای نمایش)
3. **ذخیره** را بزنید. پنجره «راه‌اندازی نود» باز می‌شود که شامل `secret` و دستور اجرای عامل است. این پنجره را ببندید یا باز بگذارید.

### ۹-۴) اتصال اینباندها به نود

در همان پنجره روی **اتصال همه اینباندها به این نود** بزنید. (معادل دستی: صفحه **اینباندها** → ویرایش هر اینباند → انتخاب «نود بیرونی» → ذخیره.)

با این کار هاست‌های پیش‌فرض که آدرسشان `@node` است، خودکار به `node.example.com` روی پورت `443` با TLS اشاره می‌کنند.

### ۹-۵) اجرای عامل نود روی VPS

دستور زیر را از پنجره «راه‌اندازی نود» در پنل کپی کنید و روی VPS اجرا کنید (مقادیر واقعی خودتان):

```bash
cd /opt/kata-panel
KATA_PANEL_URL=http://SERVER_IP:PORT \
KATA_NODE_NAME=edge-1 \
KATA_NODE_ID=1 \
KATA_NODE_SECRET=SECRET-FROM-PANEL \
XRAY_BINARY=/usr/local/bin/xray \
.venv/bin/python -m kata.core.agent
```

- `KATA_PANEL_URL`: همان آدرس عمومی پنل روی Katabump (با `http://` و پورت پنج‌رقمی).
- `KATA_NODE_ID`: عدد نود در پنل (در جدول نودها / دستور پنجره راه‌اندازی).
- `KATA_NODE_SECRET`: از پنجره راه‌اندازی نود.
- عامل هر ۱۰ ثانیه کانفیگ را از پنل می‌گیرد، Xray را اجرا/ری‌استارت می‌کند و مصرف هر کاربر را گزارش می‌دهد. بعد از چند ثانیه وضعیت نود در پنل باید **متصل** شود.

برای اجرای دائمی، یک سرویس systemd بسازید:

```bash
sudo tee /etc/systemd/system/kata-agent.service >/dev/null <<'EOF'
[Unit]
Description=KATA node agent
After=network-online.target
Wants=network-online.target

[Service]
WorkingDirectory=/opt/kata-panel
Environment=KATA_PANEL_URL=http://SERVER_IP:PORT
Environment=KATA_NODE_NAME=edge-1
Environment=KATA_NODE_ID=1
Environment=KATA_NODE_SECRET=SECRET-FROM-PANEL
Environment=XRAY_BINARY=/usr/local/bin/xray
ExecStart=/opt/kata-panel/.venv/bin/python -m kata.core.agent
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now kata-agent
sudo journalctl -u kata-agent -f
```

### ۹-۶) دامنه و TLS روی VPS

1. رکورد `A` دامنه `node.example.com` را به IP همان VPS بدهید و صبر کنید تا منتشر شود.
2. گواهی TLS بگیرید:

```bash
sudo certbot --nginx -d node.example.com
```

3. در پنل → **نودها** → **راه‌اندازی** → **نمایش کانفیگ Nginx لبه (TLS 443)** را بزنید. متن تولیدشده را کپی کنید و روی VPS در فایلی مثل `/etc/nginx/conf.d/kata-node.conf` بگذارید. در آن فایل:
   - `YOUR_NODE_DOMAIN` را با `node.example.com` عوض کنید.
   - مسیرهای `ssl_certificate` و `ssl_certificate_key` را بررسی کنید (certbot معمولاً `/etc/letsencrypt/live/node.example.com/...` می‌سازد).
4. تست و ریلود Nginx:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

این کانفیگ مسیرهای تصادفی WebSocket/HTTPUpgrade/XHTTP هر اینباند را از پورت ۴۴۳/TLS به پورت‌های محلی Xray (مثلاً `127.0.0.1:10001`) می‌فرستد. Xray روی حلقه محلی (`127.0.0.1`) گوش می‌دهد؛ بنابراین فقط پورت ۴۴۳ را در فایروال باز کنید:

```bash
sudo ufw allow 22/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

> پورت‌های 10001 تا 10012 نباید از بیرون باز باشند. اگر اینباندی را دستی با `listen=0.0.0.0` ساخته‌اید، در فایروال همان پورت‌ها را ببندید یا ویرایش کنید. Xray فقط از طرف Nginx روی همان VPS خوانده می‌شود.

### ۹-۷) بررسی نهایی نود

- در پنل → **نودها**: وضعیت نود باید «متصل» باشد و «آخرین گزارش» تازه باشد.
- در VPS: `sudo journalctl -u kata-agent -n 30` باید `xray restarted` و ارسال heartbeat را نشان دهد.
- تست HTTPS: `curl -I https://node.example.com/` باید `404` برگرداند (یعنی Nginx و TLS کار می‌کنند و مسیرهای تصادفی محافظت‌شده‌اند).
- در پنل → **هاست‌ها**: آدرس هاست‌های پیش‌فرض `@node` است و در لینک اشتراک به `node.example.com` تبدیل می‌شود.

---

## ۱۰) کاربر و لینک اشتراک

1. در صفحه **کاربران** کاربر نمونه `kata_user1` وجود دارد؛ می‌توانید ویرایشش کنید یا **+ کاربر جدید** بسازید و گروه `Kata Default` را انتخاب کنید.
2. روی **ساب** بزنید تا لینک‌ها را ببینید:
   - لینک اصلی: `http://SERVER_IP:PORT/sub/<token>`
   - Clash / Mihomo: `.../sub/<token>/clash`
   - Sing-box: `.../sub/<token>/sing-box`
   - Xray JSON: `.../sub/<token>/xray`
3. این لینک را در اپ کلاینت (v2rayNG، Nekoray، Clash Meta، Sing-box و ...) وارد کنید. کانفیگ‌ها به `node.example.com:443` با TLS اشاره می‌کنند.
4. اگر کاربر را غیرفعال/منقضی/محدود کنید، اشتراک تا فعال شدن خالی برمی‌گردد.

> لینک اشتراک روی پنل Katabump می‌ماند؛ اگر آدرس پنل عوض شود (مثلاً پورت بعد از ساخت مجدد سرور تغییر کند) باید لینک اشتراک را دوباره در کلاینت‌ها وارد کنید. کاربران کانفیگ‌های داخل اشتراک را از `node.example.com` می‌گیرند و به پنل وابسته نیستند جز برای به‌روزرسانی.

---

## ۱۱) تمدید ۴روزه و پشتیبان‌گیری

- سرور رایگان Katabump هر **۴ روز** باید از داشبورد تمدید شود. در داشبورد `dashboard.katabump.com` دکمه Renew را بزنید.
- بعد از تمدید، در پنل → صفحه **Katabump** → دکمه **تمدید کردم (+۴ روز)** را بزنید تا شمارشگر پنل به‌روز شود.
- پنل کمتر از ۲۴ ساعت مانده را با رنگ هشدار نشان می‌دهد و بعد از پایان مهلت وضعیت `OVERDUE` می‌شود.
- اگر تمدید را فراموش کنید، سرور ممکن است متوقف یا حذف شود و داده‌های `data/` از بین برود. پس:
  - هر چند روز یک‌بار از طریق SFTP از `data/kata.db`، `data/secret.key` و `.env` نسخه پشتیبان بگیرید.
  - سورس و `.env` را جای امن نگه دارید.
- بکاپ خودکار در پلن رایگان وجود ندارد.

---

## ۱۲) به‌روزرسانی پنل

1. سورس جدید را از گیت‌هاب بگیرید یا زیپ بسازید.
2. فایل‌های کد را جایگزین کنید (`kata/`، `web/`، `app.py`، `main.py`، `requirements.txt`) ولی **پوشه `data/` و فایل `.env` را پاک نکنید**.
3. سرور را از Console **Restart** کنید.
4. وابستگی‌های جدید خودکار نصب می‌شوند. اگر خطای ماژول دیدید، یک بار Stop و Start کنید.

---

## ۱۳) متغیرهای محیطی کامل

| متغیر | پیش‌فرض | توضیح |
| --- | --- | --- |
| `SERVER_PORT` / `PORT` / `ALLOCATION_PORT` / `NODE_PORT` | تشخیص خودکار، سپس `3000` | پورت گوش‌دادن؛ اگر پنل شما پورت را تزریق نمی‌کند، `PORT` را برابر پورت عمومی سرور بگذارید |
| `KATA_DATA_DIR` | `./data` | مسیر SQLite و فایل‌های پنل |
| `KATA_OWNER_USERNAME` | `admin` | نام کاربری مالک در اولین اجرا |
| `KATA_OWNER_PASSWORD` | تصادفی | رمز مالک در اولین اجرا |
| `KATA_AUTO_LOGIN` | `false` | ورود خودکار اولین بازدید (فقط برای استفاده خصوصی/تست) |
| `KATA_SERVER_ADDRESS` | `127.0.0.1` | آدرس پیش‌فرض کانفیگ‌ها وقتی نودی متصل نیست |
| `KATA_PUBLIC_DOMAIN` | خالی | دامنه نمایشی پنل |
| `KATA_RENEW_DAYS` | `4` | طول بازه تمدید |
| `KATA_SECRET_KEY` | خودکار در `data/secret.key` | کلید امضای توکن‌ها و API |
| `KATA_AUTO_SETUP` | `true` | ساخت خودکار داده‌های اولیه |
| `KATA_FIRST_USER` | `kata_user1` | نام کاربر نمونه |
| `KATA_SUB_TITLE` | `KATA Subscription` | عنوان اشتراک |
| `KATA_SUPPORT_URL` | خالی | لینک پشتیبانی در هدر اشتراک |
| `KATA_SUB_PATH_PREFIX` | `/sub` | پیشوند مسیر اشتراک |
| `KATA_SUB_UPDATE_INTERVAL_HOURS` | `12` | فاصله پیشنهادی به‌روزرسانی اشتراک |
| `KATA_JWT_TTL_HOURS` | `24` | مدت اعتبار توکن ورود |
| `KATA_SCHEDULER_INTERVAL` | `30` | فاصله زمان‌بند (ثانیه) |
| `TRUSTED_PROXY_HEADERS` | `false` | اگر پشت پروکسی معتبر هستید `true` کنید |
| `DEBUG` | `false` | فعال‌سازی `/api/docs` و لاگ بیشتر |

متغیرهای عامل نود (روی VPS): `KATA_PANEL_URL`، `KATA_NODE_NAME`، `KATA_NODE_ID`، `KATA_NODE_SECRET`، `XRAY_BINARY`، `KATA_AGENT_DIR`، `KATA_AGENT_INTERVAL`، `KATA_XRAY_API`.

---

## ۱۴) رفع اشکال

| مشکل | علت محتمل | راه‌حل |
| --- | --- | --- |
| `Your app.py file was not found` | فایل‌ها داخل پوشه تودرتو (مثل `kata-main`) استخراج شده‌اند یا `app.py` در ریشه نیست | در Files وارد `/home/container` شوید و مطمئن شوید `app.py`، `requirements.txt`، `kata/` و `web/` مستقیم همان‌جا هستند؛ محتویات پوشه `kata-main` را یک سطح بالا بیاورید و پوشه خالی را حذف کنید. اگر در Startup مقدار PY FILE عوض شده، آن را `app.py` بگذارید |
| `cannot listen on 0.0.0.0:PORT (Address already in use)` | پورت اشتباه یا سرویس دیگر روی همان پورت | `PORT` / `SERVER_PORT` را از تنظیمات سرور Katabump بردارید یا پورت تزریقی را دستی در `.env` بگذارید؛ سرور را Restart کنید |
| `ModuleNotFoundError: No module named 'fastapi'` | `requirements.txt` در ریشه نیست یا نصب pip کامل نشده | مطمئن شوید `requirements.txt` در `/home/container` است؛ صبر کنید نصب تمام شود؛ دوباره Start کنید |
| صفحه پنل باز نمی‌شود / تایم‌اوت | سرور Online نیست یا آدرس/پورت اشتباه است | در Console وضعیت Online و پیام `listening` را ببینید؛ آدرس را با `http://IP:PORT` (نه https) باز کنید |
| `Wrong username or password` | رمز `.env` با رمز ذخیره‌شده فرق دارد | رمز اولیه را از کنسول/فایل `data/initial_credentials.txt` بردارید؛ اگر عوض شده و فراموش شده، از بکاپ برگردانید یا با حذف `data/kata.db` از صفر راه‌اندازی کنید (داده‌ها پاک می‌شود) |
| نود «در انتظار» می‌ماند | عامل اجرا نشده یا به پنل دسترسی ندارد | روی VPS `curl http://SERVER_IP:PORT/health` را تست کنید؛ `KATA_NODE_NAME/ID/SECRET` را بررسی کنید؛ `journalctl -u kata-agent -f` را ببینید |
| نود «متصل» است ولی کانفیگ وصل نمی‌شود | اینباند به نود وصل نیست، DNS/گواهی TLS یا Nginx اشتباه است | در اینباندها نود را انتخاب کنید؛ `curl -I https://node.example.com/` باید 404 بدهد؛ کانفیگ Nginx لبه را دوباره بگیرید؛ مسیرها با هاست‌ها یکی باشند؛ Xray را با `journalctl -u kata-agent` و `ss -ltnp` بررسی کنید |
| لینک اشتراک `127.0.0.1` دارد | هنوز نودی متصل/وصل نشده یا هاست آدرس `@node` ندارد | اینباندها را به نود وصل کنید و هاست‌ها را بررسی کنید؛ یا در تنظیمات «آدرس پیش‌فرض کانفیگ‌ها» را دامنه VPS بگذارید |
| مصرف RAM بالا / ری‌استارت شدن | لوکیشن‌های زیاد، کاربران/هاست‌های زیاد یا سرویس‌های اضافه | حالت چندلوکیشنی را خاموش نگه دارید؛ فقط یک سرویس رایگان داشته باشید؛ سرور را Restart کنید؛ از اجرای هر چیز اضافه روی Katabump خودداری کنید |
| خطای 404 برای `/api/scanner` | اسکنر در این نسخه حذف شده | اسکن پورت طبق قوانین Katabump ممنوع است؛ از ابزارهای بیرونی روی سرور خودتان استفاده کنید |
| بعد از Restart داده‌ها پریده | پوشه `data/` پاک شده یا سرور از نو ساخته شده | `data/` را در به‌روزرسانی دست نزنید و از آن بکاپ بگیرید |

---

## ۱۵) قوانین Katabump که باید رعایت کنید

- **ممنوع:** استفاده از هاست به‌عنوان ترافیک‌رله، پروکسی، VPN یا تانل؛ اسکن پورت؛ حمله؛ بات‌های خودکار (self-bot)؛ فروش/واگذاری منابع Katabump.
- **محدودیت پلن رایگان:** یک سرویس به ازای هر حساب و هر خانوار؛ دور زدن با چند حساب/ایمیل/VPN ممنوع و منجر به تعلیق بدون اخطار می‌شود.
- **مجاز:** اجرای یک اپلیکیشن وب/API روی یک سرویس (همین پنل) طبق قوانین. Xray و ترافیک کاربران روی VPS خودتان اجرا می‌شود و از Katabump عبور نمی‌کند.
- متن کامل: [AUP](https://legal.katabump.com/acceptable-use) و [Terms](https://legal.katabump.com/terms/).
- اگر مطمئن نیستید پروژه‌تان مجاز است، قبل از استقرار از پشتیبانی Katabump بپرسید.

---

## ۱۶) چک‌لیست نهایی

- [ ] سرور Python در Katabump ساخته شد و `app.py` و `requirements.txt` در ریشه `/home/container` هستند.
- [ ] `PY FILE = app.py` (پیش‌فرض) است و نسخه Python 3.11/3.12/3.14 انتخاب شد.
- [ ] `.env` با رمز قوی مالک ساخته شد (`KATA_AUTO_LOGIN=false`).
- [ ] سرور Online است و `http://IP:PORT` باز می‌شود.
- [ ] رمز مالک عوض شد و `data/initial_credentials.txt` حذف شد.
- [ ] نود بیرونی ساخته شد و agent روی VPS با systemd در حال اجراست.
- [ ] وضعیت نود در پنل «متصل» است.
- [ ] همه اینباندها به نود وصل شدند.
- [ ] دامنه VPS به IP آن اشاره می‌کند و Nginx + TLS روی ۴۴۳ کار می‌کند.
- [ ] لینک اشتراک کاربر نمونه با دامنه VPS کانفیگ می‌دهد.
- [ ] یادآور تمدید ۴روزه تنظیم و بکاپ `data/` گرفته شد.
