<?php
/**
 * HancıOkey - Detaylı İlk Kurulum Sihirbazı (install.php)
 * MySQL / MariaDB veya Yerel SQLite seçimi, Domain, Admin Hesabı,
 * Google/Facebook OAuth ve SMTP Mail ayarlarını tek ekranda kurar.
 */
declare(strict_types=1);

$rootDir = __DIR__;
$lockFile = $rootDir . DIRECTORY_SEPARATOR . 'install.lock';
$configFile = $rootDir . DIRECTORY_SEPARATOR . 'config.php';
$legacyJsonFile = $rootDir . DIRECTORY_SEPARATOR . 'config.json';
$schemaFile = $rootDir . DIRECTORY_SEPARATOR . 'sql' . DIRECTORY_SEPARATOR . 'mysql_schema.sql';

$isLocked = file_exists($lockFile) || file_exists($configFile);
// Kurulum zaten tamamlandıysa güvenlik gereği install.php'yi tamamen 403 ile kilitle
if ($isLocked && $_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(403);
    header('Content-Type: text/plain; charset=UTF-8');
    header('X-Content-Type-Options: nosniff');
    exit('Kurulum kilitli (403 Forbidden). Güvenlik nedeniyle bu sayfaya erişim kapatılmıştır.');
}
$errorMsg = '';
$successMsg = '';

if ($_SERVER['REQUEST_METHOD'] === 'POST' && !$isLocked) {
    $dbType      = ($_POST['db_type'] ?? 'sqlite') === 'mysql' ? 'mysql' : 'sqlite';
    $mysqlHost   = trim($_POST['mysql_host'] ?? '127.0.0.1');
    $mysqlPort   = (int)($_POST['mysql_port'] ?? 3306);
    $mysqlUser   = trim($_POST['mysql_user'] ?? 'root');
    $mysqlPass   = (string)($_POST['mysql_pass'] ?? '');
    $mysqlDb     = trim($_POST['mysql_db'] ?? 'okey101_pro');

    $appDomain   = trim($_POST['app_domain'] ?? 'https://hanciokey.com');
    $nodePort    = (int)($_POST['node_port'] ?? 3000);
    $siteName    = trim($_POST['site_name'] ?? 'HancıOkey');
    $siteLogo    = trim($_POST['site_logo'] ?? './public/gfx/hanciokey-logo.png');
    $adminUser   = trim($_POST['admin_username'] ?? 'admin');
    $adminPass   = (string)($_POST['admin_password'] ?? '');

    $googleId    = trim($_POST['google_client_id'] ?? '');
    $googleSec   = trim($_POST['google_client_secret'] ?? '');
    $fbId        = trim($_POST['facebook_app_id'] ?? '');
    $fbSec       = trim($_POST['facebook_app_secret'] ?? '');

    $smtpHost    = trim($_POST['smtp_host'] ?? '');
    $smtpPort    = trim($_POST['smtp_port'] ?? '587');
    $smtpUser    = trim($_POST['smtp_user'] ?? '');
    $smtpPass    = (string)($_POST['smtp_pass'] ?? '');
    $smtpFrom    = trim($_POST['smtp_from'] ?? '');

    try {
        // MySQL seçildiyse PDO ile canlı bağlantı testi yap ve tabloları otomatik oluştur
        if ($dbType === 'mysql') {
            if (!extension_loaded('pdo_mysql')) {
                throw new RuntimeException('Sunucuda PHP PDO MySQL (pdo_mysql) eklentisi aktif değil.');
            }
            $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $mysqlHost, $mysqlPort, $mysqlDb);
            $pdo = new PDO($dsn, $mysqlUser, $mysqlPass, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_TIMEOUT => 5
            ]);

            if (file_exists($schemaFile)) {
                $sql = file_get_contents($schemaFile);
                $statements = array_filter(array_map('trim', explode(';', (string)$sql)));
                foreach ($statements as $stmt) {
                    if ($stmt !== '' && strpos($stmt, '--') !== 0) {
                        $pdo->exec($stmt);
                    }
                }
            }

            // Sistem ayarlarını MySQL'e yaz
            $settingsMap = [
                'site_name' => $siteName,
                'app_domain' => $appDomain,
                'google_client_id' => $googleId,
                'google_client_secret' => $googleSec,
                'facebook_app_id' => $fbId,
                'facebook_app_secret' => $fbSec,
                'smtp_host' => $smtpHost,
                'smtp_port' => $smtpPort,
                'smtp_user' => $smtpUser,
                'smtp_pass' => $smtpPass,
                'smtp_from' => $smtpFrom
            ];
            $ins = $pdo->prepare('INSERT INTO system_settings (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)');
            foreach ($settingsMap as $k => $v) {
                $ins->execute([$k, $v]);
            }
        }

        // config.json dosyasını oluştur (Node.js backend bunu anında okur)
        $configData = [
            'site_name' => $siteName,
            'site_logo' => $siteLogo,
            'app_domain' => $appDomain,
            'port' => $nodePort > 0 ? $nodePort : 3000,
            'initial_admin' => [
                'username' => $adminUser !== '' ? $adminUser : 'admin',
                'password' => $adminPass !== '' ? $adminPass : bin2hex(random_bytes(8))
            ],
            'database' => [
                'type' => $dbType,
                'sqlite_path' => 'database.sqlite',
                'mysql' => [
                    'host' => $mysqlHost,
                    'port' => $mysqlPort > 0 ? $mysqlPort : 3306,
                    'user' => $mysqlUser,
                    'password' => $mysqlPass,
                    'database' => $mysqlDb
                ]
            ],
            'google_client_id' => $googleId,
            'google_client_secret' => $googleSec,
            'facebook_app_id' => $fbId,
            'facebook_app_secret' => $fbSec,
            'smtp' => [
                'host' => $smtpHost,
                'port' => $smtpPort,
                'user' => $smtpUser,
                'pass' => $smtpPass,
                'from' => $smtpFrom
            ]
        ];

        $jsonBody = str_replace('*/', '*\\/', (string)json_encode($configData, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        $phpProtected = "<?php\nhttp_response_code(403);\nheader('Content-Type: text/plain; charset=UTF-8');\nexit('Forbidden');\n/* HANCI_CONFIG_START\n{$jsonBody}\nHANCI_CONFIG_END */\n";
        file_put_contents($configFile, $phpProtected);
        @chmod($configFile, 0600);
        if (file_exists($legacyJsonFile)) {
            @unlink($legacyJsonFile);
        }
        file_put_contents($lockFile, 'INSTALLED_AT=' . date('c') . "\nDB_TYPE=" . $dbType . "\n");
        $isLocked = true;
        $successMsg = 'Kurulum başarıyla tamamlandı! Şifreli/PHP korumalı config.php oluşturuldu ve veritabanı hazırlandı. Şimdi Node.js backend\'i başlatıp oyuna geçebilirsiniz.';
    } catch (Throwable $e) {
        $errorMsg = 'Kurulum Hatası: ' . $e->getMessage();
    }
}
?>
<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>HancıOkey — Kurulum Sihirbazı (hanciokey.com)</title><link rel="icon" type="image/png" href="./public/gfx/hanciokey-logo.png">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Segoe UI', system-ui, sans-serif; background: radial-gradient(circle at top, #0c2c38, #041016); color: #f1f5f9; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
    .card { width: 720px; max-width: 100%; background: rgba(11, 27, 38, 0.96); border: 1.5px solid rgba(240, 195, 101, 0.45); border-radius: 18px; padding: 28px; box-shadow: 0 20px 50px rgba(0,0,0,0.7); }
    h1 { font-size: 22px; color: #ffd54f; margin-bottom: 6px; }
    .sub { font-size: 13px; color: #94a3b8; margin-bottom: 20px; }
    .section { border-top: 1px solid rgba(255,255,255,0.08); padding-top: 16px; margin-top: 16px; }
    .section h3 { font-size: 14px; color: #38bdf8; margin-bottom: 12px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    @media (max-width: 600px) { .grid { grid-template-columns: 1fr; } }
    .fg { display: flex; flex-direction: column; gap: 5px; }
    .fg.full { grid-column: 1 / -1; }
    label { font-size: 12px; font-weight: 700; color: #cbd5e1; }
    input, select { padding: 10px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.16); background: #071620; color: #fff; font-size: 13px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; padding: 12px 20px; border-radius: 10px; border: none; font-weight: 800; font-size: 14px; cursor: pointer; text-decoration: none; }
    .btn-gold { background: linear-gradient(135deg, #ffd54f, #f59e0b); color: #1a0f00; width: 100%; margin-top: 18px; }
    .alert { padding: 12px 14px; border-radius: 10px; font-size: 13px; font-weight: 600; margin-bottom: 16px; }
    .alert-err { background: rgba(239, 68, 68, 0.16); border: 1px solid #ef4444; color: #fecaca; }
    .alert-ok { background: rgba(16, 185, 129, 0.16); border: 1px solid #10b981; color: #a7f3d0; }
    .lock-box { text-align: center; padding: 24px 10px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>🎮 HancıOkey • İlk Kurulum Sihirbazı</h1>
    <p class="sub">PHP + Node.js Full-Stack Oyun Altyapısı — Veritabanı, Domain, Sosyal Giriş & Mail Kurulumu</p>

    <?php if ($errorMsg): ?>
      <div class="alert alert-err">⚠️ <?= htmlspecialchars($errorMsg, ENT_QUOTES, 'UTF-8') ?></div>
    <?php endif; ?>
    <?php if ($successMsg): ?>
      <div class="alert alert-ok">✅ <?= htmlspecialchars($successMsg, ENT_QUOTES, 'UTF-8') ?></div>
    <?php endif; ?>

    <?php if ($isLocked): ?>
      <div class="lock-box">
        <p style="margin-bottom: 16px; color: #cbd5e1;">Kurulum zaten tamamlandı ve güvenlik amacıyla kilitlendi (<code>install.lock</code>).<br>Yeniden kurmak isterseniz <code>install.lock</code> dosyasını silin.</p>
        <a href="index.php" class="btn btn-gold" style="width: auto;">🚀 Oyuna Git</a>
      </div>
    <?php else: ?>
      <form method="POST">
        <div class="section" style="border-top:none; padding-top:0; margin-top:0;">
          <h3>1. Genel Site & Node.js Ayarları</h3>
          <div class="grid">
            <div class="fg"><label>Site Adı</label><input type="text" name="site_name" value="HancıOkey" required></div>
            <div class="fg"><label>Site Logosu (URL — Opsiyonel)</label><input type="text" name="site_logo" placeholder="https://hanciokey.com/logo.png"></div>
            <div class="fg"><label>Domain Adresi (Opsiyonel)</label><input type="text" name="app_domain" placeholder="https://okey.hanciokey.com"></div>
            <div class="fg"><label>Node.js Backend Portu</label><input type="number" name="node_port" value="3000" required></div>
            <div class="fg"><label>Yönetici (Admin) Kullanıcı Adı</label><input type="text" name="admin_username" placeholder="Örn: yonetici" required></div>
            <div class="fg"><label>Yönetici (Admin) Şifresi</label><input type="password" name="admin_password" placeholder="Güçlü bir şifre belirleyin" required minlength="6"></div>
          </div>
        </div>

        <div class="section">
          <h3>2. Veritabanı Seçimi (SQLite veya MySQL / MariaDB)</h3>
          <div class="grid">
            <div class="fg full">
              <label>Veritabanı Türü</label>
              <select name="db_type" id="db_type" onchange="document.getElementById('mysql_fields').style.display = this.value === 'mysql' ? 'grid' : 'none';">
                <option value="sqlite">Yerel SQLite (Sıfır Kurulum, Anında Çalışır)</option>
                <option value="mysql">Harici SQL Veritabanı (MySQL / MariaDB)</option>
              </select>
            </div>
          </div>
          <div class="grid" id="mysql_fields" style="display:none; margin-top: 12px;">
            <div class="fg"><label>MySQL Host</label><input type="text" name="mysql_host" value="127.0.0.1"></div>
            <div class="fg"><label>MySQL Port</label><input type="number" name="mysql_port" value="3306"></div>
            <div class="fg"><label>MySQL Kullanıcı Adı</label><input type="text" name="mysql_user" value="root"></div>
            <div class="fg"><label>MySQL Şifre</label><input type="password" name="mysql_pass"></div>
            <div class="fg full"><label>Veritabanı Adı</label><input type="text" name="mysql_db" value="okey101_pro"></div>
          </div>
        </div>

        <div class="section">
          <h3>3. Google & Facebook Giriş (Opsiyonel — Sonra Admin Panelden Değiştirilebilir)</h3>
          <div class="grid">
            <div class="fg"><label>Google Client ID</label><input type="text" name="google_client_id" placeholder="xxxx.apps.googleusercontent.com"></div>
            <div class="fg"><label>Google Client Secret</label><input type="password" name="google_client_secret"></div>
            <div class="fg"><label>Facebook App ID</label><input type="text" name="facebook_app_id"></div>
            <div class="fg"><label>Facebook App Secret</label><input type="password" name="facebook_app_secret"></div>
          </div>
        </div>

        <div class="section">
          <h3>4. Toplu Duyuru Mail (SMTP) Ayarları (Opsiyonel)</h3>
          <div class="grid">
            <div class="fg"><label>SMTP Host</label><input type="text" name="smtp_host" placeholder="smtp.gmail.com"></div>
            <div class="fg"><label>SMTP Port</label><input type="text" name="smtp_port" value="587"></div>
            <div class="fg"><label>SMTP Kullanıcı / E-posta</label><input type="text" name="smtp_user"></div>
            <div class="fg"><label>SMTP Şifre / Uygulama Şifresi</label><input type="password" name="smtp_pass"></div>
            <div class="fg full"><label>Gönderen E-posta (From)</label><input type="email" name="smtp_from" placeholder="noreply@hanciokey.com"></div>
          </div>
        </div>

        <button type="submit" class="btn btn-gold">✅ Kurulumu Tamamla ve Başlat</button>
      </form>
    <?php endif; ?>
  </div>
</body>
</html>
