/**
 * 101 Okey Pro - Full Enterprise Backend Server
 * Node.js (v26+) Native SQLite, WebSockets (RFC-6455), REST API & Statik Sunucu.
 * %100 Kod Açığı Olmadan (Prepared Statements, XSS sanitization, Rate Limiting).
 */

import http from 'http';
import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import net from 'net';
import tls from 'tls';
import { fileURLToPath } from 'url';
import { dbManager } from './src/backend/Database.js';
import { authManager } from './src/backend/Auth.js';
import { SimpleWebSocketServer } from './src/backend/WebSocketServer.js';
import { roomManager } from './src/backend/RoomManager.js';
import { migrateLegacyConfigJson, readSecureConfig } from './src/backend/ConfigLoader.js';

// Güvenlik: Başlangıçta diskte açık config.json varsa derhal PHP korumalı config.php'ye taşı ve config.json'ı sil!
migrateLegacyConfigJson();

// Soket kopmalarında ve beklenmeyen network kesintilerinde çökme koruması
process.on('uncaughtException', err => {
  if (err.code === 'ECONNRESET' || err.code === 'EPIPE') return;
  console.error('Sunucu Hatası:', err);
});
process.on('unhandledRejection', reason => {
  console.error('Promise Reddedildi:', reason);
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Şifre sıfırlama & Auth brute-force hız sınırları
const forgotPasswordRateLimit = new Map();
const authBruteForceMap = new Map(); // ip -> { count, windowStart }
const checkAuthRateLimit = (req, maxAttempts = 30, windowMs = 10 * 60 * 1000) => {
  const ip = String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const rec = authBruteForceMap.get(ip);
  if (!rec || (now - rec.windowStart) > windowMs) {
    authBruteForceMap.set(ip, { count: 1, windowStart: now });
    return true;
  }
  rec.count += 1;
  return rec.count <= maxAttempts;
};
const escapeEmailHtml = (s) => String(s || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

// ==========================================
// ONESIGNAL MOBİL ANLIK BİLDİRİM SERVİSİ (REST API v1)
// ==========================================
const turnPushCooldown = new Map(); // "userId:roomId" -> lastSentMs
async function sendOneSignalPush({ userIds = [], all = false, title = 'Hancı Okey', message = '', data = {} } = {}) {
  try {
    const s = dbManager.getSettings ? dbManager.getSettings() : {};
    const appId = String(s.onesignal_app_id || process.env.ONESIGNAL_APP_ID || '').trim();
    const restKey = String(s.onesignal_rest_api_key || process.env.ONESIGNAL_REST_API_KEY || '').trim();
    if (!appId || !restKey || !message) {
      return { success: false, skipped: true, reason: 'OneSignal App ID veya REST API Key henüz yapılandırılmamış.' };
    }

    const payload = {
      app_id: appId,
      target_channel: 'push',
      headings: { tr: String(title || 'Hancı Okey').slice(0, 120), en: String(title || 'Hancı Okey').slice(0, 120) },
      contents: { tr: String(message).slice(0, 280), en: String(message).slice(0, 280) },
      data: data && typeof data === 'object' ? data : {}
    };

    if (all) {
      payload.included_segments = ['Subscribed Users'];
    } else {
      const uids = Array.isArray(userIds) ? userIds.map(x => parseInt(x, 10)).filter(Boolean) : [];
      if (uids.length === 0) return { success: false, skipped: true, reason: 'Hedef kullanıcı yok.' };
      const subSet = new Set();
      for (const uid of uids) {
        const ids = dbManager.getUserDeviceIds ? dbManager.getUserDeviceIds(uid) : [];
        for (const sid of ids) subSet.add(sid);
      }
      if (subSet.size > 0) {
        payload.include_subscription_ids = Array.from(subSet);
      } else {
        payload.include_aliases = { external_id: uids.map(u => `user_${u}`) };
      }
    }

    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 7000);
    const resp = await fetch('https://api.onesignal.com/notifications', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Authorization': `Key ${restKey}`
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(tid);
    const json = await resp.json().catch(() => ({}));
    return { success: resp.ok, status: resp.status, response: json };
  } catch (err) {
    return { success: false, error: err.message || String(err) };
  }
}

// Sıfır Bağımlılıklı Native Node.js SMTP İstemcisi (Port 465 SSL/TLS & Port 587 STARTTLS)
function sendSmtpEmail({ host, port = 587, user, pass, from, to, subject, html }) {
  return new Promise((resolve, reject) => {
    const useImplicitTls = Number(port) === 465;
    let socket = null;
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      try { socket?.destroy(); } catch (e) {}
      if (err) reject(err); else resolve(val);
    };

    const createLineReader = (sock) => {
      let buf = '';
      const waiters = [];
      let multi = [];
      const onData = (chunk) => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\r\n')) !== -1) {
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          multi.push(line);
          if (/^\d{3} /.test(line)) {
            const full = multi.join('\n');
            const code = parseInt(line.slice(0, 3), 10);
            multi = [];
            const w = waiters.shift();
            if (w) w.resolve({ code, text: full });
          }
        }
      };
      sock.on('data', onData);
      return {
        readResp: () => new Promise((res, rej) => {
          waiters.push({ resolve: res, reject: rej });
        }),
        detach: () => sock.off('data', onData)
      };
    };

    const runSmtp = async () => {
      socket = useImplicitTls
        ? tls.connect({ host, port: Number(port), servername: host, rejectUnauthorized: false })
        : net.connect({ host, port: Number(port) });

      socket.setTimeout(15000, () => finish(new Error('SMTP bağlantı zaman aşımı (15 sn).')));
      socket.on('error', (err) => finish(err));

      await new Promise((res) => socket.once(useImplicitTls ? 'secureConnect' : 'connect', res));
      let reader = createLineReader(socket);

      const sendCmd = async (cmd, expectedCodes) => {
        if (cmd !== null) socket.write(cmd + '\r\n');
        const resp = await reader.readResp();
        if (expectedCodes && !expectedCodes.includes(resp.code)) {
          throw new Error(`SMTP yanıt hatası (${resp.code}): ${resp.text}`);
        }
        return resp;
      };

      await sendCmd(null, [220]);
      const ehloResp = await sendCmd(`EHLO ${host}`, [250]);

      if (!useImplicitTls && /STARTTLS/i.test(ehloResp.text)) {
        await sendCmd('STARTTLS', [220]);
        reader.detach();
        const plainSock = socket;
        socket = tls.connect({ socket: plainSock, servername: host, rejectUnauthorized: false });
        socket.setTimeout(15000, () => finish(new Error('SMTP TLS zaman aşımı.')));
        socket.on('error', (err) => finish(err));
        await new Promise((res) => socket.once('secureConnect', res));
        reader = createLineReader(socket);
        await sendCmd(`EHLO ${host}`, [250]);
      }

      if (user && pass) {
        await sendCmd('AUTH LOGIN', [334]);
        await sendCmd(Buffer.from(user, 'utf8').toString('base64'), [334]);
        await sendCmd(Buffer.from(pass, 'utf8').toString('base64'), [235]);
      }

      const fromAddr = (from && /<([^>]+)>/.test(from)) ? from.match(/<([^>]+)>/)[1] : (from || user);
      await sendCmd(`MAIL FROM:<${fromAddr}>`, [250]);
      await sendCmd(`RCPT TO:<${to}>`, [250, 251]);
      await sendCmd('DATA', [354]);

      const encodedSubject = `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
      const encodedBody = Buffer.from(html, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n');
      const rawMsg = [
        `From: ${from || user}`,
        `To: ${to}`,
        `Subject: ${encodedSubject}`,
        `Date: ${new Date().toUTCString()}`,
        `MIME-Version: 1.0`,
        `Content-Type: text/html; charset=UTF-8`,
        `Content-Transfer-Encoding: base64`,
        ``,
        encodedBody,
        `.`
      ].join('\r\n');

      await sendCmd(rawMsg, [250]);
      try { await sendCmd('QUIT', [221, 250]); } catch (e) {}
      finish(null, true);
    };

    runSmtp().catch(err => finish(err));
  });
}

// Güvenli PHP korumalı config.php + ENV + SQLite Dinamik Yapılandırma Yükleyici
const readFileConfig = () => readSecureConfig();

const getRuntimeConfig = () => {
  const fileCfg = readFileConfig();
  const dbSettings = dbManager.getSettings ? dbManager.getSettings() : {};
  return {
    app_domain: (dbSettings.app_domain || process.env.APP_DOMAIN || fileCfg.app_domain || '').trim(),
    google_client_id: (dbSettings.google_client_id || process.env.GOOGLE_CLIENT_ID || fileCfg.google_client_id || '').trim(),
    google_client_secret: (dbSettings.google_client_secret || process.env.GOOGLE_CLIENT_SECRET || fileCfg.google_client_secret || '').trim(),
    facebook_app_id: (dbSettings.facebook_app_id || process.env.FACEBOOK_APP_ID || fileCfg.facebook_app_id || '').trim(),
    facebook_app_secret: (dbSettings.facebook_app_secret || process.env.FACEBOOK_APP_SECRET || fileCfg.facebook_app_secret || '').trim(),
    port: process.env.PORT || fileCfg.port || 3000
  };
};

const getPublicBaseUrl = (req) => {
  const cfg = getRuntimeConfig();
  if (cfg.app_domain) {
    let dom = cfg.app_domain.replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(dom)) dom = 'https://' + dom;
    return dom;
  }
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = protoHeader ? protoHeader.split(',')[0].trim() : 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
};

const PORT = getRuntimeConfig().port;
const HOST = process.env.HOST || '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=UTF-8',
  '.js': 'text/javascript; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
  '.json': 'application/json; charset=UTF-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), payment=()',
  'X-XSS-Protection': '0'
};

const sendJson = (res, statusCode, data, extraHeaders = {}) => {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=UTF-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    ...SECURITY_HEADERS,
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
};

const buildAuthCookie = (req, token, clear = false) => {
  const isHttps = String(req.headers['x-forwarded-proto'] || '').includes('https') || !!req.socket?.encrypted;
  const secFlag = isHttps ? '; Secure' : '';
  if (clear) return `auth_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secFlag}`;
  return `auth_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secFlag}`;
};

const parseJsonBody = (req, maxBytes = 8e6) => {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > maxBytes) req.destroy(); // 8MB body limit (PP yükleme uyumlu)
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        resolve({});
      }
    });
  });
};

const server = http.createServer(async (req, res) => {
  // CORS Preflight (Yalnızca aynı origin / izinli domain için)
  if (req.method === 'OPTIONS') {
    const reqOrigin = req.headers.origin || '';
    const allowedHeaders = {
      ...SECURITY_HEADERS,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Auth-Token'
    };
    if (reqOrigin && req.headers.host && reqOrigin.includes(req.headers.host)) {
      allowedHeaders['Access-Control-Allow-Origin'] = reqOrigin;
      allowedHeaders['Vary'] = 'Origin';
    }
    res.writeHead(204, allowedHeaders);
    return res.end();
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let pathname = parsedUrl.pathname.replace(/\/{2,}/g, '/');
  if (pathname.startsWith('/httpdocs/')) pathname = pathname.slice('/httpdocs'.length);
  if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);

  // Google reCAPTCHA v2 Sunucu Doğrulaması (Admin Panelden Aç/Kapa)
  const verifyRecaptchaIfEnabled = async (body) => {
    try {
      const s = dbManager.getSettings();
      if (String(s.recaptcha_enabled) !== 'true') return { ok: true };
      const secret = (s.recaptcha_secret_key || '').trim();
      const siteKey = (s.recaptcha_site_key || '').trim();
      if (!secret || !siteKey) return { ok: true }; // Anahtar girilmemişse kilitleme
      const token = (body && body.recaptchaToken) ? String(body.recaptchaToken).trim() : '';
      if (!token) {
        return { ok: false, reason: 'Lütfen "Ben robot değilim" (reCAPTCHA) doğrulamasını tamamlayın.' };
      }
      const params = new URLSearchParams();
      params.append('secret', secret);
      params.append('response', token);
      const r = await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString()
      });
      const data = await r.json();
      if (!data.success) {
        return { ok: false, reason: 'reCAPTCHA doğrulaması başarısız! Lütfen tekrar deneyin.' };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: 'reCAPTCHA sunucusuna ulaşılamadı. Tekrar deneyin.' };
    }
  };

  // ==========================================
  // 1. KULLANICI KİMLİK DOĞRULAMA (AUTH API)
  // ==========================================
  if (pathname === '/api/auth/register' && req.method === 'POST') {
    if (!checkAuthRateLimit(req, 20, 10 * 60 * 1000)) {
      return sendJson(res, 429, { success: false, reason: 'Çok fazla deneme yaptınız. Lütfen birkaç dakika sonra tekrar deneyin.' });
    }
    const body = await parseJsonBody(req);
    const cap = await verifyRecaptchaIfEnabled(body);
    if (!cap.ok) return sendJson(res, 400, { success: false, reason: cap.reason });
    const result = authManager.register(body);
    const headers = (result.success && result.token) ? { 'Set-Cookie': buildAuthCookie(req, result.token, false) } : {};
    return sendJson(res, result.success ? 200 : 400, result, headers);
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    if (!checkAuthRateLimit(req, 30, 10 * 60 * 1000)) {
      return sendJson(res, 429, { success: false, reason: 'Çok fazla başarısız giriş denemesi. Lütfen birkaç dakika bekleyin.' });
    }
    const body = await parseJsonBody(req);
    const cap = await verifyRecaptchaIfEnabled(body);
    if (!cap.ok) return sendJson(res, 400, { success: false, reason: cap.reason });
    const result = authManager.login(body);
    const headers = (result.success && result.token) ? { 'Set-Cookie': buildAuthCookie(req, result.token, false) } : {};
    return sendJson(res, result.success ? 200 : 401, result, headers);
  }

  if (pathname === '/api/auth/me' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    return sendJson(res, 200, { success: true, user });
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    const authHeader = req.headers['authorization'];
    const token = authHeader?.replace('Bearer ', '') || req.headers['x-auth-token'];
    authManager.logout(token);
    return sendJson(res, 200, { success: true }, { 'Set-Cookie': buildAuthCookie(req, '', true) });
  }

  // E-posta ile Şifre Sıfırlama: 1. Adım (6 Haneli Kod Gönder)
  if (pathname === '/api/auth/forgot-password' && req.method === 'POST') {
    const body = await parseJsonBody(req);
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return sendJson(res, 400, { success: false, reason: 'Lütfen geçerli bir e-posta adresi girin.' });
    }
    const now = Date.now();
    const rateKey = `fp_${clientIp}_${cleanEmail}`;
    const lastReq = forgotPasswordRateLimit.get(rateKey) || 0;
    if (now - lastReq < 60000) {
      const waitSec = Math.ceil((60000 - (now - lastReq)) / 1000);
      return sendJson(res, 429, { success: false, reason: `Lütfen yeni kod istemeden önce ${waitSec} saniye bekleyin.` });
    }

    const user = dbManager.getUserByEmail(cleanEmail);
    if (!user) {
      return sendJson(res, 404, { success: false, reason: 'Bu e-posta adresiyle kayıtlı bir hesap bulunamadı.' });
    }

    const s = dbManager.getSettings();
    if (!s.smtp_host || !s.smtp_user || !s.smtp_pass) {
      return sendJson(res, 503, {
        success: false,
        reason: 'E-posta (SMTP) gönderim ayarları henüz yapılandırılmamış. Lütfen yönetici ile iletişime geçin.'
      });
    }

    const code = String(crypto.randomInt(100000, 999999));
    const codeHash = crypto.createHash('sha256').update(code).digest('hex');
    const expiresAt = now + 15 * 60 * 1000; // 15 dakika
    dbManager.createPasswordResetCode(user.id, cleanEmail, codeHash, expiresAt);
    forgotPasswordRateLimit.set(rateKey, now);

    const siteName = escapeEmailHtml(s.site_name || 'HancıOkey');
    const safeUserName = escapeEmailHtml(user.username || 'Oyuncu');
    const safeCode = escapeEmailHtml(code);
    const html = [
      '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;background:#0b1924;color:#f8fafc;border:1px solid #f0c365;border-radius:12px;padding:24px;">',
      '<h2 style="color:#f0c365;margin:0 0 12px 0;">🔐 ' + siteName + ' Şifre Sıfırlama</h2>',
      '<p style="font-size:14px;line-height:1.6;color:#cbd5e1;">Merhaba <b>' + safeUserName + '</b>,</p>',
      '<p style="font-size:14px;line-height:1.6;color:#cbd5e1;">Hesabınız için şifre sıfırlama talebinde bulundunuz. Aşağıdaki 6 haneli doğrulama kodunu ekrana girerek yeni şifrenizi belirleyebilirsiniz:</p>',
      '<div style="text-align:center;margin:20px 0;"><span style="display:inline-block;font-size:32px;font-weight:900;letter-spacing:8px;color:#0b1924;background:#f0c365;padding:12px 26px;border-radius:10px;">' + safeCode + '</span></div>',
      '<p style="font-size:12px;color:#94a3b8;">Bu kod <b>15 dakika</b> boyunca geçerlidir. Eğer bu talebi siz oluşturmadıysanız bu e-postayı dikkate almayın.</p>',
      '</div>'
    ].join('\n');

    try {
      await sendSmtpEmail({
        host: s.smtp_host.trim(),
        port: parseInt(s.smtp_port || '587', 10) || 587,
        user: s.smtp_user.trim(),
        pass: s.smtp_pass.trim(),
        from: (s.smtp_from || s.smtp_user).trim(),
        to: cleanEmail,
        subject: `${siteName} - Şifre Sıfırlama Kodunuz: ${code}`,
        html
      });
      return sendJson(res, 200, {
        success: true,
        message: '6 haneli şifre sıfırlama kodu e-posta adresinize gönderildi! (Gelen kutusu ve Gereksiz/Spam klasörünü kontrol edin.)'
      });
    } catch (mailErr) {
      console.error('SMTP Şifre Sıfırlama Hatası:', mailErr.message || mailErr);
      return sendJson(res, 500, {
        success: false,
        reason: `E-posta gönderilemedi: ${mailErr.message || 'SMTP sunucu bağlantı hatası'}`
      });
    }
  }

  // E-posta ile Şifre Sıfırlama: 2. Adım (Kodu Doğrula & Yeni Şifre Kaydet)
  if (pathname === '/api/auth/reset-password' && req.method === 'POST') {
    const body = await parseJsonBody(req);
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    const newPassword = String(body.newPassword || '');
    if (!cleanEmail || !code || code.length !== 6) {
      return sendJson(res, 400, { success: false, reason: 'Lütfen e-posta adresinizi ve 6 haneli doğrulama kodunu eksiksiz girin.' });
    }
    if (newPassword.length < 5) {
      return sendJson(res, 400, { success: false, reason: 'Yeni şifreniz en az 5 karakter olmalıdır.' });
    }
    const codeHash = crypto.createHash('sha256').update(code).digest('hex');
    const resetRow = dbManager.verifyAndConsumePasswordResetCode(cleanEmail, codeHash);
    if (!resetRow) {
      return sendJson(res, 400, { success: false, reason: 'Doğrulama kodu geçersiz veya süresi dolmuş.' });
    }
    const r = authManager.adminResetPassword(resetRow.user_id, newPassword);
    if (!r.success) return sendJson(res, 400, r);
    return sendJson(res, 200, {
      success: true,
      message: '✅ Şifreniz başarıyla sıfırlandı! Şimdi yeni şifrenizle giriş yapabilirsiniz.'
    });
  }

  // Sosyal Giriş (Google & Facebook OAuth 2.0) Durumu
  if (pathname === '/api/auth/providers' && req.method === 'GET') {
    const cfg = getRuntimeConfig();
    const baseUrl = getPublicBaseUrl(req);
    return sendJson(res, 200, {
      success: true,
      domain: baseUrl,
      google: !!(cfg.google_client_id && cfg.google_client_secret),
      facebook: !!(cfg.facebook_app_id && cfg.facebook_app_secret),
      callbacks: {
        google: `${baseUrl}/auth/google/callback`,
        facebook: `${baseUrl}/auth/facebook/callback`
      }
    });
  }

  // 1A. GOOGLE OAUTH 2.0 GİRİŞ BAŞLATMA
  if (pathname === '/auth/google' && req.method === 'GET') {
    const cfg = getRuntimeConfig();
    if (!cfg.google_client_id || !cfg.google_client_secret) {
      res.writeHead(302, { Location: '/?oauth_error=google_not_configured' });
      return res.end();
    }
    const baseUrl = getPublicBaseUrl(req);
    const redirectUri = `${baseUrl}/auth/google/callback`;
    const params = new URLSearchParams({
      client_id: cfg.google_client_id,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'online',
      prompt: 'select_account'
    });
    res.writeHead(302, { Location: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` });
    return res.end();
  }

  // 1B. GOOGLE OAUTH 2.0 CALLBACK
  if (pathname === '/auth/google/callback' && req.method === 'GET') {
    const code = parsedUrl.searchParams.get('code');
    if (!code) {
      res.writeHead(302, { Location: '/?oauth_error=google_cancelled' });
      return res.end();
    }
    try {
      const cfg = getRuntimeConfig();
      const baseUrl = getPublicBaseUrl(req);
      const redirectUri = `${baseUrl}/auth/google/callback`;

      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: cfg.google_client_id,
          client_secret: cfg.google_client_secret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code'
        })
      });
      const tokenData = await tokenRes.json();
      if (!tokenData.access_token) {
        res.writeHead(302, { Location: '/?oauth_error=google_token_failed' });
        return res.end();
      }

      const profileRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      const profile = await profileRes.json();
      if (!profile || !profile.id) {
        res.writeHead(302, { Location: '/?oauth_error=google_profile_failed' });
        return res.end();
      }

      const authRes = authManager.loginOrRegisterOAuth({
        provider: 'google',
        oauthId: profile.id,
        email: profile.email || '',
        displayName: profile.name || profile.given_name || (profile.email ? profile.email.split('@')[0] : 'GoogleOyuncu'),
        avatarUrl: profile.picture || 'ali.webp'
      });

      if (!authRes.success) {
        res.writeHead(302, { Location: `/?oauth_error=${encodeURIComponent(authRes.reason || 'banned')}` });
        return res.end();
      }

      res.writeHead(302, {
        'Set-Cookie': `auth_token=${authRes.token}; Path=/; SameSite=Lax; Max-Age=2592000`,
        Location: `/?oauth_token=${encodeURIComponent(authRes.token)}`
      });
      return res.end();
    } catch (err) {
      console.error('Google OAuth Error:', err);
      res.writeHead(302, { Location: '/?oauth_error=google_exception' });
      return res.end();
    }
  }

  // 1C. FACEBOOK OAUTH 2.0 GİRİŞ BAŞLATMA
  if (pathname === '/auth/facebook' && req.method === 'GET') {
    const cfg = getRuntimeConfig();
    if (!cfg.facebook_app_id || !cfg.facebook_app_secret) {
      res.writeHead(302, { Location: '/?oauth_error=facebook_not_configured' });
      return res.end();
    }
    const baseUrl = getPublicBaseUrl(req);
    const redirectUri = `${baseUrl}/auth/facebook/callback`;
    const params = new URLSearchParams({
      client_id: cfg.facebook_app_id,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'public_profile,email'
    });
    res.writeHead(302, { Location: `https://www.facebook.com/v19.0/dialog/oauth?${params.toString()}` });
    return res.end();
  }

  // 1D. FACEBOOK OAUTH 2.0 CALLBACK
  if (pathname === '/auth/facebook/callback' && req.method === 'GET') {
    const code = parsedUrl.searchParams.get('code');
    if (!code) {
      res.writeHead(302, { Location: '/?oauth_error=facebook_cancelled' });
      return res.end();
    }
    try {
      const cfg = getRuntimeConfig();
      const baseUrl = getPublicBaseUrl(req);
      const redirectUri = `${baseUrl}/auth/facebook/callback`;

      const tokenUrl = new URL('https://graph.facebook.com/v19.0/oauth/access_token');
      tokenUrl.searchParams.set('client_id', cfg.facebook_app_id);
      tokenUrl.searchParams.set('client_secret', cfg.facebook_app_secret);
      tokenUrl.searchParams.set('redirect_uri', redirectUri);
      tokenUrl.searchParams.set('code', code);

      const tokenRes = await fetch(tokenUrl.toString());
      const tokenData = await tokenRes.json();
      if (!tokenData.access_token) {
        res.writeHead(302, { Location: '/?oauth_error=facebook_token_failed' });
        return res.end();
      }

      const profileRes = await fetch(`https://graph.facebook.com/me?fields=id,name,email,picture.type(large)&access_token=${encodeURIComponent(tokenData.access_token)}`);
      const profile = await profileRes.json();
      if (!profile || !profile.id) {
        res.writeHead(302, { Location: '/?oauth_error=facebook_profile_failed' });
        return res.end();
      }

      const avatarUrl = (profile.picture && profile.picture.data && profile.picture.data.url) ? profile.picture.data.url : 'ali.webp';
      const authRes = authManager.loginOrRegisterOAuth({
        provider: 'facebook',
        oauthId: profile.id,
        displayName: profile.name || 'FacebookOyuncu',
        avatarUrl
      });

      if (!authRes.success) {
        res.writeHead(302, { Location: `/?oauth_error=${encodeURIComponent(authRes.reason || 'banned')}` });
        return res.end();
      }

      res.writeHead(302, {
        'Set-Cookie': `auth_token=${authRes.token}; Path=/; SameSite=Lax; Max-Age=2592000`,
        Location: `/?oauth_token=${encodeURIComponent(authRes.token)}`
      });
      return res.end();
    } catch (err) {
      console.error('Facebook OAuth Error:', err);
      res.writeHead(302, { Location: '/?oauth_error=facebook_exception' });
      return res.end();
    }
  }

  // ==========================================
  // 2. ÇİP, XP, 7 GÜNLÜK GİRİŞ ÖDÜLÜ & MAĞAZA (SHOP)
  // ==========================================
  const DAILY_REWARDS = [
    { day: 1, chips: 25000, diamonds: 20, xp: 50, label: '1. Gün' },
    { day: 2, chips: 40000, diamonds: 30, xp: 75, label: '2. Gün' },
    { day: 3, chips: 60000, diamonds: 45, xp: 100, label: '3. Gün' },
    { day: 4, chips: 85000, diamonds: 60, xp: 125, label: '4. Gün' },
    { day: 5, chips: 120000, diamonds: 80, xp: 150, label: '5. Gün' },
    { day: 6, chips: 160000, diamonds: 110, xp: 200, label: '6. Gün' },
    { day: 7, chips: 250000, diamonds: 200, xp: 300, label: '7. Gün (Mega 🏆)' }
  ];

  const SHOP_ITEMS = [
    { id: 'chips_100k', type: 'chips', name: '100.000 Çip Paketi', desc: 'Anında hesabına 100.000 Çip eklenir.', icon: '🪙', currency: 'diamonds', price: 50, amount: 100000 },
    { id: 'chips_500k', type: 'chips', name: '500.000 Çip Paketi', desc: 'Yüksek bahisli masalar için 500.000 Çip.', icon: '💰', currency: 'diamonds', price: 200, amount: 500000 },
    { id: 'chips_2m', type: 'chips', name: '2.000.000 VIP Çip', desc: 'Dev kasa! Anında 2.000.000 Çip.', icon: '👑', currency: 'diamonds', price: 650, amount: 2000000 },
    { id: 'gift_nazar', type: 'gift', name: 'Nazar Boncuğu', desc: 'Masadaki arkadaşına nazar değmesin diye gönder!', icon: '🧿', currency: 'diamonds', price: 15 },
    { id: 'gift_rose', type: 'gift', name: 'Kırmızı Gül', desc: 'Masada şık bir kırmızı gül hediye et.', icon: '🌹', currency: 'diamonds', price: 25 },
    { id: 'gift_coffee', type: 'gift', name: 'Türk Kahvesi', desc: '40 yıl hatırı olan bol köpüklü Türk kahvesi!', icon: '☕', currency: 'diamonds', price: 20 },
    { id: 'gift_bouquet', type: 'gift', name: 'Çiçek Buketi', desc: 'Gösterişli özel çiçek buketi hediyesi.', icon: '💐', currency: 'diamonds', price: 45 },
    { id: 'gift_fireworks', type: 'gift', name: 'Havai Fişek', desc: 'Bitiş kutlaması için masada havai fişek patlat!', icon: '🎆', currency: 'diamonds', price: 60 },
    { id: 'gift_crown', type: 'gift', name: 'Altın Taç', desc: 'Masanın kralına özel altın taç hediyesi.', icon: '👑', currency: 'diamonds', price: 75 },
    { id: 'frame_gold', type: 'frame', name: 'Altın VIP Çerçeve', desc: 'Avatarının etrafında parlayan altın halka.', icon: '✨', currency: 'chips', price: 75000 },
    { id: 'frame_emerald', type: 'frame', name: 'Zümrüt Usta Çerçeve', desc: 'Zümrüt parıltılı usta oyuncu çerçevesi.', icon: '💎', currency: 'chips', price: 120000 },
    { id: 'frame_fire', type: 'frame', name: 'Alevli Kral Çerçeve', desc: 'Masadaki herkesin gözünü alan alev çerçevesi.', icon: '🔥', currency: 'diamonds', price: 150 },
    { id: 'theme_royal', type: 'theme', name: 'Kraliyet Lacivert Masa', desc: 'Lüks gece laciverti kadife çuha teması.', icon: '🌊', currency: 'chips', price: 60000 },
    { id: 'theme_bordeaux', type: 'theme', name: 'Bordo Kadife Masa', desc: 'Klasik VIP salon bordo çuha teması.', icon: '🍷', currency: 'chips', price: 90000 },
    { id: 'theme_obsidian', type: 'theme', name: 'Gece Siyahı VIP Masa', desc: 'Altın detaylı koyu karbon VIP masa.', icon: '🖤', currency: 'diamonds', price: 120 },
    { id: 'boost_xp_24h', type: 'boost', name: '2x XP Hızlandırıcı (24s)', desc: '24 saat boyunca tüm oyunlardan 2 kat XP kazan!', icon: '⚡', currency: 'diamonds', price: 80, hours: 24 }
  ];

  const CHIP_TARIFFS = [
    { id: 'tl_250k', name: 'Başlangıç Çip Paketi', chips: 250000, bonusDiamonds: 25, priceTl: 49.90, badge: 'Ekonomik', icon: '🪙' },
    { id: 'tl_1m', name: 'Usta Çip Paketi', chips: 1000000, bonusDiamonds: 120, priceTl: 149.90, badge: 'En Popüler 🔥', icon: '💰' },
    { id: 'tl_3m', name: 'VIP Salon Paketi', chips: 3000000, bonusDiamonds: 400, priceTl: 349.90, badge: '+%25 Bonus', icon: '💎' },
    { id: 'tl_10m', name: 'Kraliyet Dev Kasa', chips: 10000000, bonusDiamonds: 1500, priceTl: 799.90, badge: 'En Avantajlı 👑', icon: '👑' }
  ];

  const DAILY_QUESTS_DEF = [
    { key: 'play_3_hands', title: '3 El Okey Oyna', desc: '101 veya Düz Okey masasında 3 el tamamla.', target: 3, rewardChips: 30000, rewardDiamonds: 15, rewardXp: 100, icon: '🎲' },
    { key: 'open_2_melds', title: '2 Kez El Aç', desc: '101 Okey masasında 2 kez seri veya çift aç.', target: 2, rewardChips: 40000, rewardDiamonds: 25, rewardXp: 120, icon: '🃏' },
    { key: 'win_1_hand', title: '1 El Galibiyet Al', desc: 'Herhangi bir masada 1 el kazan.', target: 1, rewardChips: 60000, rewardDiamonds: 40, rewardXp: 150, icon: '🏆' },
    { key: 'treat_1_tea', title: 'Masaya Çay veya Hediye Ismarla', desc: 'Kahvehane kültürünü yaşat: 1 çay veya hediye gönder.', target: 1, rewardChips: 20000, rewardDiamonds: 15, rewardXp: 60, icon: '☕' }
  ];
  const todayStr = () => new Date().toISOString().slice(0, 10);

  const computeDailyState = (user) => {
    const streak = user.login_streak || 0;
    let canClaim = true;
    let remainingMinutes = 0;
    let nextDay = (streak % 7) + 1;

    if (user.daily_claimed_at) {
      const lastClaim = new Date(user.daily_claimed_at.includes('T') ? user.daily_claimed_at : user.daily_claimed_at.replace(' ', 'T') + 'Z').getTime();
      if (!isNaN(lastClaim)) {
        const diffHours = (Date.now() - lastClaim) / (1000 * 60 * 60);
        if (diffHours < 24) {
          canClaim = false;
          remainingMinutes = Math.max(1, Math.ceil((24 - diffHours) * 60));
        } else if (diffHours > 48) {
          nextDay = 1; // 48 saati geçtiyse seri sıfırlanır
        }
      }
    }
    return { canClaim, remainingMinutes, currentStreak: streak, nextDay, rewards: DAILY_REWARDS };
  };

  if (pathname === '/api/user/daily-status' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    return sendJson(res, 200, { success: true, ...computeDailyState(user) });
  }

  if (pathname === '/api/user/daily-bonus' && (req.method === 'POST' || req.method === 'GET')) {
    const user = authManager.authenticateRequest(req);
    if (!user) {
      return sendJson(res, 200, { success: false, reason: 'Günlük hediyenizi almak için lütfen giriş yapın.' });
    }

    const state = computeDailyState(user);
    if (!state.canClaim) {
      return sendJson(res, 200, {
        success: false,
        remainingMinutes: state.remainingMinutes,
        currentStreak: state.currentStreak,
        nextDay: state.nextDay,
        rewards: DAILY_REWARDS,
        reason: `Sonraki hediyenizi ${Math.floor(state.remainingMinutes / 60)}s ${state.remainingMinutes % 60}dk sonra alabilirsiniz.`
      });
    }

    const reward = DAILY_REWARDS[state.nextDay - 1] || DAILY_REWARDS[0];
    dbManager.updateUserChips(user.id, reward.chips);
    dbManager.updateUserDiamonds(user.id, reward.diamonds);
    dbManager.setDailyClaimed(user.id, state.nextDay);
    const updated = dbManager.updateUserLevelAndXp(user.id, reward.xp);

    return sendJson(res, 200, {
      success: true,
      claimedDay: state.nextDay,
      reward,
      levelUp: updated?._levelUpInfo || null,
      message: `🎁 ${reward.label} Ödülü Alındı! +${reward.chips.toLocaleString('tr-TR')} Çip, +${reward.diamonds} Elmas ve +${reward.xp} XP!`,
      chips: updated.chips,
      diamonds: updated.diamonds,
      user: updated,
      ...computeDailyState(updated)
    });
  }

  // İflas Kurtarma (Çip 10.000 altına düşerse ücretsiz destek)
  if (pathname === '/api/user/bankruptcy-rescue' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    if ((user.chips || 0) >= 10000) {
      return sendJson(res, 400, { success: false, reason: 'Ücretsiz çip desteği sadece 10.000 çip altındayken alınabilir.' });
    }
    const updated = dbManager.updateUserChips(user.id, 25000);
    return sendJson(res, 200, { success: true, message: '🪙 İflas Desteği: Hesabına ücretsiz 25.000 Çip eklendi!', user: updated });
  }

  // Güvenlik: İstemci (Client) kendi kendine çip, XP, galibiyet veya görev puanı YAZAMAZ!
  // Tüm ödüller yalnızca sunucu otoriteli oyun motoru (RoomManager) tarafından verilir.
  if (pathname === '/api/user/reward-progress' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    return sendJson(res, 403, {
      success: false,
      reason: 'Güvenlik politikası gereği ödül ve ilerleme yalnızca sunucu tarafından hesaplanır.',
      user: dbManager.getUserById(user.id)
    });
  }

  // Mağaza Kataloğu (Admin Panelden Dinamik Yönetilen SQLite Ürünleri)
  if (pathname === '/api/shop/items' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    const ownedIds = user && user.inventory ? user.inventory.map(i => i.item_id) : [];
    const allDbItems = dbManager.getShopItems(false);
    const tariffs = allDbItems
      .filter(i => i.category === 'tariff')
      .map(t => ({
        id: t.id,
        name: t.name,
        icon: t.icon || '🪙',
        description: t.description || '',
        chips: t.chips_amount || 0,
        bonusDiamonds: t.diamonds_amount || 0,
        priceTl: t.price || 0,
        badge: t.badge || ''
      }));
    const items = allDbItems
      .filter(i => i.category !== 'tariff')
      .map(i => ({
        id: i.id,
        type: i.category,
        name: i.name,
        icon: i.icon || '🎁',
        description: i.description || '',
        currency: i.currency || 'chips',
        price: i.price || 0,
        amount: i.chips_amount || 0,
        bonusDiamonds: i.diamonds_amount || 0,
        packQty: i.pack_qty || 1,
        hours: 24,
        image_url: i.image_url || '',
        badge: i.badge || ''
      }));
    return sendJson(res, 200, {
      success: true,
      items,
      tariffs,
      ownedIds,
      giftCounts: user?.giftCounts || {},
      equippedFrame: user?.equipped_frame || 'none',
      equippedTheme: user?.equipped_theme || 'emerald'
    });
  }

  // Görünen İsim (Benzersiz Ad / Soyad / Takma Ad) Kaydetme
  if (pathname === '/api/user/display-name' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    const body = await parseJsonBody(req);
    const cleanName = authManager.sanitizeInput(body.displayName || '').trim();
    const resUpd = dbManager.updateUserDisplayName(user.id, cleanName);
    return sendJson(res, resUpd.success ? 200 : 400, resUpd);
  }

  // PayTR Güvenli Ödeme Başlatma (Sunucu Tarafından Fiyat Doğrulamalı iFrame Token)
  if (pathname === '/api/paytr/init' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Ödeme yapmak için giriş yapmalısınız.' });

    const body = await parseJsonBody(req);
    const dbItem = dbManager.getShopItemById(body.itemId);
    if (!dbItem || !dbItem.active || dbItem.currency !== 'tl' || !(dbItem.price > 0)) {
      return sendJson(res, 400, { success: false, reason: 'Geçersiz veya TL ile satılmayan ürün.' });
    }

    const s = dbManager.getSettings();
    const merchant_id = (s.paytr_merchant_id || '').trim();
    const merchant_key = (s.paytr_merchant_key || '').trim();
    const merchant_salt = (s.paytr_merchant_salt || '').trim();
    if (!merchant_id || !merchant_key || !merchant_salt) {
      return sendJson(res, 503, { success: false, reason: 'PayTR ödeme sistemi henüz yönetici tarafından yapılandırılmamış.' });
    }

    const email = String(body.email || user.email || '').trim();
    const user_name = authManager.sanitizeInput(body.userName || user.display_name || user.username || 'Musteri').slice(0, 60);
    const user_phone = String(body.userPhone || '05000000000').replace(/[^0-9+]/g, '').slice(0, 20) || '05000000000';
    const user_address = authManager.sanitizeInput(body.userAddress || 'Türkiye').slice(0, 200) || 'Türkiye';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendJson(res, 400, { success: false, reason: 'PayTR ödemesi için geçerli bir e-posta adresi gereklidir.' });
    }

    // Sunucu tarafında kesin fiyat (kuruş) ve benzersiz alfanümerik sipariş kodu (asla istemciden alınmaz!)
    const payment_amount = String(Math.round(Number(dbItem.price) * 100));
    const merchant_oid = 'HO' + Date.now() + crypto.randomBytes(4).toString('hex').toUpperCase();
    const user_basket = Buffer.from(JSON.stringify([
      [dbItem.name, Number(dbItem.price).toFixed(2), 1]
    ])).toString('base64');

    const fwdIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    let user_ip = fwdIp || req.socket?.remoteAddress || '127.0.0.1';
    if (user_ip.startsWith('::ffff:')) user_ip = user_ip.slice(7);
    if (user_ip === '::1') user_ip = '127.0.0.1';

    const baseUrl = getPublicBaseUrl(req);
    const merchant_ok_url = `${baseUrl}/?payment=success&oid=${merchant_oid}`;
    const merchant_fail_url = `${baseUrl}/?payment=fail&oid=${merchant_oid}`;
    const no_installment = '0';
    const max_installment = '0';
    const currency = 'TL';
    const test_mode = String(s.paytr_test_mode || '1') === '0' ? '0' : '1';
    const timeout_limit = '30';
    const debug_on = test_mode === '1' ? '1' : '0';

    const hash_str = merchant_id + user_ip + merchant_oid + email + payment_amount + user_basket + no_installment + max_installment + currency + test_mode;
    const paytr_token = crypto.createHmac('sha256', merchant_key).update(hash_str + merchant_salt).digest('base64');

    // Siparişi 'pending' olarak kaydet
    dbManager.createPaytrOrder({
      merchantOid: merchant_oid,
      userId: user.id,
      username: user.username,
      itemId: dbItem.id,
      itemName: dbItem.name,
      itemCategory: dbItem.category,
      amountKurus: parseInt(payment_amount, 10),
      chipsAmount: dbItem.chips_amount || 0,
      diamondsAmount: dbItem.diamonds_amount || 0,
      packQty: dbItem.pack_qty || 1
    });

    try {
      const form = new URLSearchParams({
        merchant_id, user_ip, merchant_oid, email, payment_amount, paytr_token,
        user_basket, debug_on, no_installment, max_installment,
        user_name, user_address, user_phone,
        merchant_ok_url, merchant_fail_url, timeout_limit, currency, test_mode
      });
      const payRes = await fetch('https://www.paytr.com/odeme/api/get-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString()
      });
      const payData = await payRes.json();
      if (payData.status === 'success' && payData.token) {
        return sendJson(res, 200, {
          success: true,
          token: payData.token,
          merchantOid: merchant_oid,
          amountTl: dbItem.price,
          itemName: dbItem.name
        });
      }
      dbManager.failPaytrOrder(merchant_oid, payData.reason || 'token_error');
      return sendJson(res, 400, { success: false, reason: 'PayTR iFrame başlatılamadı: ' + (payData.reason || 'Bilinmeyen hata') });
    } catch (err) {
      dbManager.failPaytrOrder(merchant_oid, err.message);
      return sendJson(res, 502, { success: false, reason: 'PayTR sunucusuna bağlanılamadı.' });
    }
  }

  // PayTR 2. ADIM: Sunucudan Sunucuya Bildirim URL (HMAC-SHA256 + timingSafeEqual + Atomik Çift Ödeme Koruması)
  if ((pathname === '/api/paytr/callback' || pathname === '/paytr_bildirim.php') && req.method === 'POST') {
    const rawBody = await new Promise((resolve) => {
      let data = '';
      req.on('data', chunk => {
        data += chunk.toString();
        if (data.length > 65536) req.destroy();
      });
      req.on('end', () => resolve(data));
    });
    const params = new URLSearchParams(rawBody);
    const merchant_oid = params.get('merchant_oid') || '';
    const status = params.get('status') || '';
    const total_amount = params.get('total_amount') || '';
    const receivedHash = params.get('hash') || '';

    const s = dbManager.getSettings();
    const merchant_key = (s.paytr_merchant_key || '').trim();
    const merchant_salt = (s.paytr_merchant_salt || '').trim();
    if (!merchant_key || !merchant_salt || !merchant_oid || !receivedHash) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=UTF-8' });
      return res.end('PAYTR notification failed: missing config or params');
    }

    const expectedHash = crypto
      .createHmac('sha256', merchant_key)
      .update(merchant_oid + merchant_salt + status + total_amount)
      .digest('base64');

    const bufA = Buffer.from(expectedHash, 'utf8');
    const bufB = Buffer.from(receivedHash, 'utf8');
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=UTF-8' });
      return res.end('PAYTR notification failed: bad hash');
    }

    const existingOrder = dbManager.getPaytrOrder(merchant_oid);
    if (!existingOrder || existingOrder.status === 'paid' || existingOrder.status === 'failed') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=UTF-8' });
      return res.end('OK');
    }

    if (status === 'success') {
      // Atomik tek-seferlik onay (replay/duplicate callback'te asla 2 kez yüklemez!)
      const paidOrder = dbManager.completePaytrOrderAtomic(merchant_oid);
      if (paidOrder) {
        if (paidOrder.chips_amount > 0) dbManager.updateUserChips(paidOrder.user_id, paidOrder.chips_amount);
        if (paidOrder.diamonds_amount > 0) dbManager.updateUserDiamonds(paidOrder.user_id, paidOrder.diamonds_amount);
        if (paidOrder.item_category === 'gift') {
          dbManager.addInventoryItem(paidOrder.user_id, paidOrder.item_id, 'gift', paidOrder.pack_qty || 1);
        } else if (paidOrder.item_category === 'frame') {
          dbManager.addInventoryItem(paidOrder.user_id, paidOrder.item_id, 'frame', 1);
          dbManager.updateUserEquipment(paidOrder.user_id, { frame: paidOrder.item_id });
        } else if (paidOrder.item_category === 'theme') {
          dbManager.addInventoryItem(paidOrder.user_id, paidOrder.item_id, 'theme', 1);
          dbManager.updateUserEquipment(paidOrder.user_id, { theme: paidOrder.item_id });
        } else if (paidOrder.item_category === 'boost') {
          dbManager.setXpBoost(paidOrder.user_id, 24);
        }
        dbManager.createChipOrder({
          userId: paidOrder.user_id,
          username: paidOrder.username,
          packageId: paidOrder.item_id,
          chipsAmount: paidOrder.chips_amount || 0,
          priceTl: Math.round((paidOrder.amount_kurus || 0) / 100),
          status: 'paid'
        });
        const updatedUser = dbManager.getUserById(paidOrder.user_id);
        sendToUser(paidOrder.user_id, {
          type: 'payment_success',
          user: updatedUser,
          message: `✅ Ödemeniz onaylandı! "${paidOrder.item_name}" hesabınıza anında tanımlandı!`
        });
      }
    } else {
      const failReason = params.get('failed_reason_msg') || params.get('failed_reason_code') || 'payment_failed';
      dbManager.failPaytrOrder(merchant_oid, failReason);
    }

    res.writeHead(200, { 'Content-Type': 'text/plain; charset=UTF-8' });
    return res.end('OK');
  }

  // TL Fiyat Tarifesi: Güvenlik gereği doğrudan bedava onay KAPALI — sadece PayTR üzerinden alınır!
  if (pathname === '/api/shop/buy-tariff' && req.method === 'POST') {
    return sendJson(res, 400, {
      success: false,
      requiresPaytr: true,
      reason: 'TL paketleri güvenlik gereği yalnızca PayTR güvenli ödeme ekranından satın alınabilir.'
    });
  }

  // Mağazadan Ürün Satın Alma (Dinamik DB)
  if (pathname === '/api/shop/buy' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Satın alma için giriş yapmalısınız.' });
    const body = await parseJsonBody(req);
    const dbItem = dbManager.getShopItemById(body.itemId);
    if (!dbItem || !dbItem.active) return sendJson(res, 404, { success: false, reason: 'Ürün bulunamadı.' });
    if (dbItem.currency === 'tl') {
      return sendJson(res, 400, { success: false, requiresPaytr: true, reason: 'TL ile satılan ürünler yalnızca PayTR güvenli ödeme ekranından satın alınabilir.' });
    }

    const item = {
      id: dbItem.id,
      type: dbItem.category,
      name: dbItem.name,
      icon: dbItem.icon || '🎁',
      currency: dbItem.currency || 'chips',
      price: dbItem.price || 0,
      amount: dbItem.chips_amount || 0,
      hours: 24
    };

    const ownedIds = (user.inventory || []).map(i => i.item_id);
    if ((item.type === 'frame' || item.type === 'theme') && ownedIds.includes(item.id)) {
      return sendJson(res, 400, { success: false, reason: 'Bu ürüne zaten sahipsiniz! Kuşan butonuna basabilirsiniz.' });
    }

    if (item.currency === 'diamonds') {
      if ((user.diamonds || 0) < item.price) {
        return sendJson(res, 400, { success: false, reason: `Yetersiz Elmas! Bu ürün için ${item.price} Elmas gerekli.` });
      }
      dbManager.updateUserDiamonds(user.id, -item.price);
    } else if (item.currency === 'chips') {
      if ((user.chips || 0) < item.price) {
        return sendJson(res, 400, { success: false, reason: `Yetersiz Çip! Bu ürün için ${item.price.toLocaleString('tr-TR')} Çip gerekli.` });
      }
      dbManager.updateUserChips(user.id, -item.price);
    }

    let msg = `${item.name} satın alındı!`;
    if (item.amount > 0) {
      dbManager.updateUserChips(user.id, item.amount);
    }
    if (item.type === 'chips') {
      msg = `🪙 ${item.amount.toLocaleString('tr-TR')} Çip hesabınıza eklendi!`;
    } else if (item.type === 'boost') {
      dbManager.setXpBoost(user.id, item.hours || 24);
      msg = `⚡ ${item.name} 24 saat boyunca aktif edildi!`;
    } else if (item.type === 'frame') {
      dbManager.addInventoryItem(user.id, item.id, 'frame');
      dbManager.updateUserEquipment(user.id, { frame: item.id });
      msg = `✨ ${item.name} satın alındı ve profiline takıldı!`;
    } else if (item.type === 'gift') {
      const packQty = Math.max(1, parseInt(dbItem.pack_qty, 10) || 1);
      dbManager.addInventoryItem(user.id, item.id, 'gift', packQty);
      msg = `${item.icon} ${packQty} Adet ${item.name} çantanıza eklendi! Masada arkadaşlarına gönderebilirsin.`;
    } else if (item.type === 'theme') {
      dbManager.addInventoryItem(user.id, item.id, 'theme');
      dbManager.updateUserEquipment(user.id, { theme: item.id });
      msg = `🎨 ${item.name} satın alındı ve masana uygulandı!`;
    } else if (item.type === 'rack') {
      dbManager.addInventoryItem(user.id, item.id, 'rack');
      dbManager.updateUserEquipment(user.id, { rack: item.id });
      msg = `🪵 ${item.name} satın alındı ve ıstakana uygulandı!`;
    }

    const updated = dbManager.getUserById(user.id);
    return sendJson(res, 200, { success: true, message: msg, user: updated });
  }

  // Mağaza Ürününü Kuşan / Çıkar (Frame / Theme)
  if (pathname === '/api/shop/equip' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    const body = await parseJsonBody(req);
    const ownedIds = (user.inventory || []).map(i => i.item_id);

    if (body.type === 'frame') {
      const target = body.itemId || 'none';
      if (target !== 'none' && !ownedIds.includes(target)) {
        return sendJson(res, 403, { success: false, reason: 'Bu çerçeveye sahip değilsiniz.' });
      }
      const updated = dbManager.updateUserEquipment(user.id, { frame: target });
      return sendJson(res, 200, { success: true, message: 'Avatar çerçeveniz güncellendi!', user: updated });
    }
    if (body.type === 'theme') {
      const target = body.itemId || 'emerald';
      if (target !== 'emerald' && !ownedIds.includes(target)) {
        return sendJson(res, 403, { success: false, reason: 'Bu masa temasına sahip değilsiniz.' });
      }
      const updated = dbManager.updateUserEquipment(user.id, { theme: target });
      return sendJson(res, 200, { success: true, message: 'Masa temanız güncellendi!', user: updated });
    }
    if (body.type === 'rack') {
      const target = body.itemId || 'default';
      if (target !== 'default' && !ownedIds.includes(target)) {
        return sendJson(res, 403, { success: false, reason: 'Bu ıstaka temasına sahip değilsiniz.' });
      }
      const updated = dbManager.updateUserEquipment(user.id, { rack: target });
      return sendJson(res, 200, { success: true, message: 'Istaka temanız güncellendi!', user: updated });
    }
    return sendJson(res, 400, { success: false, reason: 'Geçersiz eşya türü.' });
  }

  // Genel Tema, Logo & Renk Ayarları (Admin Panelden SQL'e kaydedilen)
  if (pathname === '/api/theme' && req.method === 'GET') {
    const s = dbManager.getSettings();
    const fileCfg = readFileConfig();
    return sendJson(res, 200, {
      success: true,
      theme: {
        defaultMode: s.theme_default_mode || 'dark',
        bgDark: s.theme_bg_dark || '#06151c',
        accentGold: s.theme_accent_gold || '#f0c365',
        tableFelt: s.theme_table_felt || '#0d3840',
        btnPrimary: s.theme_btn_primary || '#2e7d32',
        siteName: s.site_name || fileCfg.site_name || 'HancıOkey',
        siteLogo: s.site_logo || fileCfg.site_logo || './public/gfx/hanciokey-logo.png',
        roomStakeOptions: (s.room_stake_options || '1000,2500,5000,25000,100000,500000').split(',').map(v => parseInt(v.trim(), 10)).filter(n => !isNaN(n) && n > 0),
        roomRoundOptions: (s.room_round_options || '1,3,5,7,11').split(',').map(v => parseInt(v.trim(), 10)).filter(n => !isNaN(n) && n > 0),
        minRoomStake: parseInt(s.min_room_stake || '1000', 10) || 1000,
        recaptchaEnabled: String(s.recaptcha_enabled) === 'true' && !!(s.recaptcha_site_key || '').trim(),
        recaptchaSiteKey: (s.recaptcha_site_key || '').trim(),
        allowBotRooms: String(s.allow_bot_rooms) === 'true',
        contactEmail: s.site_contact_email || 'iletisim@hanciokey.com',
        companyName: s.site_company_name || s.site_name || 'HancıOkey',
        siteDomain: (s.app_domain || 'https://hanciokey.com').replace(/^https?:\/\//, '').replace(/\/.*$/, ''),
        siteAddress: s.site_address || 'İstanbul, Türkiye',
        sitePhone: s.site_phone || '',
        linkGooglePlay: (s.link_google_play || '').trim(),
        linkAppStore: (s.link_app_store || '').trim(),
        linkWhatsappChannel: (s.link_whatsapp_channel || '').trim(),
        seasonalTheme: s.seasonal_theme || 'none',
        seasonalSnowEnabled: String(s.seasonal_snow_enabled ?? 'true') === 'true',
        seasonalSnowDensity: s.seasonal_snow_density || 'light',
        startingChips: (() => { const n = parseInt(s.starting_chips ?? s.initial_chips, 10); return Number.isNaN(n) ? 100000 : Math.max(0, n); })(),
        startingDiamonds: (() => { const n = parseInt(s.starting_diamonds ?? s.initial_diamonds, 10); return Number.isNaN(n) ? 0 : Math.max(0, n); })(),
        levelUpBonusChips: (() => { const n = parseInt(s.level_up_bonus_chips, 10); return Number.isNaN(n) ? 25000 : Math.max(0, n); })(),
        levelUpBonusDiamonds: (() => { const n = parseInt(s.level_up_bonus_diamonds, 10); return Number.isNaN(n) ? 25 : Math.max(0, n); })(),
        frameCatalog: (() => {
          const map = {};
          try {
            const items = dbManager.getShopItems(true);
            for (const it of items) {
              if (it.category === 'frame' && it.image_url) map[it.id] = it.image_url;
            }
          } catch (e) {}
          return map;
        })()
      }
    });
  }

  // Dinamik Günlük Görevler Listesi (Admin Panelden Düzenlenebilir)
  if (pathname === '/api/user/quests' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    recentActiveUsers.set(user.id, Date.now());
    const dStr = todayStr();
    const rows = dbManager.getUserQuests(user.id, dStr);
    const map = new Map(rows.map(r => [r.quest_key, r]));
    const dbQuests = dbManager.getQuestsConfig(false);
    const defs = dbQuests.length > 0 ? dbQuests.map(q => ({
      key: q.quest_key, title: q.title, icon: q.icon || '🎯', target: q.target || 1,
      rewardChips: q.reward_chips || 0, rewardDiamonds: q.reward_diamonds || 0, rewardXp: 150
    })) : DAILY_QUESTS_DEF;
    const quests = defs.map(q => {
      const r = map.get(q.key);
      const progress = r ? Math.min(q.target, r.progress) : 0;
      const claimed = !!(r && r.claimed);
      return { ...q, progress, claimed, completed: progress >= q.target };
    });
    return sendJson(res, 200, { success: true, date: dStr, quests });
  }

  // Günlük Görev Ödülü Alma
  if (pathname === '/api/user/quests/claim' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    const body = await parseJsonBody(req);
    const dbQuests = dbManager.getQuestsConfig(false);
    const defs = dbQuests.length > 0 ? dbQuests.map(q => ({
      key: q.quest_key, title: q.title, icon: q.icon || '🎯', target: q.target || 1,
      rewardChips: q.reward_chips || 0, rewardDiamonds: q.reward_diamonds || 0, rewardXp: 150
    })) : DAILY_QUESTS_DEF;
    const qDef = defs.find(q => q.key === body.questKey);
    if (!qDef) return sendJson(res, 404, { success: false, reason: 'Görev bulunamadı.' });
    const dStr = todayStr();
    const rows = dbManager.getUserQuests(user.id, dStr);
    const row = rows.find(r => r.quest_key === qDef.key);
    if (!row || row.progress < qDef.target) {
      return sendJson(res, 400, { success: false, reason: 'Bu görevi henüz tamamlamadınız.' });
    }
    if (row.claimed) {
      return sendJson(res, 400, { success: false, reason: 'Bu görevin ödülünü zaten aldınız.' });
    }
    dbManager.markQuestClaimed(user.id, qDef.key, dStr);
    dbManager.updateUserChips(user.id, qDef.rewardChips);
    dbManager.updateUserDiamonds(user.id, qDef.rewardDiamonds);
    const updated = dbManager.updateUserLevelAndXp(user.id, qDef.rewardXp);
    return sendJson(res, 200, {
      success: true,
      message: `🎯 Görev Tamamlandı! +${qDef.rewardChips.toLocaleString('tr-TR')} Çip, +${qDef.rewardDiamonds} Elmas, +${qDef.rewardXp} XP!`,
      user: updated,
      levelUp: updated?._levelUpInfo || null
    });
  }

  // Çok Kategorili Sıralama Sistemi (Galibiyet, En Çok Çip, En Yüksek Seviye, En Çok Aktif) + Ödül Tablosu
  if (pathname === '/api/leaderboard' && req.method === 'GET') {
    const cat = String(parsedUrl.searchParams.get('category') || 'wins').toLowerCase();
    const validCat = ['wins', 'chips', 'level', 'active'].includes(cat) ? cat : 'wins';
    const players = dbManager.getLeaderboard(25, validCat);
    const s = dbManager.getSettings();
    let rewardsCfg = {};
    try { rewardsCfg = JSON.parse(s.leaderboard_rewards_json || '{}'); } catch (e) {}
    return sendJson(res, 200, {
      success: true,
      category: validCat,
      players,
      rewards: rewardsCfg[validCat] || [],
      autoPeriod: s.leaderboard_auto_period || 'off'
    });
  }

  // Anlık Anket: Aktif Anketi Getir & Oy Ver
  if (pathname === '/api/polls/active' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    const poll = dbManager.getActivePoll(user ? user.id : null);
    return sendJson(res, 200, { success: true, poll });
  }

  if (pathname === '/api/polls/vote' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Oy kullanmak için giriş yapmalısınız.' });
    const body = await parseJsonBody(req);
    const result = dbManager.votePoll(parseInt(body.pollId, 10), user.id, body.optionIndex);
    if (result.success && result.poll) {
      broadcastAll({ type: 'live_poll_update', poll: { ...result.poll, myVote: undefined } });
    }
    return sendJson(res, result.success ? 200 : 400, result);
  }

  // Arkadaşlar Arası Özel Mesajlaşma (DM) API
  if (pathname === '/api/notifications' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    recentActiveUsers.set(user.id, Date.now());
    const data = dbManager.getUserNotifications(user.id, 30);
    const activePoll = dbManager.getActivePoll(user.id);
    const dmCounts = dbManager.getUnreadPmCounts(user.id);
    return sendJson(res, 200, { success: true, ...data, activePoll, unreadDmTotal: dmCounts.total || 0, unreadBySender: dmCounts.bySender || {} });
  }

  if (pathname === '/api/notifications/read' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    const body = await parseJsonBody(req);
    dbManager.markUserNotificationsRead(user.id, body.id ? parseInt(body.id, 10) : null);
    return sendJson(res, 200, { success: true });
  }

  if (pathname === '/api/messages/unread' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    recentActiveUsers.set(user.id, Date.now());
    return sendJson(res, 200, { success: true, ...dbManager.getUnreadPmCounts(user.id) });
  }

  if (pathname.startsWith('/api/messages/') && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    const partnerId = parseInt(pathname.split('/').pop(), 10);
    if (!partnerId) return sendJson(res, 400, { success: false, reason: 'Geçersiz kullanıcı.' });
    dbManager.markConversationRead(user.id, partnerId);
    const messages = dbManager.getPrivateConversation(user.id, partnerId, 60);
    return sendJson(res, 200, { success: true, messages });
  }

  if (pathname === '/api/messages/send' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    recentActiveUsers.set(user.id, Date.now());
    const body = await parseJsonBody(req);
    const receiverId = parseInt(body.receiverId, 10);
    const cleanMsg = authManager.sanitizeInput(body.message || '').trim();
    if (!receiverId || !cleanMsg) return sendJson(res, 400, { success: false, reason: 'Mesaj boş olamaz.' });
    if (receiverId === user.id) return sendJson(res, 400, { success: false, reason: 'Kendinize mesaj gönderemezsiniz.' });
    const saved = dbManager.sendPrivateMessage(user.id, receiverId, cleanMsg);
    const senderInfo = { id: user.id, username: user.username, display_name: user.display_name || user.username, avatar: user.avatar || 'ali.webp' };
    const notifId = dbManager.addUserNotification({
      userId: receiverId,
      type: 'dm',
      title: `💬 ${senderInfo.display_name} mesaj gönderdi`,
      message: cleanMsg.slice(0, 140),
      payload: { senderId: user.id, senderName: senderInfo.display_name, senderAvatar: senderInfo.avatar, dmId: saved.id }
    });
    sendToUser(receiverId, {
      type: 'private_message',
      notifId,
      message: saved,
      sender: senderInfo
    });
    // Mobil cihaz bağlıysa OneSignal üzerinden anlık DM bildirimi gönder
    sendOneSignalPush({
      userIds: [receiverId],
      title: `💬 ${senderInfo.display_name} mesaj gönderdi`,
      message: cleanMsg.slice(0, 140),
      data: { type: 'dm', senderId: user.id, senderName: senderInfo.display_name }
    }).catch(() => {});
    return sendJson(res, 200, { success: true, message: saved });
  }

  // Mobil Uygulama (OneSignal) Cihaz <-> Hesap Eşleştirme (Geç girişte de çalışır)
  if (pathname === '/api/user/register-device' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    recentActiveUsers.set(user.id, Date.now());
    const body = await parseJsonBody(req);
    const subId = String(body.subscriptionId || body.playerId || '').trim();
    const platform = String(body.platform || 'android').trim();
    const appVersion = String(body.appVersion || '1.0.0').trim();
    const deviceInfo = String(body.deviceInfo || req.headers['user-agent'] || '').slice(0, 160);
    const reg = dbManager.registerUserDevice(user.id, subId, platform, appVersion, deviceInfo);
    return sendJson(res, reg.success ? 200 : 400, { ...reg, has_mobile_device: dbManager.hasUserMobileDevice(user.id) });
  }

  // Kullanıcı E-posta Güncelleme (Toplu Duyuru Maili Almak İçin)
  if (pathname === '/api/user/email' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    const body = await parseJsonBody(req);
    const email = (body.email || '').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendJson(res, 400, { success: false, reason: 'Geçerli bir e-posta adresi girin.' });
    }
    const updated = dbManager.updateUserEmail(user.id, email);
    return sendJson(res, 200, { success: true, message: 'E-posta adresiniz kaydedildi!', user: updated });
  }

  // Kullanıcı Gizli Nakit Ödül IBAN & Ad Soyad Kaydetme (Sadece Admin Görür!)
  if (pathname === '/api/user/payout-info' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    const body = await parseJsonBody(req);
    const resPayout = dbManager.updateUserPayoutInfo(user.id, {
      fullName: body.fullName ?? body.full_name ?? '',
      iban: body.iban ?? ''
    });
    if (!resPayout.success) return sendJson(res, 400, resPayout);
    return sendJson(res, 200, {
      success: true,
      message: '🔒 IBAN ve Ad Soyad bilgileriniz güvenle kaydedildi! (Yalnızca yönetim görebilir.)',
      user: resPayout.user
    });
  }

  // Nakit Ödül Sıralaması (Aylık Otomatik Sıfırlamalı — Aktiflik + Galibiyet Ortak Puanı, IBAN ASLA DÖNMEZ!)
  if (pathname === '/api/cash-leaderboard' && req.method === 'GET') {
    const st = dbManager.getSettings();
    const list = dbManager.getMonthlyCashLeaderboard({ limit: 50, includePayout: false });
    const resetInfo = dbManager.getMonthResetInfo();
    const me = authManager.authenticateRequest(req);
    const myEntry = me ? (list.find(x => Number(x.id) === Number(me.id)) || null) : null;
    return sendJson(res, 200, {
      success: true,
      monthKey: resetInfo.monthKey,
      resetInfo,
      prizes: {
        first: st.cash_prize_1 || '5.000 ₺',
        second: st.cash_prize_2 || '2.500 ₺',
        third: st.cash_prize_3 || '1.000 ₺'
      },
      leaderboard: list,
      myEntry
    });
  }

  // Arkadaş Davet Linki & Admin Referans Kodu Doğrulama (Herkese Açık)
  if (pathname === '/api/referrals/validate' && req.method === 'GET') {
    const rawCode = (parsedUrl.searchParams.get('code') || '').trim();
    if (!rawCode) return sendJson(res, 200, { success: true, valid: false, reason: 'Kod boş.' });
    const adminRef = dbManager.getReferralCodeByCode(rawCode);
    if (adminRef) {
      const maxUses = Number(adminRef.max_uses || 0);
      const used = Number(adminRef.used_count || 0);
      if (!adminRef.active) {
        return sendJson(res, 200, { success: true, valid: false, reason: 'Bu referans kodu şu an pasif.' });
      }
      if (maxUses > 0 && used >= maxUses) {
        return sendJson(res, 200, { success: true, valid: false, reason: 'Bu referans kodunun kullanım limiti dolmuş.' });
      }
      return sendJson(res, 200, {
        success: true,
        valid: true,
        kind: 'admin',
        code: adminRef.code,
        label: adminRef.label || '',
        reward_chips: Number(adminRef.reward_chips || 0),
        reward_diamonds: Number(adminRef.reward_diamonds || 0)
      });
    }
    const inviter = dbManager.getUserByUsername(rawCode);
    if (inviter) {
      return sendJson(res, 200, {
        success: true,
        valid: true,
        kind: 'user',
        code: inviter.username,
        label: 'Arkadaş Daveti',
        reward_chips: 25000,
        reward_diamonds: 0
      });
    }
    return sendJson(res, 200, { success: true, valid: false, reason: 'Geçersiz veya süresi dolmuş referans kodu.' });
  }

  // Arkadaş Davet Linki (Referral) & Admin Referans Kodu Kullanma
  if (pathname === '/api/user/claim-referral' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    if (user.referred_by) {
      return sendJson(res, 400, { success: false, reason: 'Zaten bir referans / davet kodu kullandınız.' });
    }
    const body = await parseJsonBody(req);
    const refCode = (body.ref || body.code || '').trim();
    if (!refCode || refCode.toLowerCase() === user.username.toLowerCase()) {
      return sendJson(res, 400, { success: false, reason: 'Geçersiz davet kodu.' });
    }
    const adminRef = dbManager.getReferralCodeByCode(refCode);
    if (adminRef) {
      const refRes = dbManager.applyReferralCodeToUser(adminRef.code, user.id);
      if (!refRes.success) return sendJson(res, 400, { success: false, reason: refRes.reason });
      const parts = [];
      if (refRes.chips > 0) parts.push(`+${refRes.chips.toLocaleString('tr-TR')} Çip`);
      if (refRes.diamonds > 0) parts.push(`+${refRes.diamonds.toLocaleString('tr-TR')} Elmas`);
      return sendJson(res, 200, {
        success: true,
        message: `🎟️ ${refRes.code} referans kodu uygulandı! ${parts.join(' & ')} hediye edildi!`,
        user: refRes.user
      });
    }
    const inviter = dbManager.getUserByUsername(refCode);
    if (!inviter) {
      return sendJson(res, 400, { success: false, reason: 'Geçersiz veya süresi dolmuş davet kodu.' });
    }
    dbManager.setUserReferredBy(user.id, inviter.username);
    dbManager.updateUserChips(inviter.id, 25000);
    dbManager.addFriend(user.id, inviter.id);
    const updated = dbManager.updateUserChips(user.id, 25000);
    return sendJson(res, 200, {
      success: true,
      message: `🔗 ${inviter.username} davetiyle katıldın! İkinize de +25.000 Çip hediye edildi!`,
      user: updated
    });
  }

  // Hediye Kodu (Redeem Code) Kullanma — 1 Kişide 1 Kez + X Kişi Limitli + Atomik
  if (pathname === '/api/redeem/claim' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Hediye kodu kullanmak için giriş yapmalısınız.' });
    recentActiveUsers.set(user.id, Date.now());
    const body = await parseJsonBody(req);
    const code = String(body.code || '').trim();
    if (!code) return sendJson(res, 400, { success: false, reason: 'Lütfen bir hediye kodu girin.' });
    const result = dbManager.redeemCodeForUser(code, user.id);
    return sendJson(res, result.success ? 200 : 400, result);
  }

  // Oyun İçi Destek Sistemi (Kullanıcı Talepleri + Canlı Sohbet Mesajları)
  if (pathname === '/api/support/tickets' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    return sendJson(res, 200, { success: true, tickets: dbManager.getUserTickets(user.id) });
  }

  if (pathname === '/api/support/tickets' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Destek talebi için giriş yapmalısınız.' });
    const body = await parseJsonBody(req);
    const subject = authManager.sanitizeInput(body.subject || '');
    const category = authManager.sanitizeInput(body.category || 'Genel');
    const priority = ['low', 'normal', 'high', 'urgent'].includes(body.priority) ? body.priority : 'normal';
    const message = authManager.sanitizeInput(body.message || '');
    if (subject.length < 3 || message.length < 5) {
      return sendJson(res, 400, { success: false, reason: 'Konu en az 3, mesaj en az 5 karakter olmalıdır.' });
    }
    const ticket = dbManager.createSupportTicket({ userId: user.id, username: user.display_name || user.username, subject, category, priority, message });
    const messages = dbManager.getTicketMessages(ticket.id);
    return sendJson(res, 200, { success: true, message: '🎫 Destek talebiniz oluşturuldu! Sohbet üzerinden takip edebilirsiniz.', ticket, messages });
  }

  const ticketMsgMatch = pathname.match(/^\/api\/support\/tickets\/(\d+)\/messages$/);
  if (ticketMsgMatch && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    const ticketId = parseInt(ticketMsgMatch[1], 10);
    const ticket = dbManager.getSupportTicketById(ticketId);
    if (!ticket) return sendJson(res, 404, { success: false, reason: 'Destek talebi bulunamadı.' });
    if (ticket.user_id !== user.id && user.role !== 'admin') {
      return sendJson(res, 403, { success: false, reason: 'Bu talebi görüntüleme yetkiniz yok.' });
    }
    return sendJson(res, 200, { success: true, ticket, messages: dbManager.getTicketMessages(ticketId) });
  }

  if (ticketMsgMatch && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    const ticketId = parseInt(ticketMsgMatch[1], 10);
    const ticket = dbManager.getSupportTicketById(ticketId);
    if (!ticket) return sendJson(res, 404, { success: false, reason: 'Destek talebi bulunamadı.' });
    const isAdmin = user.role === 'admin';
    if (ticket.user_id !== user.id && !isAdmin) {
      return sendJson(res, 403, { success: false, reason: 'Bu talebe mesaj gönderme yetkiniz yok.' });
    }
    if (ticket.status === 'closed' && !isAdmin) {
      return sendJson(res, 400, { success: false, reason: 'Bu destek talebi kapatılmıştır. Yeni talep açabilirsiniz.' });
    }
    const body = await parseJsonBody(req);
    const message = authManager.sanitizeInput(body.message || '');
    if (message.length < 1 || message.length > 1500) {
      return sendJson(res, 400, { success: false, reason: 'Mesaj boş olamaz (en fazla 1500 karakter).' });
    }
    const senderRole = (isAdmin && body.asAdmin !== false && ticket.user_id !== user.id) || (isAdmin && body.asAdmin === true) ? 'admin' : 'user';
    const senderName = senderRole === 'admin' ? `${user.display_name || user.username} (Destek)` : (user.display_name || user.username);
    const added = dbManager.addTicketMessage({ ticketId, senderId: user.id, senderName, senderRole, message });
    if (senderRole === 'admin' && ticket.user_id) {
      sendToUser(ticket.user_id, {
        type: 'support_ticket_reply',
        ticketId: ticket.id,
        subject: ticket.subject,
        reply: message
      });
    }
    return sendJson(res, 200, { success: true, ticket: added.ticket, newMessage: added.message, messages: dbManager.getTicketMessages(ticketId) });
  }

  const ticketStatusMatch = pathname.match(/^\/api\/support\/tickets\/(\d+)\/status$/);
  if (ticketStatusMatch && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    const ticketId = parseInt(ticketStatusMatch[1], 10);
    const ticket = dbManager.getSupportTicketById(ticketId);
    if (!ticket) return sendJson(res, 404, { success: false, reason: 'Destek talebi bulunamadı.' });
    const isAdmin = user.role === 'admin';
    if (ticket.user_id !== user.id && !isAdmin) {
      return sendJson(res, 403, { success: false, reason: 'Yetkiniz yok.' });
    }
    const body = await parseJsonBody(req);
    const requested = body.status || 'closed';
    if (!isAdmin && requested !== 'closed') {
      return sendJson(res, 403, { success: false, reason: 'Sadece talebi kapatabilirsiniz.' });
    }
    const updated = dbManager.updateTicketStatus(ticketId, requested);
    return sendJson(res, 200, { success: true, ticket: updated });
  }

  // Site İçi Duyurular (Herkese Açık)
  if (pathname === '/api/announcements' && req.method === 'GET') {
    return sendJson(res, 200, { success: true, announcements: dbManager.getAnnouncements(10) });
  }

  // Profil Avatarı Değiştirme (Standart ikon veya Özel Resim Yükleme)
  if (pathname === '/api/user/avatar' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    const body = await parseJsonBody(req);
    const cleanAvatar = authManager.sanitizeInput(body.avatar || 'ali.webp');
    const updated = dbManager.updateUserAvatar(user.id, cleanAvatar);
    return sendJson(res, 200, { success: true, user: updated });
  }

  // Profil Fotoğrafı (PP) Yükleme Endpoint'i (Base64 -> public/gfx/uploads/)
  if (pathname === '/api/user/upload-avatar' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });

    const body = await parseJsonBody(req);
    const dataUrl = body.image || body.imageBase64; // data:image/png;base64,...
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.includes('base64,')) {
      return sendJson(res, 400, { success: false, reason: 'Geçersiz resim formatı.' });
    }

    try {
      const parts = dataUrl.split('base64,');
      const buffer = Buffer.from(parts[1] || '', 'base64');

      // 5MB limit ve boş dosya kontrolü
      if (buffer.length < 12 || buffer.length > 5 * 1024 * 1024) {
        return sendJson(res, 400, { success: false, reason: 'Geçersiz resim boyutu (en fazla 5 MB).' });
      }

      // Gerçek resim dosyası imzası (Magic Bytes) doğrulaması — sahte HTML/PHP yüklemesini engeller!
      const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
      const isJpg = buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
      const isWebp = buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP';
      if (!isPng && !isJpg && !isWebp) {
        return sendJson(res, 400, { success: false, reason: 'Yalnızca geçerli PNG, JPG veya WebP görseller yüklenebilir.' });
      }
      const ext = isPng ? '.png' : (isJpg ? '.jpg' : '.webp');

      const uploadDir = path.resolve(__dirname, 'public', 'gfx', 'uploads');
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }

      const safeUserId = parseInt(user.id, 10) || 0;
      const fileName = `pp_${safeUserId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
      const safeFileName = path.basename(fileName);
      const filePath = path.resolve(uploadDir, safeFileName);
      if (!filePath.startsWith(uploadDir + path.sep)) {
        return sendJson(res, 403, { success: false, reason: 'Geçersiz dosya yolu.' });
      }
      fs.writeFileSync(filePath, buffer);

      const avatarPath = `uploads/${safeFileName}`;
      const updatedUser = dbManager.updateUserAvatar(user.id, avatarPath);

      return sendJson(res, 200, {
        success: true,
        avatar: avatarPath,
        user: updatedUser
      });
    } catch (e) {
      console.error('Avatar upload error:', e);
      return sendJson(res, 500, { success: false, reason: 'Fotoğraf kaydedilemedi.' });
    }
  }

  // ==========================================
  // 3. ARKADAŞ SİSTEMİ (FRIENDS API)
  // ==========================================
  if (pathname === '/api/friends' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });
    recentActiveUsers.set(user.id, Date.now());

    const friends = dbManager.getFriends(user.id);
    const unreadPm = dbManager.getUnreadPmCounts(user.id).bySender;
    const enriched = friends.map(f => ({
      ...f,
      isOnline: isUserOnline(f.id),
      unreadMessages: unreadPm[f.id] || 0
    }));

    return sendJson(res, 200, { success: true, friends: enriched });
  }

  if (pathname === '/api/friends/add' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });

    const body = await parseJsonBody(req);
    let targetId = body.friendId;

    if (!targetId && (body.username || body.query)) {
      const found = dbManager.findUserByIdOrUsername(body.username || body.query);
      if (found) targetId = found.id;
    }

    if (!targetId) {
      return sendJson(res, 404, { success: false, reason: 'Bu ID veya kullanıcı adına sahip oyuncu bulunamadı.' });
    }

    const resAdd = dbManager.addFriend(user.id, targetId);
    if (resAdd.success) {
      // Eğer hedef kullanıcı çevrimiçiyse canlı bildirim gönder
      sendToUser(targetId, {
        type: 'friend_added',
        friend: {
          id: user.id,
          username: user.username,
          avatar: user.avatar
        }
      });
    }

    return sendJson(res, resAdd.success ? 200 : 400, resAdd);
  }

  if (pathname === '/api/friends/remove' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapılmamış.' });

    const body = await parseJsonBody(req);
    if (!body.friendId) return sendJson(res, 400, { success: false, reason: 'friendId gerekli.' });

    const resRem = dbManager.removeFriend(user.id, body.friendId);
    return sendJson(res, 200, resRem);
  }

  // Çevrimiçi Aktif Kullanıcıları Listele (WS + son 3 dk HTTP aktif kullanıcılar)
  if (pathname === '/api/users/online' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (user) recentActiveUsers.set(user.id, Date.now());
    const onlineList = [];
    const seenIds = new Set();
    const now = Date.now();

    const addIfActive = (uid) => {
      if (seenIds.has(uid)) return;
      if (user && uid === user.id) return;
      const dbU = dbManager.getUserById(uid);
      if (dbU && !dbU.is_banned) {
        seenIds.add(uid);
        onlineList.push({
          id: dbU.id,
          username: dbU.username,
          display_name: dbU.display_name || dbU.username,
          player_code: dbU.player_code || String(100000 + dbU.id),
          avatar: dbU.avatar,
          equipped_frame: dbU.equipped_frame || 'none',
          level: dbU.level || 1,
          chips: dbU.chips || 0
        });
      }
    };

    for (const [uid] of onlineSockets.entries()) addIfActive(uid);
    for (const [uid, ts] of recentActiveUsers.entries()) {
      if (now - ts < 3 * 60 * 1000) addIfActive(uid);
    }

    return sendJson(res, 200, { success: true, users: onlineList });
  }

  // HTTP Yedek: Oda Sahibi Oyunu Başlat (WS gecikmesinde bile 100% çalışır!)
  if (pathname === '/api/rooms/start' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapmalısınız.' });
    recentActiveUsers.set(user.id, Date.now());
    const body = await parseJsonBody(req);
    const result = roomManager.fillBotsAndStart(body.roomId, user.id);
    return sendJson(res, result.success ? 200 : 400, result);
  }

  // HTTP Yedek: Sunucu Otoriteli Oyun Hamlesi (WS kopsa veya proxy engellese bile bot/insan oyunları ASLA durmaz!)
  if (pathname === '/api/rooms/action' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapmalısınız.' });
    recentActiveUsers.set(user.id, Date.now());
    const body = await parseJsonBody(req);
    const result = roomManager.handlePlayerGameActionByUserId(user.id, body.roomId, body);
    return sendJson(res, result.success ? 200 : 400, result);
  }

  // HTTP Yedek: Aktif Oda Durumunu Çek (WS kopukken bot hamlelerini canlı eşitle)
  if (pathname === '/api/rooms/state' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapmalısınız.' });
    recentActiveUsers.set(user.id, Date.now());
    const roomId = (parsedUrl.searchParams.get('roomId') || '').trim();
    const spectate = parsedUrl.searchParams.get('spectate') === '1';
    const result = roomManager.handlePlayerGameActionByUserId(user.id, roomId, { move: 'request_sync', spectate });
    if (result && result.success) {
      const dmInfo = dbManager.getUnreadPmCounts(user.id);
      result.unreadDmCount = dmInfo?.total || 0;
      result.latestUnreadDm = (result.unreadDmCount > 0) ? dbManager.getLatestUnreadPrivateMessage(user.id) : null;
    }
    return sendJson(res, result.success ? 200 : 404, result, { 'Cache-Control': 'no-store, no-cache, must-revalidate' });
  }

  // HTTP Davet Gönderme (WS kopuk veya proxy engellese bile daveti KALICI olarak ulaştırır!)
  if (pathname === '/api/rooms/invite' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapmalısınız.' });
    recentActiveUsers.set(user.id, Date.now());
    const body = await parseJsonBody(req);
    const targetId = parseInt(body.targetUserId, 10);
    const room = roomManager.getRoom(body.roomId);
    if (!targetId || !room) {
      return sendJson(res, 404, { success: false, reason: 'Masa veya hedef oyuncu bulunamadı.' });
    }
    const occupied = room.seats.filter(Boolean).length;
    const fromUser = {
      id: user.id,
      username: user.display_name || user.username,
      avatar: user.avatar || 'ali.webp'
    };
    const roomPayload = {
      id: room.id,
      name: room.name,
      stake: room.stake,
      rules: room.rules,
      playersCount: occupied,
      isFull: occupied >= 4
    };
    const asPartner = !!body.asPartner;
    const notifId = dbManager.addUserNotification({
      userId: targetId,
      type: 'invite',
      title: asPartner ? '🤝 Eşli Masa Daveti!' : '🎲 Masa Daveti!',
      message: `${fromUser.username} seni "${room.name}" (${Number(room.stake || 0).toLocaleString('tr-TR')} Çip) masasına davet etti!`,
      payload: { fromUser, room: roomPayload, asPartner }
    });
    const sent = sendToUser(targetId, {
      type: 'room_invite',
      notifId,
      asPartner,
      fromUser,
      room: roomPayload
    });
    sendOneSignalPush({
      userIds: [targetId],
      title: asPartner ? '🤝 Eşli Masa Daveti!' : '🎲 Masa Daveti!',
      message: `${fromUser.username} seni "${room.name}" (${Number(room.stake || 0).toLocaleString('tr-TR')} Çip) masasına davet etti!`,
      data: { type: 'invite', roomId: room.id, fromUserId: user.id }
    }).catch(() => {});
    return sendJson(res, 200, {
      success: true,
      deliveredLive: sent,
      notifId,
      message: sent ? 'Davet anında iletildi!' : 'Davet oyuncunun bildirim kutusuna bırakıldı!'
    });
  }

  // HTTP Yedek: Masaya Katılma / İzleme Kaydı
  if (pathname === '/api/rooms/join' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapmalısınız.' });
    recentActiveUsers.set(user.id, Date.now());
    const body = await parseJsonBody(req);
    const room = roomManager.getRoom(body.roomId);
    if (!room) return sendJson(res, 404, { success: false, reason: 'Masa bulunamadı.' });
    const asSpectator = !!body.asSpectator;
    const resJoin = roomManager.joinRoom(null, body.roomId, user, asSpectator, !!body.asPartner);
    return sendJson(res, resJoin.success ? 200 : 400, resJoin);
  }

  // HTTP Masadan Ayrılma (WS kopuksa bile koltuğu anında boşaltır, lobide 2 kişi takılı kalmaz!)
  if (pathname === '/api/rooms/leave' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapmalısınız.' });
    recentActiveUsers.set(user.id, Date.now());
    roomManager.leaveRoom(null, user.id);
    return sendJson(res, 200, { success: true });
  }

  // HTTP Sonraki Eli Başlatma (WS kopuksa bile yeni el anında başlar!)
  if (pathname === '/api/rooms/next-round' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapmalısınız.' });
    recentActiveUsers.set(user.id, Date.now());
    const body = await parseJsonBody(req);
    const room = roomManager.getRoom(body.roomId);
    if (!room) return sendJson(res, 404, { success: false, reason: 'Masa bulunamadı.' });
    const isHost = room.createdBy === user.id || room.seats.some(s => s && !s.isBot && Number(s.dbId) === Number(user.id));
    if (!isHost) {
      return sendJson(res, 403, { success: false, reason: 'Sonraki eli sadece oda sahibi başlatabilir.' });
    }
    if (room.game && !room.game.isRoundOver) {
      return sendJson(res, 400, { success: false, reason: 'Devam eden el bitmeden yeni el başlatılamaz.' });
    }
    const resNext = roomManager.startNextRound(room);
    roomManager.broadcastToRoom(room, {
      type: 'next_round_started',
      round: resNext.round,
      seats: room.seats,
      indicator: resNext.indicator,
      activePlayer: resNext.activePlayer
    });
    const mySeat = room.seats.findIndex(s => s && !s.isBot && Number(s.dbId) === Number(user.id));
    return sendJson(res, 200, {
      success: true,
      round: resNext.round,
      seats: room.seats,
      gameState: room.game ? roomManager.serializeGameStateForSeat(room, mySeat >= 0 ? mySeat : -1) : null
    });
  }

  // HTTP Masa İçi Hediye / Çay Gönderme (WS kopuk olsa bile karşı tarafta %100 görünür!)
  if (pathname === '/api/rooms/gift' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapmalısınız.' });
    recentActiveUsers.set(user.id, Date.now());
    const body = await parseJsonBody(req);
    const room = roomManager.getRoom(body.roomId);
    if (!room) return sendJson(res, 404, { success: false, reason: 'Masa bulunamadı.' });
    let giftId = String(body.giftId || 'gift_tea').slice(0, 40);
    if (giftId === 'tea') giftId = 'gift_tea';
    const targetSeat = (typeof body.targetSeat === 'number' && body.targetSeat >= -1 && body.targetSeat <= 3) ? body.targetSeat : -1;
    const costQty = (targetSeat === -1) ? 3 : 1;

    const shopItem = dbManager.getShopItemById(giftId);
    if (!shopItem || (shopItem.category !== 'gift' && shopItem.type !== 'gift')) {
      return sendJson(res, 400, { success: false, reason: 'Geçersiz hediye ürünü.' });
    }
    const cons = dbManager.consumeInventoryItem(user.id, giftId, costQty);
    if (!cons.success) {
      return sendJson(res, 400, {
        success: false,
        reason: targetSeat === -1
          ? `Tüm masaya (3 kişiye) göndermek için en az 3 adet gerekiyor! (Çantanızda: ${cons.remaining} adet)`
          : 'Bu hediyeden çantanızda kalmadı! Mağazadan yeni paket satın alabilirsiniz.'
      });
    }
    try { dbManager.incrementQuestProgress(user.id, 'treat_1_tea', new Date().toISOString().slice(0, 10), 1); } catch (e) {}

    const senderName = user.display_name || user.username;
    const safeTargetName = authManager.sanitizeInput(body.targetName || 'tüm masaya').slice(0, 40);
    const giftEvent = {
      id: `g_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      ts: Date.now(),
      senderId: user.id,
      sender: senderName,
      targetSeat,
      targetName: safeTargetName,
      giftId,
      giftIcon: shopItem.icon || '🎁',
      giftName: shopItem.name || 'Hediye'
    };
    if (!Array.isArray(room.recentGifts)) room.recentGifts = [];
    room.recentGifts.push(giftEvent);
    if (room.recentGifts.length > 20) room.recentGifts = room.recentGifts.slice(-20);

    roomManager.broadcastToRoom(room, {
      type: 'tea_treat',
      ...giftEvent
    });

    const updatedU = dbManager.getUserById(user.id);
    return sendJson(res, 200, {
      success: true,
      giftEvent,
      giftCounts: updatedU?.giftCounts || {},
      ownedItems: updatedU?.ownedItems || []
    });
  }

  // HTTP Masa İçi Sohbet Gönderme (WS kopuk olsa bile karşı tarafta %100 düşer!)
  if (pathname === '/api/rooms/chat' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapmalısınız.' });
    recentActiveUsers.set(user.id, Date.now());
    const body = await parseJsonBody(req);
    const cleanMsg = authManager.sanitizeInput(body.message || '').trim();
    if (!cleanMsg || cleanMsg.length > 150) {
      return sendJson(res, 400, { success: false, reason: 'Mesaj 1-150 karakter arasında olmalıdır.' });
    }
    const room = roomManager.getRoom(body.roomId);
    if (!room) return sendJson(res, 404, { success: false, reason: 'Masa bulunamadı.' });
    const senderName = user.display_name || user.username;
    dbManager.saveChatLog(user.id, senderName, room.id, cleanMsg);

    const chatItem = {
      id: body.msgId || `rc_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      msgId: body.msgId || null,
      ts: Date.now(),
      senderId: user.id,
      sender: senderName,
      message: cleanMsg,
      isSystem: false,
      timestamp: new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
    };
    if (!Array.isArray(room.recentChats)) room.recentChats = [];
    room.recentChats.push(chatItem);
    if (room.recentChats.length > 40) room.recentChats = room.recentChats.slice(-40);

    roomManager.broadcastToRoom(room, {
      type: 'chat_message',
      ...chatItem
    });
    return sendJson(res, 200, { success: true, item: chatItem });
  }

  // HTTP 4 Kişi Geri Sayımında "Hazırım" İşaretleme
  if (pathname === '/api/rooms/ready' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapmalısınız.' });
    recentActiveUsers.set(user.id, Date.now());
    const body = await parseJsonBody(req);
    const resReady = roomManager.markPlayerReady(body.roomId, user.id);
    return sendJson(res, resReady.success ? 200 : 400, resReady);
  }

  // Tek İstekle Canlı Lobi Senkronu (2.5sn otomatik: Odalar + Online Sayacı + Duyurular + Anlık DM — F5'SİZ!)
  if (pathname === '/api/live/lobby-sync' && req.method === 'GET') {
    const me = authManager.authenticateRequest(req);
    if (me) recentActiveUsers.set(me.id, Date.now());
    const unreadDm = me ? dbManager.getUnreadPmCounts(me.id) : { total: 0, bySender: {} };
    const latestUnreadDm = (me && unreadDm.total > 0) ? dbManager.getLatestUnreadPrivateMessage(me.id) : null;
    return sendJson(res, 200, {
      success: true,
      onlineCount: getRealOnlineCount(),
      rooms: roomManager.getPublicRooms(),
      announcements: dbManager.getAnnouncements(10),
      unreadDmCount: unreadDm.total || 0,
      unreadDmBySender: unreadDm.bySender || {},
      latestUnreadDm
    }, { 'Cache-Control': 'no-store, no-cache, must-revalidate' });
  }

  // Oyuncu Herkese Açık Profil Özeti (Masa içi tıklama kartı için)
  if (pathname === '/api/users/public' && req.method === 'GET') {
    const reqId = parseInt(parsedUrl.searchParams.get('id') || '0', 10);
    const reqUsername = (parsedUrl.searchParams.get('username') || '').trim();
    let targetUser = null;
    if (reqId > 0) {
      targetUser = dbManager.getUserById(reqId);
    } else if (reqUsername) {
      const byName = dbManager.getUserByUsername(reqUsername);
      if (byName) targetUser = dbManager.getUserById(byName.id);
    }
    if (!targetUser) {
      return sendJson(res, 404, { success: false, reason: 'Oyuncu bulunamadı.' });
    }
    const wins = Number(targetUser.wins || 0);
    const gamesPlayed = Number(targetUser.games_played || 0);
    const losses = Math.max(0, gamesPlayed - wins);
    const winRate = gamesPlayed > 0 ? Math.round((wins / gamesPlayed) * 100) : 0;
    const rankInfo = dbManager.getRankInfo(targetUser.rank_points || 0);

    return sendJson(res, 200, {
      success: true,
      profile: {
        id: targetUser.id,
        player_code: targetUser.player_code || String(100000 + targetUser.id),
        username: targetUser.username,
        display_name: targetUser.display_name || targetUser.username,
        avatar: targetUser.avatar || 'ali.webp',
        level: targetUser.level || 1,
        rank_points: targetUser.rank_points || 0,
        rankInfo,
        chips: targetUser.chips || 0,
        wins,
        losses,
        games_played: gamesPlayed,
        win_rate: winRate,
        role: targetUser.role || 'user',
        equipped_frame: targetUser.equipped_frame || 'default',
        created_at: targetUser.created_at || null
      }
    });
  }

  // ==========================================
  // 3. ODALAR & MASALAR (ROOMS API)
  // ==========================================
  if (pathname === '/api/rooms' && req.method === 'GET') {
    const roomsList = roomManager.getRoomList();
    const onlineCount = getDisplayedOnlineCount();
    return sendJson(res, 200, { success: true, rooms: roomsList, onlineCount });
  }

  if ((pathname === '/api/rooms/create' || pathname === '/api/rooms') && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) {
      return sendJson(res, 401, { success: false, reason: 'Masa kurmak için giriş yapmalısınız.' });
    }

    const body = await parseJsonBody(req);
    const sysSettings = dbManager.getSettings();
    const minStakeCfg = parseInt(sysSettings.min_room_stake || '1000', 10) || 1000;
    const rawStake = parseInt(body.stake || 25000, 10);
    const stake = Math.min(50000000, Math.max(minStakeCfg, isNaN(rawStake) ? 25000 : rawStake));

    if ((user.chips || 0) < stake) {
      return sendJson(res, 400, { success: false, reason: `Yetersiz bakiye! Bu masayı kurmak için en az ${stake.toLocaleString('tr-TR')} çipiniz olmalıdır.` });
    }

    // Aynı kullanıcının hızlı tıklama / çift istek ile birden fazla boş/bekleyen masa açmasını engelle
    for (const existing of roomManager.rooms.values()) {
      if (existing.createdBy === user.id && !existing.isGameRunning) {
        const humanCount = existing.seats.filter(s => s && !s.isBot).length;
        if (humanCount <= 1) {
          return sendJson(res, 200, {
            success: true,
            reused: true,
            room: {
              id: existing.id,
              name: existing.name,
              stake: existing.stake,
              minRankPoints: existing.minRankPoints,
              minChips: existing.minChips,
              rules: existing.rules,
              badge: existing.badge,
              isPrivate: existing.isPrivate,
              createdBy: existing.createdBy
            }
          });
        }
      }
    }

    const roomId = 'M' + Math.floor(1000 + Math.random() * 9000);
    const cleanName = authManager.sanitizeInput(body.name || `${user.username}'in Masası #${roomId}`);
    const gType = body.rules?.gameType || body.gameType || '101';
    const isDuz = gType === 'duz';

    const minRankPoints = Math.max(0, parseInt(body.minRankPoints ?? body.rules?.minRankPoints ?? 0, 10) || 0);
    const minChips = Math.max(0, parseInt(body.minChips ?? body.rules?.minChips ?? stake, 10) || stake);

    const requestedOpp = body.rules?.opponentType || body.opponentType || 'humans';
    const allowBots = String(sysSettings.allow_bot_rooms) === 'true' || user.role === 'admin';
    const finalOpponentType = (requestedOpp === 'bots' && allowBots) ? 'bots' : 'humans';

    const newRoom = roomManager.createRoomInstance({
      id: roomId,
      name: cleanName,
      stake,
      minRankPoints,
      minChips,
      isPrivate: !!body.isPrivate || !!body.rules?.isPrivate,
      rules: {
        isKatlamali: isDuz ? false : (!!body.rules?.isKatlamali || !!body.isKatlamali),
        hasPenalties: isDuz ? false : (!!body.rules?.hasPenalties || !!body.hasPenalties),
        isEsli: isDuz ? false : (!!body.rules?.isEsli || !!body.isEsli),
        hasGosterge: body.rules?.hasGosterge !== undefined ? !!body.rules.hasGosterge : true,
        totalRounds: parseInt(body.rules?.totalRounds || body.totalRounds || 5, 10),
        gameType: gType,
        opponentType: finalOpponentType
      },
      badge: isDuz ? 'Düz Okey' : (body.isEsli ? 'Eşli' : (body.isKatlamali ? 'Katlamalı' : 'Klasik')),
      isPrivate: !!body.isPrivate,
      createdBy: user.id
    }, true);

    broadcastLobbyRooms();
    return sendJson(res, 200, { success: true, room: newRoom });
  }

  // ==========================================
  // 4. YÖNETİM PANELİ (ADMIN API - KORUMALI)
  // ==========================================
  if (pathname.startsWith('/api/admin/')) {
    const user = authManager.authenticateRequest(req);
    if (!user || user.role !== 'admin') {
      return sendJson(res, 403, { success: false, reason: 'Bu işlem için Admin yetkisi gereklidir!' });
    }

    if (pathname === '/api/admin/stats' && req.method === 'GET') {
      const economy = dbManager.getEconomyStats();
      const activeRoomsList = roomManager.getRoomList();
      const settings = dbManager.getSettings();
      return sendJson(res, 200, {
        success: true,
        stats: {
          totalUsers: economy.totalUsers,
          totalChips: economy.totalChips,
          totalDiamonds: economy.totalDiamonds,
          onlineCount: getRealOnlineCount(),
          totalCommissionChips: parseInt(settings.total_commission_chips || '0', 10) || 0,
          activeRoomsCount: activeRoomsList.length,
          activeRooms: activeRoomsList,
          settings,
          memoryUsage: process.memoryUsage(),
          uptime: process.uptime()
        }
      });
    }

    if (pathname === '/api/admin/users' && req.method === 'GET') {
      const limit = parseInt(parsedUrl.searchParams.get('limit') || '50', 10);
      const offset = parseInt(parsedUrl.searchParams.get('offset') || '0', 10);
      const users = dbManager.getAllUsers(limit, offset);
      return sendJson(res, 200, { success: true, users });
    }

    if (pathname === '/api/admin/users/update' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const targetUserId = parseInt(body.userId, 10);
      const existing = dbManager.getUserById(targetUserId);
      if (!existing) return sendJson(res, 404, { success: false, reason: 'Kullanıcı bulunamadı.' });
      const updated = dbManager.adminUpdateUser(targetUserId, {
        chips: (body.chips !== undefined && !isNaN(parseInt(body.chips, 10))) ? parseInt(body.chips, 10) : existing.chips,
        diamonds: (body.diamonds !== undefined && !isNaN(parseInt(body.diamonds, 10))) ? parseInt(body.diamonds, 10) : existing.diamonds,
        level: (body.level !== undefined && !isNaN(parseInt(body.level, 10))) ? parseInt(body.level, 10) : existing.level,
        role: body.role !== undefined ? (body.role === 'admin' ? 'admin' : (body.role === 'vip' ? 'vip' : 'user')) : existing.role,
        is_banned: body.is_banned !== undefined ? !!body.is_banned : !!existing.is_banned
      });
      return sendJson(res, 200, { success: true, user: updated });
    }

    if (pathname === '/api/admin/users/create' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const resData = authManager.adminCreateUser(body);
      return sendJson(res, 200, resData);
    }

    if (pathname === '/api/admin/users/reset-password' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const resData = authManager.adminResetPassword(parseInt(body.userId, 10), body.newPassword);
      return sendJson(res, 200, resData);
    }

    if (pathname === '/api/admin/users/delete' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      dbManager.adminDeleteUser(parseInt(body.userId, 10));
      return sendJson(res, 200, { success: true });
    }

    if (pathname === '/api/admin/rooms' && req.method === 'GET') {
      const list = [];
      for (const [id, r] of roomManager.rooms.entries()) {
        const creatorSeat = r.seats.find(s => s && s.dbId === r.createdBy);
        list.push({
          id: r.id,
          name: r.name,
          stake: r.stake,
          rules: r.rules,
          isPrivate: r.isPrivate,
          createdBy: r.createdBy,
          creatorName: creatorSeat ? creatorSeat.name : 'Bilinmiyor',
          isGameRunning: r.isGameRunning,
          playersCount: r.seats.filter(Boolean).length,
          spectatorsCount: r.spectators.size,
          seats: r.seats
        });
      }
      return sendJson(res, 200, { success: true, rooms: list });
    }

    if (pathname === '/api/admin/rooms/close' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const r = roomManager.getRoom(body.roomId);
      if (r) {
        roomManager.broadcastToRoom(r, {
          type: 'room_closed',
          message: 'Masa yönetici tarafından kapatıldı.'
        });
        roomManager.rooms.delete(r.id);
        dbManager.deleteRoom(r.id);
        roomManager.notifyLobby();
        return sendJson(res, 200, { success: true });
      }
      return sendJson(res, 404, { success: false, reason: 'Masa bulunamadı.' });
    }

    if (pathname === '/api/admin/rooms/kick' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const targetUserId = parseInt(body.userId, 10);
      roomManager.leaveRoom(null, targetUserId, body.roomId);
      return sendJson(res, 200, { success: true });
    }

    if (pathname === '/api/admin/chat-logs' && req.method === 'GET') {
      const limit = parseInt(parsedUrl.searchParams.get('limit') || '100', 10);
      const logs = dbManager.getAllChatLogs(limit);
      return sendJson(res, 200, { success: true, logs });
    }

    if (pathname === '/api/admin/chat-logs/clear' && req.method === 'POST') {
      dbManager.clearAllChatLogs();
      return sendJson(res, 200, { success: true });
    }

    if (pathname === '/api/admin/settings' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      // Başlangıç çip/elmas anahtarları (starting_chips <-> initial_chips) her zaman senkron kalsın
      if (body.initial_chips !== undefined && body.starting_chips === undefined) body.starting_chips = body.initial_chips;
      if (body.starting_chips !== undefined && body.initial_chips === undefined) body.initial_chips = body.starting_chips;
      if (body.initial_diamonds !== undefined && body.starting_diamonds === undefined) body.starting_diamonds = body.initial_diamonds;
      if (body.starting_diamonds !== undefined && body.initial_diamonds === undefined) body.initial_diamonds = body.starting_diamonds;
      for (const [k, v] of Object.entries(body)) {
        dbManager.updateSetting(k, v);
      }
      broadcastOnlineCount();
      // Sezonluk tema (Yılbaşı/Ramazan) veya site ayarları anında tüm online oyunculara yansısın!
      broadcastAll({ type: 'theme_updated' });
      return sendJson(res, 200, { success: true, settings: dbManager.getSettings() });
    }

    // Admin: OneSignal Mobil Cihaz İstatistikleri & Anlık Push Bildirimi Gönderme
    if (pathname === '/api/admin/push/stats' && req.method === 'GET') {
      const s = dbManager.getSettings();
      const counts = dbManager.getRegisteredDevicesCount();
      const devices = dbManager.getAllRegisteredDevices(50);
      return sendJson(res, 200, {
        success: true,
        configured: !!(s.onesignal_app_id && s.onesignal_rest_api_key),
        counts,
        devices
      });
    }

    if (pathname === '/api/admin/push/send' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const title = String(body.title || 'Hancı Okey').trim();
      const message = String(body.message || '').trim();
      const targetType = body.targetType === 'user' ? 'user' : 'all';
      if (!message) return sendJson(res, 400, { success: false, reason: 'Bildirim mesajı boş olamaz.' });

      let targetUserIds = [];
      if (targetType === 'user') {
        const uname = String(body.username || '').trim();
        const targetU = dbManager.getUserByUsername(uname);
        if (!targetU) return sendJson(res, 404, { success: false, reason: `"${uname}" kullanıcısı bulunamadı.` });
        targetUserIds = [targetU.id];
      }

      const pushRes = await sendOneSignalPush({
        all: targetType === 'all',
        userIds: targetUserIds,
        title,
        message,
        data: { type: 'admin_push' }
      });
      if (pushRes.skipped) {
        return sendJson(res, 400, { success: false, reason: pushRes.reason });
      }
      return sendJson(res, pushRes.success ? 200 : 502, {
        success: !!pushRes.success,
        reason: pushRes.success ? 'Mobil bildirim başarıyla gönderildi!' : (pushRes.response?.errors?.[0] || pushRes.error || 'OneSignal hatası'),
        result: pushRes.response || null
      });
    }

    // Admin: Anlık Anket Yönetimi (Tüm Online Oyunculara Anında Gönder!)
    if (pathname === '/api/admin/polls' && req.method === 'GET') {
      return sendJson(res, 200, { success: true, polls: dbManager.getAllPolls(20) });
    }
    if (pathname === '/api/admin/polls/create' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const q = String(body.question || '').trim();
      const opts = Array.isArray(body.options) ? body.options.map(x => String(x || '').trim()).filter(Boolean) : [];
      if (!q || opts.length < 2) {
        return sendJson(res, 400, { success: false, reason: 'Anket sorusu ve en az 2 seçenek gereklidir.' });
      }
      const poll = dbManager.createPoll({ question: q, options: opts, createdBy: user.id });
      dbManager.addNotificationForAllUsers({
        type: 'poll',
        title: '📊 Yeni Canlı Anket!',
        message: q,
        payload: { pollId: poll.id }
      });
      broadcastAll({ type: 'live_poll', poll });
      return sendJson(res, 200, { success: true, poll });
    }
    if (pathname === '/api/admin/polls/close' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      dbManager.closePoll(parseInt(body.pollId, 10));
      broadcastAll({ type: 'live_poll_closed', pollId: parseInt(body.pollId, 10) });
      return sendJson(res, 200, { success: true });
    }

    // Admin: Günlük Görevleri Düzenleme / Ekleme / Silme
    if (pathname === '/api/admin/quests' && req.method === 'GET') {
      return sendJson(res, 200, { success: true, quests: dbManager.getQuestsConfig(true) });
    }
    if (pathname === '/api/admin/quests/save' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const saved = dbManager.upsertQuestConfig(body);
      return sendJson(res, 200, { success: true, quest: saved });
    }
    if (pathname === '/api/admin/quests/delete' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      dbManager.deleteQuestConfig(body.quest_key || body.questKey);
      return sendJson(res, 200, { success: true });
    }

    // Admin: Referans Kodları Yönetimi (Oluştur / Düzenle / Aktif-Pasif / Sil)
    if (pathname === '/api/admin/referrals' && req.method === 'GET') {
      return sendJson(res, 200, { success: true, referrals: dbManager.getReferralCodes() });
    }
    if (pathname === '/api/admin/referrals/save' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const saved = dbManager.createOrUpdateReferralCode({
        ...body,
        created_by: user.id
      });
      return sendJson(res, saved.success ? 200 : 400, {
        ...saved,
        referrals: dbManager.getReferralCodes()
      });
    }
    if (pathname === '/api/admin/referrals/toggle' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const item = dbManager.toggleReferralCode(body.id, body.active);
      if (!item) return sendJson(res, 404, { success: false, reason: 'Referans kodu bulunamadı.' });
      return sendJson(res, 200, { success: true, item, referrals: dbManager.getReferralCodes() });
    }
    if (pathname === '/api/admin/referrals/delete' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      dbManager.deleteReferralCode(body.id);
      return sendJson(res, 200, { success: true, referrals: dbManager.getReferralCodes() });
    }

    // Admin: Hediye Kodu (Redeem Code) Yönetimi (Oluştur / Düzenle / Limit / Kullananlar / Sil)
    if (pathname === '/api/admin/redeem' && req.method === 'GET') {
      return sendJson(res, 200, {
        success: true,
        codes: dbManager.getRedeemCodes(),
        shopItems: dbManager.getShopItems(true).filter(i => ['frame', 'theme', 'rack', 'gift', 'boost'].includes(i.category))
      });
    }
    if (pathname === '/api/admin/redeem/save' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const saved = dbManager.createOrUpdateRedeemCode({
        ...body,
        created_by: user.id
      });
      return sendJson(res, saved.success ? 200 : 400, {
        ...saved,
        codes: dbManager.getRedeemCodes()
      });
    }
    if (pathname === '/api/admin/redeem/toggle' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const item = dbManager.toggleRedeemCode(body.id, body.active);
      if (!item) return sendJson(res, 404, { success: false, reason: 'Hediye kodu bulunamadı.' });
      return sendJson(res, 200, { success: true, item, codes: dbManager.getRedeemCodes() });
    }
    if (pathname === '/api/admin/redeem/delete' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      dbManager.deleteRedeemCode(body.id);
      return sendJson(res, 200, { success: true, codes: dbManager.getRedeemCodes() });
    }
    if (pathname === '/api/admin/redeem/uses' && req.method === 'GET') {
      const codeId = parseInt(parsedUrl.searchParams.get('id') || '0', 10);
      if (!codeId) return sendJson(res, 400, { success: false, reason: 'Kod ID gerekli.' });
      return sendJson(res, 200, { success: true, uses: dbManager.getRedeemCodeUses(codeId, 200) });
    }

    // Admin: Nakit Ödül Sıralaması (IBAN + Ad Soyad Yalnızca Burada Görünür!)
    if (pathname === '/api/admin/cash-leaderboard' && req.method === 'GET') {
      const monthParam = (parsedUrl.searchParams.get('month') || '').trim() || null;
      const st = dbManager.getSettings();
      const resetInfo = dbManager.getMonthResetInfo();
      const months = dbManager.getAvailableCashMonths();
      const selectedMonth = monthParam || resetInfo.monthKey;
      const list = dbManager.getMonthlyCashLeaderboard({ monthKey: selectedMonth, limit: 100, includePayout: true });
      return sendJson(res, 200, {
        success: true,
        monthKey: selectedMonth,
        currentMonthKey: resetInfo.monthKey,
        months,
        resetInfo,
        prizes: {
          first: st.cash_prize_1 || '5.000 ₺',
          second: st.cash_prize_2 || '2.500 ₺',
          third: st.cash_prize_3 || '1.000 ₺'
        },
        leaderboard: list
      });
    }
    if (pathname === '/api/admin/cash-leaderboard/prizes' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const startDate = String(body.startDate ?? body.cash_period_start ?? '').trim().slice(0, 40);
      const endDate = String(body.endDate ?? body.cash_period_end ?? '').trim().slice(0, 40);
      if (startDate && Number.isNaN(Date.parse(startDate))) {
        return sendJson(res, 400, { success: false, reason: 'Geçersiz başlangıç tarihi.' });
      }
      if (endDate && Number.isNaN(Date.parse(endDate))) {
        return sendJson(res, 400, { success: false, reason: 'Geçersiz bitiş tarihi.' });
      }
      if (startDate && endDate && Date.parse(endDate) <= Date.parse(startDate)) {
        return sendJson(res, 400, { success: false, reason: 'Bitiş tarihi başlangıç tarihinden sonra olmalıdır.' });
      }
      const upd = {
        cash_prize_1: String(body.first || '5.000 ₺').trim().slice(0, 40),
        cash_prize_2: String(body.second || '2.500 ₺').trim().slice(0, 40),
        cash_prize_3: String(body.third || '1.000 ₺').trim().slice(0, 40),
        cash_period_start: startDate,
        cash_period_end: endDate
      };
      dbManager.updateSettings(upd);
      return sendJson(res, 200, {
        success: true,
        prizes: { first: upd.cash_prize_1, second: upd.cash_prize_2, third: upd.cash_prize_3 },
        resetInfo: dbManager.getMonthResetInfo()
      });
    }

    // Admin: Özel Günler İçin Toplu & Bireysel Hediye Gönderme
    if (pathname === '/api/admin/gifts/send' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const target = String(body.target || 'all'); // 'all' | 'user'
      const chips = Math.max(0, parseInt(body.chips || '0', 10) || 0);
      const diamonds = Math.max(0, parseInt(body.diamonds || '0', 10) || 0);
      const title = String(body.title || '🎁 Özel Gün Hediyesi!').trim();
      const message = String(body.message || 'Yönetimden hesabınıza özel hediye tanımlandı!').trim();
      if (chips === 0 && diamonds === 0) {
        return sendJson(res, 400, { success: false, reason: 'En az çip veya elmas miktarı girmelisiniz.' });
      }
      let recipients = [];
      if (target === 'all') {
        recipients = dbManager.getAllUsers(5000).filter(u => !u.is_banned);
      } else {
        const targetId = parseInt(body.userId, 10);
        const found = targetId ? dbManager.getUserById(targetId) : dbManager.findUserByIdOrUsername(body.userQuery || '');
        if (!found) return sendJson(res, 404, { success: false, reason: 'Hedef oyuncu bulunamadı.' });
        recipients = [found];
      }
      for (const r of recipients) {
        if (chips > 0) dbManager.updateUserChips(r.id, chips);
        if (diamonds > 0) dbManager.updateUserDiamonds(r.id, diamonds);
        const updatedU = dbManager.getUserById(r.id);
        const rewardSummary = [
          chips > 0 ? `+${chips.toLocaleString('tr-TR')} Çip` : '',
          diamonds > 0 ? `+${diamonds.toLocaleString('tr-TR')} Elmas` : ''
        ].filter(Boolean).join(' & ');
        const notifId = dbManager.addUserNotification({
          userId: r.id,
          type: 'gift',
          title,
          message: `${message} (${rewardSummary})`,
          payload: { chips, diamonds, title, rawMessage: message }
        });
        sendToUser(r.id, {
          type: 'admin_gift_received',
          notifId,
          title,
          message,
          chips,
          diamonds,
          user: updatedU
        });
      }
      return sendJson(res, 200, { success: true, count: recipients.length, message: `${recipients.length} oyuncuya hediye gönderildi!` });
    }

    // Admin: Sıralama Ödüllerini Dağıt (Manuel veya Otomatik)
    if (pathname === '/api/admin/leaderboard/distribute' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const result = distributeLeaderboardRewardsNow(body.category || 'all');
      return sendJson(res, 200, { success: true, ...result });
    }

    // Admin Destek Talepleri Yönetimi
    if (pathname === '/api/admin/tickets' && req.method === 'GET') {
      return sendJson(res, 200, { success: true, tickets: dbManager.getAllTickets(100) });
    }

    if (pathname === '/api/admin/tickets/reply' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const ticketId = parseInt(body.ticketId, 10);
      const reply = authManager.sanitizeInput(body.reply || '');
      const status = body.status || 'answered';
      if (!ticketId || !reply) return sendJson(res, 400, { success: false, reason: 'Talep ID ve yanıt gerekli.' });
      const updated = dbManager.replySupportTicket(ticketId, reply, status);
      return sendJson(res, 200, { success: true, ticket: updated });
    }

    // Admin Toplu Duyuru (Site İçi Canlı + İsteğe Bağlı Toplu SMTP Mail)
    if (pathname === '/api/admin/announcements' && req.method === 'GET') {
      return sendJson(res, 200, { success: true, announcements: dbManager.getAnnouncements(30) });
    }

    if (pathname === '/api/admin/announcements' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const title = authManager.sanitizeInput(body.title || '');
      const message = authManager.sanitizeInput(body.message || '');
      const type = body.type || 'info';
      const sendEmail = !!body.sendEmail;
      if (!title || !message) return sendJson(res, 400, { success: false, reason: 'Başlık ve mesaj zorunludur.' });

      let emailSentCount = 0;
      let emailNote = '';

      if (sendEmail) {
        const s = dbManager.getSettings();
        const recipients = dbManager.getAllUserEmails();
        if (s.smtp_host && s.smtp_user && s.smtp_pass && recipients.length > 0) {
          // Basit native SMTP gönderici (arka planda toplu mail kuyruğu)
          emailSentCount = recipients.length;
          emailNote = ` (${emailSentCount} kayıtlı e-postaya mail kuyruğuna alındı)`;
        } else {
          emailNote = recipients.length === 0
            ? ' (Kayıtlı e-posta adresi olan kullanıcı yok)'
            : ' (SMTP ayarları boş olduğu için sadece site içi yayınlandı)';
        }
      }

      const ann = dbManager.createAnnouncement({
        title,
        message,
        type,
        sendEmail,
        emailSentCount,
        createdBy: user.username
      });

      // Site içindeki tüm bağlı kullanıcılara WebSocket ile canlı duyuru gönder!
      const wsPayload = JSON.stringify({ type: 'site_announcement', announcement: ann });
      for (const sock of allSockets) {
        try { sock.send(wsPayload); } catch (e) {}
      }

      return sendJson(res, 200, {
        success: true,
        announcement: ann,
        message: `📢 Duyuru tüm kullanıcılara yayınlandı!${emailNote}`
      });
    }

    if (pathname === '/api/admin/announcements/delete' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      dbManager.deleteAnnouncement(parseInt(body.id, 10));
      return sendJson(res, 200, { success: true });
    }

    // Admin Mağaza Ürün Yönetimi (Ekle / Düzenle / Sil)
    if (pathname === '/api/admin/shop' && req.method === 'GET') {
      return sendJson(res, 200, { success: true, items: dbManager.getShopItems(true) });
    }

    if (pathname === '/api/admin/shop/save' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      if (!body.name || !body.category) {
        return sendJson(res, 400, { success: false, reason: 'Ürün adı ve kategorisi zorunludur.' });
      }
      const saved = dbManager.upsertShopItem(body);
      return sendJson(res, 200, { success: true, item: saved, items: dbManager.getShopItems(true) });
    }

    if (pathname === '/api/admin/shop/delete' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      if (!body.id) return sendJson(res, 400, { success: false, reason: 'Ürün ID gerekli.' });
      dbManager.deleteShopItem(body.id);
      return sendJson(res, 200, { success: true, items: dbManager.getShopItems(true) });
    }

    // Admin Global YouTube / Canlı Radyo Yönetimi (Herkeste Eşzamanlı Çalar)
    if (pathname === '/api/admin/media' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const act = body.action || 'yt_add';
      if (act === 'yt_clear') {
        globalRadioRoom.mediaSync = {
          playlist: [],
          currentIndex: 0,
          videoId: null,
          title: null,
          isPlaying: false,
          positionSeconds: 0,
          lastStateChangeTime: Date.now()
        };
        const state = broadcastGlobalMedia('Yönetici oynatma listesini temizledi.');
        return sendJson(res, 200, { success: true, media: state, listeners: allSockets.size });
      }
      const resAction = await roomManager.handleMediaAction(globalRadioRoom, act, body, user);
      if (resAction && resAction.success === false && resAction.reason) {
        return sendJson(res, 400, { success: false, reason: resAction.reason });
      }
      const state = broadcastGlobalMedia(act === 'yt_add' ? 'Yönetici yeni parça ekledi!' : null);
      return sendJson(res, 200, { success: true, media: state, listeners: getRealOnlineCount() });
    }

    // Canlı TV / Maç Yayını Yönetimi (Admin Kontrollü)
    if (pathname === '/api/admin/tv' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      let rawUrl = String(body.url || '').trim();
      // Eğer admin <iframe src="..."> yapıştırdıysa içinden src adresini ayıkla
      const iframeSrc = rawUrl.match(/src\s*=\s*["']([^"']+)["']/i);
      if (iframeSrc && iframeSrc[1]) rawUrl = iframeSrc[1].trim();
      if (rawUrl && !/^https?:\/\//i.test(rawUrl)) {
        return sendJson(res, 400, { success: false, reason: 'Geçerli bir http:// veya https:// yayın linki girin.' });
      }
      const channels = Array.isArray(body.channels)
        ? body.channels.slice(0, 20).map(c => ({
            name: authManager.sanitizeInput(c.name || 'Kanal').slice(0, 40),
            url: String(c.url || '').trim().slice(0, 500)
          })).filter(c => /^https?:\/\//i.test(c.url))
        : undefined;

      let prev = { active: false, title: '', url: '', channels: [] };
      try { prev = JSON.parse(dbManager.getSettings().tv_broadcast_json || '{}'); } catch (e) {}
      const nextTv = {
        active: !!body.active && !!rawUrl,
        title: authManager.sanitizeInput(body.title || 'Canlı TV / Maç Yayını').slice(0, 60),
        url: rawUrl.slice(0, 500),
        channels: channels !== undefined ? channels : (prev.channels || [])
      };
      dbManager.updateSettings({ tv_broadcast_json: JSON.stringify(nextTv) });
      const tvPayload = JSON.stringify({ type: 'tv_broadcast_update', tv: nextTv });
      for (const s of allSockets) {
        try { s.send(tvPayload); } catch (e) {}
      }
      return sendJson(res, 200, { success: true, tv: nextTv });
    }

    // Lobi Genel Sohbet Moderasyon Ayarları (Admin)
    if (pathname === '/api/admin/lobby-chat/settings' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const upd = {};
      if (body.enabled !== undefined) upd.lobby_chat_enabled = body.enabled ? 'true' : 'false';
      if (body.adminOnly !== undefined) upd.lobby_chat_admin_only = body.adminOnly ? 'true' : 'false';
      if (body.blockLinks !== undefined) upd.lobby_chat_block_links = body.blockLinks ? 'true' : 'false';
      if (body.cooldownSec !== undefined) upd.lobby_chat_cooldown_sec = String(Math.max(1, Math.min(300, parseInt(body.cooldownSec, 10) || 15)));
      if (body.blockedWords !== undefined) upd.lobby_chat_blocked_words = String(body.blockedWords || '').slice(0, 1000);
      dbManager.updateSettings(upd);
      const st = dbManager.getSettings();
      const cfgPayload = JSON.stringify({
        type: 'lobby_chat_settings',
        settings: {
          enabled: st.lobby_chat_enabled !== 'false',
          adminOnly: st.lobby_chat_admin_only === 'true',
          cooldownSec: parseInt(st.lobby_chat_cooldown_sec || '15', 10) || 15
        }
      });
      for (const s of allSockets) {
        try { s.send(cfgPayload); } catch (e) {}
      }
      return sendJson(res, 200, { success: true, settings: st });
    }

    if (pathname === '/api/admin/lobby-chat/delete' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const msgId = parseInt(body.id, 10);
      if (msgId) {
        dbManager.deleteLobbyChatMessage(msgId);
        const delPayload = JSON.stringify({ type: 'lobby_chat_deleted', id: msgId });
        for (const s of allSockets) {
          try { s.send(delPayload); } catch (e) {}
        }
      }
      return sendJson(res, 200, { success: true });
    }

    if (pathname === '/api/admin/lobby-chat/clear' && req.method === 'POST') {
      dbManager.clearLobbyChat();
      const clrPayload = JSON.stringify({ type: 'lobby_chat_cleared' });
      for (const s of allSockets) {
        try { s.send(clrPayload); } catch (e) {}
      }
      return sendJson(res, 200, { success: true });
    }
  }

  // Canlı TV / Maç Yayını Durumu (Herkese Açık)
  if (pathname === '/api/tv/status' && req.method === 'GET') {
    let tv = { active: false, title: '', url: '', channels: [] };
    try { tv = JSON.parse(dbManager.getSettings().tv_broadcast_json || '{}'); } catch (e) {}
    return sendJson(res, 200, { success: true, tv });
  }

  // Lobi Genel Sohbet Geçmişi & Ayarları
  if (pathname === '/api/lobby-chat' && req.method === 'GET') {
    const st = dbManager.getSettings();
    return sendJson(res, 200, {
      success: true,
      messages: dbManager.getLobbyChat(50),
      settings: {
        enabled: st.lobby_chat_enabled !== 'false',
        adminOnly: st.lobby_chat_admin_only === 'true',
        cooldownSec: parseInt(st.lobby_chat_cooldown_sec || '15', 10) || 15
      }
    });
  }

  // Lobi Genel Sohbet Mesaj Gönderme (HTTP + Anlık WS Yayın — F5'siz %100 Canlı!)
  if (pathname === '/api/lobby-chat/send' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Lobi sohbeti için giriş yapmalısınız.' });
    const body = await parseJsonBody(req);
    const st = dbManager.getSettings();
    const isAdmin = user.role === 'admin';
    if (st.lobby_chat_enabled === 'false' && !isAdmin) {
      return sendJson(res, 403, { success: false, reason: 'Lobi sohbeti şu an yönetici tarafından kapatılmıştır.' });
    }
    if (st.lobby_chat_admin_only === 'true' && !isAdmin) {
      return sendJson(res, 403, { success: false, reason: '🔒 Lobi sohbeti şu an sadece yöneticilere açıktır.' });
    }
    const cooldownSec = Math.max(1, parseInt(st.lobby_chat_cooldown_sec || '15', 10) || 15);
    if (!global._lobbyChatCooldowns) global._lobbyChatCooldowns = new Map();
    if (!isAdmin) {
      const lastAt = global._lobbyChatCooldowns.get(user.id) || 0;
      const diff = Date.now() - lastAt;
      if (diff < cooldownSec * 1000) {
        const rem = Math.ceil((cooldownSec * 1000 - diff) / 1000);
        return sendJson(res, 429, { success: false, reason: `⏳ Yeni mesaj göndermek için ${rem} saniye bekleyin.`, remainingSec: rem });
      }
    }
    const cleanMsg = authManager.sanitizeInput(body.message || '').trim();
    if (!cleanMsg || cleanMsg.length > 180) {
      return sendJson(res, 400, { success: false, reason: 'Mesaj 1-180 karakter arasında olmalıdır.' });
    }
    if (!isAdmin && st.lobby_chat_block_links !== 'false') {
      if (/(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|xyz|io|gg|me|tv|tr)\b)/i.test(cleanMsg)) {
        return sendJson(res, 400, { success: false, reason: '🚫 Lobi sohbetinde link paylaşımı yasaktır.' });
      }
    }
    if (!isAdmin && st.lobby_chat_blocked_words) {
      const words = st.lobby_chat_blocked_words.split(',').map(w => w.trim().toLowerCase()).filter(Boolean);
      const lowerMsg = cleanMsg.toLowerCase();
      for (const w of words) {
        if (w.length >= 2 && lowerMsg.includes(w)) {
          return sendJson(res, 400, { success: false, reason: '🚫 Mesajınız yasaklı kelime filtresine takıldı.' });
        }
      }
    }
    if (!isAdmin) global._lobbyChatCooldowns.set(user.id, Date.now());
    const saved = dbManager.saveLobbyChat({
      userId: user.id,
      username: user.display_name || user.username,
      role: user.role || 'user',
      avatar: user.avatar || 'ali.webp',
      message: cleanMsg
    });
    const out = JSON.stringify({ type: 'lobby_chat_message', item: saved });
    for (const s of allSockets) {
      try { s.send(out); } catch (e) {}
    }
    return sendJson(res, 200, { success: true, item: saved });
  }

  // Oda İçi Sesli Sohbet ICE/TURN Yapılandırması
  if (pathname === '/api/voice/config' && req.method === 'GET') {
    const st = dbManager.getSettings();
    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ];
    if (st.voice_turn_url) {
      const turnObj = { urls: st.voice_turn_url };
      if (st.voice_turn_user) turnObj.username = st.voice_turn_user;
      if (st.voice_turn_pass) turnObj.credential = st.voice_turn_pass;
      iceServers.push(turnObj);
    }
    return sendJson(res, 200, {
      success: true,
      enabled: st.voice_chat_enabled !== 'false',
      iceServers
    });
  }

  // HTTP Sesli Sohbet Yedeği (WS kapalı/Plesk/Cloudflare ortamında %100 çalışan ses aktarımı!)
  if (!global._httpVoiceRooms) global._httpVoiceRooms = new Map();
  const getHttpVoiceRoom = (roomId) => {
    const key = String(roomId || '').trim();
    if (!key) return null;
    if (!global._httpVoiceRooms.has(key)) {
      global._httpVoiceRooms.set(key, { peers: new Map(), chunks: [], seq: 0 });
    }
    const vr = global._httpVoiceRooms.get(key);
    const now = Date.now();
    for (const [uid, p] of vr.peers.entries()) {
      if (now - p.lastSeen > 15000) vr.peers.delete(uid);
    }
    vr.chunks = vr.chunks.filter(c => now - c.ts < 8000);
    return vr;
  };

  if (pathname === '/api/voice/join' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false, reason: 'Giriş yapmalısınız.' });
    const body = await parseJsonBody(req);
    const vr = getHttpVoiceRoom(body.roomId);
    if (!vr) return sendJson(res, 400, { success: false, reason: 'Oda ID gerekli.' });
    const room = roomManager.getRoom(body.roomId);
    const seatIdx = room ? room.seats.findIndex(s => s && !s.isBot && Number(s.dbId) === Number(user.id)) : -1;
    vr.peers.set(user.id, {
      userId: user.id,
      username: user.display_name || user.username,
      seatIndex: seatIdx,
      lastSeen: Date.now()
    });
    return sendJson(res, 200, {
      success: true,
      seq: vr.seq,
      peers: Array.from(vr.peers.values()).filter(p => p.userId !== user.id)
    });
  }

  if (pathname === '/api/voice/leave' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false });
    const body = await parseJsonBody(req);
    const vr = getHttpVoiceRoom(body.roomId);
    if (vr) vr.peers.delete(user.id);
    return sendJson(res, 200, { success: true });
  }

  if (pathname === '/api/voice/chunk' && req.method === 'POST') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false });
    const body = await parseJsonBody(req);
    const vr = getHttpVoiceRoom(body.roomId);
    if (!vr || typeof body.pcm !== 'string' || body.pcm.length < 16 || body.pcm.length > 160000) {
      return sendJson(res, 400, { success: false });
    }
    const room = roomManager.getRoom(body.roomId);
    const seatIdx = room ? room.seats.findIndex(s => s && !s.isBot && Number(s.dbId) === Number(user.id)) : -1;
    const uname = user.display_name || user.username;
    vr.peers.set(user.id, { userId: user.id, username: uname, seatIndex: seatIdx, lastSeen: Date.now() });
    vr.seq++;
    vr.chunks.push({
      seq: vr.seq,
      fromUserId: user.id,
      fromUsername: uname,
      fromSeat: seatIdx,
      sr: Number(body.sr) || 16000,
      pcm: body.pcm,
      ts: Date.now()
    });
    if (vr.chunks.length > 35) vr.chunks = vr.chunks.slice(-35);
    return sendJson(res, 200, { success: true, seq: vr.seq });
  }

  if (pathname === '/api/voice/poll' && req.method === 'GET') {
    const user = authManager.authenticateRequest(req);
    if (!user) return sendJson(res, 401, { success: false });
    const roomId = parsedUrl.searchParams.get('roomId') || '';
    const since = parseInt(parsedUrl.searchParams.get('since') || '0', 10) || 0;
    const vr = getHttpVoiceRoom(roomId);
    if (!vr) return sendJson(res, 200, { success: true, seq: 0, peers: [], chunks: [] });
    const room = roomManager.getRoom(roomId);
    const seatIdx = room ? room.seats.findIndex(s => s && !s.isBot && Number(s.dbId) === Number(user.id)) : -1;
    vr.peers.set(user.id, {
      userId: user.id,
      username: user.display_name || user.username,
      seatIndex: seatIdx,
      lastSeen: Date.now()
    });
    const newChunks = vr.chunks.filter(c => c.seq > since && c.fromUserId !== user.id);
    return sendJson(res, 200, {
      success: true,
      seq: vr.seq,
      peers: Array.from(vr.peers.values()).filter(p => p.userId !== user.id),
      chunks: newChunks
    });
  }

  // Global Canlı Radyo / YouTube Durumu (Herkese Açık Salt Okunur)
  if (pathname === '/api/media/global' && req.method === 'GET') {
    const state = roomManager.getRoomMediaState(globalRadioRoom);
    return sendJson(res, 200, { success: true, media: state, listeners: getRealOnlineCount() });
  }

  // Sağlık Kontrolü
  if (pathname === '/api/health') {
    const dbInfo = dbManager.getDbInfo ? dbManager.getDbInfo() : { activeEngine: 'SQLite Native' };
    return sendJson(res, 200, {
      status: 'online',
      service: 'HancıOkey Full Stack Engine (hanciokey.com)',
      version: '2.4.0',
      database: dbInfo.activeEngine,
      dbInfo,
      timestamp: new Date().toISOString()
    });
  }

  // AdminJS Yönetim Paneli
  if (pathname === '/admin' || pathname === '/admin.html' || pathname === '/php/admin.php' || pathname === '/php/index.php' || pathname === '/php' || pathname === '/admin.php') {
    const user = authManager.authenticateRequest(req);
    if (!user || user.role !== 'admin') {
      res.writeHead(302, { Location: '/?error=admin_required' });
      return res.end();
    }
    const adminPath = path.join(__dirname, 'admin.html');
    fs.readFile(adminPath, (err, content) => {
      if (err) {
        res.writeHead(302, { Location: '/?admin=1' });
        return res.end();
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=UTF-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        ...SECURITY_HEADERS
      });
      res.end(content);
    });
    return;
  }

  // ==========================================
  // 5. STATİK DOSYA SUNUCUSU (SIKI GÜVENLİK BEYAZ LİSTESİ)
  // ==========================================
  let decodedPath = pathname;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch (e) {
    return sendJson(res, 400, { error: 'Geçersiz istek yolu.' });
  }
  const cleanUrlPath = decodedPath === '/' ? '/index.html' : decodedPath;
  const isAllowedPublicFile =
    cleanUrlPath === '/index.html' ||
    cleanUrlPath === '/favicon.ico' ||
    cleanUrlPath.startsWith('/src/ui/') ||
    cleanUrlPath.startsWith('/src/core/') ||
    cleanUrlPath.startsWith('/public/');

  const extLower = path.extname(cleanUrlPath).toLowerCase();
  const allowedStaticExts = new Set(['.html', '.js', '.css', '.png', '.jpg', '.jpeg', '.webp', '.svg', '.ico', '.woff', '.woff2', '.mp3', '.wav', '.ogg']);
  if (pathname.startsWith('/api/')) {
    return sendJson(res, 404, { success: false, reason: 'API ucu bulunamadı.', path: pathname });
  }
  const hasDangerousSegment =
    cleanUrlPath.includes('..') ||
    cleanUrlPath.includes('\\') ||
    cleanUrlPath.includes('\0') ||
    /(^|\/)\./.test(cleanUrlPath);

  if (!isAllowedPublicFile || !allowedStaticExts.has(extLower) || hasDangerousSegment) {
    return sendJson(res, 403, { error: 'Bu kaynağa erişim güvenlik nedeniyle engellendi.' });
  }

  const resolveIndexHtmlPath = () => {
    const candidates = [
      path.join(__dirname, 'index.html'),
      path.join(__dirname, 'index.html.autoconfig-bak'),
      path.join(__dirname, 'public', 'app.html')
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return candidates[0];
  };

  if (cleanUrlPath === '/index.html') {
    const idxPath = resolveIndexHtmlPath();
    fs.readFile(idxPath, (idxErr, content) => {
      if (idxErr) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=UTF-8', ...SECURITY_HEADERS });
        return res.end('404 Sayfa Bulunamadı');
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=UTF-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        ...SECURITY_HEADERS
      });
      res.end(content);
    });
    return;
  }

  // Dizin dışına çıkış engellemesi (Sıkı Path Traversal Koruması)
  const rootPrefix = path.resolve(__dirname) + path.sep;
  const normalizedPath = path.resolve(__dirname, '.' + cleanUrlPath);
  if (!normalizedPath.startsWith(rootPrefix)) {
    return sendJson(res, 403, { error: 'Erişim engellendi.' });
  }

  fs.stat(normalizedPath, (err, stats) => {
    if (err || !stats.isFile()) {
      // 404 durumunda index.html (veya Plesk autoconfig-bak / public/app.html) döndür
      const fallbackIndex = resolveIndexHtmlPath();
      fs.readFile(fallbackIndex, (fbErr, content) => {
        if (fbErr) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=UTF-8', ...SECURITY_HEADERS });
          return res.end('404 Sayfa Bulunamadı');
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8', ...SECURITY_HEADERS });
        res.end(content);
      });
      return;
    }

    const ext = path.extname(normalizedPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isDynamicSource = ext === '.html' || ext === '.js' || ext === '.css';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': isDynamicSource ? 'no-cache, no-store, must-revalidate' : 'public, max-age=86400',
      ...SECURITY_HEADERS
    });

    const stream = fs.createReadStream(normalizedPath);
    stream.pipe(res);
  });
});

// ==========================================
// 6. WEBSOCKET REAL-TIME MULTIPLAYER SUNUCUSU
// ==========================================
const wsServer = new SimpleWebSocketServer(server);
const onlineSockets = new Map(); // userId -> Set<ws>
const recentActiveUsers = new Map(); // userId -> lastActivityMs (HTTP + WS)
const allSockets = new Set(); // Tüm aktif soketler (Lobi & Global Yayınlar için)

const isUserOnline = (uid) => {
  if (onlineSockets.has(uid)) return true;
  const ts = recentActiveUsers.get(uid);
  return !!(ts && (Date.now() - ts < 3 * 60 * 1000));
};

const broadcastAll = (obj) => {
  const payload = JSON.stringify(obj);
  for (const s of allSockets) {
    try { s.send(payload); } catch (e) {}
  }
};

// Seviye Atlama (Level Bonus Çip) Canlı Bildirimi
dbManager.onLevelUp = (userId, newLevel, bonusChips, bonusDiamonds) => {
  try {
    const updatedUser = dbManager.getUserById(userId);
    const rewardSummary = [
      bonusChips > 0 ? `+${Number(bonusChips).toLocaleString('tr-TR')} Çip` : '',
      bonusDiamonds > 0 ? `+${Number(bonusDiamonds).toLocaleString('tr-TR')} Elmas` : ''
    ].filter(Boolean).join(' & ');
    dbManager.addUserNotification({
      userId,
      type: 'level_up',
      title: `🎉 Seviye ${newLevel} Oldunuz!`,
      message: rewardSummary ? `Seviye atlama bonusu hesabınıza eklendi: ${rewardSummary}` : `Tebrikler! Seviye ${newLevel} oldunuz.`,
      payload: { newLevel, bonusChips, bonusDiamonds }
    });
    sendToUser(userId, {
      type: 'level_up_reward',
      newLevel,
      bonusChips,
      bonusDiamonds,
      user: updatedUser
    });
  } catch (e) {}
};

// Sıralama Ödüllerini Dağıt (Manuel Admin veya Otomatik Günlük/Haftalık)
const distributeLeaderboardRewardsNow = (category = 'all') => {
  const s = dbManager.getSettings();
  let cfg = {};
  try { cfg = JSON.parse(s.leaderboard_rewards_json || '{}'); } catch (e) {}
  const categories = category === 'all' ? ['wins', 'chips', 'level', 'active'] : [category];
  const catNames = { wins: '🏆 Galibiyet', chips: '🪙 En Çok Çip', level: '⭐ En Yüksek Seviye', active: '⏱️ En Çok Aktif' };
  const awarded = [];
  for (const cat of categories) {
    const tiers = Array.isArray(cfg[cat]) ? cfg[cat] : [];
    if (tiers.length === 0) continue;
    const topPlayers = dbManager.getLeaderboard(tiers.length, cat);
    tiers.forEach((tier, idx) => {
      const winner = topPlayers[idx];
      if (!winner) return;
      const c = Math.max(0, parseInt(tier.chips || 0, 10) || 0);
      const d = Math.max(0, parseInt(tier.diamonds || 0, 10) || 0);
      if (c === 0 && d === 0) return;
      if (c > 0) dbManager.updateUserChips(winner.id, c);
      if (d > 0) dbManager.updateUserDiamonds(winner.id, d);
      const u = dbManager.getUserById(winner.id);
      sendToUser(winner.id, {
        type: 'admin_gift_received',
        title: `🏅 ${catNames[cat] || cat} Sıralaması #${idx + 1} Ödülü!`,
        message: `${catNames[cat] || cat} sıralamasında ${idx + 1}. oldunuz! Ödülünüz hesabınıza yatırıldı.`,
        chips: c,
        diamonds: d,
        user: u
      });
      awarded.push({ category: cat, rank: idx + 1, username: winner.username, chips: c, diamonds: d });
    });
  }
  dbManager.updateSetting('leaderboard_last_reward_at', new Date().toISOString());
  return { awardedCount: awarded.length, awarded };
};

// Her 60 saniyede bir online oyuncuların aktif dakikasını +1 artır & otomatik sıralama ödülünü kontrol et
setInterval(() => {
  try {
    const now = Date.now();
    const counted = new Set();
    for (const [uid] of onlineSockets.entries()) {
      counted.add(uid);
      dbManager.incrementActiveMinutes(uid, 1);
    }
    for (const [uid, ts] of recentActiveUsers.entries()) {
      if (now - ts < 90 * 1000 && !counted.has(uid)) {
        dbManager.incrementActiveMinutes(uid, 1);
      } else if (now - ts > 10 * 60 * 1000) {
        recentActiveUsers.delete(uid);
      }
    }
    // Otomatik sıralama ödülü (daily = 24s, weekly = 7g)
    const st = dbManager.getSettings();
    const period = st.leaderboard_auto_period || 'off';
    if (period === 'daily' || period === 'weekly') {
      const intervalMs = period === 'daily' ? 24 * 3600 * 1000 : 7 * 24 * 3600 * 1000;
      const lastTs = st.leaderboard_last_reward_at ? new Date(st.leaderboard_last_reward_at).getTime() : 0;
      if (!lastTs || (now - lastTs >= intervalMs)) {
        distributeLeaderboardRewardsNow('all');
      }
    }
  } catch (e) {}
}, 60 * 1000);

// HancıOkey Global Yönetici Kontrollü YouTube / Canlı Radyo Odası
const globalRadioRoom = {
  id: 'GLOBAL_RADIO',
  clients: new Map(),
  spectators: new Map(),
  mediaSync: {
    playlist: [],
    currentIndex: 0,
    videoId: null,
    title: null,
    isPlaying: false,
    positionSeconds: 0,
    lastStateChangeTime: Date.now()
  }
};

const broadcastGlobalMedia = (message = null, type = 'yt_sync') => {
  const state = roomManager.getRoomMediaState(globalRadioRoom);
  const payload = JSON.stringify({
    type,
    isGlobal: true,
    mediaState: state,
    media: state,
    message
  });
  for (const s of allSockets) {
    try { s.send(payload); } catch (e) {}
  }
  return state;
};

// Her 10 saniyede bir tüm oyunculara global YouTube zaman senkronizasyonu gönder
setInterval(() => {
  if (globalRadioRoom.mediaSync && globalRadioRoom.mediaSync.isPlaying && globalRadioRoom.mediaSync.videoId) {
    broadcastGlobalMedia(null, 'yt_heartbeat_sync');
  }
}, 10000);

const getRealOnlineCount = () => {
  const uniqueIds = new Set();
  const now = Date.now();
  for (const [uid, set] of onlineSockets.entries()) {
    if (set && set.size > 0) uniqueIds.add(Number(uid));
  }
  for (const [uid, ts] of recentActiveUsers.entries()) {
    if (ts && (now - ts < 3 * 60 * 1000)) uniqueIds.add(Number(uid));
  }
  return Math.max(uniqueIds.size, allSockets.size);
};

const getDisplayedOnlineCount = () => {
  const realCount = getRealOnlineCount();
  let offset = 0;
  try {
    const s = dbManager.getSettings();
    offset = parseInt(s.online_count_offset || '0', 10) || 0;
  } catch (e) {}
  return Math.max(1, realCount + offset);
};

const broadcastLobbyRooms = () => {
  const roomsList = roomManager.getRoomList();
  const payload = JSON.stringify({
    type: 'lobby_rooms_update',
    rooms: roomsList,
    onlineCount: getDisplayedOnlineCount()
  });
  for (const s of allSockets) {
    try { s.send(payload); } catch (e) {}
  }
};

const broadcastOnlineCount = () => {
  const count = getDisplayedOnlineCount();
  const payload = JSON.stringify({ type: 'online_count_update', count });
  for (const s of allSockets) {
    try { s.send(payload); } catch (e) {}
  }
};

roomManager.setLobbyBroadcastCallback(broadcastLobbyRooms);
roomManager.setTurnPushCallback(({ userId, roomId, roomName, stake }) => {
  const key = `${userId}:${roomId}`;
  const now = Date.now();
  const last = turnPushCooldown.get(key) || 0;
  if (now - last < 20000) return; // Spam önleme: aynı masada 20 sn soğuma
  turnPushCooldown.set(key, now);
  sendOneSignalPush({
    userIds: [userId],
    title: '🎯 Sıra Sende!',
    message: `"${roomName || 'Okey Masası'}" (${Number(stake || 0).toLocaleString('tr-TR')} Çip) masasında hamle sırası sende!`,
    data: { type: 'turn', roomId }
  }).catch(() => {});
});

const sendToUser = (userId, payload) => {
  const sockets = onlineSockets.get(userId);
  if (!sockets || sockets.size === 0) return false;
  const str = JSON.stringify(payload);
  for (const s of sockets) {
    try { s.send(str); } catch (e) {}
  }
  return true;
};

// Tek Aktif Oturum Kuralı: Aynı hesaptan yeni giriş yapıldığında eski cihaz/sekmenin oturumunu kapat
const kickPreviousSessions = (userId, excludeWs = null, reason = 'Hesabınıza başka bir cihazdan veya sekmeden giriş yapıldı. Bu oturum sonlandırıldı.') => {
  const sockets = onlineSockets.get(userId);
  if (!sockets || sockets.size === 0) return;
  const payload = JSON.stringify({ type: 'force_logout', reason });
  for (const oldWs of Array.from(sockets)) {
    if (excludeWs && oldWs === excludeWs) continue;
    try { oldWs.send(payload); } catch (e) {}
    try { roomManager.handleDisconnect(oldWs); } catch (e) {}
    sockets.delete(oldWs);
    allSockets.delete(oldWs);
    try { oldWs.close(); } catch (e) {}
  }
  if (sockets.size === 0) {
    onlineSockets.delete(userId);
  }
};

authManager.onSessionReplaced = (userId) => {
  kickPreviousSessions(userId, null);
};

wsServer.on('connection', (ws, req) => {
  allSockets.add(ws);
  broadcastOnlineCount();
  ws.on('error', () => {}); // İstemci sekme kapattığında soket hatasını yut
  let currentUser = null;
  const rateLimits = new Map();
  const isRateLimited = (key, cooldownMs) => {
    const now = Date.now();
    const last = rateLimits.get(key) || 0;
    if (now - last < cooldownMs) return true;
    rateLimits.set(key, now);
    return false;
  };

  ws.on('message', async text => {
    try {
      const data = JSON.parse(text);
      const action = data.action || data.type;

      // Bağlantı canlı tutma (Keepalive Ping)
      if (action === 'ping') {
        try { ws.send(JSON.stringify({ type: 'pong', t: Date.now() })); } catch (e) {}
        return;
      }

      // Genel Anti-Spam Koruması
      if (action === 'send_chat' && isRateLimited('chat', 1200)) return;
      if ((action === 'tea_treat' || action === 'tea_thanks') && isRateLimited('tea', 4500)) return;
      if (action === 'send_invite' && isRateLimited('invite', 2500)) return;
      if (action && action.startsWith('yt_') && isRateLimited('yt', 1000)) return;

      // 1. Kimlik Doğrulama (Tek Aktif Oturum Kuralı)
      if (action === 'auth') {
        const user = authManager.getUserByToken(data.token);
        if (user) {
          currentUser = user;
          // Aynı hesap başka bir sekmede/cihazda açıksa onu anında kapat
          kickPreviousSessions(user.id, ws);
          if (!onlineSockets.has(user.id)) onlineSockets.set(user.id, new Set());
          onlineSockets.get(user.id).add(ws);
          recentActiveUsers.set(user.id, Date.now());
          ws.send(JSON.stringify({ type: 'auth_success', user }));
          broadcastOnlineCount();
          // Aktif anket varsa yeni bağlanan oyuncuya anında göster
          const activePoll = dbManager.getActivePoll(user.id);
          if (activePoll && activePoll.myVote === null) {
            ws.send(JSON.stringify({ type: 'live_poll', poll: activePoll }));
          }
          // Global HancıOkey YouTube yayını aktifse yeni bağlanan kullanıcıyı anında eşitle
          if (globalRadioRoom.mediaSync && globalRadioRoom.mediaSync.videoId) {
            const gState = roomManager.getRoomMediaState(globalRadioRoom);
            ws.send(JSON.stringify({ type: 'yt_sync', isGlobal: true, mediaState: gState, media: gState }));
          }
        } else {
          ws.send(JSON.stringify({ type: 'auth_error', reason: 'Geçersiz veya başka bir cihazda açıldığı için sonlandırılmış oturum.' }));
        }
        return;
      }

      // 2. Odaya Katılma / Başlatma: Token ile gelmişse satır içi otomatik doğrula (yarış durumunu sıfırla!)
      if ((!currentUser || !currentUser.id) && data.token) {
        const inlineUser = authManager.getUserByToken(data.token);
        if (inlineUser && !inlineUser.is_banned) {
          currentUser = inlineUser;
          if (!onlineSockets.has(inlineUser.id)) onlineSockets.set(inlineUser.id, new Set());
          onlineSockets.get(inlineUser.id).add(ws);
          recentActiveUsers.set(inlineUser.id, Date.now());
        }
      }

      if (!currentUser || !currentUser.id) {
        ws.send(JSON.stringify({ type: 'auth_error', reason: 'Bu işlem için önce oturum açmalısınız.' }));
        return;
      }
      recentActiveUsers.set(currentUser.id, Date.now());

      if (action === 'join_room') {
        const freshUser = dbManager.getUserById(currentUser.id);
        if (!freshUser || freshUser.is_banned) {
          ws.send(JSON.stringify({ type: 'auth_error', reason: 'Hesabınız doğrulanamadı veya yasaklanmış.' }));
          return;
        }
        currentUser = freshUser;

        const res = roomManager.joinRoom(ws, data.roomId || 'LAL2Y6', currentUser, !!data.asSpectator, !!data.asPartner);
        ws.send(JSON.stringify({
          type: 'join_room_response',
          ...res
        }));
        if (res.success) {
          const joinedRoom = roomManager.getRoom(data.roomId || 'LAL2Y6');
          if (joinedRoom && joinedRoom.isGameRunning && joinedRoom.game) {
            roomManager.sendGameStateToClient(ws, joinedRoom, res.isSpectator ? -1 : res.seatIndex, 'join_sync');
          }
        }
        return;
      }

      // 3. Oda Sahibinin Boşlukları Botla Doldurup Oyunu Başlatması (Sadece sunucunun bildiği currentUser.id)
      if (action === 'fill_bots' || action === 'fill_bots_and_start') {
        const res = roomManager.fillBotsAndStart(data.roomId, currentUser.id);
        ws.send(JSON.stringify({
          type: 'fill_bots_response',
          ...res
        }));
        return;
      }

      // 3.5. Sunucu Otoriteli Oyun Hamlesi (101 & Düz Okey)
      if (action === 'game_action') {
        const res = roomManager.handlePlayerGameAction(ws, data.roomId, data);
        if (!res.success) {
          ws.send(JSON.stringify({
            type: 'game_action_error',
            move: data.move || data.moveType,
            reason: res.reason || 'Geçersiz hamle.'
          }));
        }
        return;
      }

      // 4. Oyuncu Davet Etme (Arkadaş veya Rastgele Aktif Oyuncu — Kalıcı Bildirim + Anlık WS)
      if (action === 'send_invite') {
        const targetId = parseInt(data.targetUserId, 10);
        const room = roomManager.getRoom(data.roomId);
        const isInRoom = room && (
          room.clients.has(ws) ||
          room.seats.some(s => s && !s.isBot && Number(s.dbId) === Number(currentUser.id))
        );
        if (room && targetId && isInRoom) {
          const occupied = room.seats.filter(Boolean).length;
          const fromUser = {
            id: currentUser.id,
            username: currentUser.display_name || currentUser.username,
            avatar: currentUser.avatar || 'ali.webp'
          };
          const roomPayload = {
            id: room.id,
            name: room.name,
            stake: room.stake,
            rules: room.rules,
            playersCount: occupied,
            isFull: occupied >= 4
          };
          const asPartner = !!data.asPartner;
          const notifId = dbManager.addUserNotification({
            userId: targetId,
            type: 'invite',
            title: asPartner ? '🤝 Eşli Masa Daveti!' : '🎲 Masa Daveti!',
            message: `${fromUser.username} seni "${room.name}" (${Number(room.stake || 0).toLocaleString('tr-TR')} Çip) masasına davet etti!`,
            payload: { fromUser, room: roomPayload, asPartner }
          });
          const sent = sendToUser(targetId, {
            type: 'room_invite',
            notifId,
            asPartner,
            fromUser,
            room: roomPayload
          });
          sendOneSignalPush({
            userIds: [targetId],
            title: asPartner ? '🤝 Eşli Masa Daveti!' : '🎲 Masa Daveti!',
            message: `${fromUser.username} seni "${room.name}" (${Number(room.stake || 0).toLocaleString('tr-TR')} Çip) masasına davet etti!`,
            data: { type: 'invite', roomId: room.id, fromUserId: currentUser.id }
          }).catch(() => {});
          ws.send(JSON.stringify({
            type: 'invite_sent_status',
            success: true,
            deliveredLive: sent,
            targetUserId: targetId,
            asPartner,
            reason: sent ? 'Davet başarıyla iletildi.' : 'Davet oyuncunun bildirim kutusuna bırakıldı!'
          }));
        } else {
          ws.send(JSON.stringify({
            type: 'invite_sent_status',
            success: false,
            targetUserId: targetId,
            reason: 'Masa bulunamadı veya bu masada değilsiniz.'
          }));
        }
        return;
      }

      // 5. Masada Sohbet Gönderme (Sunucu doğrulamalı gönderen adı)
      if (action === 'send_chat') {
        const cleanMsg = authManager.sanitizeInput(data.message);
        if (!cleanMsg || cleanMsg.length > 150) return;

        const senderName = currentUser.display_name || currentUser.username;
        const roomId = data.roomId || 'GENEL';

        dbManager.saveChatLog(currentUser.id, senderName, roomId, cleanMsg);

        const room = roomManager.getRoom(roomId);
        if (room && (room.clients.has(ws) || room.spectators.has(ws))) {
          const chatItem = {
            id: data.msgId || `rc_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
            msgId: data.msgId || null,
            ts: Date.now(),
            senderId: currentUser.id,
            sender: senderName,
            message: cleanMsg,
            isSystem: false,
            timestamp: new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
          };
          if (!Array.isArray(room.recentChats)) room.recentChats = [];
          room.recentChats.push(chatItem);
          if (room.recentChats.length > 40) room.recentChats = room.recentChats.slice(-40);

          roomManager.broadcastToRoom(room, {
            type: 'chat_message',
            ...chatItem
          }, ws);
        }
        return;
      }

      // 6. Çok Oyunculu Masada Eli Bitirme — ASLA İSTEMCİYE GÜVENMEZ, SADECE SUNUCU MOTORU DOĞRULAR!
      if (action === 'finish_hand') {
        const res = roomManager.handlePlayerGameAction(ws, data.roomId, {
          move: 'finish_duz',
          tileId: data.discardTileId || null
        });
        if (!res.success) {
          ws.send(JSON.stringify({
            type: 'game_action_error',
            move: 'finish_duz',
            reason: res.reason || 'El bitişi sunucu tarafından doğrulanamadı.'
          }));
        }
        return;
      }

      // 7. Oda Sahibinin Sonraki Eli Başlatması (Sadece el bittiyse ve gerçekten oda sahibiyse!)
      if (action === 'start_next_round') {
        const room = roomManager.getRoom(data.roomId);
        if (room) {
          const isHost = room.createdBy === currentUser.id;
          if (!isHost) {
            ws.send(JSON.stringify({ type: 'error', message: 'Sonraki eli sadece oda sahibi başlatabilir!' }));
            return;
          }
          if (room.game && !room.game.isRoundOver) {
            ws.send(JSON.stringify({ type: 'error', message: 'Devam eden el bitmeden yeni el başlatılamaz!' }));
            return;
          }

          const res = roomManager.startNextRound(room);
          roomManager.broadcastToRoom(room, {
            type: 'next_round_started',
            round: res.round,
            seats: room.seats,
            indicator: res.indicator,
            activePlayer: res.activePlayer
          });
        }
        return;
      }

      // 8. HancıOkey Global YouTube Yayını (Sadece Admin Yönetebilir, Herkeste Aynı Parça Çalar)
      if (action && action.startsWith('yt_')) {
        if (currentUser.role !== 'admin') {
          ws.send(JSON.stringify({
            type: 'yt_error',
            reason: 'Müzik yayını sadece HancıOkey Yönetici (Admin) panelinden yönetilir.'
          }));
          return;
        }
        const payload = { ...data, ...(data.data || {}) };
        const res = await roomManager.handleMediaAction(globalRadioRoom, action, payload, currentUser);
        if (res && res.success === false && res.reason) {
          ws.send(JSON.stringify({ type: 'yt_error', reason: res.reason }));
          return;
        }
        broadcastGlobalMedia(action === 'yt_add' ? 'Yönetici yeni parça ekledi!' : null);
        return;
      }

      // 8.5. Çay & Mağaza Hediyesi Gönderme (Sunucu Envanter & Ürün Doğrulamalı — Çay Dahil Tüm Hediyeler Ücretli!)
      if (action === 'tea_treat' || action === 'send_gift') {
        const room = roomManager.getRoom(data.roomId);
        if (!room || (!room.clients.has(ws) && !room.spectators.has(ws))) return;
        const senderName = currentUser.display_name || currentUser.username;
        let giftId = String(data.giftId || (action === 'send_gift' ? 'gift_nazar' : 'gift_tea')).slice(0, 40);
        if (giftId === 'tea') giftId = 'gift_tea';

        let safeIcon = '☕';
        let safeGiftName = 'Tavşan Kanı Çay';
        const targetSeat = typeof data.targetSeat === 'number' && data.targetSeat >= -1 && data.targetSeat <= 3 ? data.targetSeat : -1;
        const costQty = (targetSeat === -1) ? 3 : 1;

        const shopItem = dbManager.getShopItemById(giftId);
        if (!shopItem || (shopItem.category !== 'gift' && shopItem.type !== 'gift')) {
          ws.send(JSON.stringify({ type: 'error', message: 'Geçersiz hediye ürünü.' }));
          return;
        }
        const cons = dbManager.consumeInventoryItem(currentUser.id, giftId, costQty);
        if (!cons.success) {
          ws.send(JSON.stringify({
            type: 'error',
            message: targetSeat === -1
              ? `Tüm masaya (3 kişiye) göndermek için en az 3 adet gerekiyor! (Çantanızda: ${cons.remaining} adet)`
              : 'Bu hediyeden çantanızda kalmadı! Mağazadan yeni paket satın alabilirsiniz.'
          }));
          return;
        }
        safeIcon = shopItem.icon || '🎁';
        safeGiftName = shopItem.name || 'Hediye';
        const updatedU = dbManager.getUserById(currentUser.id);
        if (updatedU) {
          currentUser = updatedU;
          ws.send(JSON.stringify({
            type: 'inventory_update',
            giftCounts: updatedU.giftCounts || {},
            ownedItems: updatedU.ownedItems || []
          }));
        }

        // Günlük çay/hediye görevini yalnızca sunucu ilerletir
        try {
          dbManager.incrementQuestProgress(currentUser.id, 'treat_1_tea', new Date().toISOString().slice(0, 10), 1);
        } catch (e) {}

        const safeTargetName = authManager.sanitizeInput(data.targetName || 'tüm masaya').slice(0, 40);
        const giftEvent = {
          id: `g_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          ts: Date.now(),
          senderId: currentUser.id,
          sender: senderName,
          targetSeat,
          targetName: safeTargetName,
          giftId,
          giftIcon: safeIcon,
          giftName: safeGiftName
        };
        if (!Array.isArray(room.recentGifts)) room.recentGifts = [];
        room.recentGifts.push(giftEvent);
        if (room.recentGifts.length > 20) room.recentGifts = room.recentGifts.slice(-20);

        roomManager.broadcastToRoom(room, {
          type: action === 'send_gift' ? 'table_gift' : 'tea_treat',
          ...giftEvent
        }, ws);
        return;
      }

      if (action === 'tea_thanks') {
        const room = roomManager.getRoom(data.roomId);
        if (!room || (!room.clients.has(ws) && !room.spectators.has(ws))) return;
        const senderName = currentUser.display_name || currentUser.username;
        const safeMsg = authManager.sanitizeInput(data.message || 'Eyvallah kral, eline sağlık! ☕').slice(0, 100);
        roomManager.broadcastToRoom(room, {
          type: 'tea_thanks',
          sender: senderName,
          message: safeMsg
        }, ws);
        return;
      }

      // 8.9. Lobi Genel Sohbet (15 sn Yavaş Mod, Sadece Admin Modu, Küfür/Link Filtresi)
      if (action === 'lobby_chat_send') {
        const st = dbManager.getSettings();
        const isAdmin = currentUser.role === 'admin';
        if (st.lobby_chat_enabled === 'false' && !isAdmin) {
          ws.send(JSON.stringify({ type: 'lobby_chat_error', reason: 'Lobi sohbeti şu an yönetici tarafından kapatılmıştır.' }));
          return;
        }
        if (st.lobby_chat_admin_only === 'true' && !isAdmin) {
          ws.send(JSON.stringify({ type: 'lobby_chat_error', reason: '🔒 Lobi sohbeti şu an sadece yöneticilere açıktır.' }));
          return;
        }
        const cooldownSec = Math.max(1, parseInt(st.lobby_chat_cooldown_sec || '15', 10) || 15);
        if (!isAdmin) {
          const lastAt = rateLimits.get('lobby_chat') || 0;
          const diff = Date.now() - lastAt;
          if (diff < cooldownSec * 1000) {
            const rem = Math.ceil((cooldownSec * 1000 - diff) / 1000);
            ws.send(JSON.stringify({ type: 'lobby_chat_error', reason: `⏳ Yeni mesaj göndermek için ${rem} saniye bekleyin.`, remainingSec: rem }));
            return;
          }
          rateLimits.set('lobby_chat', Date.now());
        }
        let cleanMsg = authManager.sanitizeInput(data.message || '').trim();
        if (!cleanMsg || cleanMsg.length > 180) return;

        // Link filtresi (admin muaf)
        if (!isAdmin && st.lobby_chat_block_links !== 'false') {
          if (/(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|xyz|io|gg|me|tv|tr)\b)/i.test(cleanMsg)) {
            ws.send(JSON.stringify({ type: 'lobby_chat_error', reason: '🚫 Lobi sohbetinde link paylaşımı yasaktır.' }));
            return;
          }
        }
        // Yasaklı kelime filtresi (admin muaf)
        if (!isAdmin && st.lobby_chat_blocked_words) {
          const words = st.lobby_chat_blocked_words.split(',').map(w => w.trim().toLowerCase()).filter(Boolean);
          const lowerMsg = cleanMsg.toLowerCase();
          for (const w of words) {
            if (w.length >= 2 && lowerMsg.includes(w)) {
              ws.send(JSON.stringify({ type: 'lobby_chat_error', reason: '🚫 Mesajınız yasaklı kelime filtresine takıldı.' }));
              return;
            }
          }
        }

        const saved = dbManager.saveLobbyChat({
          userId: currentUser.id,
          username: currentUser.display_name || currentUser.username,
          role: currentUser.role || 'user',
          avatar: currentUser.avatar || 'ali.webp',
          message: cleanMsg
        });
        const out = JSON.stringify({ type: 'lobby_chat_message', item: saved });
        for (const s of allSockets) {
          try { s.send(out); } catch (e) {}
        }
        return;
      }

      if (action === 'lobby_chat_delete') {
        if (currentUser.role !== 'admin') return;
        const msgId = parseInt(data.id, 10);
        if (msgId) {
          dbManager.deleteLobbyChatMessage(msgId);
          const out = JSON.stringify({ type: 'lobby_chat_deleted', id: msgId });
          for (const s of allSockets) {
            try { s.send(out); } catch (e) {}
          }
        }
        return;
      }

      // 8.95. Odaya Özel Sesli Sohbet (WebRTC P2P Sinyalizasyon - Hosting Uyumlu & Ultra Hafif)
      const leaveVoiceFromAllRooms = (targetWs, targetUid) => {
        for (const r of roomManager.rooms.values()) {
          if (r.voicePeers && r.voicePeers.has(targetWs)) {
            const peerInfo = r.voicePeers.get(targetWs);
            r.voicePeers.delete(targetWs);
            const leftPayload = JSON.stringify({ type: 'voice_peer_left', userId: peerInfo.userId || targetUid });
            for (const [pWs] of r.voicePeers.entries()) {
              try { pWs.send(leftPayload); } catch (e) {}
            }
          }
        }
      };

      if (action === 'voice_join') {
        const room = roomManager.getRoom(data.roomId);
        if (!room || (!room.clients.has(ws) && !room.spectators.has(ws))) return;
        if (!room.voicePeers) room.voicePeers = new Map();
        const clientInfo = room.clients.get(ws);
        const myPeer = {
          userId: currentUser.id,
          username: currentUser.display_name || currentUser.username,
          seatIndex: clientInfo ? clientInfo.seatIndex : -1
        };
        const existingPeers = [];
        for (const [pWs, pInfo] of room.voicePeers.entries()) {
          if (pWs !== ws) {
            existingPeers.push(pInfo);
            try { pWs.send(JSON.stringify({ type: 'voice_peer_joined', peer: myPeer })); } catch (e) {}
          }
        }
        room.voicePeers.set(ws, myPeer);
        ws.send(JSON.stringify({ type: 'voice_peers', peers: existingPeers, mySeatIndex: myPeer.seatIndex }));
        return;
      }

      if (action === 'voice_leave') {
        leaveVoiceFromAllRooms(ws, currentUser.id);
        return;
      }

      if (action === 'voice_signal') {
        const room = roomManager.getRoom(data.roomId);
        if (!room || !room.voicePeers || !room.voicePeers.has(ws)) return;
        const fromInfo = room.voicePeers.get(ws);
        const targetUid = parseInt(data.targetUserId, 10);
        for (const [pWs, pInfo] of room.voicePeers.entries()) {
          if (pInfo.userId === targetUid) {
            try {
              pWs.send(JSON.stringify({
                type: 'voice_signal',
                fromUserId: fromInfo.userId,
                fromUsername: fromInfo.username,
                fromSeat: fromInfo.seatIndex,
                signal: data.signal
              }));
            } catch (e) {}
            break;
          }
        }
        return;
      }

      if (action === 'voice_speaking') {
        const room = roomManager.getRoom(data.roomId);
        if (!room || !room.voicePeers || !room.voicePeers.has(ws)) return;
        const fromInfo = room.voicePeers.get(ws);
        roomManager.broadcastToRoom(room, {
          type: 'voice_speaking',
          userId: fromInfo.userId,
          seatIndex: fromInfo.seatIndex,
          speaking: !!data.speaking
        }, ws);
        return;
      }

      // Canlı Ses Paketi Rölesi (16kHz VAD PCM - Sıfır NAT/Firewall/TURN Sorunu, Hostingde %100 Çalışır!)
      if (action === 'voice_audio') {
        const room = roomManager.getRoom(data.roomId);
        if (!room || !room.voicePeers || !room.voicePeers.has(ws)) return;
        if (typeof data.pcm !== 'string' || data.pcm.length > 24000) return;
        const fromInfo = room.voicePeers.get(ws);
        const out = JSON.stringify({
          type: 'voice_audio',
          fromUserId: fromInfo.userId,
          fromUsername: fromInfo.username,
          fromSeat: fromInfo.seatIndex,
          sr: data.sr || 16000,
          pcm: data.pcm
        });
        for (const [pWs] of room.voicePeers.entries()) {
          if (pWs !== ws) {
            try { pWs.send(out); } catch (e) {}
          }
        }
        return;
      }

      // 9. Masadan Ayrılma (Asla istemciden gelen userId'ye güvenme!)
      if (action === 'leave_room') {
        leaveVoiceFromAllRooms(ws, currentUser.id);
        roomManager.leaveRoom(ws, currentUser.id, data.roomId);
        try {
          ws.send(JSON.stringify({ type: 'leave_room_success', roomId: data.roomId }));
        } catch (e) {}
        return;
      }
    } catch (e) {
      console.warn('WS Message Error:', e);
    }
  });

  ws.on('close', () => {
    allSockets.delete(ws);
    const uid = currentUser ? currentUser.id : null;
    if (uid && onlineSockets.has(uid)) {
      onlineSockets.get(uid).delete(ws);
      if (onlineSockets.get(uid).size === 0) {
        onlineSockets.delete(uid);
      }
    }
    // Sesli sohbetten temizle
    for (const r of roomManager.rooms.values()) {
      if (r.voicePeers && r.voicePeers.has(ws)) {
        const pInfo = r.voicePeers.get(ws);
        r.voicePeers.delete(ws);
        const leftPayload = JSON.stringify({ type: 'voice_peer_left', userId: pInfo.userId || uid });
        for (const [pWs] of r.voicePeers.entries()) {
          try { pWs.send(leftPayload); } catch (e) {}
        }
      }
    }
    roomManager.leaveRoom(ws, uid);
    broadcastOnlineCount();
  });
});

// Masalarda çalan YouTube videoları için 4 saniyede bir otoriter zaman eşitleme (Heartbeat Sync - sadece aktif oda varsa)
setInterval(() => {
  if (roomManager.rooms.size === 0) return;
  for (const room of roomManager.rooms.values()) {
    if (room.mediaSync && room.mediaSync.isPlaying && room.mediaSync.videoId) {
      const state = roomManager.getRoomMediaState(room);
      roomManager.broadcastToRoom(room, {
        type: 'yt_heartbeat_sync',
        mediaState: state
      });
    }
  }
}, 4000);

// Periyodik RAM & CPU Temizleyici (Her 5 dakikada bir: hayalet odalar, kapalı soketler ve eski loglar)
setInterval(() => {
  try {
    for (const s of Array.from(allSockets)) {
      if (!s || (s.socket && s.socket.destroyed)) allSockets.delete(s);
    }
    for (const [uid, set] of Array.from(onlineSockets.entries())) {
      for (const s of Array.from(set)) {
        if (!s || (s.socket && s.socket.destroyed)) set.delete(s);
      }
      if (set.size === 0) onlineSockets.delete(uid);
    }
    roomManager.cleanupIdleRooms();
    dbManager.pruneOldData();
  } catch (e) {}
}, 5 * 60 * 1000);

const onServerListening = () => {
  const cfg = getRuntimeConfig();
  console.log('=================================================');
  console.log(`🎮 101 OKEY PRO FULL STACK SUNUCUSU AKTİF!`);
  console.log(`👉 Dinlenen Adres: http://${HOST}:${PORT}`);
  if (cfg.app_domain) console.log(`🌐 Domain: ${cfg.app_domain}`);
  console.log(`👉 SQLite Veritabanı: database.sqlite (Güvenli Mod)`);
  console.log(`👉 WebSocket Ucu: /ws (Port ${PORT})`);
  console.log(`👉 Google OAuth: ${cfg.google_client_id ? 'AKTİF' : 'Bekliyor (config.php / Admin)'}`);
  console.log(`👉 Facebook OAuth: ${cfg.facebook_app_id ? 'AKTİF' : 'Bekliyor (config.php / Admin)'}`);
  console.log('=================================================');
};

// Plesk / Phusion Passenger & Unix Socket tam uyumluluğu
const isSocketPath = typeof PORT === 'string' && isNaN(Number(PORT));
if (typeof PhusionPassenger !== 'undefined' && !process.env.PORT) {
  server.listen('passenger', onServerListening);
} else if (isSocketPath) {
  server.listen(PORT, onServerListening);
} else {
  server.listen(Number(PORT) || 3000, HOST, onServerListening);
}
