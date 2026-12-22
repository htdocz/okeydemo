/**
 * 101 Okey Pro - SQLite Database Manager (Node 26 Native & PHP 8.4 Compatible)
 * Saf native node:sqlite kullanarak sıfır npm bağımlılığı ile çalışır.
 * SQL Injection saldırılarına karşı %100 Prepared Statements ile korunmuştur.
 */

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

function loadDbConfig() {
  try {
    const cfgPath = path.join(ROOT_DIR, 'config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed && parsed.database) return parsed.database;
    }
  } catch (e) {}
  return { type: 'sqlite', sqlite_path: 'database.sqlite' };
}

const DB_CONFIG = loadDbConfig();
const DB_TYPE = (process.env.DB_TYPE || DB_CONFIG.type || 'sqlite').toLowerCase();
const DB_PATH = path.resolve(ROOT_DIR, DB_CONFIG.sqlite_path || 'database.sqlite');

class DatabaseManager {
  constructor() {
    this.dbType = DB_TYPE;
    this.mysqlPool = null;
    this.mysqlReady = false;
    this.mysqlError = null;
    this.db = new DatabaseSync(DB_PATH);
    this.initTables();
    if (this.dbType === 'mysql') {
      this.initMysqlBridge();
    }
  }

  async initMysqlBridge() {
    try {
      const mysqlCfg = DB_CONFIG.mysql || {};
      const host = process.env.DB_HOST || mysqlCfg.host || '127.0.0.1';
      const port = parseInt(process.env.DB_PORT || mysqlCfg.port || '3306', 10);
      const user = process.env.DB_USER || mysqlCfg.user || 'root';
      const password = process.env.DB_PASSWORD || mysqlCfg.password || '';
      const database = process.env.DB_NAME || mysqlCfg.database || 'okey101_pro';

      const mysql2 = await import('mysql2/promise');
      this.mysqlPool = mysql2.createPool({ host, port, user, password, database, waitForConnections: true, connectionLimit: 10 });
      await this.mysqlPool.query('SELECT 1');
      const schemaPath = path.join(ROOT_DIR, 'sql', 'mysql_schema.sql');
      if (fs.existsSync(schemaPath)) {
        const sql = fs.readFileSync(schemaPath, 'utf8');
        const statements = sql.split(';').map(s => s.trim()).filter(Boolean);
        for (const st of statements) {
          if (!st.startsWith('--')) await this.mysqlPool.query(st);
        }
      }
      this.mysqlReady = true;
      console.log(`✓ Harici MySQL Veritabanı Bağlandı: ${host}:${port}/${database}`);
    } catch (err) {
      this.mysqlError = err.message;
      console.warn(`⚠️ MySQL bağlantısı kurulamadı (${err.message}). Yerel SQLite üzerinden kesintisiz devam ediliyor.`);
    }
  }

  getDbInfo() {
    return {
      configuredType: this.dbType,
      activeEngine: (this.dbType === 'mysql' && this.mysqlReady) ? 'MySQL + SQLite Sync' : 'SQLite Native',
      mysqlReady: this.mysqlReady,
      mysqlError: this.mysqlError
    };
  }

  mirrorToMysql(sql, params = []) {
    if (!this.mysqlReady || !this.mysqlPool) return;
    this.mysqlPool.execute(sql, params).catch(() => {});
  }

  initTables() {
    // 1. Kullanıcılar Tablosu
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        chips INTEGER DEFAULT 100000,
        diamonds INTEGER DEFAULT 500,
        level INTEGER DEFAULT 1,
        xp INTEGER DEFAULT 0,
        avatar TEXT DEFAULT 'ali.webp',
        role TEXT DEFAULT 'user',
        is_banned INTEGER DEFAULT 0,
        daily_claimed_at TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 2. Aktif ve Kayıtlı Odalar
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        stake INTEGER NOT NULL,
        rules_json TEXT NOT NULL,
        created_by INTEGER,
        is_private INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 3. Oyun Sohbet Geçmişi
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chat_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        username TEXT,
        room_id TEXT,
        message TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 4. Sistem Ayarları (Admin tarafından değiştirilebilir)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS system_settings (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `);

    // 5. Arkadaşlık Tablosu (Friends System)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS friends (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        friend_id INTEGER NOT NULL,
        status TEXT DEFAULT 'accepted',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, friend_id)
      );
    `);

    // 6. Mağaza / Kullanıcı Envanteri Tablosu
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_inventory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        item_id TEXT NOT NULL,
        item_type TEXT NOT NULL,
        purchased_at TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, item_id)
      );
    `);

    // 7. Günlük Görevler Tablosu
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_quests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        quest_key TEXT NOT NULL,
        quest_date TEXT NOT NULL,
        progress INTEGER DEFAULT 0,
        claimed INTEGER DEFAULT 0,
        UNIQUE(user_id, quest_key, quest_date)
      );
    `);

    // 8. Oyun İçi Destek Talepleri (Support Tickets)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS support_tickets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        subject TEXT NOT NULL,
        category TEXT DEFAULT 'Genel',
        message TEXT NOT NULL,
        status TEXT DEFAULT 'open',
        admin_reply TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 9. Toplu Duyurular (Site İçi & Mail)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS announcements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        type TEXT DEFAULT 'info',
        send_email INTEGER DEFAULT 0,
        email_sent_count INTEGER DEFAULT 0,
        created_by TEXT DEFAULT 'admin',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 10. Çip Sipariş Kayıtları
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chip_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        package_id TEXT NOT NULL,
        chips_amount INTEGER NOT NULL,
        price_tl REAL NOT NULL,
        status TEXT DEFAULT 'completed',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // OAuth, Mağaza, İstatistik & Günlük Seri kolonları (mevcut veritabanları için güvenli migrasyon)
    try { this.db.exec('ALTER TABLE users ADD COLUMN oauth_provider TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN oauth_id TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN login_streak INTEGER DEFAULT 0'); } catch (e) {}
    try { this.db.exec("ALTER TABLE users ADD COLUMN equipped_frame TEXT DEFAULT 'none'"); } catch (e) {}
    try { this.db.exec("ALTER TABLE users ADD COLUMN equipped_theme TEXT DEFAULT 'emerald'"); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN xp_boost_until TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN wins INTEGER DEFAULT 0'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN games_played INTEGER DEFAULT 0'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN email TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN referred_by TEXT'); } catch (e) {}

    // Varsayılan sistem ayarlarını yükle
    const defaultSettings = [
      ['starting_chips', '100000'],
      ['starting_diamonds', '500'],
      ['daily_bonus_chips', '50000'],
      ['daily_bonus_diamonds', '50'],
      ['site_name', 'HancıOkey'],
      ['maintenance_mode', 'false'],
      ['app_domain', ''],
      ['google_client_id', ''],
      ['google_client_secret', ''],
      ['facebook_app_id', ''],
      ['facebook_app_secret', ''],
      ['theme_default_mode', 'dark'],
      ['theme_bg_dark', '#06151c'],
      ['theme_accent_gold', '#f0c365'],
      ['theme_table_felt', '#0d3840'],
      ['theme_btn_primary', '#2e7d32'],
      ['smtp_host', ''],
      ['smtp_port', '587'],
      ['smtp_user', ''],
      ['smtp_pass', ''],
      ['smtp_from', '']
    ];

    const insertSetting = this.db.prepare(
      'INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)'
    );

    for (const [key, val] of defaultSettings) {
      insertSetting.run(key, val);
    }
  }

  // --- KULLANICI İŞLEMLERİ (PREPARED STATEMENTS İLE %100 GÜVENLİ) ---
  getUserById(id) {
    const stmt = this.db.prepare('SELECT id, username, email, chips, diamonds, level, xp, wins, games_played, avatar, role, is_banned, daily_claimed_at, login_streak, equipped_frame, equipped_theme, xp_boost_until, created_at FROM users WHERE id = ?');
    const user = stmt.get(id);
    if (user) {
      user.inventory = this.getUserInventory(id);
    }
    return user;
  }

  getUserByUsername(username) {
    const stmt = this.db.prepare('SELECT * FROM users WHERE username = ?');
    return stmt.get(username);
  }

  getUserByOAuth(provider, oauthId) {
    const stmt = this.db.prepare('SELECT * FROM users WHERE oauth_provider = ? AND oauth_id = ?');
    return stmt.get(provider, String(oauthId));
  }

  createUser({ username, password_hash, salt, chips, diamonds, avatar, role = 'user', oauth_provider = null, oauth_id = null }) {
    const stmt = this.db.prepare(`
      INSERT INTO users (username, password_hash, salt, chips, diamonds, avatar, role, oauth_provider, oauth_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const res = stmt.run(username, password_hash, salt, chips, diamonds, avatar, role, oauth_provider, oauth_id ? String(oauth_id) : null);
    return res.lastInsertRowid;
  }

  updateUserChips(userId, deltaChips) {
    const stmt = this.db.prepare('UPDATE users SET chips = MAX(0, chips + ?) WHERE id = ?');
    stmt.run(deltaChips, userId);
    return this.getUserById(userId);
  }

  updateUserDiamonds(userId, deltaDiamonds) {
    const stmt = this.db.prepare('UPDATE users SET diamonds = MAX(0, diamonds + ?) WHERE id = ?');
    stmt.run(deltaDiamonds, userId);
    return this.getUserById(userId);
  }

  updateUserLevelAndXp(userId, addXp) {
    const user = this.getUserById(userId);
    if (!user) return null;
    const hasBoost = user.xp_boost_until && new Date(user.xp_boost_until).getTime() > Date.now();
    const effectiveXp = hasBoost ? Math.round(addXp * 2) : Math.round(addXp);

    let newXp = (user.xp || 0) + effectiveXp;
    let newLevel = user.level || 1;
    let leveledUp = 0;

    while (newXp >= newLevel * 1000) {
      newXp -= newLevel * 1000;
      newLevel += 1;
      leveledUp += 1;
    }

    const bonusChips = leveledUp * 25000;
    const bonusDiamonds = leveledUp * 25;

    const stmt = this.db.prepare('UPDATE users SET level = ?, xp = ?, chips = chips + ?, diamonds = diamonds + ? WHERE id = ?');
    stmt.run(newLevel, newXp, bonusChips, bonusDiamonds, userId);
    this.mirrorToMysql('UPDATE users SET level = ?, xp = ?, chips = chips + ?, diamonds = diamonds + ? WHERE id = ?', [newLevel, newXp, bonusChips, bonusDiamonds, userId]);

    const updated = this.getUserById(userId);
    if (updated) {
      updated._levelUpInfo = leveledUp > 0 ? { leveledUp, newLevel, bonusChips, bonusDiamonds, effectiveXp } : null;
    }
    return updated;
  }

  updateUserAvatar(userId, avatar) {
    const stmt = this.db.prepare('UPDATE users SET avatar = ? WHERE id = ?');
    stmt.run(avatar, userId);
    this.mirrorToMysql('UPDATE users SET avatar = ? WHERE id = ?', [avatar, userId]);
    return this.getUserById(userId);
  }

  setDailyClaimed(userId, newStreak = 1) {
    const stmt = this.db.prepare('UPDATE users SET daily_claimed_at = CURRENT_TIMESTAMP, login_streak = ? WHERE id = ?');
    stmt.run(newStreak, userId);
    this.mirrorToMysql('UPDATE users SET daily_claimed_at = NOW(), login_streak = ? WHERE id = ?', [newStreak, userId]);
  }

  getUserInventory(userId) {
    try {
      const stmt = this.db.prepare('SELECT item_id, item_type, purchased_at FROM user_inventory WHERE user_id = ? ORDER BY purchased_at DESC');
      return stmt.all(userId);
    } catch (e) {
      return [];
    }
  }

  addInventoryItem(userId, itemId, itemType) {
    const stmt = this.db.prepare('INSERT OR IGNORE INTO user_inventory (user_id, item_id, item_type) VALUES (?, ?, ?)');
    stmt.run(userId, itemId, itemType);
    this.mirrorToMysql('INSERT IGNORE INTO user_inventory (user_id, item_id, item_type) VALUES (?, ?, ?)', [userId, itemId, itemType]);
    return this.getUserInventory(userId);
  }

  updateUserEquipment(userId, { frame, theme }) {
    if (frame !== undefined) {
      this.db.prepare('UPDATE users SET equipped_frame = ? WHERE id = ?').run(frame, userId);
      this.mirrorToMysql('UPDATE users SET equipped_frame = ? WHERE id = ?', [frame, userId]);
    }
    if (theme !== undefined) {
      this.db.prepare('UPDATE users SET equipped_theme = ? WHERE id = ?').run(theme, userId);
      this.mirrorToMysql('UPDATE users SET equipped_theme = ? WHERE id = ?', [theme, userId]);
    }
    return this.getUserById(userId);
  }

  setXpBoost(userId, hours = 24) {
    const until = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    this.db.prepare('UPDATE users SET xp_boost_until = ? WHERE id = ?').run(until, userId);
    this.mirrorToMysql('UPDATE users SET xp_boost_until = ? WHERE id = ?', [until, userId]);
    return this.getUserById(userId);
  }

  // --- GALİBİYET & SIRALAMA (LEADERBOARD) ---
  incrementUserStats(userId, { wins = 0, games = 0 } = {}) {
    this.db.prepare('UPDATE users SET wins = COALESCE(wins, 0) + ?, games_played = COALESCE(games_played, 0) + ? WHERE id = ?').run(wins, games, userId);
    this.mirrorToMysql('UPDATE users SET wins = COALESCE(wins, 0) + ?, games_played = COALESCE(games_played, 0) + ? WHERE id = ?', [wins, games, userId]);
    return this.getUserById(userId);
  }

  getLeaderboard(limit = 25) {
    return this.db.prepare(`
      SELECT id, username, avatar, level, xp, COALESCE(wins, 0) as wins, COALESCE(games_played, 0) as games_played, chips, equipped_frame
      FROM users
      WHERE is_banned = 0
      ORDER BY COALESCE(wins, 0) DESC, level DESC, chips DESC
      LIMIT ?
    `).all(limit);
  }

  // --- GÜNLÜK GÖREVLER (DAILY QUESTS) ---
  getUserQuests(userId, dateStr) {
    return this.db.prepare('SELECT quest_key, progress, claimed FROM user_quests WHERE user_id = ? AND quest_date = ?').all(userId, dateStr);
  }

  incrementQuestProgress(userId, questKey, dateStr, delta = 1) {
    this.db.prepare(`
      INSERT INTO user_quests (user_id, quest_key, quest_date, progress, claimed)
      VALUES (?, ?, ?, ?, 0)
      ON CONFLICT(user_id, quest_key, quest_date) DO UPDATE SET progress = progress + ?
    `).run(userId, questKey, dateStr, delta, delta);
  }

  markQuestClaimed(userId, questKey, dateStr) {
    this.db.prepare('UPDATE user_quests SET claimed = 1 WHERE user_id = ? AND quest_key = ? AND quest_date = ?').run(userId, questKey, dateStr);
  }

  // --- OYUN İÇİ DESTEK TALEPLERİ (SUPPORT TICKETS) ---
  createSupportTicket({ userId, username, subject, category = 'Genel', message }) {
    const res = this.db.prepare(`
      INSERT INTO support_tickets (user_id, username, subject, category, message, status)
      VALUES (?, ?, ?, ?, ?, 'open')
    `).run(userId, username, subject, category, message);
    return this.db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(res.lastInsertRowid);
  }

  getUserTickets(userId) {
    return this.db.prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(userId);
  }

  getAllTickets(limit = 100) {
    return this.db.prepare('SELECT * FROM support_tickets ORDER BY CASE WHEN status = "open" THEN 0 ELSE 1 END, id DESC LIMIT ?').all(limit);
  }

  replySupportTicket(ticketId, adminReply, status = 'answered') {
    this.db.prepare('UPDATE support_tickets SET admin_reply = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(adminReply, status, ticketId);
    return this.db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId);
  }

  // --- TOPLU DUYURULAR (SITE + MAIL) ---
  createAnnouncement({ title, message, type = 'info', sendEmail = false, emailSentCount = 0, createdBy = 'admin' }) {
    const res = this.db.prepare(`
      INSERT INTO announcements (title, message, type, send_email, email_sent_count, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(title, message, type, sendEmail ? 1 : 0, emailSentCount, createdBy);
    return this.db.prepare('SELECT * FROM announcements WHERE id = ?').get(res.lastInsertRowid);
  }

  getAnnouncements(limit = 15) {
    return this.db.prepare('SELECT * FROM announcements ORDER BY id DESC LIMIT ?').all(limit);
  }

  deleteAnnouncement(id) {
    this.db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
    return true;
  }

  getAllUserEmails() {
    return this.db.prepare("SELECT id, username, email FROM users WHERE email IS NOT NULL AND email != '' AND is_banned = 0").all();
  }

  updateUserEmail(userId, email) {
    this.db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, userId);
    return this.getUserById(userId);
  }

  // --- ÇİP SİPARİŞLERİ ---
  createChipOrder({ userId, username, packageId, chipsAmount, priceTl, status = 'completed' }) {
    const res = this.db.prepare(`
      INSERT INTO chip_orders (user_id, username, package_id, chips_amount, price_tl, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(userId, username, packageId, chipsAmount, priceTl, status);
    return res.lastInsertRowid;
  }

  // --- ADMİN PANELİ METODLARI ---
  getAllUsers(limit = 50, offset = 0) {
    const stmt = this.db.prepare(`
      SELECT id, username, chips, diamonds, level, xp, avatar, role, is_banned, created_at
      FROM users
      ORDER BY id DESC
      LIMIT ? OFFSET ?
    `);
    return stmt.all(limit, offset);
  }

  getTotalUsersCount() {
    const stmt = this.db.prepare('SELECT COUNT(*) as count FROM users');
    const res = stmt.get();
    return res ? res.count : 0;
  }

  getEconomyStats() {
    const stmt = this.db.prepare('SELECT SUM(chips) as totalChips, SUM(diamonds) as totalDiamonds, COUNT(*) as totalUsers FROM users');
    const res = stmt.get();
    return {
      totalChips: res ? (res.totalChips || 0) : 0,
      totalDiamonds: res ? (res.totalDiamonds || 0) : 0,
      totalUsers: res ? (res.totalUsers || 0) : 0
    };
  }

  adminUpdateUser(userId, { chips, diamonds, level, role, is_banned }) {
    const stmt = this.db.prepare(`
      UPDATE users
      SET chips = ?, diamonds = ?, level = ?, role = ?, is_banned = ?
      WHERE id = ?
    `);
    stmt.run(chips, diamonds, level, role, is_banned ? 1 : 0, userId);
    return this.getUserById(userId);
  }

  adminResetPassword(userId, password_hash, salt) {
    const stmt = this.db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?');
    stmt.run(password_hash, salt, userId);
    return true;
  }

  adminDeleteUser(userId) {
    const stmt = this.db.prepare('DELETE FROM users WHERE id = ?');
    stmt.run(userId);
    return true;
  }

  getAllChatLogs(limit = 100) {
    const stmt = this.db.prepare(`
      SELECT id, user_id, username, room_id, message, created_at
      FROM chat_logs
      ORDER BY id DESC
      LIMIT ?
    `);
    return stmt.all(limit);
  }

  clearAllChatLogs() {
    this.db.prepare('DELETE FROM chat_logs').run();
    return true;
  }

  // --- GERÇEK ODALAR / MASALAR (SQLITE VERİTABANI PERSISTENCE) ---
  createRoom({ id, name, stake, rules_json, created_by = null, is_private = 0 }) {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO rooms (id, name, stake, rules_json, created_by, is_private)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, name, stake, typeof rules_json === 'string' ? rules_json : JSON.stringify(rules_json), created_by, is_private);
    return this.getRoomById(id);
  }

  getRoomById(id) {
    const stmt = this.db.prepare('SELECT * FROM rooms WHERE id = ?');
    const r = stmt.get(id);
    if (!r) return null;
    try { r.rules = JSON.parse(r.rules_json); } catch (e) { r.rules = {}; }
    return r;
  }

  getAllRooms() {
    const stmt = this.db.prepare('SELECT * FROM rooms ORDER BY created_at DESC');
    const rows = stmt.all();
    return rows.map(r => {
      try { r.rules = JSON.parse(r.rules_json); } catch (e) { r.rules = {}; }
      return r;
    });
  }

  deleteRoom(id) {
    const stmt = this.db.prepare('DELETE FROM rooms WHERE id = ?');
    stmt.run(id);
  }

  getTotalChipsCount() {
    const stmt = this.db.prepare('SELECT SUM(chips) as total FROM users');
    const res = stmt.get();
    return res && res.total ? res.total : 0;
  }

  // --- SİSTEM AYARLARI ---
  getSettings() {
    const stmt = this.db.prepare('SELECT key, value FROM system_settings');
    const rows = stmt.all();
    const settings = {};
    for (const r of rows) settings[r.key] = r.value;
    return settings;
  }

  updateSetting(key, value) {
    const stmt = this.db.prepare(`
      INSERT INTO system_settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);
    stmt.run(key, String(value));
  }

  // --- CHAT LOGLARI ---
  saveChatLog(userId, username, roomId, message) {
    const stmt = this.db.prepare(`
      INSERT INTO chat_logs (user_id, username, room_id, message)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(userId, username, roomId, message);
  }

  getRecentChatLogs(roomId, limit = 30) {
    const stmt = this.db.prepare(`
      SELECT id, user_id, username, message, created_at
      FROM chat_logs
      WHERE room_id = ?
      ORDER BY id DESC
      LIMIT ?
    `);
    return stmt.all(roomId, limit).reverse();
  }

  // --- ARKADAŞLIK SİSTEMİ (FRIENDS SYSTEM) ---
  addFriend(userId, friendId) {
    if (userId === friendId) return { success: false, reason: 'Kendinizi arkadaş ekleyemezsiniz!' };
    try {
      const stmt1 = this.db.prepare(`
        INSERT OR IGNORE INTO friends (user_id, friend_id, status) VALUES (?, ?, 'accepted')
      `);
      stmt1.run(userId, friendId);

      // Karşılıklı arkadaşlık ekle
      const stmt2 = this.db.prepare(`
        INSERT OR IGNORE INTO friends (user_id, friend_id, status) VALUES (?, ?, 'accepted')
      `);
      stmt2.run(friendId, userId);

      return { success: true };
    } catch (e) {
      return { success: false, reason: 'Arkadaş eklenemedi.' };
    }
  }

  removeFriend(userId, friendId) {
    const stmt = this.db.prepare('DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)');
    stmt.run(userId, friendId, friendId, userId);
    return { success: true };
  }

  isFriend(userId, friendId) {
    const stmt = this.db.prepare('SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?');
    return !!stmt.get(userId, friendId);
  }

  getFriends(userId) {
    const stmt = this.db.prepare(`
      SELECT u.id, u.username, u.chips, u.level, u.avatar, f.created_at as friendship_date
      FROM friends f
      JOIN users u ON u.id = f.friend_id
      WHERE f.user_id = ?
      ORDER BY u.username ASC
    `);
    return stmt.all(userId);
  }

  searchUsers(query, currentUserId) {
    const stmt = this.db.prepare(`
      SELECT id, username, chips, level, avatar
      FROM users
      WHERE username LIKE ? AND id != ?
      LIMIT 15
    `);
    return stmt.all(`%${query}%`, currentUserId);
  }
}

export const dbManager = new DatabaseManager();
