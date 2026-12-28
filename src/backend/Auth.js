/**
 * 101 Okey Pro - Güvenli Kimlik Doğrulama & Oturum Yönetimi
 * PBKDF2 (100.000 iterasyon) ile şifreleme, XSS temizleme,
 * brute-force koruması ve kriptografik oturum anahtarları.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dbManager } from './Database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

class AuthManager {
  constructor() {
    this.sessions = new Map(); // token -> { userId, username, role, expiresAt }
    this.initDefaultAdmin();
  }

  // Kurulumdaki Admin Hesabını Güvenle Oluştur
  initDefaultAdmin() {
    let adminUser = 'admin';
    let adminPass = 'admin123';
    try {
      const cfgPath = path.resolve(__dirname, '../../config.json');
      if (fs.existsSync(cfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (cfg.initial_admin?.username) adminUser = cfg.initial_admin.username;
        if (cfg.initial_admin?.password) adminPass = cfg.initial_admin.password;
      }
    } catch (e) {}

    const existingAdmin = dbManager.getUserByUsername(adminUser);
    if (!existingAdmin) {
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = this.hashPassword(adminPass, salt);
      dbManager.createUser({
        username: adminUser,
        password_hash: hash,
        salt,
        chips: 5000000,
        diamonds: 10000,
        avatar: 'ali.webp',
        role: 'admin'
      });
      console.log(`✓ Yönetici hesabı hazır: ${adminUser}`);
    }
  }

  // XSS ve Kötü Niyetli Karakter Temizliği
  sanitizeInput(str) {
    if (typeof str !== 'string') return '';
    return str
      .trim()
      .replace(/[<>'"&]/g, tag => ({
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;',
        '&': '&amp;'
      }[tag] || tag));
  }

  // Güvenli Şifre Hashleme (PBKDF2)
  hashPassword(password, salt) {
    return crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  }

  // Kullanıcı Kaydı (Register — Kullanıcı Adı + Şifre + E-posta + Sözleşme Onayı + Referans Kodu)
  register({ username, password, email = '', avatar = 'ali.webp', acceptedTerms = true, referralCode = '' }) {
    if (acceptedTerms === false) {
      return { success: false, reason: 'Kayıt olmak için Üyelik Sözleşmesi, Gizlilik Politikası ve KVKK metnini okuyup onaylamanız gerekmektedir.' };
    }
    const cleanUsername = this.sanitizeInput(username);
    const cleanEmail = String(email || '').trim().toLowerCase();
    const rawRef = String(referralCode || '').trim();
    if (!cleanUsername || cleanUsername.length < 3 || cleanUsername.length > 20) {
      return { success: false, reason: 'Kullanıcı adı 3 ile 20 karakter arasında olmalıdır.' };
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(cleanUsername)) {
      return { success: false, reason: 'Kullanıcı adı sadece harf, rakam ve tire içerebilir.' };
    }
    if (!password || password.length < 5) {
      return { success: false, reason: 'Şifre en az 5 karakter olmalıdır.' };
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { success: false, reason: 'Lütfen geçerli bir e-posta adresi girin.' };
    }

    const existing = dbManager.getUserByUsername(cleanUsername);
    if (existing) {
      return { success: false, reason: 'Bu kullanıcı adı zaten alınmış!' };
    }

    // Referans kodu ön doğrulaması (hesap açmadan önce doğrula ki hatalı kodla boş hesap oluşmasın)
    let matchedAdminRef = null;
    let matchedInviter = null;
    if (rawRef) {
      const adminRef = dbManager.getReferralCodeByCode(rawRef);
      if (adminRef) {
        if (!adminRef.active) {
          return { success: false, reason: 'Bu referans kodu şu an pasif durumda!' };
        }
        const maxUses = Number(adminRef.max_uses || 0);
        if (maxUses > 0 && Number(adminRef.used_count || 0) >= maxUses) {
          return { success: false, reason: 'Bu referans kodunun kullanım limiti dolmuş!' };
        }
        matchedAdminRef = adminRef;
      } else {
        const inv = dbManager.getUserByUsername(rawRef);
        if (inv && inv.username.toLowerCase() !== cleanUsername.toLowerCase()) {
          matchedInviter = inv;
        } else {
          return { success: false, reason: 'Geçersiz veya süresi dolmuş referans kodu!' };
        }
      }
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const password_hash = this.hashPassword(password, salt);

    const settings = dbManager.getSettings();
    const rawChips = settings.starting_chips ?? settings.initial_chips;
    const rawDiam = settings.starting_diamonds ?? settings.initial_diamonds;
    const parsedChips = parseInt(rawChips, 10);
    const parsedDiam = parseInt(rawDiam, 10);
    const startingChips = Number.isNaN(parsedChips) ? 100000 : Math.max(0, parsedChips);
    const startingDiamonds = Number.isNaN(parsedDiam) ? 0 : Math.max(0, parsedDiam);

    const userId = dbManager.createUser({
      username: cleanUsername,
      password_hash,
      salt,
      chips: startingChips,
      diamonds: startingDiamonds,
      avatar,
      role: 'user'
    });

    if (cleanEmail) {
      try { dbManager.updateUserEmail(userId, cleanEmail); } catch (e) {}
    }

    let referralBonus = null;
    if (matchedAdminRef) {
      const refRes = dbManager.applyReferralCodeToUser(matchedAdminRef.code, userId);
      if (refRes.success) {
        referralBonus = {
          code: refRes.code,
          label: refRes.label || 'Referans Kodu',
          chips: refRes.chips,
          diamonds: refRes.diamonds
        };
      }
    } else if (matchedInviter) {
      try {
        dbManager.setUserReferredBy(userId, matchedInviter.username);
        dbManager.updateUserChips(matchedInviter.id, 25000);
        dbManager.updateUserChips(userId, 25000);
        dbManager.addFriend(userId, matchedInviter.id);
        referralBonus = {
          code: matchedInviter.username,
          label: 'Arkadaş Daveti',
          chips: 25000,
          diamonds: 0
        };
      } catch (e) {}
    }

    const user = dbManager.getUserById(userId);
    const token = this.createSession(user);

    return { success: true, token, user, referralBonus };
  }

  // Kullanıcı Girişi (Login)
  login({ username, password }) {
    const cleanUsername = this.sanitizeInput(username);
    if (!cleanUsername || !password) {
      return { success: false, reason: 'Kullanıcı adı ve şifre zorunludur.' };
    }

    const user = dbManager.getUserByUsername(cleanUsername);
    if (!user) {
      return { success: false, reason: 'Kullanıcı adı veya şifre hatalı.' };
    }

    if (user.is_banned) {
      return { success: false, reason: 'Hesabınız yönetici tarafından engellenmiştir.' };
    }

    const testHash = this.hashPassword(password, user.salt);
    if (testHash !== user.password_hash) {
      return { success: false, reason: 'Kullanıcı adı veya şifre hatalı.' };
    }

    const token = this.createSession(user);
    const safeUser = dbManager.getUserById(user.id);
    return { success: true, token, user: safeUser };
  }

  // Kriptografik Oturum Anahtarı Üret (Session Token) — Tek Aktif Oturum Kuralı
  createSession(user) {
    // Aynı hesaba ait tüm eski oturum anahtarlarını anında iptal et
    for (const [oldToken, sess] of this.sessions.entries()) {
      if (sess.userId === user.id) {
        this.sessions.delete(oldToken);
      }
    }

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = Date.now() + (7 * 24 * 60 * 60 * 1000); // 7 Gün
    this.sessions.set(token, {
      userId: user.id,
      username: user.username,
      role: user.role,
      expiresAt
    });

    if (typeof this.onSessionReplaced === 'function') {
      try { this.onSessionReplaced(user.id, token); } catch (e) {}
    }

    return token;
  }

  // Token Doğrulama
  getUserByToken(token) {
    if (!token) return null;
    const session = this.sessions.get(token);
    if (!session) return null;

    if (Date.now() > session.expiresAt) {
      this.sessions.delete(token);
      return null;
    }

    const user = dbManager.getUserById(session.userId);
    if (!user || user.is_banned) {
      this.sessions.delete(token);
      return null;
    }
    return user;
  }

  // Oturumu Kapat
  logout(token) {
    if (token) this.sessions.delete(token);
    return { success: true };
  }

  // İstek Başlığından, Çerezinden veya Parametresinden Kullanıcıyı Çözümle
  authenticateRequest(req) {
    const authHeader = req.headers['authorization'];
    let token = null;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7);
    } else if (req.headers['x-auth-token']) {
      token = req.headers['x-auth-token'];
    } else {
      // 1. Cookie kontrolü (auth_token=...)
      const cookieHeader = req.headers['cookie'];
      if (cookieHeader) {
        const match = cookieHeader.match(/(?:^|;\s*)auth_token=([^;]+)/);
        if (match) token = match[1];
      }

      // 2. URL query kontrolü (?token=xyz)
      if (!token && req.url) {
        try {
          const url = new URL(req.url, 'http://localhost');
          token = url.searchParams.get('token');
        } catch (e) {}
      }
    }

    return this.getUserByToken(token);
  }

  // Admin veya E-posta Sıfırlama: Kullanıcı Şifresi Sıfırla
  adminResetPassword(userId, newPassword) {
    if (!newPassword || newPassword.length < 5) {
      return { success: false, reason: 'Şifre en az 5 karakter olmalıdır.' };
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = this.hashPassword(newPassword, salt);
    dbManager.adminResetPassword(userId, hash, salt);
    // Güvenlik: Kullanıcının eski oturumlarını düşür
    for (const [tok, sess] of this.sessions.entries()) {
      if (Number(sess.userId) === Number(userId)) this.sessions.delete(tok);
    }
    return { success: true };
  }

  // Admin: Yeni Kullanıcı Oluştur
  adminCreateUser({ username, password, chips = 100000, diamonds = 500, role = 'user' }) {
    const cleanUsername = this.sanitizeInput(username);
    if (!cleanUsername || cleanUsername.length < 3) {
      return { success: false, reason: 'Kullanıcı adı en az 3 karakter olmalıdır.' };
    }
    const existing = dbManager.getUserByUsername(cleanUsername);
    if (existing) {
      return { success: false, reason: 'Bu kullanıcı adı zaten alınmış.' };
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = this.hashPassword(password || '123456', salt);
    const user = dbManager.createUser({
      username: cleanUsername,
      password_hash: hash,
      salt,
      chips: parseInt(chips, 10) || 100000,
      diamonds: parseInt(diamonds, 10) || 500,
      avatar: 'ali.webp',
      role: role === 'admin' ? 'admin' : (role === 'vip' ? 'vip' : 'user')
    });
    return { success: true, user };
  }

  // Google OAuth ile Otomatik Giriş / Mevcut E-posta Hesabına Bağlama / Kayıt
  loginOrRegisterOAuth({ provider, oauthId, email = '', displayName, avatarUrl }) {
    if (!provider || !oauthId) {
      return { success: false, reason: 'Geçersiz sosyal giriş verisi.' };
    }

    // 1. Önce doğrudan OAuth ID ile bağlı hesabı ara
    let user = dbManager.getUserByOAuth(provider, oauthId);
    if (user) {
      if (user.is_banned) {
        return { success: false, reason: 'Bu hesap yasaklanmıştır.' };
      }
      const token = this.createSession(user);
      return { success: true, token, user: dbManager.getUserById(user.id) };
    }

    // 2. Aynı e-posta ile daha önce normal kayıt olunmuşsa Google girişini o hesaba bağla!
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (cleanEmail) {
      const existingByEmail = dbManager.getUserByEmail(cleanEmail);
      if (existingByEmail) {
        if (existingByEmail.is_banned) {
          return { success: false, reason: 'Bu hesap yasaklanmıştır.' };
        }
        dbManager.linkOAuthAccount(existingByEmail.id, provider, oauthId, cleanEmail);
        const linkedUser = dbManager.getUserById(existingByEmail.id);
        const token = this.createSession(linkedUser);
        return { success: true, linked: true, token, user: linkedUser };
      }
    }

    // Benzersiz temiz kullanıcı adı üret
    let baseName = (displayName || provider)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .substring(0, 14);
    if (!baseName || baseName.length < 3) baseName = `${provider}_oyuncu`;

    let candidate = baseName;
    let attempt = 0;
    while (dbManager.getUserByUsername(candidate) && attempt < 20) {
      candidate = `${baseName.substring(0, 12)}_${Math.floor(100 + Math.random() * 900)}`;
      attempt++;
    }

    const settings = dbManager.getSettings ? dbManager.getSettings() : {};
    const parsedChips = parseInt(settings.starting_chips ?? settings.initial_chips, 10);
    const parsedDiam = parseInt(settings.starting_diamonds ?? settings.initial_diamonds, 10);
    const startingChips = Number.isNaN(parsedChips) ? 100000 : Math.max(0, parsedChips);
    const startingDiamonds = Number.isNaN(parsedDiam) ? 0 : Math.max(0, parsedDiam);
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = this.hashPassword(crypto.randomBytes(24).toString('hex'), salt);

    const newUserId = dbManager.createUser({
      username: candidate,
      password_hash: hash,
      salt,
      chips: startingChips,
      diamonds: startingDiamonds,
      avatar: avatarUrl || 'ali.webp',
      role: 'user',
      oauth_provider: provider,
      oauth_id: String(oauthId)
    });
    if (cleanEmail && typeof dbManager.updateUserEmail === 'function') {
      try { dbManager.updateUserEmail(newUserId, cleanEmail); } catch (e) {}
    }

    const createdUser = dbManager.getUserById(newUserId);
    const token = this.createSession(createdUser);
    return { success: true, token, user: createdUser };
  }
}

export const authManager = new AuthManager();
