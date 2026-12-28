<?php
/**
 * HancıOkey — PHP 8.4 Public REST API Mirror
 * Yalnızca genel (gizli olmayan) verileri döner; gizli anahtarlar asla sızdırılmaz.
 */

declare(strict_types=1);
require_once __DIR__ . '/config.php';

$db = getDb();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = $_GET['action'] ?? '';

if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// Yalnızca kamuya açık olmasında sakınca olmayan beyaz liste ayarları
$PUBLIC_SETTINGS_ALLOWLIST = [
    'site_name',
    'site_logo',
    'maintenance_mode',
    'lobby_chat_enabled',
    'theme_default_mode',
    'seasonal_theme'
];

switch ($action) {
    case 'health':
        jsonResponse([
            'status' => 'online',
            'engine' => 'HancıOkey PHP API',
            'timestamp' => date('c')
        ]);
        break;

    case 'rooms':
        $stmt = $db->query('SELECT id, name, stake, is_private, created_at FROM rooms WHERE is_private = 0 ORDER BY created_at DESC LIMIT 20');
        $rooms = $stmt->fetchAll();
        jsonResponse(['success' => true, 'rooms' => $rooms]);
        break;

    case 'settings':
        $placeholders = implode(',', array_fill(0, count($PUBLIC_SETTINGS_ALLOWLIST), '?'));
        $stmt = $db->prepare("SELECT key, value FROM system_settings WHERE key IN ({$placeholders})");
        $stmt->execute($PUBLIC_SETTINGS_ALLOWLIST);
        $settings = [];
        while ($row = $stmt->fetch()) {
            $settings[$row['key']] = $row['value'];
        }
        jsonResponse(['success' => true, 'settings' => $settings]);
        break;

    default:
        jsonResponse(['error' => 'Geçersiz API eylemi.'], 404);
}
