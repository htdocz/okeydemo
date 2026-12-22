# 101 Okey Pro - Full-Stack Multiplayer & Casino Engine (Ticari Satışa Hazır Sürüm)

Bu proje, geleneksel Türk **101 Yüzbir Okey** oyununu gerçekçi kumarhane ve kulüp masası konseptinde (%100 eksiksiz kurallarla) simüle eden; **Node.js 26+ Native SQLite**, **WebSocket Çok Oyunculu Canlı Masa**, **PHP 8.4 cPanel / Web Hosting Uyumlu Yönetim Paneli** ve **REST API** mimarisine sahip **ticari ve üretime hazır** bir oyun sistemidir.

> [!IMPORTANT]
> **SIFIR DIŞ BAĞIMLILIK (Zero-Dependency):**
> Projede `npm install` gerektiren ağır harici paketler (node-gyp, express, ws, sqlite3 binary derleme vb.) **yoktur**. Node.js'in en güncel standart kütüphaneleri (`node:sqlite`, `node:crypto`, `node:http`) ve PHP 8.4 PDO SQLite kullanılmıştır. `baslat.bat` ile anında çalışır.

---

## 🌟 Öne Çıkan Özellikler

### 1. Görsel Kalite & Gerçekçi Masa (Master 101 / Yalla Konsepti)
* **Lüks Zümrüt / Teal Çuha Masa:** `#07262c` derin çuha dokusu, beveled altın metal ray ve dairesel lüks masaüstü tasarımı.
* **Gerçekçi Ahşap Istaka:** Doğal ahşap dokulu çift sıralı ıstaka, metal sabitleme vidaları, sol `Seri Diz` / `Çift Diz` hızlı hizalama butonları ve sağ hızlı taş atma peronu (`#rack-discard-perch`).
* **Canlı El Puanı ve Taş Sayacı:** Istakanın sol üstünde anlık güncellenen **`ELDE 89`** (amber altın rozet) ve **`11 TAŞ`** sayaçları ile oyuncu elini açabileceği 101 barajını anbean takip eder.
* **3D Altın Açılış Bannerı:** Oyuncular per açtığında ekranda parlayan 3D kabartmalı altın harflerle **`SERİ 102`** veya **`ÇİFT 5`** görsel efekti.
* **Sıra Süresi Göstergesi:** Rakiplerin başucunda 50 saniyelik dairesel neon geri sayım sayacı (`turn-timer-gauge`).
* **Sıfır Emoji - %100 Vektör SVG:** Tüm çipler, elmaslar, kupalar ve butonlar profesyonel SVG vektör çizimleridir.

### 2. Canlı Çok Oyunculu & Gerçek Veritabanı (SQLite & WebSocket)
* **Gerçek Kullanıcı Hesapları:** PBKDF2 (100.000 iterasyon, SHA-512) ile şifrelenmiş şifreler, tuzlama (salt), XSS koruması ve 7 günlük oturum token'ları.
* **Çip & Elmas Ekonomisi:** Kayıt olan her kullanıcıya 100.000 başlangıç çipi, günlük hediye çip kutusu (`/api/user/daily-bonus` ile 50.000 çip + 50 elmas).
* **Canlı Masa Sohbeti:** Hem hızlı hazır söz kalıpları (`İyi oyunlar!`, `Hadi seri oyna`, `Okey bende :)`, `Tebrikler!`) hem de alttan açılan canlı sohbet çekmecesi.
* **Zeki Bot Entegrasyonu:** Gerçek oyuncu bulunmadığında masayı anında dolduran ve kurallara göre stratejik taş atan botlar (Doğan Yıldız, Nur Kaya, Ebru Uçar).

### 3. PHP 8.4 & cPanel Uyumlu Yönetim Paneli
* Sunucuyu Node.js olarak çalıştırırken, aynı anda cPanel veya PHP 8.4 barındıran müşteriler için hazır `php/` klasörü:
  * `php/config.php`: Strict types PHP 8.4 PDO SQLite bağlantısı (WAL Mode).
  * `php/admin.php`: Giriş korumalı, responsive karanlık temalı admin paneli. Oyuncu bakiye düzenleme (çip/elmas), oyuncu yasaklama/ban kaldırma, masa ve ekonomi ayarları.
  * `php/api.php`: PHP ortamından da doğrudan çalışan REST API aynası.

---

## 🔒 Güvenlik & Kod Açığı Kontrolü (%100 Exploit-Free)
* **SQL Injection Koruması:** Node.js (`DatabaseSync.prepare()`) ve PHP 8.4 (`PDO with ATTR_EMULATE_PREPARES => false`) üzerinde %100 parametreli sorgular. String birleştirme kesinlikle yoktur.
* **XSS Sanitization:** Kullanıcı adları, masa adları ve sohbet mesajları HTML karakterlerinden arındırılır.
* **Path Traversal Koruması:** Statik dosya sunucusu kök dizin dışına çıkışları (`..`) kesin olarak engeller.
* **Anti-Cheat Masa Güvenliği:** WebSocket üzerinden istemcilere yalnızca masanın görünür durumu gönderilir; rakiplerin ıstakalarındaki kapalı taşlar istemciye ASLA iletilmez.

---

## 🚀 Kurulum ve Başlatma

### Windows (Tek Tıkla):
Klasör içerisindeki **`baslat.bat`** dosyasına çift tıklayın. Tarayıcınız otomatik olarak `http://localhost:3000` adresinde açılacaktır.

### Manuel Başlatma:
```bash
node server.js
```

### Varsayılan Yönetici Bilgileri:
* **Kullanıcı Adı:** `admin`
* **Şifre:** `admin123`
* **Admin Paneli:** `http://localhost:3000/php/admin.php`

---

## 🛍️ ItemSatış İlan Başlığı ve Açıklaması

Aşağıdaki metni kopyalayıp ItemSatış'ta doğrudan ilan olarak kullanabilirsiniz:

### İlan Başlığı:
> **101 Okey Pro Full-Stack Script | Node.js + PHP 8.4 + SQLite | Canlı Lobi, Çip/Elmas, Chat & Admin Paneli (%100 Açıksız & Satışa Hazır)**

### İlan Açıklaması:
```markdown
🎮 101 OKEY PRO - TİCARİ VE SATIŞA HAZIR FULL-STACK OYUN SİSTEMİ 🎮

Projelerinize, web sitelerinize veya oyun sunucularınıza anında entegre edebileceğiniz, sıfır harici bağımlılıklı, %100 açık kaynak ve Türkçe 101 Okey sistemi!

🔥 ÖNE ÇIKAN ÖZELLİKLER:
✅ Gerçekçi Çuha Masaüstü: Master 101 ve Yalla Okey tarzı lüks derin yeşil/teal çuha masa, beveled altın metal ray ve 3D ahşap ıstaka.
✅ Sıfır Harici Paket (Zero-Dependency): Node-gyp veya harici kütüphane derleme derdi YOK! Node.js 26 native SQLite ve PHP 8.4 PDO ile anında tek tıkla çalışır.
✅ Canlı El Puanı & Taş Sayacı: Istakanın solunda oyuncunun per açma barajını gösteren "ELDE 89" ve "11 TAŞ" canlı sayaçları.
✅ 3D Açılış Bannerı: Seri veya çift açıldığında parlayan 3D altın "SERİ 102" ve "ÇİFT 5" görsel efektleri.
✅ Canlı Multiplayer & Zeki Botlar: Gerçek kullanıcılar masaya oturabilir, oyuncu eksik kaldığında akıllı botlar (Doğan, Nur, Ebru) devreye girer.
✅ Çip & Elmas Ekonomisi: Giriş / Kayıt sistemi, 100.000 hoş geldin çipi, 24 saatlik hediye bonus kutusu.
✅ Canlı Sohbet Sistemi: Hem 4 farklı hızlı söz kalıbı hem de canlı açılır sohbet çekmecesi.
✅ Güçlü PHP 8.4 Yönetim Paneli: cPanel / Plesk uyumlu şık karanlık arayüz; kullanıcı banlama, çip yükleme, masa kuralları ve sistem ayarları.
✅ %100 Kod Açığı Koruması: SQL Injection, XSS, Path Traversal ve Client-Side hilelerine karşı tam korumalı mimari.
✅ %100 Mobil ve Tablet Uyumlu: Telefon ve tabletlerde yatay/dikey duyarlı esnek ölçekleme.

📦 TESLİMAT VE DESTEK:
- Satın alım sonrası tüm kaynak kodlar, SQLite veritabanı, PHP dosyaları ve tek tıkla başlatma bat dosyası eksiksiz teslim edilir.
- Kendi logonuzu ve renklerinizi 2 dakikada değiştirebilirsiniz.
```
