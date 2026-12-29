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

    // 8. Oyun İçi Destek Talepleri (Support Tickets & Sohbet Mesajları)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS support_tickets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        subject TEXT NOT NULL,
        category TEXT DEFAULT 'Genel',
        priority TEXT DEFAULT 'normal',
        message TEXT NOT NULL,
        status TEXT DEFAULT 'open',
        admin_reply TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS support_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id INTEGER NOT NULL,
        sender_id INTEGER,
        sender_name TEXT NOT NULL,
        sender_role TEXT DEFAULT 'user',
        message TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);
    try { this.db.exec("ALTER TABLE support_tickets ADD COLUMN priority TEXT DEFAULT 'normal'"); } catch (e) {}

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

      CREATE TABLE IF NOT EXISTS shop_items (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        name TEXT NOT NULL,
        icon TEXT DEFAULT '🎁',
        description TEXT DEFAULT '',
        currency TEXT DEFAULT 'chips',
        price INTEGER DEFAULT 0,
        price_label TEXT DEFAULT '',
        chips_amount INTEGER DEFAULT 0,
        diamonds_amount INTEGER DEFAULT 0,
        pack_qty INTEGER DEFAULT 1,
        badge TEXT DEFAULT '',
        active INTEGER DEFAULT 1,
        sort_order INTEGER DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS paytr_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        merchant_oid TEXT UNIQUE NOT NULL,
        user_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        item_id TEXT NOT NULL,
        item_name TEXT NOT NULL,
        item_category TEXT NOT NULL,
        amount_kurus INTEGER NOT NULL,
        chips_amount INTEGER DEFAULT 0,
        diamonds_amount INTEGER DEFAULT 0,
        pack_qty INTEGER DEFAULT 1,
        status TEXT DEFAULT 'pending',
        fail_reason TEXT DEFAULT '',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        paid_at TEXT
      );

      CREATE TABLE IF NOT EXISTS lobby_chat (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        username TEXT NOT NULL,
        role TEXT DEFAULT 'user',
        avatar TEXT DEFAULT 'ali.webp',
        message TEXT NOT NULL,
        is_deleted INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // OAuth, Mağaza, İstatistik, Rütbe, Görünen İsim & Oyuncu ID kolonları
    try { this.db.exec('ALTER TABLE users ADD COLUMN oauth_provider TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN oauth_id TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN login_streak INTEGER DEFAULT 0'); } catch (e) {}
    try { this.db.exec("ALTER TABLE users ADD COLUMN equipped_frame TEXT DEFAULT 'none'"); } catch (e) {}
    try { this.db.exec("ALTER TABLE users ADD COLUMN equipped_theme TEXT DEFAULT 'emerald'"); } catch (e) {}
    try { this.db.exec("ALTER TABLE users ADD COLUMN equipped_rack TEXT DEFAULT 'default'"); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN xp_boost_until TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN wins INTEGER DEFAULT 0'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN games_played INTEGER DEFAULT 0'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN email TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN referred_by TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN rank_points INTEGER DEFAULT 0'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN player_code TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN display_name TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE users ADD COLUMN active_minutes INTEGER DEFAULT 0'); } catch (e) {}
    try { this.db.exec("ALTER TABLE users ADD COLUMN full_name TEXT DEFAULT ''"); } catch (e) {}
    try { this.db.exec("ALTER TABLE users ADD COLUMN iban TEXT DEFAULT ''"); } catch (e) {}
    try { this.db.exec('ALTER TABLE user_inventory ADD COLUMN quantity INTEGER DEFAULT 1'); } catch (e) {}
    try { this.db.exec('ALTER TABLE shop_items ADD COLUMN pack_qty INTEGER DEFAULT 1'); } catch (e) {}
    try { this.db.exec('ALTER TABLE shop_items ADD COLUMN image_url TEXT'); } catch (e) {}

    // Anlık Anket Sistemi, Özel Mesajlaşma (DM) ve Admin Kontrollü Günlük Görev Tabloları
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS polls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        question TEXT NOT NULL,
        options_json TEXT NOT NULL,
        is_active INTEGER DEFAULT 1,
        created_by INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS poll_votes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        poll_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        option_index INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(poll_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS daily_quests_config (
        quest_key TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        icon TEXT DEFAULT '🎯',
        target INTEGER DEFAULT 1,
        reward_chips INTEGER DEFAULT 15000,
        reward_diamonds INTEGER DEFAULT 10,
        active INTEGER DEFAULT 1,
        sort_order INTEGER DEFAULT 10
      );
      CREATE TABLE IF NOT EXISTS private_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sender_id INTEGER NOT NULL,
        receiver_id INTEGER NOT NULL,
        message TEXT NOT NULL,
        is_read INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS password_resets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        email TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        used INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS user_notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        type TEXT NOT NULL DEFAULT 'info',
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        payload_json TEXT DEFAULT '{}',
        is_read INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS referral_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        label TEXT DEFAULT '',
        reward_chips INTEGER DEFAULT 0,
        reward_diamonds INTEGER DEFAULT 0,
        max_uses INTEGER DEFAULT 0,
        used_count INTEGER DEFAULT 0,
        active INTEGER DEFAULT 1,
        created_by INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS redeem_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        title TEXT DEFAULT '',
        reward_chips INTEGER DEFAULT 0,
        reward_diamonds INTEGER DEFAULT 0,
        reward_xp INTEGER DEFAULT 0,
        reward_item_id TEXT DEFAULT '',
        max_uses INTEGER DEFAULT 100,
        used_count INTEGER DEFAULT 0,
        expires_at TEXT DEFAULT '',
        active INTEGER DEFAULT 1,
        created_by INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS redeem_code_uses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        username TEXT DEFAULT '',
        redeemed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(code_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS monthly_cash_stats (
        month_key TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        active_minutes INTEGER DEFAULT 0,
        monthly_wins INTEGER DEFAULT 0,
        monthly_games INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (month_key, user_id)
      );
    `);

    // Mevcut kullanıcılar için boş player_code varsa otomatik 6 haneli ID üret (#100001 vb.)
    try {
      this.db.exec("UPDATE users SET player_code = CAST((100000 + id) AS TEXT) WHERE player_code IS NULL OR player_code = ''");
    } catch (e) {}

    // Mağaza ürünleri, ekstra hediyeler, gerçek avatar çerçeveleri ve dekorlu ıstaka temalarını yükle
    this.seedDefaultShopItems();
    this.seedExtraShopGifts();
    this.seedRealAvatarFrames();
    this.seedDecorativeRackThemes();
    this.seedDefaultQuestsConfig();

    // Varsayılan sistem ayarlarını yükle
    const defaultSettings = [
      ['starting_chips', '100000'],
      ['starting_diamonds', '0'],
      ['daily_bonus_chips', '50000'],
      ['daily_bonus_diamonds', '50'],
      ['rake_percent', '3'],
      ['room_leave_behavior', 'cancel_refund'],
      ['onesignal_app_id', ''],
      ['onesignal_rest_api_key', ''],
      ['total_commission_chips', '0'],
      ['site_name', 'HancıOkey'],
      ['maintenance_mode', 'false'],
      ['lobby_chat_enabled', 'true'],
      ['lobby_chat_cooldown_sec', '15'],
      ['lobby_chat_admin_only', 'false'],
      ['lobby_chat_block_links', 'true'],
      ['lobby_chat_blocked_words', 'reklam,bahis,casino,kumar'],
      ['tv_broadcast_json', '{"active":false,"title":"","url":"","channels":[]}'],
      ['voice_chat_enabled', 'true'],
      ['voice_turn_url', ''],
      ['voice_turn_user', ''],
      ['voice_turn_pass', ''],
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
      ['smtp_from', ''],
      ['room_stake_options', '1000,2500,5000,25000,100000,500000'],
      ['level_up_bonus_chips', '25000'],
      ['level_up_bonus_diamonds', '25'],
      ['seasonal_theme', 'none'],
      ['seasonal_snow_enabled', 'true'],
      ['seasonal_snow_density', 'light'],
      ['leaderboard_auto_period', 'off'],
      ['leaderboard_last_reward_at', ''],
      ['leaderboard_rewards_json', JSON.stringify({
        wins: [{ rank: 1, chips: 500000, diamonds: 250 }, { rank: 2, chips: 250000, diamonds: 120 }, { rank: 3, chips: 100000, diamonds: 50 }],
        chips: [{ rank: 1, chips: 300000, diamonds: 150 }, { rank: 2, chips: 150000, diamonds: 75 }, { rank: 3, chips: 75000, diamonds: 30 }],
        level: [{ rank: 1, chips: 350000, diamonds: 180 }, { rank: 2, chips: 175000, diamonds: 90 }, { rank: 3, chips: 80000, diamonds: 40 }],
        active: [{ rank: 1, chips: 400000, diamonds: 200 }, { rank: 2, chips: 200000, diamonds: 100 }, { rank: 3, chips: 100000, diamonds: 50 }]
      })],
      ['room_round_options', '1,3,5,7,11'],
      ['min_room_stake', '1000'],
      ['referral_bonus_chips', '25000'],
      ['bankruptcy_chips', '25000'],
      ['win_rank_points', '35'],
      ['play_rank_points', '10'],
      ['recaptcha_enabled', 'false'],
      ['recaptcha_site_key', ''],
      ['recaptcha_secret_key', ''],
      ['allow_bot_rooms', 'false'],
      ['online_count_offset', '0'],
      ['paytr_merchant_id', ''],
      ['paytr_merchant_key', ''],
      ['paytr_merchant_salt', ''],
      ['paytr_test_mode', '1'],
      ['site_contact_email', 'iletisim@hanciokey.com'],
      ['site_company_name', 'HancıOkey'],
      ['site_address', 'İstanbul, Türkiye'],
      ['site_phone', '']
    ];

    const insertSetting = this.db.prepare(
      'INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)'
    );

    for (const [key, val] of defaultSettings) {
      insertSetting.run(key, val);
    }
  }

  // --- RÜTBE & ÜNVAN SİSTEMİ (Acemi -> Çırak -> Kalfa -> Usta -> Büyük Usta) ---
  getRankInfo(rankPoints = 0) {
    const pts = Math.max(0, parseInt(rankPoints, 10) || 0);
    const tiers = [
      { title: 'Acemi', icon: '🥉', min: 0, color: '#94a3b8' },
      { title: 'Çırak', icon: '⚒️', min: 100, color: '#38bdf8' },
      { title: 'Kalfa', icon: '🛡️', min: 300, color: '#10b981' },
      { title: 'Usta', icon: '⚔️', min: 700, color: '#f59e0b' },
      { title: 'Büyük Usta', icon: '👑', min: 1500, color: '#ffd54f' }
    ];
    let currentIdx = 0;
    for (let i = tiers.length - 1; i >= 0; i--) {
      if (pts >= tiers[i].min) {
        currentIdx = i;
        break;
      }
    }
    const cur = tiers[currentIdx];
    const next = tiers[currentIdx + 1] || null;
    const progressPct = next
      ? Math.min(100, Math.round(((pts - cur.min) / (next.min - cur.min)) * 100))
      : 100;
    return {
      title: cur.title,
      icon: cur.icon,
      color: cur.color,
      points: pts,
      minPoints: cur.min,
      nextTitle: next ? next.title : null,
      nextMinPoints: next ? next.min : null,
      progressPct
    };
  }

  // --- MAĞAZA ÜRÜN YÖNETİMİ (ADMİN DİNAMİK EKLE / DÜZENLE / SİL) ---
  seedDefaultShopItems() {
    try {
      const countRow = this.db.prepare('SELECT COUNT(*) as cnt FROM shop_items').get();
      if (countRow && countRow.cnt > 0) return;
      const defaults = [
        { id: 'tariff_mini', category: 'tariff', name: 'Başlangıç Çip Paketi', icon: '🪙', description: '500.000 Çip + 50 Elmas anında hesabına geçer.', currency: 'tl', price: 49, price_label: '49 ₺', chips_amount: 500000, diamonds_amount: 50, badge: 'Ekonomik', sort_order: 1 },
        { id: 'tariff_pop', category: 'tariff', name: 'Popüler Usta Paketi', icon: '💰', description: '2.500.000 Çip + 300 Elmas — en çok tercih edilen.', currency: 'tl', price: 149, price_label: '149 ₺', chips_amount: 2500000, diamonds_amount: 300, badge: 'Popüler', sort_order: 2 },
        { id: 'tariff_vip', category: 'tariff', name: 'VIP Şampiyon Paketi', icon: '💎', description: '10.000.000 Çip + 1.500 Elmas + VIP ayrıcalığı.', currency: 'tl', price: 399, price_label: '399 ₺', chips_amount: 10000000, diamonds_amount: 1500, badge: 'VIP', sort_order: 3 },
        { id: 'tariff_king', category: 'tariff', name: 'Hancı Kral Paketi', icon: '👑', description: '30.000.000 Çip + 5.000 Elmas — masaların kralı!', currency: 'tl', price: 899, price_label: '899 ₺', chips_amount: 30000000, diamonds_amount: 5000, badge: 'En Avantajlı', sort_order: 4 },
        { id: 'gift_nazar', category: 'gift', name: 'Nazar Boncuğu (5 Adet)', icon: '🧿', description: 'Masadaki arkadaşına kem gözlerden koruyan 5 adet nazar boncuğu paketi!', currency: 'diamonds', price: 25, price_label: '25 Elmas / 5 Adet', chips_amount: 0, diamonds_amount: 0, pack_qty: 5, badge: '5 Adet', sort_order: 10 },
        { id: 'gift_rose', category: 'gift', name: 'Kırmızı Gül (10 Adet)', icon: '🌹', description: 'Masada 1.2sn gösteriş animasyonu ile gönderilen 10 adet kırmızı gül paketi.', currency: 'diamonds', price: 100, price_label: '100 Elmas / 10 Adet', chips_amount: 0, diamonds_amount: 0, pack_qty: 10, badge: '10 Adet', sort_order: 11 },
        { id: 'gift_coffee', category: 'gift', name: 'Türk Kahvesi (5 Adet)', icon: '🍵', description: 'Kırk yıl hatırlı bol köpüklü 5 adet Türk kahvesi paketi.', currency: 'diamonds', price: 50, price_label: '50 Elmas / 5 Adet', chips_amount: 0, diamonds_amount: 0, pack_qty: 5, badge: '5 Adet', sort_order: 12 },
        { id: 'gift_bouquet', category: 'gift', name: 'Çiçek Buketi (10 Adet)', icon: '💐', description: 'Göz alıcı özel 10 adet çiçek buketi paketi.', currency: 'diamonds', price: 100, price_label: '100 Elmas / 10 Adet', chips_amount: 0, diamonds_amount: 0, pack_qty: 10, badge: '10 Adet', sort_order: 13 },
        { id: 'gift_firework', category: 'gift', name: 'Havai Fişek (10 Adet)', icon: '🎆', description: 'Tüm masayı coşturan 10 adet havai fişek gösterisi paketi!', currency: 'diamonds', price: 100, price_label: '100 Elmas / 10 Adet', chips_amount: 0, diamonds_amount: 0, pack_qty: 10, badge: '10 Adet', sort_order: 14 },
        { id: 'gift_crown', category: 'gift', name: 'Altın Taç (5 Adet)', icon: '👑', description: 'Masadaki favori oyuncuna takabileceğin 5 adet altın taç paketi!', currency: 'diamonds', price: 200, price_label: '200 Elmas / 5 Adet', chips_amount: 0, diamonds_amount: 0, pack_qty: 5, badge: '5 Adet', sort_order: 15 },
        { id: 'frame_gold', category: 'frame', name: 'Altın VIP Çerçeve', icon: '✨', description: 'Profil fotoğrafının etrafında parlak altın çerçeve.', currency: 'chips', price: 250000, price_label: '250.000 Çip', chips_amount: 0, diamonds_amount: 0, badge: 'Çerçeve', sort_order: 20 },
        { id: 'frame_emerald', category: 'frame', name: 'Zümrüt Çerçeve', icon: '💚', description: 'Zümrüt yeşili parlayan özel avatar çerçevesi.', currency: 'chips', price: 400000, price_label: '400.000 Çip', chips_amount: 0, diamonds_amount: 0, badge: 'Çerçeve', sort_order: 21 },
        { id: 'frame_fire', category: 'frame', name: 'Ateşli Şampiyon Çerçevesi', icon: '🔥', description: 'Alev efektli şampiyon avatar çerçevesi.', currency: 'diamonds', price: 200, price_label: '200 Elmas', chips_amount: 0, diamonds_amount: 0, badge: 'Efsane', sort_order: 22 },
        { id: 'theme_royal', category: 'theme', name: 'Kraliyet Lacivert Masa', icon: '🟦', description: 'Lüks lacivert kadife oyun masası teması.', currency: 'chips', price: 300000, price_label: '300.000 Çip', chips_amount: 0, diamonds_amount: 0, badge: 'Tema', sort_order: 30 },
        { id: 'theme_bordeaux', category: 'theme', name: 'Bordo VIP Masa', icon: '🍷', description: 'Klasik bordo salon çuha masa teması.', currency: 'chips', price: 350000, price_label: '350.000 Çip', chips_amount: 0, diamonds_amount: 0, badge: 'Tema', sort_order: 31 },
        { id: 'theme_obsidian', category: 'theme', name: 'Obsidyen Siyah Masa', icon: '🖤', description: 'Karanlık altın detaylı premium masa teması.', currency: 'diamonds', price: 150, price_label: '150 Elmas', chips_amount: 0, diamonds_amount: 0, badge: 'VIP Tema', sort_order: 32 },
        { id: 'boost_xp2x', category: 'boost', name: '24 Saat 2x XP Katlayıcı', icon: '⚡', description: '24 saat boyunca oynadığın her elden 2 kat XP kazan!', currency: 'diamonds', price: 80, price_label: '80 Elmas', chips_amount: 0, diamonds_amount: 0, badge: 'Güçlendirici', sort_order: 40 }
      ];
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO shop_items
        (id, category, name, icon, description, currency, price, price_label, chips_amount, diamonds_amount, pack_qty, badge, active, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `);
      for (const it of defaults) {
        stmt.run(it.id, it.category, it.name, it.icon, it.description, it.currency, it.price, it.price_label, it.chips_amount, it.diamonds_amount, it.pack_qty || 1, it.badge, it.sort_order);
      }
    } catch (e) {}
  }

  seedRealAvatarFrames() {
    try {
      const realFrames = [
        { id: 'frame_dolukalpler', name: 'Dolu Kalpler (Hareketli)', icon: '💖', description: 'Profilinde hareketli kalp efektli özel avatar çerçevesi.', currency: 'diamonds', price: 180, price_label: '180 Elmas', image_url: './public/gfx/frames/dolukalpler.webp', badge: 'Hareketli', sort_order: 23 },
        { id: 'frame_hayaletcik', name: 'Hayaletçik (Hareketli)', icon: '👻', description: 'Eğlenceli hareketli hayalet efektli avatar çerçevesi.', currency: 'diamonds', price: 150, price_label: '150 Elmas', image_url: './public/gfx/frames/hayaletcik.webp', badge: 'Hareketli', sort_order: 24 },
        { id: 'frame_kedikulaklari', name: 'Kedi Kulakları (Hareketli)', icon: '🐱', description: 'Sevimli hareketli kedi kulakları avatar çerçevesi.', currency: 'chips', price: 450000, price_label: '450.000 Çip', image_url: './public/gfx/frames/kedikulaklari.webp', badge: 'Hareketli', sort_order: 25 },
        { id: 'frame_kedisapkasi', name: 'Kedi Şapkası (Hareketli)', icon: '🎩', description: 'Özel tasarım hareketli kedi şapkası çerçevesi.', currency: 'diamonds', price: 220, price_label: '220 Elmas', image_url: './public/gfx/frames/kedisapkasi.webp', badge: 'Hareketli', sort_order: 26 },
        { id: 'frame_kopekbaligi', name: 'Köpek Balığı (Hareketli)', icon: '🦈', description: 'Masalara korku salan hareketli köpek balığı çerçevesi.', currency: 'diamonds', price: 320, price_label: '320 Elmas', image_url: './public/gfx/frames/kopekbaligi.webp', badge: 'Efsane', sort_order: 27 },
        { id: 'frame_venom', name: 'Venom (Hareketli)', icon: '🕷️', description: 'Karanlık enerji yayan hareketli Venom çerçevesi.', currency: 'diamonds', price: 350, price_label: '350 Elmas', image_url: './public/gfx/frames/venom.webp', badge: 'VIP', sort_order: 28 },
        { id: 'frame_yalnizkurt', name: 'Yalnız Kurt (Hareketli)', icon: '🐺', description: 'Asil ve karizmatik hareketli Yalnız Kurt çerçevesi.', currency: 'diamonds', price: 260, price_label: '260 Elmas', image_url: './public/gfx/frames/yalnizkurt.webp', badge: 'Hareketli', sort_order: 29 },
        { id: 'frame_yitikmelek', name: 'Yitik Melek (Hareketli)', icon: '🪽', description: 'Kanat efektli özel hareketli Yitik Melek çerçevesi.', currency: 'diamonds', price: 300, price_label: '300 Elmas', image_url: './public/gfx/frames/yitikmelek.webp', badge: 'Efsane', sort_order: 30 },
        { id: 'frame_altin_tac', name: 'Altın Taç Çerçeve', icon: '👑', description: 'Klasik parlak altın taçlı avatar çerçevesi.', currency: 'chips', price: 300000, price_label: '300.000 Çip', image_url: './public/gfx/frames/altin_tac.png', badge: 'Çerçeve', sort_order: 31 },
        { id: 'frame_kraliyet', name: 'Kraliyet Çerçevesi', icon: '⚜️', description: 'Gösterişli kraliyet süslemeli avatar çerçevesi.', currency: 'chips', price: 500000, price_label: '500.000 Çip', image_url: './public/gfx/frames/kraliyet.png', badge: 'Premium', sort_order: 32 },
        { id: 'frame_yilbasi', name: 'Yılbaşı Özel Çerçeve', icon: '🎄', description: 'Kar ve çam ağacı süslemeli yılbaşı özel çerçevesi.', currency: 'chips', price: 250000, price_label: '250.000 Çip', image_url: './public/gfx/frames/yilbasi.png', badge: 'Sezonluk', sort_order: 33 },
        { id: 'frame_mucevher', name: 'Mücevher Çerçeve', icon: '💎', description: 'Parlayan değerli taşlarla bezeli özel çerçeve.', currency: 'diamonds', price: 140, price_label: '140 Elmas', image_url: './public/gfx/frames/mucevher.png', badge: 'Elmas', sort_order: 34 }
      ];
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO shop_items
        (id, category, name, icon, description, currency, price, price_label, chips_amount, diamonds_amount, pack_qty, image_url, badge, active, sort_order)
        VALUES (?, 'frame', ?, ?, ?, ?, ?, ?, 0, 0, 1, ?, ?, 1, ?)
      `);
      for (const f of realFrames) {
        stmt.run(f.id, f.name, f.icon, f.description, f.currency, f.price, f.price_label, f.image_url, f.badge, f.sort_order);
      }
    } catch (e) {}
  }

  seedExtraShopGifts() {
    try {
      const gifts = [
        { id: 'gift_tea', name: 'Tavşan Kanı Çay (10 Adet)', icon: '☕', description: 'İnce belli bardakta sıcacık çay ikramı — 10 adetlik kahvehane paketi!', currency: 'diamonds', price: 15, price_label: '15 Elmas / 10 Adet', pack_qty: 10, badge: '10 Adet', sort_order: 9 },
        { id: 'gift_soup', name: 'Mercimek Çorbası (5 Adet)', icon: '🍲', description: 'Dumanı tüten sıcacık lokanta çorbası — 5 adetlik paket!', currency: 'diamonds', price: 40, price_label: '40 Elmas / 5 Adet', pack_qty: 5, badge: 'Yeni', sort_order: 16 },
        { id: 'gift_baklava', name: 'Fıstıklı Baklava (5 Adet)', icon: '🍮', description: 'Antep fıstıklı çıtır altın baklava tepsisi — 5 adetlik paket!', currency: 'diamonds', price: 60, price_label: '60 Elmas / 5 Adet', pack_qty: 5, badge: 'Yeni', sort_order: 17 },
        { id: 'gift_hookah', name: 'Nargile Keyfi (5 Adet)', icon: '💨', description: 'Neon duman halkalı özel köz nargile şöleni — 5 adetlik paket!', currency: 'diamonds', price: 75, price_label: '75 Elmas / 5 Adet', pack_qty: 5, badge: 'Popüler', sort_order: 18 },
        { id: 'gift_diamond', name: 'Dev Elmas Yağmuru (5 Adet)', icon: '💎', description: 'Masayı ışıl ışıl aydınlatan dev prizma elmas yağmuru — 5 adetlik paket!', currency: 'diamonds', price: 150, price_label: '150 Elmas / 5 Adet', pack_qty: 5, badge: 'VIP', sort_order: 19 },
        { id: 'gift_sportscar', name: 'VIP Spor Araba (3 Adet)', icon: '🏎️', description: 'Masadan turbo alevleriyle geçen neon VIP süper spor araba — 3 adetlik paket!', currency: 'diamonds', price: 250, price_label: '250 Elmas / 3 Adet', pack_qty: 3, badge: 'Efsane', sort_order: 20 },
        { id: 'gift_dragon', name: 'Altın Ejderha (2 Adet)', icon: '🐉', description: 'Alevler ve şimşeklerle masayı sarsan efsanevi Altın Ejderha — 2 adetlik paket!', currency: 'diamonds', price: 400, price_label: '400 Elmas / 2 Adet', pack_qty: 2, badge: 'Kraliyet', sort_order: 21 }
      ];
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO shop_items
        (id, category, name, icon, description, currency, price, price_label, chips_amount, diamonds_amount, pack_qty, image_url, badge, active, sort_order)
        VALUES (?, 'gift', ?, ?, ?, ?, ?, ?, 0, 0, ?, '', ?, 1, ?)
      `);
      for (const g of gifts) {
        stmt.run(g.id, g.name, g.icon, g.description, g.currency, g.price, g.price_label, g.pack_qty, g.badge, g.sort_order);
      }
    } catch (e) {}
  }

  seedDecorativeRackThemes() {
    try {
      const racks = [
        { id: 'rack_walnut_gold', name: 'Osmanlı Ceviz & Pirinç Istaka', icon: '🪵', description: 'El oyması koyu ceviz ağacı, altın köşe perçinleri ve varaklı kenar şeridi.', currency: 'chips', price: 200000, price_label: '200.000 Çip', badge: 'Klasik Lüks', sort_order: 41 },
        { id: 'rack_mahogany_vip', name: 'Maun VIP Sedefli Istaka', icon: '🪑', description: 'Parlak bordo maun kaplama, sedef işlemeli süslemeler ve gümüş raylar.', currency: 'chips', price: 450000, price_label: '450.000 Çip', badge: 'VIP', sort_order: 42 },
        { id: 'rack_emerald_inlay', name: 'Zümrüt Mermer Istaka', icon: '💚', description: 'Zümrüt yeşili mermer doku, altın filigran kenarlık ve lüks parlama.', currency: 'diamonds', price: 150, price_label: '150 Elmas', badge: 'Özel', sort_order: 43 },
        { id: 'rack_royal_marble', name: 'Kraliyet Beyaz Mermer Istaka', icon: '👑', description: 'Altın damarlı beyaz mermer gövde ve kraliyet sarayı altın çerçevesi.', currency: 'diamonds', price: 240, price_label: '240 Elmas', badge: 'Premium', sort_order: 44 },
        { id: 'rack_obsidian_neon', name: 'Gece Obsidyen & Altın Istaka', icon: '🖤', description: 'Mat siyah obsidyen yüzey üzerinde ince altın-turkuaz LED vurgu çizgisi.', currency: 'diamonds', price: 280, price_label: '280 Elmas', badge: 'Efsane', sort_order: 45 },
        { id: 'rack_sakura_pearl', name: 'Gül Kurusu & İnci Istaka', icon: '🌸', description: 'İnci beyazı ve gül kurusu geçişli zarif dekoratif süslemeli ıstaka.', currency: 'diamonds', price: 210, price_label: '210 Elmas', badge: 'Yeni', sort_order: 46 }
      ];
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO shop_items
        (id, category, name, icon, description, currency, price, price_label, chips_amount, diamonds_amount, pack_qty, image_url, badge, active, sort_order)
        VALUES (?, 'rack', ?, ?, ?, ?, ?, ?, 0, 0, 1, '', ?, 1, ?)
      `);
      for (const r of racks) {
        stmt.run(r.id, r.name, r.icon, r.description, r.currency, r.price, r.price_label, r.badge, r.sort_order);
      }
    } catch (e) {}
  }

  seedDefaultQuestsConfig() {
    try {
      const cnt = this.db.prepare('SELECT COUNT(*) as c FROM daily_quests_config').get();
      if (cnt && cnt.c > 0) return;
      const defaults = [
        { quest_key: 'play_3_hands', title: '3 El Oyun Oyna', icon: '🎲', target: 3, reward_chips: 20000, reward_diamonds: 10, sort_order: 1 },
        { quest_key: 'win_1_hand', title: '1 El Kazan', icon: '🏆', target: 1, reward_chips: 35000, reward_diamonds: 20, sort_order: 2 },
        { quest_key: 'send_1_tea', title: 'Masaya 1 Çay/Hediye Ismarla', icon: '☕', target: 1, reward_chips: 15000, reward_diamonds: 10, sort_order: 3 }
      ];
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO daily_quests_config (quest_key, title, icon, target, reward_chips, reward_diamonds, active, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?)
      `);
      for (const q of defaults) {
        stmt.run(q.quest_key, q.title, q.icon, q.target, q.reward_chips, q.reward_diamonds, q.sort_order);
      }
    } catch (e) {}
  }

  getShopItems(includeInactive = false) {
    const sql = includeInactive
      ? 'SELECT * FROM shop_items ORDER BY sort_order ASC, id ASC'
      : 'SELECT * FROM shop_items WHERE active = 1 ORDER BY sort_order ASC, id ASC';
    return this.db.prepare(sql).all();
  }

  getShopItemById(id) {
    return this.db.prepare('SELECT * FROM shop_items WHERE id = ?').get(id);
  }

  upsertShopItem(item) {
    const id = (item.id || ('item_' + Date.now())).replace(/[^a-zA-Z0-9_-]/g, '_');
    const category = ['tariff', 'gift', 'frame', 'theme', 'boost'].includes(item.category) ? item.category : 'gift';
    const currency = ['tl', 'chips', 'diamonds'].includes(item.currency) ? item.currency : 'chips';
    const price = Math.max(0, parseInt(item.price, 10) || 0);
    const priceLabel = item.price_label || (currency === 'tl' ? `${price} ₺` : (currency === 'diamonds' ? `${price} Elmas` : `${price.toLocaleString('tr-TR')} Çip`));
    const chipsAmt = Math.max(0, parseInt(item.chips_amount, 10) || 0);
    const diamondsAmt = Math.max(0, parseInt(item.diamonds_amount, 10) || 0);
    const packQty = Math.max(1, parseInt(item.pack_qty, 10) || 1);
    const active = item.active === false || item.active === 0 ? 0 : 1;
    const sortOrder = parseInt(item.sort_order, 10) || 50;
    const imageUrl = String(item.image_url || '').trim();

    this.db.prepare(`
      INSERT INTO shop_items (id, category, name, icon, description, currency, price, price_label, chips_amount, diamonds_amount, pack_qty, image_url, badge, active, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        name = excluded.name,
        icon = excluded.icon,
        description = excluded.description,
        currency = excluded.currency,
        price = excluded.price,
        price_label = excluded.price_label,
        chips_amount = excluded.chips_amount,
        diamonds_amount = excluded.diamonds_amount,
        pack_qty = excluded.pack_qty,
        image_url = CASE WHEN excluded.image_url != '' THEN excluded.image_url ELSE shop_items.image_url END,
        badge = excluded.badge,
        active = excluded.active,
        sort_order = excluded.sort_order
    `).run(
      id,
      category,
      String(item.name || 'Yeni Ürün').slice(0, 60),
      String(item.icon || '🎁').slice(0, 8),
      String(item.description || '').slice(0, 200),
      currency,
      price,
      priceLabel,
      chipsAmt,
      diamondsAmt,
      packQty,
      imageUrl,
      String(item.badge || '').slice(0, 24),
      active,
      sortOrder
    );
    return this.getShopItemById(id);
  }

  deleteShopItem(id) {
    this.db.prepare('DELETE FROM shop_items WHERE id = ?').run(id);
    return { success: true };
  }

  // --- KULLANICI İŞLEMLERİ (PREPARED STATEMENTS İLE %100 GÜVENLİ) ---
  getUserById(id) {
    const stmt = this.db.prepare('SELECT id, player_code, username, display_name, email, full_name, iban, referred_by, chips, diamonds, level, xp, rank_points, wins, games_played, avatar, role, is_banned, daily_claimed_at, login_streak, equipped_frame, equipped_theme, equipped_rack, xp_boost_until, created_at FROM users WHERE id = ?');
    const user = stmt.get(id);
    if (user) {
      if (!user.player_code) {
        user.player_code = String(100000 + user.id);
        try { this.db.prepare('UPDATE users SET player_code = ? WHERE id = ?').run(user.player_code, user.id); } catch (e) {}
      }
      user.display_name = user.display_name || '';
      user.needsDisplayName = !user.display_name && user.role !== 'admin';
      user.rank_points = user.rank_points || 0;
      user.rankInfo = this.getRankInfo(user.rank_points);
      user.has_mobile_device = this.hasUserMobileDevice(id);
      user.inventory = this.getUserInventory(id);
      user.ownedItems = user.inventory.filter(x => (x.quantity ?? 1) > 0).map(x => x.item_id);
      user.giftCounts = {};
      for (const inv of user.inventory) {
        if (inv.item_type === 'gift' && (inv.quantity ?? 1) > 0) {
          user.giftCounts[inv.item_id] = inv.quantity ?? 1;
        }
      }
    }
    return user;
  }

  isDisplayNameTaken(displayName, excludeUserId = null) {
    const clean = String(displayName || '').trim();
    if (!clean) return false;
    const row = excludeUserId
      ? this.db.prepare('SELECT id FROM users WHERE (LOWER(display_name) = LOWER(?) OR LOWER(username) = LOWER(?)) AND id != ?').get(clean, clean, excludeUserId)
      : this.db.prepare('SELECT id FROM users WHERE LOWER(display_name) = LOWER(?) OR LOWER(username) = LOWER(?)').get(clean, clean);
    return !!row;
  }

  updateUserDisplayName(userId, displayName) {
    const clean = String(displayName || '').trim();
    if (clean.length < 3 || clean.length > 28) {
      return { success: false, reason: 'Görünen isim 3 ile 28 karakter arasında olmalıdır.' };
    }
    if (this.isDisplayNameTaken(clean, userId)) {
      return { success: false, reason: 'Bu isim başka bir oyuncu tarafından kullanılıyor! Lütfen başka bir isim seçin.' };
    }
    this.db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(clean, userId);
    return { success: true, user: this.getUserById(userId) };
  }

  // --- PAYTR GÜVENLİ SİPARİŞ YÖNETİMİ (ATOMIC IDEMPOTENCY) ---
  createPaytrOrder({ merchantOid, userId, username, itemId, itemName, itemCategory, amountKurus, chipsAmount = 0, diamondsAmount = 0, packQty = 1 }) {
    this.db.prepare(`
      INSERT INTO paytr_orders (merchant_oid, user_id, username, item_id, item_name, item_category, amount_kurus, chips_amount, diamonds_amount, pack_qty, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
    `).run(merchantOid, userId, username, itemId, itemName, itemCategory, amountKurus, chipsAmount, diamondsAmount, packQty);
    return this.getPaytrOrder(merchantOid);
  }

  getPaytrOrder(merchantOid) {
    return this.db.prepare('SELECT * FROM paytr_orders WHERE merchant_oid = ?').get(merchantOid);
  }

  completePaytrOrderAtomic(merchantOid) {
    // Atomik güncelleme: sadece status = 'pending' ise 'paid' yapar (çift bakiye yüklemeyi %100 engeller)
    const info = this.db.prepare("UPDATE paytr_orders SET status = 'paid', paid_at = CURRENT_TIMESTAMP WHERE merchant_oid = ? AND status = 'pending'").run(merchantOid);
    if (!info || info.changes !== 1) return null;
    return this.getPaytrOrder(merchantOid);
  }

  failPaytrOrder(merchantOid, reason = '') {
    this.db.prepare("UPDATE paytr_orders SET status = 'failed', fail_reason = ? WHERE merchant_oid = ? AND status = 'pending'").run(String(reason || '').slice(0, 200), merchantOid);
  }

  findUserByIdOrUsername(query) {
    const raw = String(query || '').trim();
    if (!raw) return null;
    const stripped = raw.replace(/^#/, '');
    if (/^\d+$/.test(stripped)) {
      const num = parseInt(stripped, 10);
      const byCode = this.db.prepare('SELECT id FROM users WHERE player_code = ? OR id = ?').get(stripped, num);
      if (byCode) return this.getUserById(byCode.id);
    }
    const byName = this.db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(display_name) = LOWER(?)').get(stripped, stripped);
    return byName ? this.getUserById(byName.id) : null;
  }

  addRankPoints(userId, delta) {
    const d = parseInt(delta, 10) || 0;
    if (!userId || d === 0) return this.getUserById(userId);
    this.db.prepare('UPDATE users SET rank_points = MAX(0, COALESCE(rank_points, 0) + ?) WHERE id = ?').run(d, userId);
    return this.getUserById(userId);
  }

  getUserByUsername(username) {
    const stmt = this.db.prepare('SELECT * FROM users WHERE username = ?');
    return stmt.get(username);
  }

  getUserByOAuth(provider, oauthId) {
    const stmt = this.db.prepare('SELECT * FROM users WHERE oauth_provider = ? AND oauth_id = ?');
    return stmt.get(provider, String(oauthId));
  }

  getUserByEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return null;
    const stmt = this.db.prepare('SELECT * FROM users WHERE LOWER(TRIM(email)) = ? LIMIT 1');
    return stmt.get(clean);
  }

  linkOAuthAccount(userId, provider, oauthId, email = '') {
    const cleanEmail = String(email || '').trim();
    this.db.prepare(`
      UPDATE users
      SET oauth_provider = ?, oauth_id = ?, email = CASE WHEN (email IS NULL OR TRIM(email) = '') AND ? != '' THEN ? ELSE email END
      WHERE id = ?
    `).run(provider, String(oauthId), cleanEmail, cleanEmail, userId);
    this.mirrorToMysql('UPDATE users SET oauth_provider = ?, oauth_id = ? WHERE id = ?', [provider, String(oauthId), userId]);
  }

  createUser({ username, password_hash, salt, chips, diamonds, avatar, role = 'user', oauth_provider = null, oauth_id = null }) {
    const stmt = this.db.prepare(`
      INSERT INTO users (username, password_hash, salt, chips, diamonds, avatar, role, oauth_provider, oauth_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const res = stmt.run(username, password_hash, salt, chips, diamonds, avatar, role, oauth_provider, oauth_id ? String(oauth_id) : null);
    const newId = res.lastInsertRowid;
    try {
      this.db.prepare('UPDATE users SET player_code = ? WHERE id = ?').run(String(100000 + Number(newId)), newId);
    } catch (e) {}
    return newId;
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

    const sCfg = this.getSettings();
    const parsedLvChips = parseInt(sCfg.level_up_bonus_chips, 10);
    const parsedLvDiam = parseInt(sCfg.level_up_bonus_diamonds, 10);
    const perLevelChips = Number.isNaN(parsedLvChips) ? 25000 : Math.max(0, parsedLvChips);
    const perLevelDiamonds = Number.isNaN(parsedLvDiam) ? 25 : Math.max(0, parsedLvDiam);
    const bonusChips = leveledUp * perLevelChips;
    const bonusDiamonds = leveledUp * perLevelDiamonds;

    const stmt = this.db.prepare('UPDATE users SET level = ?, xp = ?, chips = chips + ?, diamonds = diamonds + ? WHERE id = ?');
    stmt.run(newLevel, newXp, bonusChips, bonusDiamonds, userId);
    if (leveledUp > 0 && typeof this.onLevelUp === 'function') {
      try { this.onLevelUp(userId, newLevel, bonusChips, bonusDiamonds); } catch (e) {}
    }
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
      const stmt = this.db.prepare('SELECT item_id, item_type, COALESCE(quantity, 1) as quantity, purchased_at FROM user_inventory WHERE user_id = ? AND COALESCE(quantity, 1) > 0 ORDER BY purchased_at DESC');
      return stmt.all(userId);
    } catch (e) {
      return [];
    }
  }

  addInventoryItem(userId, itemId, itemType, qty = 1) {
    const addQty = Math.max(1, parseInt(qty, 10) || 1);
    const existing = this.db.prepare('SELECT id, COALESCE(quantity, 1) as quantity FROM user_inventory WHERE user_id = ? AND item_id = ?').get(userId, itemId);
    if (existing) {
      if (itemType === 'gift') {
        this.db.prepare('UPDATE user_inventory SET quantity = COALESCE(quantity, 0) + ? WHERE id = ?').run(addQty, existing.id);
      }
    } else {
      this.db.prepare('INSERT INTO user_inventory (user_id, item_id, item_type, quantity) VALUES (?, ?, ?, ?)').run(userId, itemId, itemType, addQty);
    }
    return this.getUserInventory(userId);
  }

  consumeInventoryItem(userId, itemId, qty = 1) {
    const useQty = Math.max(1, parseInt(qty, 10) || 1);
    const row = this.db.prepare('SELECT id, COALESCE(quantity, 1) as quantity FROM user_inventory WHERE user_id = ? AND item_id = ?').get(userId, itemId);
    if (!row || row.quantity < useQty) {
      return { success: false, remaining: row ? row.quantity : 0 };
    }
    const nextQty = row.quantity - useQty;
    if (nextQty <= 0) {
      this.db.prepare('DELETE FROM user_inventory WHERE id = ?').run(row.id);
    } else {
      this.db.prepare('UPDATE user_inventory SET quantity = ? WHERE id = ?').run(nextQty, row.id);
    }
    return { success: true, remaining: Math.max(0, nextQty) };
  }

  updateUserEquipment(userId, { frame, theme, rack }) {
    if (frame !== undefined) {
      this.db.prepare('UPDATE users SET equipped_frame = ? WHERE id = ?').run(frame, userId);
      this.mirrorToMysql('UPDATE users SET equipped_frame = ? WHERE id = ?', [frame, userId]);
    }
    if (theme !== undefined) {
      this.db.prepare('UPDATE users SET equipped_theme = ? WHERE id = ?').run(theme, userId);
      this.mirrorToMysql('UPDATE users SET equipped_theme = ? WHERE id = ?', [theme, userId]);
    }
    if (rack !== undefined) {
      this.db.prepare('UPDATE users SET equipped_rack = ? WHERE id = ?').run(rack, userId);
      this.mirrorToMysql('UPDATE users SET equipped_rack = ? WHERE id = ?', [rack, userId]);
    }
    return this.getUserById(userId);
  }

  setXpBoost(userId, hours = 24) {
    const until = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    this.db.prepare('UPDATE users SET xp_boost_until = ? WHERE id = ?').run(until, userId);
    this.mirrorToMysql('UPDATE users SET xp_boost_until = ? WHERE id = ?', [until, userId]);
    return this.getUserById(userId);
  }

  // --- GALİBİYET, AKTİFLİK & AYLIK NAKİT ÖDÜL SIRALAMASI ---
  getCurrentMonthKey() {
    // Türkiye saati (UTC+3) bazlı YYYY-MM -> Her ayın 1'inde 00:00'da otomatik sıfırlanır!
    const trNow = new Date(Date.now() + 3 * 3600 * 1000);
    const y = trNow.getUTCFullYear();
    const m = String(trNow.getUTCMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }

  getMonthResetInfo() {
    const trNow = new Date(Date.now() + 3 * 3600 * 1000);
    const monthKey = this.getCurrentMonthKey();
    let startDate = '';
    let endDate = '';
    try {
      const st = this.getSettings();
      startDate = String(st.cash_period_start || '').trim();
      endDate = String(st.cash_period_end || '').trim();
    } catch (e) {}

    let targetMs = Date.UTC(trNow.getUTCFullYear(), trNow.getUTCMonth() + 1, 1, 0, 0, 0) - 3 * 3600 * 1000;
    let isCustomPeriod = false;
    if (endDate) {
      const parsedEnd = Date.parse(endDate);
      if (!Number.isNaN(parsedEnd)) {
        targetMs = parsedEnd;
        isCustomPeriod = true;
      }
    }
    const remMs = Math.max(0, targetMs - Date.now());
    const days = Math.floor(remMs / (24 * 3600 * 1000));
    const hours = Math.floor((remMs % (24 * 3600 * 1000)) / (3600 * 1000));
    const minutes = Math.floor((remMs % (3600 * 1000)) / (60 * 1000));
    return {
      monthKey,
      startDate,
      endDate,
      isCustomPeriod,
      isEnded: isCustomPeriod && remMs === 0,
      remainingMs: remMs,
      days,
      hours,
      minutes
    };
  }

  ensureMonthlyCashTable() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS monthly_cash_stats (
        month_key TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        active_minutes INTEGER DEFAULT 0,
        monthly_wins INTEGER DEFAULT 0,
        monthly_games INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (month_key, user_id)
      );
    `);
  }

  incrementUserStats(userId, { wins = 0, games = 0 } = {}) {
    this.db.prepare('UPDATE users SET wins = COALESCE(wins, 0) + ?, games_played = COALESCE(games_played, 0) + ? WHERE id = ?').run(wins, games, userId);
    this.mirrorToMysql('UPDATE users SET wins = COALESCE(wins, 0) + ?, games_played = COALESCE(games_played, 0) + ? WHERE id = ?', [wins, games, userId]);
    try {
      this.ensureMonthlyCashTable();
      const mk = this.getCurrentMonthKey();
      this.db.prepare(`
        INSERT INTO monthly_cash_stats (month_key, user_id, active_minutes, monthly_wins, monthly_games, updated_at)
        VALUES (?, ?, 0, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(month_key, user_id) DO UPDATE SET
          monthly_wins = monthly_wins + excluded.monthly_wins,
          monthly_games = monthly_games + excluded.monthly_games,
          updated_at = CURRENT_TIMESTAMP
      `).run(mk, userId, Number(wins || 0), Number(games || 0));
    } catch (e) {}
    return this.getUserById(userId);
  }

  incrementActiveMinutes(userId, delta = 1) {
    if (!userId) return;
    try {
      this.db.prepare('UPDATE users SET active_minutes = COALESCE(active_minutes, 0) + ? WHERE id = ?').run(delta, userId);
      this.ensureMonthlyCashTable();
      const mk = this.getCurrentMonthKey();
      this.db.prepare(`
        INSERT INTO monthly_cash_stats (month_key, user_id, active_minutes, monthly_wins, monthly_games, updated_at)
        VALUES (?, ?, ?, 0, 0, CURRENT_TIMESTAMP)
        ON CONFLICT(month_key, user_id) DO UPDATE SET
          active_minutes = active_minutes + excluded.active_minutes,
          updated_at = CURRENT_TIMESTAMP
      `).run(mk, userId, Number(delta || 1));
    } catch (e) {}
  }

  updateUserPayoutInfo(userId, { fullName = '', iban = '' } = {}) {
    const cleanName = String(fullName || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const rawIban = String(iban || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (rawIban) {
      if (!/^TR\d{24}$/.test(rawIban)) {
        return { success: false, reason: 'Geçerli bir Türkiye IBAN adresi girin (TR ile başlamalı ve toplam 26 karakter olmalıdır).' };
      }
      if (cleanName.length < 3) {
        return { success: false, reason: 'IBAN ile birlikte Ad Soyad (en az 3 karakter) girmeniz zorunludur.' };
      }
    }
    const formattedIban = rawIban ? rawIban.replace(/(.{4})/g, '$1 ').trim() : '';
    try {
      this.db.prepare('UPDATE users SET full_name = ?, iban = ? WHERE id = ?').run(cleanName, formattedIban, Number(userId));
      return { success: true, user: this.getUserById(userId) };
    } catch (e) {
      return { success: false, reason: 'Ödeme bilgileri kaydedilemedi.' };
    }
  }

  getAvailableCashMonths() {
    this.ensureMonthlyCashTable();
    const cur = this.getCurrentMonthKey();
    try {
      const rows = this.db.prepare('SELECT DISTINCT month_key FROM monthly_cash_stats ORDER BY month_key DESC LIMIT 12').all();
      const set = new Set([cur, ...rows.map(r => r.month_key)]);
      return Array.from(set).sort().reverse();
    } catch (e) {
      return [cur];
    }
  }

  getMonthlyCashLeaderboard({ monthKey = null, limit = 50, includePayout = false } = {}) {
    this.ensureMonthlyCashTable();
    const mk = (monthKey && /^\d{4}-\d{2}$/.test(String(monthKey))) ? String(monthKey) : this.getCurrentMonthKey();
    const lim = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const payoutCols = includePayout ? ", COALESCE(u.full_name, '') as full_name, COALESCE(u.iban, '') as iban" : '';
    const rows = this.db.prepare(`
      SELECT u.id, u.player_code, u.username, u.display_name, u.avatar, u.level, u.equipped_frame,
             COALESCE(m.active_minutes, 0) as active_minutes,
             COALESCE(m.monthly_wins, 0) as monthly_wins,
             COALESCE(m.monthly_games, 0) as monthly_games
             ${payoutCols}
      FROM monthly_cash_stats m
      INNER JOIN users u ON u.id = m.user_id
      WHERE m.month_key = ? AND u.is_banned = 0 AND (m.active_minutes > 0 OR m.monthly_wins > 0)
    `).all(mk);

    // Ortak Puan = (Aktiflik dk * 2) + (Aylık Galibiyet * 25) + Sinerji Bonusu (hem aktiflik hem galibiyet zorunlu!)
    const scored = rows.map(r => {
      const mins = Number(r.active_minutes || 0);
      const wins = Number(r.monthly_wins || 0);
      const synergy = (mins >= 10 && wins >= 1) ? Math.min(mins, wins * 15) * 2 : 0;
      const total_score = (mins * 2) + (wins * 25) + synergy;
      const item = {
        id: r.id,
        player_code: r.player_code || String(100000 + r.id),
        username: r.username,
        display_name: r.display_name || r.username,
        avatar: r.avatar || 'ali.webp',
        level: r.level || 1,
        equipped_frame: r.equipped_frame || 'none',
        active_minutes: mins,
        monthly_wins: wins,
        monthly_games: Number(r.monthly_games || 0),
        synergy_bonus: synergy,
        total_score
      };
      if (includePayout) {
        item.full_name = r.full_name || '';
        item.iban = r.iban || '';
      }
      return item;
    });

    scored.sort((a, b) =>
      b.total_score - a.total_score ||
      b.monthly_wins - a.monthly_wins ||
      b.active_minutes - a.active_minutes ||
      a.id - b.id
    );

    return scored.slice(0, lim).map((item, idx) => ({ rank: idx + 1, ...item }));
  }

  getLeaderboard(limit = 25, category = 'wins') {
    const orderByMap = {
      wins: 'COALESCE(wins, 0) DESC, COALESCE(rank_points, 0) DESC, level DESC',
      chips: 'COALESCE(chips, 0) DESC, level DESC',
      level: 'COALESCE(level, 1) DESC, COALESCE(xp, 0) DESC, COALESCE(wins, 0) DESC',
      active: 'COALESCE(active_minutes, 0) DESC, COALESCE(games_played, 0) DESC, level DESC'
    };
    const orderClause = orderByMap[category] || orderByMap.wins;
    return this.db.prepare(`
      SELECT id, player_code, username, display_name, avatar, level, xp,
             COALESCE(rank_points, 0) as rank_points,
             COALESCE(wins, 0) as wins,
             COALESCE(games_played, 0) as games_played,
             COALESCE(active_minutes, 0) as active_minutes,
             chips, equipped_frame
      FROM users
      WHERE is_banned = 0
      ORDER BY ${orderClause}
      LIMIT ?
    `).all(limit).map(u => ({
      ...u,
      display_name: u.display_name || u.username,
      player_code: u.player_code || String(100000 + u.id),
      rankInfo: this.getRankInfo(u.rank_points || 0)
    }));
  }

  // --- ADMIN KONTROLLÜ GÜNLÜK GÖREV TANIMLARI ---
  getQuestsConfig(includeInactive = false) {
    const sql = includeInactive
      ? 'SELECT * FROM daily_quests_config ORDER BY sort_order ASC, quest_key ASC'
      : 'SELECT * FROM daily_quests_config WHERE active = 1 ORDER BY sort_order ASC, quest_key ASC';
    return this.db.prepare(sql).all();
  }

  upsertQuestConfig(q) {
    const key = String(q.quest_key || ('quest_' + Date.now())).replace(/[^a-zA-Z0-9_-]/g, '_');
    const title = String(q.title || 'Görev').trim();
    const icon = String(q.icon || '🎯').trim();
    const target = Math.max(1, parseInt(q.target, 10) || 1);
    const rewardChips = Math.max(0, parseInt(q.reward_chips, 10) || 0);
    const rewardDiamonds = Math.max(0, parseInt(q.reward_diamonds, 10) || 0);
    const active = q.active === false || q.active === 0 ? 0 : 1;
    const sortOrder = parseInt(q.sort_order, 10) || 10;
    this.db.prepare(`
      INSERT INTO daily_quests_config (quest_key, title, icon, target, reward_chips, reward_diamonds, active, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(quest_key) DO UPDATE SET
        title = excluded.title,
        icon = excluded.icon,
        target = excluded.target,
        reward_chips = excluded.reward_chips,
        reward_diamonds = excluded.reward_diamonds,
        active = excluded.active,
        sort_order = excluded.sort_order
    `).run(key, title, icon, target, rewardChips, rewardDiamonds, active, sortOrder);
    return this.db.prepare('SELECT * FROM daily_quests_config WHERE quest_key = ?').get(key);
  }

  deleteQuestConfig(questKey) {
    this.db.prepare('DELETE FROM daily_quests_config WHERE quest_key = ?').run(questKey);
    return true;
  }

  // --- ANLIK ANKET SİSTEMİ (LIVE POLLS) ---
  createPoll({ question, options = [], createdBy = null }) {
    this.db.prepare('UPDATE polls SET is_active = 0 WHERE is_active = 1').run();
    const cleanOpts = (Array.isArray(options) ? options : []).map(o => String(o || '').trim()).filter(Boolean).slice(0, 6);
    const res = this.db.prepare('INSERT INTO polls (question, options_json, is_active, created_by) VALUES (?, ?, 1, ?)').run(
      String(question || '').trim(),
      JSON.stringify(cleanOpts),
      createdBy
    );
    return this.getPollWithResults(res.lastInsertRowid, null);
  }

  getActivePoll(userId = null) {
    const row = this.db.prepare('SELECT * FROM polls WHERE is_active = 1 ORDER BY id DESC LIMIT 1').get();
    if (!row) return null;
    return this.getPollWithResults(row.id, userId);
  }

  getAllPolls(limit = 20) {
    const rows = this.db.prepare('SELECT * FROM polls ORDER BY id DESC LIMIT ?').all(limit);
    return rows.map(r => this.getPollWithResults(r.id, null));
  }

  getPollWithResults(pollId, userId = null) {
    const poll = this.db.prepare('SELECT * FROM polls WHERE id = ?').get(pollId);
    if (!poll) return null;
    let options = [];
    try { options = JSON.parse(poll.options_json || '[]'); } catch (e) {}
    const votes = this.db.prepare('SELECT option_index, COUNT(*) as cnt FROM poll_votes WHERE poll_id = ? GROUP BY option_index').all(pollId);
    const counts = options.map(() => 0);
    let totalVotes = 0;
    for (const v of votes) {
      if (v.option_index >= 0 && v.option_index < counts.length) {
        counts[v.option_index] = v.cnt;
        totalVotes += v.cnt;
      }
    }
    let myVote = null;
    if (userId) {
      const mv = this.db.prepare('SELECT option_index FROM poll_votes WHERE poll_id = ? AND user_id = ?').get(pollId, userId);
      if (mv) myVote = mv.option_index;
    }
    return {
      id: poll.id,
      question: poll.question,
      options,
      counts,
      totalVotes,
      myVote,
      is_active: !!poll.is_active,
      created_at: poll.created_at
    };
  }

  votePoll(pollId, userId, optionIndex) {
    const poll = this.db.prepare('SELECT * FROM polls WHERE id = ? AND is_active = 1').get(pollId);
    if (!poll) return { success: false, reason: 'Bu anket artık aktif değil.' };
    let options = [];
    try { options = JSON.parse(poll.options_json || '[]'); } catch (e) {}
    const idx = parseInt(optionIndex, 10);
    if (isNaN(idx) || idx < 0 || idx >= options.length) return { success: false, reason: 'Geçersiz seçenek.' };
    this.db.prepare(`
      INSERT INTO poll_votes (poll_id, user_id, option_index)
      VALUES (?, ?, ?)
      ON CONFLICT(poll_id, user_id) DO UPDATE SET option_index = excluded.option_index
    `).run(pollId, userId, idx);
    return { success: true, poll: this.getPollWithResults(pollId, userId) };
  }

  closePoll(pollId) {
    this.db.prepare('UPDATE polls SET is_active = 0 WHERE id = ?').run(pollId);
    return true;
  }

  // --- ARKADAŞLAR ARASI ÖZEL MESAJLAŞMA (DM) ---
  sendPrivateMessage(senderId, receiverId, message) {
    const res = this.db.prepare('INSERT INTO private_messages (sender_id, receiver_id, message, is_read) VALUES (?, ?, ?, 0)').run(
      senderId, receiverId, String(message || '').trim().substring(0, 500)
    );
    return this.db.prepare('SELECT * FROM private_messages WHERE id = ?').get(res.lastInsertRowid);
  }

  getPrivateConversation(userA, userB, limit = 60) {
    return this.db.prepare(`
      SELECT * FROM private_messages
      WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
      ORDER BY id DESC LIMIT ?
    `).all(userA, userB, userB, userA, limit).reverse();
  }

  markConversationRead(userId, partnerId) {
    this.db.prepare('UPDATE private_messages SET is_read = 1 WHERE receiver_id = ? AND sender_id = ? AND is_read = 0').run(userId, partnerId);
  }

  getUnreadPmCounts(userId) {
    const rows = this.db.prepare('SELECT sender_id, COUNT(*) as cnt FROM private_messages WHERE receiver_id = ? AND is_read = 0 GROUP BY sender_id').all(userId);
    const map = {};
    let total = 0;
    for (const r of rows) {
      map[r.sender_id] = r.cnt;
      total += r.cnt;
    }
    return { bySender: map, total };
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

  // --- OYUN İÇİ DESTEK TALEPLERİ (CANLI SOHBET TİPİ SUPPORT TICKETS) ---
  createSupportTicket({ userId, username, subject, category = 'Genel', priority = 'normal', message }) {
    const res = this.db.prepare(`
      INSERT INTO support_tickets (user_id, username, subject, category, priority, message, status)
      VALUES (?, ?, ?, ?, ?, ?, 'open')
    `).run(userId, username, subject, category, priority, message);
    const ticketId = Number(res.lastInsertRowid);
    this.db.prepare(`
      INSERT INTO support_messages (ticket_id, sender_id, sender_name, sender_role, message)
      VALUES (?, ?, ?, 'user', ?)
    `).run(ticketId, userId, username, message);
    return this.getSupportTicketById(ticketId);
  }

  getSupportTicketById(ticketId) {
    return this.db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId);
  }

  getTicketMessages(ticketId) {
    let msgs = this.db.prepare('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY id ASC').all(ticketId);
    // Eski taleplerde support_messages boşsa ilk mesajı ve admin yanıtını geriye dönük oluştur
    if (msgs.length === 0) {
      const t = this.getSupportTicketById(ticketId);
      if (t) {
        msgs = [{
          id: 0,
          ticket_id: t.id,
          sender_id: t.user_id,
          sender_name: t.username,
          sender_role: 'user',
          message: t.message,
          created_at: t.created_at
        }];
        if (t.admin_reply) {
          msgs.push({
            id: 1,
            ticket_id: t.id,
            sender_id: 0,
            sender_name: 'Destek Ekibi',
            sender_role: 'admin',
            message: t.admin_reply,
            created_at: t.updated_at || t.created_at
          });
        }
      }
    }
    return msgs;
  }

  addTicketMessage({ ticketId, senderId, senderName, senderRole = 'user', message }) {
    const ticket = this.getSupportTicketById(ticketId);
    if (!ticket) return null;

    // Eski kayıt için ilk mesajı support_messages'a taşı (yoksa)
    const cntRow = this.db.prepare('SELECT COUNT(*) as c FROM support_messages WHERE ticket_id = ?').get(ticketId);
    if (!cntRow || cntRow.c === 0) {
      this.db.prepare('INSERT INTO support_messages (ticket_id, sender_id, sender_name, sender_role, message, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(ticketId, ticket.user_id, ticket.username, 'user', ticket.message, ticket.created_at);
      if (ticket.admin_reply) {
        this.db.prepare('INSERT INTO support_messages (ticket_id, sender_id, sender_name, sender_role, message, created_at) VALUES (?, 0, ?, ?, ?, ?)')
          .run(ticketId, 'Destek Ekibi', 'admin', ticket.admin_reply, ticket.updated_at || ticket.created_at);
      }
    }

    const res = this.db.prepare(`
      INSERT INTO support_messages (ticket_id, sender_id, sender_name, sender_role, message)
      VALUES (?, ?, ?, ?, ?)
    `).run(ticketId, senderId || null, senderName, senderRole, message);

    const newStatus = senderRole === 'admin' ? 'answered' : 'open';
    if (senderRole === 'admin') {
      this.db.prepare('UPDATE support_tickets SET admin_reply = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(message, newStatus, ticketId);
    } else {
      this.db.prepare('UPDATE support_tickets SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(newStatus, ticketId);
    }

    return {
      message: this.db.prepare('SELECT * FROM support_messages WHERE id = ?').get(res.lastInsertRowid),
      ticket: this.getSupportTicketById(ticketId)
    };
  }

  updateTicketStatus(ticketId, status) {
    const allowed = ['open', 'answered', 'closed'];
    const safeStatus = allowed.includes(status) ? status : 'open';
    this.db.prepare('UPDATE support_tickets SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(safeStatus, ticketId);
    return this.getSupportTicketById(ticketId);
  }

  getUserTickets(userId) {
    return this.db.prepare(`
      SELECT t.*,
        (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id = t.id) AS msg_count,
        (SELECT m.message FROM support_messages m WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_message
      FROM support_tickets t
      WHERE t.user_id = ?
      ORDER BY t.updated_at DESC, t.id DESC
      LIMIT 50
    `).all(userId);
  }

  getAllTickets(limit = 100) {
    return this.db.prepare(`
      SELECT t.*,
        (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id = t.id) AS msg_count,
        (SELECT m.message FROM support_messages m WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_message
      FROM support_tickets t
      ORDER BY CASE WHEN t.status = 'open' THEN 0 WHEN t.status = 'answered' THEN 1 ELSE 2 END, t.updated_at DESC, t.id DESC
      LIMIT ?
    `).all(limit);
  }

  replySupportTicket(ticketId, adminReply, status = 'answered', adminName = 'Destek Ekibi', adminId = null) {
    const added = this.addTicketMessage({
      ticketId,
      senderId: adminId,
      senderName: adminName,
      senderRole: 'admin',
      message: adminReply
    });
    if (status && status !== 'answered') {
      return this.updateTicketStatus(ticketId, status);
    }
    return added ? added.ticket : this.getSupportTicketById(ticketId);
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
      SELECT id, username, display_name, full_name, iban, chips, diamonds, level, xp, avatar, role, is_banned, created_at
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
      SELECT u.id, u.player_code, u.username, u.chips, u.level, u.rank_points, u.avatar, f.created_at as friendship_date
      FROM friends f
      JOIN users u ON u.id = f.friend_id
      WHERE f.user_id = ?
      ORDER BY u.username ASC
    `);
    return stmt.all(userId).map(u => ({
      ...u,
      player_code: u.player_code || String(100000 + u.id),
      rankInfo: this.getRankInfo(u.rank_points || 0)
    }));
  }

  searchUsers(query, currentUserId) {
    const raw = String(query || '').trim();
    const stripped = raw.replace(/^#/, '');
    const stmt = this.db.prepare(`
      SELECT id, player_code, username, chips, level, rank_points, avatar
      FROM users
      WHERE (username LIKE ? OR player_code LIKE ? OR CAST(id AS TEXT) = ?) AND id != ?
      LIMIT 15
    `);
    return stmt.all(`%${raw}%`, `%${stripped}%`, stripped, currentUserId).map(u => ({
      ...u,
      player_code: u.player_code || String(100000 + u.id),
      rankInfo: this.getRankInfo(u.rank_points || 0)
    }));
  }

  // --- LOBİ GENEL SOHBET (MODERE EDİLEBİLİR) ---
  saveLobbyChat({ userId = null, username = 'Oyuncu', role = 'user', avatar = 'ali.webp', message }) {
    const res = this.db.prepare(`
      INSERT INTO lobby_chat (user_id, username, role, avatar, message)
      VALUES (?, ?, ?, ?, ?)
    `).run(userId, username, role, avatar, message);
    try {
      this.db.prepare('DELETE FROM lobby_chat WHERE id NOT IN (SELECT id FROM lobby_chat ORDER BY id DESC LIMIT 200)').run();
    } catch (e) {}
    return this.db.prepare('SELECT * FROM lobby_chat WHERE id = ?').get(res.lastInsertRowid);
  }

  getLobbyChat(limit = 50) {
    return this.db.prepare('SELECT * FROM lobby_chat WHERE is_deleted = 0 ORDER BY id DESC LIMIT ?').all(limit).reverse();
  }

  deleteLobbyChatMessage(id) {
    this.db.prepare('UPDATE lobby_chat SET is_deleted = 1 WHERE id = ?').run(id);
    return true;
  }

  clearLobbyChat() {
    this.db.prepare('DELETE FROM lobby_chat').run();
    return true;
  }

  pruneOldData() {
    try {
      this.db.prepare('DELETE FROM chat_logs WHERE id NOT IN (SELECT id FROM chat_logs ORDER BY id DESC LIMIT 500)').run();
      this.db.prepare('DELETE FROM lobby_chat WHERE id NOT IN (SELECT id FROM lobby_chat ORDER BY id DESC LIMIT 200)').run();
    } catch (e) {}
  }

  updateSettings(obj = {}) {
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) this.updateSetting(k, String(v));
    }
    return this.getSettings();
  }

  // --- E-POSTA İLE ŞİFRE SIFIRLAMA KODLARI ---
  createPasswordResetCode(userId, email, codeHash, expiresAt) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    try {
      this.db.prepare('UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0').run(userId);
    } catch (e) {}
    this.db.prepare(`
      INSERT INTO password_resets (user_id, email, code_hash, expires_at, used)
      VALUES (?, ?, ?, ?, 0)
    `).run(userId, cleanEmail, codeHash, expiresAt);
    return true;
  }

  verifyAndConsumePasswordResetCode(email, codeHash) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const now = Date.now();
    const row = this.db.prepare(`
      SELECT * FROM password_resets
      WHERE LOWER(email) = ? AND code_hash = ? AND used = 0 AND expires_at > ?
      ORDER BY id DESC LIMIT 1
    `).get(cleanEmail, codeHash, now);
    if (!row) return null;
    this.db.prepare('UPDATE password_resets SET used = 1 WHERE id = ?').run(row.id);
    return row;
  }

  // --- KALICI KULLANICI BİLDİRİMLERİ (ANKET, ÖZEL GÜN HEDİYESİ, SEVİYE, DUYURU) ---
  addUserNotification({ userId, type = 'info', title, message, payload = {} }) {
    try {
      const res = this.db.prepare(`
        INSERT INTO user_notifications (user_id, type, title, message, payload_json, is_read)
        VALUES (?, ?, ?, ?, ?, 0)
      `).run(userId, type, String(title || 'Bildirim'), String(message || ''), JSON.stringify(payload || {}));
      // Kullanıcı başına son 50 bildirimi tut (RAM & DB dostu)
      this.db.prepare(`
        DELETE FROM user_notifications
        WHERE user_id = ? AND id NOT IN (
          SELECT id FROM user_notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50
        )
      `).run(userId, userId);
      return Number(res.lastInsertRowid);
    } catch (e) {
      return null;
    }
  }

  addNotificationForAllUsers({ type = 'info', title, message, payload = {} }) {
    try {
      const users = this.db.prepare('SELECT id FROM users WHERE is_banned = 0').all();
      const stmt = this.db.prepare(`
        INSERT INTO user_notifications (user_id, type, title, message, payload_json, is_read)
        VALUES (?, ?, ?, ?, ?, 0)
      `);
      const pJson = JSON.stringify(payload || {});
      for (const u of users) {
        stmt.run(u.id, type, String(title || 'Bildirim'), String(message || ''), pJson);
      }
      return users.length;
    } catch (e) {
      return 0;
    }
  }

  getUserNotifications(userId, limit = 30) {
    try {
      const rows = this.db.prepare(`
        SELECT * FROM user_notifications
        WHERE user_id = ?
        ORDER BY id DESC LIMIT ?
      `).all(userId, limit);
      const unreadRow = this.db.prepare(`
        SELECT COUNT(*) as c FROM user_notifications WHERE user_id = ? AND is_read = 0
      `).get(userId);
      return {
        notifications: rows.map(r => ({
          ...r,
          payload: (() => { try { return JSON.parse(r.payload_json || '{}'); } catch (e) { return {}; } })()
        })),
        unreadCount: unreadRow ? Number(unreadRow.c || 0) : 0
      };
    } catch (e) {
      return { notifications: [], unreadCount: 0 };
    }
  }

  markUserNotificationsRead(userId, notifId = null) {
    try {
      if (notifId) {
        this.db.prepare('UPDATE user_notifications SET is_read = 1 WHERE user_id = ? AND id = ?').run(userId, notifId);
      } else {
        this.db.prepare('UPDATE user_notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(userId);
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  // --- ADMİN KONTROLLÜ REFERANS KODU SİSTEMİ ---
  ensureReferralTable() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS referral_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        label TEXT DEFAULT '',
        reward_chips INTEGER DEFAULT 0,
        reward_diamonds INTEGER DEFAULT 0,
        max_uses INTEGER DEFAULT 0,
        used_count INTEGER DEFAULT 0,
        active INTEGER DEFAULT 1,
        created_by INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS redeem_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        title TEXT DEFAULT '',
        reward_chips INTEGER DEFAULT 0,
        reward_diamonds INTEGER DEFAULT 0,
        reward_xp INTEGER DEFAULT 0,
        reward_item_id TEXT DEFAULT '',
        max_uses INTEGER DEFAULT 100,
        used_count INTEGER DEFAULT 0,
        expires_at TEXT DEFAULT '',
        active INTEGER DEFAULT 1,
        created_by INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS redeem_code_uses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        username TEXT DEFAULT '',
        redeemed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(code_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS monthly_cash_stats (
        month_key TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        active_minutes INTEGER DEFAULT 0,
        monthly_wins INTEGER DEFAULT 0,
        monthly_games INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (month_key, user_id)
      );
    `);
  }

  normalizeReferralCode(code) {
    return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  }

  getReferralCodes() {
    this.ensureReferralTable();
    try {
      return this.db.prepare('SELECT * FROM referral_codes ORDER BY id DESC').all();
    } catch (e) {
      return [];
    }
  }

  getReferralCodeByCode(code) {
    this.ensureReferralTable();
    const clean = this.normalizeReferralCode(code);
    if (!clean) return null;
    try {
      return this.db.prepare('SELECT * FROM referral_codes WHERE UPPER(code) = ? LIMIT 1').get(clean) || null;
    } catch (e) {
      return null;
    }
  }

  createOrUpdateReferralCode({ id = null, code, label = '', reward_chips = 0, reward_diamonds = 0, max_uses = 0, active = 1, created_by = null }) {
    this.ensureReferralTable();
    const cleanCode = this.normalizeReferralCode(code);
    if (!cleanCode || cleanCode.length < 3 || cleanCode.length > 24) {
      return { success: false, reason: 'Referans kodu 3-24 karakter olmalı ve sadece harf, rakam, - veya _ içermelidir.' };
    }
    const cleanLabel = String(label || '').trim().slice(0, 80);
    const chips = Math.max(0, Math.min(100000000, parseInt(reward_chips, 10) || 0));
    const diamonds = Math.max(0, Math.min(1000000, parseInt(reward_diamonds, 10) || 0));
    const maxUses = Math.max(0, Math.min(1000000, parseInt(max_uses, 10) || 0));
    const isActive = active === false || active === 0 || active === '0' || active === 'false' ? 0 : 1;

    try {
      if (id) {
        this.db.prepare(`
          UPDATE referral_codes
          SET code = ?, label = ?, reward_chips = ?, reward_diamonds = ?, max_uses = ?, active = ?
          WHERE id = ?
        `).run(cleanCode, cleanLabel, chips, diamonds, maxUses, isActive, Number(id));
        const row = this.db.prepare('SELECT * FROM referral_codes WHERE id = ?').get(Number(id));
        return { success: true, item: row };
      }
      const existing = this.getReferralCodeByCode(cleanCode);
      if (existing) {
        this.db.prepare(`
          UPDATE referral_codes
          SET label = ?, reward_chips = ?, reward_diamonds = ?, max_uses = ?, active = ?
          WHERE id = ?
        `).run(cleanLabel, chips, diamonds, maxUses, isActive, existing.id);
        const row = this.db.prepare('SELECT * FROM referral_codes WHERE id = ?').get(existing.id);
        return { success: true, item: row, updated: true };
      }
      const res = this.db.prepare(`
        INSERT INTO referral_codes (code, label, reward_chips, reward_diamonds, max_uses, used_count, active, created_by)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?)
      `).run(cleanCode, cleanLabel, chips, diamonds, maxUses, isActive, created_by || null);
      const row = this.db.prepare('SELECT * FROM referral_codes WHERE id = ?').get(Number(res.lastInsertRowid));
      return { success: true, item: row };
    } catch (e) {
      return { success: false, reason: 'Referans kodu kaydedilemedi: ' + (e.message || 'Bilinmeyen hata') };
    }
  }

  toggleReferralCode(id, active) {
    this.ensureReferralTable();
    const isActive = active === false || active === 0 || active === '0' || active === 'false' ? 0 : 1;
    try {
      this.db.prepare('UPDATE referral_codes SET active = ? WHERE id = ?').run(isActive, Number(id));
      return this.db.prepare('SELECT * FROM referral_codes WHERE id = ?').get(Number(id)) || null;
    } catch (e) {
      return null;
    }
  }

  deleteReferralCode(id) {
    this.ensureReferralTable();
    try {
      this.db.prepare('DELETE FROM referral_codes WHERE id = ?').run(Number(id));
      return true;
    } catch (e) {
      return false;
    }
  }

  setUserReferredBy(userId, refValue) {
    try {
      this.db.prepare('UPDATE users SET referred_by = ? WHERE id = ?').run(String(refValue || '').slice(0, 64), Number(userId));
      return true;
    } catch (e) {
      return false;
    }
  }

  applyReferralCodeToUser(code, userId) {
    this.ensureReferralTable();
    const cleanCode = this.normalizeReferralCode(code);
    if (!cleanCode) return { success: false, reason: 'Geçersiz referans kodu.' };
    const row = this.getReferralCodeByCode(cleanCode);
    if (!row) return { success: false, reason: 'Referans kodu bulunamadı.' };
    if (!row.active) return { success: false, reason: 'Bu referans kodu şu an pasif durumda.' };
    const maxUses = Number(row.max_uses || 0);
    const usedCount = Number(row.used_count || 0);
    if (maxUses > 0 && usedCount >= maxUses) {
      return { success: false, reason: 'Bu referans kodunun kullanım limiti dolmuş.' };
    }

    const userRow = this.db.prepare('SELECT id, referred_by FROM users WHERE id = ?').get(Number(userId));
    if (!userRow) return { success: false, reason: 'Kullanıcı bulunamadı.' };
    if (userRow.referred_by) return { success: false, reason: 'Bu hesap zaten bir referans kodu kullanmış.' };

    // Atomik sayaç artışı
    const upd = maxUses > 0
      ? this.db.prepare('UPDATE referral_codes SET used_count = used_count + 1 WHERE id = ? AND active = 1 AND used_count < max_uses').run(row.id)
      : this.db.prepare('UPDATE referral_codes SET used_count = used_count + 1 WHERE id = ? AND active = 1').run(row.id);

    if (!upd || upd.changes === 0) {
      return { success: false, reason: 'Bu referans kodunun kullanım limiti dolmuş veya pasif.' };
    }

    const chips = Math.max(0, Number(row.reward_chips || 0));
    const diamonds = Math.max(0, Number(row.reward_diamonds || 0));
    this.db.prepare('UPDATE users SET referred_by = ? WHERE id = ?').run(row.code, Number(userId));
    if (chips > 0) this.updateUserChips(userId, chips);
    if (diamonds > 0) this.updateUserDiamonds(userId, diamonds);
    const updatedUser = this.getUserById(userId);
    return {
      success: true,
      code: row.code,
      label: row.label || '',
      chips,
      diamonds,
      user: updatedUser
    };
  }

  // --- ADMİN KONTROLLÜ HEDİYE KODU (REDEEM CODE) SİSTEMİ ---
  ensureRedeemTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS redeem_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        title TEXT DEFAULT '',
        reward_chips INTEGER DEFAULT 0,
        reward_diamonds INTEGER DEFAULT 0,
        reward_xp INTEGER DEFAULT 0,
        reward_item_id TEXT DEFAULT '',
        max_uses INTEGER DEFAULT 100,
        used_count INTEGER DEFAULT 0,
        expires_at TEXT DEFAULT '',
        active INTEGER DEFAULT 1,
        created_by INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS redeem_code_uses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        username TEXT DEFAULT '',
        redeemed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(code_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS monthly_cash_stats (
        month_key TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        active_minutes INTEGER DEFAULT 0,
        monthly_wins INTEGER DEFAULT 0,
        monthly_games INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (month_key, user_id)
      );
    `);
  }

  normalizeRedeemCode(code) {
    return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  }

  getRedeemCodes() {
    this.ensureRedeemTables();
    try {
      const rows = this.db.prepare('SELECT * FROM redeem_codes ORDER BY id DESC').all();
      const itemMap = new Map();
      try {
        for (const it of this.getShopItems(true)) {
          itemMap.set(it.id, { name: it.name, icon: it.icon || '🎁', category: it.category });
        }
      } catch (e) {}
      return rows.map(r => ({
        ...r,
        reward_item_info: r.reward_item_id ? (itemMap.get(r.reward_item_id) || null) : null
      }));
    } catch (e) {
      return [];
    }
  }

  getRedeemCodeByCode(code) {
    this.ensureRedeemTables();
    const clean = this.normalizeRedeemCode(code);
    if (!clean) return null;
    try {
      return this.db.prepare('SELECT * FROM redeem_codes WHERE UPPER(code) = ? LIMIT 1').get(clean) || null;
    } catch (e) {
      return null;
    }
  }

  createOrUpdateRedeemCode({
    id = null,
    code,
    title = '',
    reward_chips = 0,
    reward_diamonds = 0,
    reward_xp = 0,
    reward_item_id = '',
    max_uses = 100,
    expires_at = '',
    active = 1,
    created_by = null
  }) {
    this.ensureRedeemTables();
    const cleanCode = this.normalizeRedeemCode(code);
    if (!cleanCode || cleanCode.length < 3 || cleanCode.length > 24) {
      return { success: false, reason: 'Hediye kodu 3-24 karakter olmalı ve sadece harf, rakam, - veya _ içermelidir.' };
    }
    const cleanTitle = String(title || '').trim().slice(0, 80);
    const chips = Math.max(0, Math.min(1000000000, parseInt(reward_chips, 10) || 0));
    const diamonds = Math.max(0, Math.min(10000000, parseInt(reward_diamonds, 10) || 0));
    const xp = Math.max(0, Math.min(10000000, parseInt(reward_xp, 10) || 0));
    const itemId = String(reward_item_id || '').trim().slice(0, 64);
    const maxUses = Math.max(0, Math.min(10000000, parseInt(max_uses, 10) || 0));
    const cleanExpires = String(expires_at || '').trim().slice(0, 40);
    const isActive = active === false || active === 0 || active === '0' || active === 'false' ? 0 : 1;

    if (chips === 0 && diamonds === 0 && xp === 0 && !itemId) {
      return { success: false, reason: 'En az bir ödül (Çip, Elmas, XP veya Mağaza Ürünü) belirlemelisiniz.' };
    }
    if (itemId) {
      const itemCheck = this.getShopItemById(itemId);
      if (!itemCheck) {
        return { success: false, reason: 'Seçilen mağaza ürünü bulunamadı.' };
      }
    }
    if (cleanExpires && Number.isNaN(Date.parse(cleanExpires))) {
      return { success: false, reason: 'Geçersiz son kullanma tarihi formatı.' };
    }

    try {
      if (id) {
        this.db.prepare(`
          UPDATE redeem_codes
          SET code = ?, title = ?, reward_chips = ?, reward_diamonds = ?, reward_xp = ?, reward_item_id = ?, max_uses = ?, expires_at = ?, active = ?
          WHERE id = ?
        `).run(cleanCode, cleanTitle, chips, diamonds, xp, itemId, maxUses, cleanExpires, isActive, Number(id));
        const row = this.db.prepare('SELECT * FROM redeem_codes WHERE id = ?').get(Number(id));
        return { success: true, item: row, updated: true };
      }
      const existing = this.getRedeemCodeByCode(cleanCode);
      if (existing) {
        this.db.prepare(`
          UPDATE redeem_codes
          SET title = ?, reward_chips = ?, reward_diamonds = ?, reward_xp = ?, reward_item_id = ?, max_uses = ?, expires_at = ?, active = ?
          WHERE id = ?
        `).run(cleanTitle, chips, diamonds, xp, itemId, maxUses, cleanExpires, isActive, existing.id);
        const row = this.db.prepare('SELECT * FROM redeem_codes WHERE id = ?').get(existing.id);
        return { success: true, item: row, updated: true };
      }
      const res = this.db.prepare(`
        INSERT INTO redeem_codes (code, title, reward_chips, reward_diamonds, reward_xp, reward_item_id, max_uses, used_count, expires_at, active, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      `).run(cleanCode, cleanTitle, chips, diamonds, xp, itemId, maxUses, cleanExpires, isActive, created_by || null);
      const row = this.db.prepare('SELECT * FROM redeem_codes WHERE id = ?').get(Number(res.lastInsertRowid));
      return { success: true, item: row };
    } catch (e) {
      return { success: false, reason: 'Hediye kodu kaydedilemedi: ' + (e.message || 'Bilinmeyen hata') };
    }
  }

  toggleRedeemCode(id, active) {
    this.ensureRedeemTables();
    const isActive = active === false || active === 0 || active === '0' || active === 'false' ? 0 : 1;
    try {
      this.db.prepare('UPDATE redeem_codes SET active = ? WHERE id = ?').run(isActive, Number(id));
      return this.db.prepare('SELECT * FROM redeem_codes WHERE id = ?').get(Number(id)) || null;
    } catch (e) {
      return null;
    }
  }

  deleteRedeemCode(id) {
    this.ensureRedeemTables();
    try {
      this.db.prepare('DELETE FROM redeem_code_uses WHERE code_id = ?').run(Number(id));
      this.db.prepare('DELETE FROM redeem_codes WHERE id = ?').run(Number(id));
      return true;
    } catch (e) {
      return false;
    }
  }

  getRedeemCodeUses(codeId, limit = 100) {
    this.ensureRedeemTables();
    try {
      return this.db.prepare(`
        SELECT u.id, u.code_id, u.user_id, COALESCE(NULLIF(u.username, ''), us.username, 'Oyuncu') as username, u.redeemed_at
        FROM redeem_code_uses u
        LEFT JOIN users us ON us.id = u.user_id
        WHERE u.code_id = ?
        ORDER BY u.id DESC LIMIT ?
      `).all(Number(codeId), Math.min(500, Math.max(1, parseInt(limit, 10) || 100)));
    } catch (e) {
      return [];
    }
  }

  // Atomik Hediye Kodu Kullanımı: 1 kişi 1 kodu ASLA 2. kez kullanamaz ve X kişi limiti kesin uygulanır!
  redeemCodeForUser(code, userId) {
    this.ensureRedeemTables();
    const cleanCode = this.normalizeRedeemCode(code);
    if (!cleanCode || cleanCode.length < 3) {
      return { success: false, reason: 'Lütfen geçerli bir hediye kodu girin.' };
    }
    const uid = Number(userId);
    if (!uid) return { success: false, reason: 'Oturum doğrulanamadı.' };

    const userBasic = this.db.prepare('SELECT id, username, display_name FROM users WHERE id = ?').get(uid);
    if (!userBasic) return { success: false, reason: 'Kullanıcı bulunamadı.' };

    let claimedRow = null;
    try {
      this.db.exec('BEGIN IMMEDIATE');
      const row = this.db.prepare('SELECT * FROM redeem_codes WHERE UPPER(code) = ? LIMIT 1').get(cleanCode);
      if (!row) {
        this.db.exec('ROLLBACK');
        return { success: false, reason: 'Böyle bir hediye kodu bulunamadı.' };
      }
      if (!row.active) {
        this.db.exec('ROLLBACK');
        return { success: false, reason: 'Bu hediye kodu şu an pasif durumda.' };
      }
      if (row.expires_at) {
        const expMs = Date.parse(row.expires_at);
        if (!Number.isNaN(expMs) && Date.now() > expMs) {
          this.db.exec('ROLLBACK');
          return { success: false, reason: 'Bu hediye kodunun kullanım süresi dolmuştur.' };
        }
      }

      const alreadyUsed = this.db.prepare('SELECT id FROM redeem_code_uses WHERE code_id = ? AND user_id = ? LIMIT 1').get(row.id, uid);
      if (alreadyUsed) {
        this.db.exec('ROLLBACK');
        return { success: false, reason: 'Bu hediye kodunu daha önce kullandınız! Aynı kod 2. kez kullanılamaz.' };
      }

      const maxUses = Number(row.max_uses || 0);
      if (maxUses > 0 && Number(row.used_count || 0) >= maxUses) {
        this.db.exec('ROLLBACK');
        return { success: false, reason: 'Bu hediye kodunun kullanım limiti dolmuştur!' };
      }

      this.db.prepare('INSERT INTO redeem_code_uses (code_id, user_id, username) VALUES (?, ?, ?)').run(
        row.id,
        uid,
        userBasic.display_name || userBasic.username || ''
      );

      const upd = maxUses > 0
        ? this.db.prepare('UPDATE redeem_codes SET used_count = used_count + 1 WHERE id = ? AND active = 1 AND used_count < max_uses').run(row.id)
        : this.db.prepare('UPDATE redeem_codes SET used_count = used_count + 1 WHERE id = ? AND active = 1').run(row.id);

      if (!upd || upd.changes === 0) {
        this.db.exec('ROLLBACK');
        return { success: false, reason: 'Bu hediye kodunun kullanım limiti dolmuştur!' };
      }

      this.db.exec('COMMIT');
      claimedRow = row;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch (_) {}
      if (String(e.message || '').includes('UNIQUE')) {
        return { success: false, reason: 'Bu hediye kodunu daha önce kullandınız! Aynı kod 2. kez kullanılamaz.' };
      }
      return { success: false, reason: 'Hediye kodu işlenirken bir hata oluştu.' };
    }

    // Ödülleri hesaba aktar
    const chips = Math.max(0, Number(claimedRow.reward_chips || 0));
    const diamonds = Math.max(0, Number(claimedRow.reward_diamonds || 0));
    const xp = Math.max(0, Number(claimedRow.reward_xp || 0));
    const itemId = String(claimedRow.reward_item_id || '').trim();
    let grantedItem = null;

    if (chips > 0) this.updateUserChips(uid, chips);
    if (diamonds > 0) this.updateUserDiamonds(uid, diamonds);
    if (xp > 0) this.updateUserLevelAndXp(uid, xp);
    if (itemId) {
      const shopItem = this.getShopItemById(itemId);
      if (shopItem) {
        const qty = shopItem.category === 'gift' ? Math.max(1, parseInt(shopItem.pack_qty, 10) || 1) : 1;
        this.addInventoryItem(uid, shopItem.id, shopItem.category || 'gift', qty);
        grantedItem = { id: shopItem.id, name: shopItem.name, icon: shopItem.icon || '🎁', qty };
      }
    }

    const parts = [];
    if (chips > 0) parts.push(`+${chips.toLocaleString('tr-TR')} Çip`);
    if (diamonds > 0) parts.push(`+${diamonds.toLocaleString('tr-TR')} Elmas`);
    if (xp > 0) parts.push(`+${xp.toLocaleString('tr-TR')} XP`);
    if (grantedItem) parts.push(`${grantedItem.icon} ${grantedItem.name}${grantedItem.qty > 1 ? ' x' + grantedItem.qty : ''}`);

    const summary = parts.join(' • ') || 'Özel Hediye';
    this.addUserNotification({
      userId: uid,
      type: 'gift',
      title: `🎁 Hediye Kodu Kullanıldı (${claimedRow.code})`,
      message: `${claimedRow.title ? claimedRow.title + ' — ' : ''}${summary} hesabınıza eklendi!`,
      payload: { code: claimedRow.code, chips, diamonds, xp, item: grantedItem }
    });

    const updatedUser = this.getUserById(uid);
    return {
      success: true,
      code: claimedRow.code,
      title: claimedRow.title || 'Hediye Kodu',
      rewards: { chips, diamonds, xp, item: grantedItem },
      message: `🎉 ${claimedRow.code} kodu kullanıldı! ${summary} hesabınıza eklendi!`,
      user: updatedUser
    };
  }

  // --- MOBİL CİHAZ & ONESIGNAL PUSH EŞLEŞTİRME (user_devices) ---
  ensureMobileDevicesTable() {
    if (this._mobileDevicesTableReady) return;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_devices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        subscription_id TEXT NOT NULL UNIQUE,
        platform TEXT DEFAULT 'android',
        app_version TEXT DEFAULT '1.0.0',
        device_info TEXT DEFAULT '',
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_user_devices_uid ON user_devices(user_id);
    `);
    this._mobileDevicesTableReady = true;
  }

  registerUserDevice(userId, subscriptionId, platform = 'android', appVersion = '1.0.0', deviceInfo = '') {
    this.ensureMobileDevicesTable();
    const uid = parseInt(userId, 10);
    const subId = String(subscriptionId || '').trim();
    if (!uid || !subId || subId.length < 6 || subId.length > 256) {
      return { success: false, reason: 'Geçersiz cihaz kimliği.' };
    }
    const cleanPlat = String(platform || 'android').slice(0, 32);
    const cleanVer = String(appVersion || '1.0.0').slice(0, 32);
    const cleanInfo = String(deviceInfo || '').slice(0, 180);

    // Aynı cihaz başka hesaptan çıkıp yeni hesaba girdiyse otomatik yeni hesaba devret!
    this.db.prepare(`
      INSERT INTO user_devices (user_id, subscription_id, platform, app_version, device_info, updated_at)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(subscription_id) DO UPDATE SET
        user_id = excluded.user_id,
        platform = excluded.platform,
        app_version = excluded.app_version,
        device_info = excluded.device_info,
        updated_at = CURRENT_TIMESTAMP
    `).run(uid, subId, cleanPlat, cleanVer, cleanInfo);

    return { success: true, userId: uid, subscriptionId: subId };
  }

  getUserDeviceIds(userId) {
    this.ensureMobileDevicesTable();
    const uid = parseInt(userId, 10);
    if (!uid) return [];
    const rows = this.db.prepare('SELECT subscription_id FROM user_devices WHERE user_id = ? ORDER BY updated_at DESC').all(uid);
    return rows.map(r => r.subscription_id).filter(Boolean);
  }

  hasUserMobileDevice(userId) {
    try {
      this.ensureMobileDevicesTable();
      const uid = parseInt(userId, 10);
      if (!uid) return false;
      const row = this.db.prepare('SELECT 1 AS ok FROM user_devices WHERE user_id = ? LIMIT 1').get(uid);
      return !!row;
    } catch (e) {
      return false;
    }
  }

  getRegisteredDevicesCount() {
    this.ensureMobileDevicesTable();
    const row = this.db.prepare('SELECT COUNT(*) AS cnt, COUNT(DISTINCT user_id) AS users FROM user_devices').get();
    return { devices: row?.cnt || 0, users: row?.users || 0 };
  }

  getAllRegisteredDevices(limit = 200) {
    this.ensureMobileDevicesTable();
    return this.db.prepare(`
      SELECT d.id, d.user_id, d.subscription_id, d.platform, d.app_version, d.updated_at, u.username, u.display_name
      FROM user_devices d
      LEFT JOIN users u ON u.id = d.user_id
      ORDER BY d.updated_at DESC
      LIMIT ?
    `).all(Math.max(1, Math.min(1000, parseInt(limit, 10) || 200)));
  }

  getLatestUnreadPrivateMessage(userId) {
    try {
      const uid = parseInt(userId, 10);
      if (!uid) return null;
      return this.db.prepare(`
        SELECT m.id, m.sender_id, m.receiver_id, m.message, m.created_at,
               u.username AS sender_username, COALESCE(NULLIF(u.display_name, ''), u.username) AS sender_name, u.avatar AS sender_avatar
        FROM private_messages m
        LEFT JOIN users u ON u.id = m.sender_id
        WHERE m.receiver_id = ? AND m.is_read = 0
        ORDER BY m.id DESC
        LIMIT 1
      `).get(uid) || null;
    } catch (e) {
      return null;
    }
  }
}

export const dbManager = new DatabaseManager();
