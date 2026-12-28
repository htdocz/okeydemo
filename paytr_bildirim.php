<?php
/**
 * HancıOkey — PayTR 2. ADIM Bildirim URL (PHP Hosting Köprüsü)
 * PayTR sunucusundan gelen POST bildirimini doğrudan yerel Node.js backend'e
 * (/api/paytr/callback) güvenli şekilde iletir ve PayTR'nin beklediği "OK" yanıtını döner.
 */
declare(strict_types=1);

require_once __DIR__ . '/php/config.php';
$cfg = readHanciSecureConfig();
$nodePort = 3000;
if (!empty($cfg['port'])) {
    $nodePort = (int)$cfg['port'];
}

$rawPost = file_get_contents('php://input');
if ($rawPost === '' && !empty($_POST)) {
    $rawPost = http_build_query($_POST);
}

$ch = curl_init("http://127.0.0.1:{$nodePort}/api/paytr/callback");
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_POST, true);
curl_setopt($ch, CURLOPT_POSTFIELDS, $rawPost);
curl_setopt($ch, CURLOPT_HTTPHEADER, ['Content-Type: application/x-www-form-urlencoded']);
curl_setopt($ch, CURLOPT_TIMEOUT, 15);

$response = curl_exec($ch);
$httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

http_response_code($httpCode > 0 ? $httpCode : 500);
header('Content-Type: text/plain; charset=UTF-8');
echo ($response !== false ? $response : 'PAYTR callback bridge error');
exit;
