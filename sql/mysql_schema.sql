-- 101 Okey Pro - Harici SQL (MySQL / MariaDB) Veritabanı Şeması
-- config.json içinde "database": { "type": "mysql", ... } seçildiğinde kullanılır.

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt VARCHAR(64) NOT NULL,
  chips BIGINT DEFAULT 100000,
  diamonds INT DEFAULT 500,
  level INT DEFAULT 1,
  xp INT DEFAULT 0,
  avatar TEXT,
  role VARCHAR(20) DEFAULT 'user',
  is_banned TINYINT(1) DEFAULT 0,
  daily_claimed_at DATETIME NULL,
  login_streak INT DEFAULT 0,
  equipped_frame VARCHAR(50) DEFAULT 'none',
  equipped_theme VARCHAR(50) DEFAULT 'emerald',
  xp_boost_until DATETIME NULL,
  oauth_provider VARCHAR(32) NULL,
  oauth_id VARCHAR(128) NULL,
  wins INT DEFAULT 0,
  games_played INT DEFAULT 0,
  email VARCHAR(160) NULL,
  referred_by VARCHAR(64) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS user_quests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  quest_key VARCHAR(64) NOT NULL,
  quest_date VARCHAR(16) NOT NULL,
  progress INT DEFAULT 0,
  claimed TINYINT(1) DEFAULT 0,
  UNIQUE KEY uq_user_quest (user_id, quest_key, quest_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS support_tickets (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  username VARCHAR(64) NOT NULL,
  subject VARCHAR(160) NOT NULL,
  category VARCHAR(40) DEFAULT 'Genel',
  message TEXT NOT NULL,
  status VARCHAR(20) DEFAULT 'open',
  admin_reply TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS announcements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(160) NOT NULL,
  message TEXT NOT NULL,
  type VARCHAR(20) DEFAULT 'info',
  send_email TINYINT(1) DEFAULT 0,
  email_sent_count INT DEFAULT 0,
  created_by VARCHAR(64) DEFAULT 'admin',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS chip_orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  username VARCHAR(64) NOT NULL,
  package_id VARCHAR(64) NOT NULL,
  chips_amount BIGINT NOT NULL,
  price_tl DECIMAL(10,2) NOT NULL,
  status VARCHAR(20) DEFAULT 'completed',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS user_inventory (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  item_id VARCHAR(64) NOT NULL,
  item_type VARCHAR(32) NOT NULL,
  purchased_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_item (user_id, item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS rooms (
  id VARCHAR(32) PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  stake BIGINT NOT NULL,
  rules_json TEXT NOT NULL,
  created_by INT NULL,
  is_private TINYINT(1) DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS chat_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NULL,
  username VARCHAR(64),
  room_id VARCHAR(32),
  message TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS system_settings (
  `key` VARCHAR(64) PRIMARY KEY,
  `value` TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS friends (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  friend_id INT NOT NULL,
  status VARCHAR(20) DEFAULT 'accepted',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_friend (user_id, friend_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
