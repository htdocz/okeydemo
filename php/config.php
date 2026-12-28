<?php
/**
 * HancıOkey — PHP 8.4 Database & Security Config
 * SQLite PDO bağlantısı, güvenli PHP-korumalı config okuyucu ve HTTP güvenlik başlıkları.
 */

declare(strict_types=1);

error_reporting(E_ALL);
ini_set('display_errors', '0'); // Güvenlik: Canlıda hata mesajları gizlenir

define('DB_FILE', dirname(__DIR__) . DIRECTORY_SEPARATOR . 'database.sqlite');

function readHanciSecureConfig(): array {
    $root = dirname(__DIR__);
    $phpCfg = $root . DIRECTORY_SEPARATOR . 'config.php';
    if (file_exists($phpCfg)) {
        $content = (string)file_get_contents($phpCfg);
        $sMarker = '/* HANCI_CONFIG_START';
        $eMarker = 'HANCI_CONFIG_END */';
        $sPos = strpos($content, $sMarker);
        $ePos = strpos($content, $eMarker);
        if ($sPos !== false && $ePos !== false && $ePos > $sPos) {
            $raw = trim(substr($content, $sPos + strlen($sMarker), $ePos - ($sPos + strlen($sMarker))));
            $raw = str_replace('*\/', '*/', $raw);
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) return $decoded;
        }
    }
    return [];
}

function getDb(): PDO {
    static $pdo = null;
    if ($pdo === null) {
        $dsn = 'sqlite:' . DB_FILE;
        $pdo = new PDO($dsn, null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false, // %100 Gerçek Prepared Statements
        ]);
        $pdo->exec('PRAGMA foreign_keys = ON;');
        $pdo->exec('PRAGMA journal_mode = WAL;');
    }
    return $pdo;
}

function jsonResponse(array $data, int $statusCode = 200): void {
    http_response_code($statusCode);
    header('Content-Type: application/json; charset=UTF-8');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: SAMEORIGIN');
    header('Referrer-Policy: strict-origin-when-cross-origin');
    header('Cache-Control: no-store, no-cache, must-revalidate');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function sanitize(string $input): string {
    return htmlspecialchars(trim($input), ENT_QUOTES | ENT_HTML5, 'UTF-8');
}
