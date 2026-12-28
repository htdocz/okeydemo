<?php
/**
 * 101 Okey Pro - PHP 8.4 Yönetim Paneli (Admin Dashboard)
 * Modern koyu tema, bakiye yönetimi, kullanıcı banlama, sistem ayarları.
 */

declare(strict_types=1);
require_once __DIR__ . '/config.php';

header('X-Frame-Options: DENY');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: strict-origin-when-cross-origin');
header('Cache-Control: no-store, no-cache, must-revalidate');

$isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => $isHttps,
    'httponly' => true,
    'samesite' => 'Strict'
]);
session_start();
if (empty($_SESSION['csrf_token'])) {
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
}
$csrfToken = $_SESSION['csrf_token'];

$db = getDb();
$message = '';
$error = '';

// Giriş Kontrolü
if (isset($_POST['action']) && $_POST['action'] === 'login') {
    if (!hash_equals($csrfToken, (string)($_POST['csrf_token'] ?? ''))) {
        $error = 'Güvenlik doğrulaması (CSRF) başarısız. Sayfayı yenileyip tekrar deneyin.';
    } else {
        $username = sanitize($_POST['username'] ?? '');
        $password = $_POST['password'] ?? '';

        $stmt = $db->prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE');
        $stmt->execute([$username]);
        $user = $stmt->fetch();

        if ($user && $user['role'] === 'admin') {
            // Node.js PBKDF2 (100.000 iterasyon, sha512) doğrulaması
            $testHash = hash_pbkdf2('sha512', $password, $user['salt'], 100000, 128);
            if (hash_equals($user['password_hash'], $testHash)) {
                session_regenerate_id(true);
                $_SESSION['admin_logged'] = true;
                $_SESSION['admin_id'] = $user['id'];
                $_SESSION['admin_user'] = $user['username'];
                $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
                header('Location: admin.php');
                exit;
            }
        }
        $error = 'Hatalı kullanıcı adı veya şifre (Admin yetkisi gereklidir).';
    }
}

if (isset($_GET['logout'])) {
    session_destroy();
    header('Location: admin.php');
    exit;
}

$isLoggedIn = !empty($_SESSION['admin_logged']);

// Admin Aksiyonları (Bakiye güncelleme, Banlama) — CSRF korumalı
if ($isLoggedIn && $_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!hash_equals($csrfToken, (string)($_POST['csrf_token'] ?? ''))) {
        $error = 'Güvenlik doğrulaması (CSRF) başarısız.';
    } else {
        $action = $_POST['admin_action'] ?? '';

        if ($action === 'update_user') {
            $userId = (int)($_POST['user_id'] ?? 0);
            $chips = (int)($_POST['chips'] ?? 0);
            $diamonds = (int)($_POST['diamonds'] ?? 0);
            $level = (int)($_POST['level'] ?? 1);
            $role = in_array($_POST['role'] ?? '', ['admin', 'vip', 'user'], true) ? $_POST['role'] : 'user';
            $isBanned = isset($_POST['is_banned']) ? 1 : 0;

            $stmt = $db->prepare('UPDATE users SET chips = ?, diamonds = ?, level = ?, role = ?, is_banned = ? WHERE id = ?');
            $stmt->execute([$chips, $diamonds, $level, $role, $isBanned, $userId]);
            $message = "Kullanıcı #{$userId} başarıyla güncellendi.";
        }

        if ($action === 'save_settings') {
            $startingChips = (int)($_POST['starting_chips'] ?? 100000);
            $startingDiamonds = (int)($_POST['starting_diamonds'] ?? 0);
            $dailyChips = (int)($_POST['daily_bonus_chips'] ?? 50000);
            $dailyDiamonds = (int)($_POST['daily_bonus_diamonds'] ?? 50);

            $upStmt = $db->prepare('INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
            $upStmt->execute(['starting_chips', (string)$startingChips]);
            $upStmt->execute(['starting_diamonds', (string)$startingDiamonds]);
            $upStmt->execute(['daily_bonus_chips', (string)$dailyChips]);
            $upStmt->execute(['daily_bonus_diamonds', (string)$dailyDiamonds]);
            $message = "Sistem ayarları başarıyla kaydedildi.";
        }
    }
}

// Verileri Çek
$users = [];
$stats = ['total_users' => 0, 'total_chips' => 0, 'total_diamonds' => 0];
$settings = [];

if ($isLoggedIn) {
    $statsStmt = $db->query('SELECT COUNT(*) as total_users, SUM(chips) as total_chips, SUM(diamonds) as total_diamonds FROM users');
    $stats = $statsStmt->fetch() ?: $stats;

    $usersStmt = $db->query('SELECT * FROM users ORDER BY id DESC LIMIT 50');
    $users = $usersStmt->fetchAll();

    $settingsStmt = $db->query('SELECT key, value FROM system_settings');
    while ($row = $settingsStmt->fetch()) {
        $settings[$row['key']] = $row['value'];
    }
}
?>
<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>101 Okey Pro - Yönetim Paneli</title>
  <style>
    :root {
      --bg: #0d131a;
      --card-bg: #141c26;
      --border: #223040;
      --gold: #f0c365;
      --accent: #2e7d32;
      --danger: #c62828;
      --text: #eceff1;
      --text-muted: #8092a0;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    body { background: var(--bg); color: var(--text); padding: 20px; line-height: 1.5; }
    .container { max-width: 1200px; margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: center; padding-bottom: 20px; border-bottom: 1px solid var(--border); margin-bottom: 25px; }
    .logo { font-size: 20px; font-weight: 800; color: var(--gold); }
    .badge { background: #1c2a38; padding: 4px 10px; border-radius: 6px; font-size: 12px; color: var(--gold); }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 15px; margin-bottom: 25px; }
    .stat-card { background: var(--card-bg); border: 1px solid var(--border); border-radius: 10px; padding: 18px; }
    .stat-title { font-size: 12px; color: var(--text-muted); font-weight: 700; text-transform: uppercase; }
    .stat-val { font-size: 24px; font-weight: 800; color: #fff; margin-top: 5px; }
    .card { background: var(--card-bg); border: 1px solid var(--border); border-radius: 10px; padding: 20px; margin-bottom: 25px; }
    .card-title { font-size: 16px; font-weight: 800; margin-bottom: 15px; color: var(--gold); }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid var(--border); }
    th { color: var(--text-muted); font-weight: 700; background: #0f1720; }
    tr:hover { background: rgba(255, 255, 255, 0.02); }
    .btn { background: var(--gold); color: #111; border: none; padding: 8px 14px; border-radius: 6px; font-weight: 700; cursor: pointer; text-decoration: none; font-size: 12px; }
    .btn-danger { background: var(--danger); color: #fff; }
    .btn-sm { padding: 4px 8px; font-size: 11px; }
    .form-group { margin-bottom: 15px; }
    .form-group label { display: block; font-size: 12px; color: var(--text-muted); margin-bottom: 5px; font-weight: 600; }
    .form-control { width: 100%; background: #0a0f14; border: 1px solid var(--border); color: #fff; padding: 8px 12px; border-radius: 6px; font-size: 13px; }
    .alert { padding: 12px; border-radius: 6px; margin-bottom: 20px; font-size: 13px; }
    .alert-success { background: #1b5e20; color: #a5d6a7; }
    .alert-danger { background: #b71c1c; color: #ffcdd2; }
    .login-box { max-width: 400px; margin: 100px auto; background: var(--card-bg); border: 1px solid var(--border); border-radius: 12px; padding: 30px; box-shadow: 0 10px 40px rgba(0,0,0,0.8); }
    .login-title { font-size: 20px; font-weight: 800; text-align: center; margin-bottom: 20px; color: var(--gold); }
    .row { display: flex; gap: 15px; }
    .col { flex: 1; }
  </style>
</head>
<body>

<?php if (!$isLoggedIn): ?>
  <div class="login-box">
    <div class="login-title">101 Okey Pro Admin</div>
    <?php if ($error): ?><div class="alert alert-danger"><?= htmlspecialchars($error) ?></div><?php endif; ?>
    <form method="POST">
      <input type="hidden" name="csrf_token" value="<?= htmlspecialchars($csrfToken, ENT_QUOTES, 'UTF-8') ?>">
      <input type="hidden" name="action" value="login">
      <div class="form-group">
        <label>Yönetici Kullanıcı Adı</label>
        <input type="text" name="username" class="form-control" placeholder="admin" required autofocus>
      </div>
      <div class="form-group">
        <label>Şifre</label>
        <input type="password" name="password" class="form-control" placeholder="admin123" required>
      </div>
      <button type="submit" class="btn" style="width: 100%;">Giriş Yap</button>
    </form>
  </div>
<?php else: ?>
  <div class="container">
    <div class="header">
      <div class="logo">101 Okey Pro <span class="badge">PHP 8.4 Yönetim Paneli</span></div>
      <div>
        <span style="font-size: 13px; color: var(--text-muted); margin-right: 15px;">Yönetici: <strong><?= htmlspecialchars($_SESSION['admin_user']) ?></strong></span>
        <a href="?logout=1" class="btn btn-danger btn-sm">Çıkış Yap</a>
      </div>
    </div>

    <?php if ($message): ?><div class="alert alert-success"><?= htmlspecialchars($message) ?></div><?php endif; ?>

    <!-- İstatistik Kartları -->
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-title">Toplam Kayıtlı Oyuncu</div>
        <div class="stat-val"><?= number_format((float)$stats['total_users']) ?></div>
      </div>
      <div class="stat-card">
        <div class="stat-title">Toplam Sistem Çipi</div>
        <div class="stat-val"><?= number_format((float)$stats['total_chips']) ?></div>
      </div>
      <div class="stat-card">
        <div class="stat-title">Toplam Sistem Elması</div>
        <div class="stat-val"><?= number_format((float)$stats['total_diamonds']) ?></div>
      </div>
    </div>

    <!-- Sistem Ayarları Kartı -->
    <div class="card">
      <div class="card-title">Genel Oyun & Bakiye Ayarları</div>
      <form method="POST">
        <input type="hidden" name="csrf_token" value="<?= htmlspecialchars($csrfToken, ENT_QUOTES, 'UTF-8') ?>">
        <input type="hidden" name="admin_action" value="save_settings">
        <div class="row">
          <div class="col form-group">
            <label>Yeni Kayıt Başlangıç Çipi</label>
            <input type="number" name="starting_chips" class="form-control" value="<?= htmlspecialchars($settings['starting_chips'] ?? '100000') ?>">
          </div>
          <div class="col form-group">
            <label>Yeni Kayıt Başlangıç Elması</label>
            <input type="number" name="starting_diamonds" class="form-control" value="<?= htmlspecialchars($settings['starting_diamonds'] ?? '500') ?>">
          </div>
          <div class="col form-group">
            <label>Günlük Hediye Çip</label>
            <input type="number" name="daily_bonus_chips" class="form-control" value="<?= htmlspecialchars($settings['daily_bonus_chips'] ?? '50000') ?>">
          </div>
          <div class="col form-group">
            <label>Günlük Hediye Elmas</label>
            <input type="number" name="daily_bonus_diamonds" class="form-control" value="<?= htmlspecialchars($settings['daily_bonus_diamonds'] ?? '50') ?>">
          </div>
        </div>
        <button type="submit" class="btn">Ayarları Güncelle</button>
      </form>
    </div>

    <!-- Kullanıcılar Tablosu -->
    <div class="card">
      <div class="card-title">Kayıtlı Oyuncular (Son 50 Kullanıcı)</div>
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>Kullanıcı Adı</th>
            <th>Çip Bakiyesi</th>
            <th>Elmas</th>
            <th>Seviye</th>
            <th>Yetki</th>
            <th>Durum</th>
            <th>Kayıt Tarihi</th>
            <th>İşlem</th>
          </tr>
        </thead>
        <tbody>
          <?php foreach ($users as $u): ?>
          <tr>
            <form method="POST">
              <input type="hidden" name="csrf_token" value="<?= htmlspecialchars($csrfToken, ENT_QUOTES, 'UTF-8') ?>">
              <input type="hidden" name="admin_action" value="update_user">
              <input type="hidden" name="user_id" value="<?= $u['id'] ?>">
              <td>#<?= $u['id'] ?></td>
              <td><strong><?= htmlspecialchars($u['username']) ?></strong></td>
              <td><input type="number" name="chips" class="form-control" style="width: 120px;" value="<?= $u['chips'] ?>"></td>
              <td><input type="number" name="diamonds" class="form-control" style="width: 80px;" value="<?= $u['diamonds'] ?>"></td>
              <td><input type="number" name="level" class="form-control" style="width: 60px;" value="<?= $u['level'] ?>"></td>
              <td>
                <select name="role" class="form-control" style="width: 90px;">
                  <option value="user" <?= $u['role'] === 'user' ? 'selected' : '' ?>>Oyuncu</option>
                  <option value="vip" <?= $u['role'] === 'vip' ? 'selected' : '' ?>>VIP</option>
                  <option value="admin" <?= $u['role'] === 'admin' ? 'selected' : '' ?>>Admin</option>
                </select>
              </td>
              <td>
                <label style="font-size: 12px; cursor: pointer;">
                  <input type="checkbox" name="is_banned" value="1" <?= $u['is_banned'] ? 'checked' : '' ?>> Banlı
                </label>
              </td>
              <td><small><?= htmlspecialchars($u['created_at']) ?></small></td>
              <td><button type="submit" class="btn btn-sm">Kaydet</button></td>
            </form>
          </tr>
          <?php endforeach; ?>
        </tbody>
      </table>
    </div>
  </div>
<?php endif; ?>

</body>
</html>
