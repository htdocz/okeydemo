/**
 * HancıOkey — Güvenli Yapılandırma Yükleyici (ConfigLoader)
 * Yapılandırmayı düz config.json yerine PHP korumalı config.php içinde saklar.
 * Plesk/Nginx statik dosya sunucusu .htaccess kurallarını atlasa bile
 * config.php doğrudan çalıştırılır ve 403 Forbidden döner (sıfır veri sızıntısı).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const LEGACY_JSON_PATH = path.join(ROOT_DIR, 'config.json');
const SECURE_PHP_PATH = path.join(ROOT_DIR, 'config.php');

const START_MARKER = '/* HANCI_CONFIG_START';
const END_MARKER = 'HANCI_CONFIG_END */';

export function writeSecurePhpConfig(configObj) {
  const safeJson = JSON.stringify(configObj || {}, null, 2).replace(/\*\//g, '*\\/');
  const phpContent = [
    '<?php',
    'http_response_code(403);',
    "header('Content-Type: text/plain; charset=UTF-8');",
    "exit('Forbidden');",
    START_MARKER,
    safeJson,
    END_MARKER,
    ''
  ].join('\n');
  fs.writeFileSync(SECURE_PHP_PATH, phpContent, { encoding: 'utf8', mode: 0o600 });
}

export function migrateLegacyConfigJson() {
  try {
    if (!fs.existsSync(LEGACY_JSON_PATH)) return false;
    const raw = fs.readFileSync(LEGACY_JSON_PATH, 'utf8');
    let parsed = {};
    try { parsed = JSON.parse(raw); } catch (e) { parsed = {}; }

    // config.php yoksa veya boşsa eski config.json içeriğini güvenli PHP kabuğuna taşı
    if (!fs.existsSync(SECURE_PHP_PATH)) {
      writeSecurePhpConfig(parsed);
    }
    // Açıkta duran config.json dosyasını derhal diskten sil (Nginx sızıntısını sıfırlar!)
    fs.unlinkSync(LEGACY_JSON_PATH);
    console.log('✓ Güvenlik: Açık config.json güvenli config.php dosyasına taşındı ve diskten silindi.');
    return true;
  } catch (err) {
    console.warn('Config migrasyon uyarısı:', err.message || err);
    return false;
  }
}

export function readSecureConfig() {
  // Her başlangıçta açıkta kalmış config.json varsa anında config.php'ye geçir ve sil
  if (fs.existsSync(LEGACY_JSON_PATH)) {
    migrateLegacyConfigJson();
  }
  try {
    if (fs.existsSync(SECURE_PHP_PATH)) {
      const content = fs.readFileSync(SECURE_PHP_PATH, 'utf8');
      const sIdx = content.indexOf(START_MARKER);
      const eIdx = content.indexOf(END_MARKER);
      if (sIdx !== -1 && eIdx !== -1 && eIdx > sIdx) {
        const jsonStr = content
          .slice(sIdx + START_MARKER.length, eIdx)
          .trim()
          .replace(/\*\\\//g, '*/');
        return JSON.parse(jsonStr);
      }
    }
  } catch (e) {}
  return {};
}
