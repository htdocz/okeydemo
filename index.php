<?php
/**
 * HancıOkey - PHP Ana Giriş Dosyası (index.php)
 * Standart PHP hostinglerde (Apache/Nginx/cPanel/Plesk) doğrudan çalışır,
 * kurulum yapılmadıysa install.php sihirbazına yönlendirir,
 * kuruluysa Node.js backend ile senkronize şekilde oyun arayüzünü sunar.
 */
declare(strict_types=1);

$rootDir = __DIR__;
$lockFile = $rootDir . DIRECTORY_SEPARATOR . 'install.lock';
$configPhp = $rootDir . DIRECTORY_SEPARATOR . 'config.php';
$configJson = $rootDir . DIRECTORY_SEPARATOR . 'config.json';

// İlk kurulum yapılmamışsa ve ?skip_install=1 yoksa kurulum sihirbazına yönlendir
if (!file_exists($lockFile) && !file_exists($configPhp) && !file_exists($configJson) && empty($_GET['skip_install'])) {
    header('Location: install.php');
    exit;
}

// Statik oyun arayüzünü (index.html) PHP üzerinden güvenli başlıklarla sun
$htmlPath = $rootDir . DIRECTORY_SEPARATOR . 'index.html';
if (!file_exists($htmlPath)) {
    http_response_code(500);
    echo 'Oyun arayüz dosyası (index.html) bulunamadı.';
    exit;
}

header('Content-Type: text/html; charset=UTF-8');
header('X-Frame-Options: SAMEORIGIN');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-cache, no-store, must-revalidate');

readfile($htmlPath);
