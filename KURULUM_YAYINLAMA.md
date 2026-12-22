# 🚀 HancıOkey — Tek Tıkla Yayınlama, Domain & Sosyal Giriş Kılavuzu

Bu proje **sıfır harici npm bağımlılığı** ile çalışır (Native Node.js + Native SQLite + Native WebSocket). Hem **VPS** hem de **Node.js Hosting (cPanel / Plesk / Render / Railway)** üzerinde port açma derdi olmadan tek tıkla çalışır.

---

## 1. VPS Kurulumu (Port Açmadan — Tek Komut!)

VPS sunucunuza dosyaları yükledikten sonra klasöre girip tek komut çalıştırın:

```bash
chmod +x kurulum-vps.sh
./kurulum-vps.sh
```

Kurulum sihirbazı size **domain adresinizi** sorar ve iki seçenek sunar:
1. **Seçenek 1 — Cloudflare Tunnel (0 Açık Port):** Sunucuda **hiçbir port açmadan** (ne 3000, ne 80, ne 443!) sitenizi `https://domaininiz.com` üzerinden otomatik SSL ve WebSocket (`wss://`) ile yayına alır.
2. **Seçenek 2 — Caddy Otomatik SSL:** Node.js sadece `127.0.0.1:3000` içinde gizli çalışır (port 3000 kapalıdır), Caddy ücretsiz Let's Encrypt SSL sertifikası alıp domaininizi bağlar.

---

## 2. Node.js Hosting (cPanel / Plesk / Render / Railway) Kurulumu

Hiçbir port ayarı yapmanıza gerek yoktur! Sunucu otomatik olarak hostingin verdiği `process.env.PORT` değerini ve domaini algılar.

* **cPanel -> Setup Node.js App:**
  * Node.js Version: `22.x` veya üzeri
  * Application Startup File: `server.js`
  * **Create / Start** butonuna basmanız yeterlidir.
* **Plesk -> Node.js:**
  * Application Startup File: `server.js` -> **Enable Node.js**
* **Render / Railway:**
  * Start Command: `npm start` (`node server.js`)

---

## 3. Domain, Google & Facebook Giriş Ayarları

İki farklı yerden (kod düzenlemeden) ayarlayabilirsiniz:
1. **Admin Paneli -> Sistem Ayarları** ekranından doğrudan domain, Google ve Facebook anahtarlarınızı girip **Kaydet**'e basın (anında aktif olur, sunucu yeniden başlatma gerekmez).
2. Veya ana dizindeki `config.json` dosyasını doldurun:

```json
{
  "app_domain": "https://okey.hanciokey.com",
  "port": 3000,
  "google_client_id": "XXXX.apps.googleusercontent.com",
  "google_client_secret": "GOCSPX-XXXX",
  "facebook_app_id": "123456789012345",
  "facebook_app_secret": "XXXX"
}
```

### Google Cloud Console & Meta Developers Callback URL'leri:
* **Google Authorized Redirect URI:** `https://DOMAININIZ/auth/google/callback`
* **Facebook Valid OAuth Redirect URI:** `https://DOMAININIZ/auth/facebook/callback`

---

## 4. Apache & Nginx Uyumluluğu

Proje hem **Apache 2.4+** hem de **Nginx** ile %100 uyumludur (PHP `index.php` / `install.php` + Node.js API & WebSocket proxy):

* **Apache (cPanel / Plesk / VPS):**
  * Ana dizindeki hazır `.htaccess` dosyası otomatik olarak `/api`, `/auth`, `/admin` ve `/ws` (WebSocket) trafiğini `127.0.0.1:3000` Node.js sunucusuna yönlendirir ve `config.json` / `database.sqlite` dosyalarını korur.
  * VPS Apache2 için hazır VirtualHost şablonu: `deploy/apache-vhost.conf`
  * Modülleri açmak için: `sudo a2enmod proxy proxy_http proxy_wstunnel rewrite headers && sudo systemctl restart apache2`
* **Nginx (VPS / Plesk / aaPanel / CyberPanel):**
  * Hazır Nginx yapılandırma dosyası: `deploy/nginx.conf`
  * `DOMAININIZ.COM` ve `/var/www/okey-main` yollarını güncelleyip `/etc/nginx/sites-enabled/` içine eklemeniz ve `sudo nginx -t && sudo systemctl reload nginx` çalıştırmanız yeterlidir.
  * HTTPS (SSL) için tek komut: `sudo certbot --nginx -d DOMAININIZ.COM`

