/**
 * 101 Okey Pro - Complete Client Application Controller
 * Full-Stack Çok Oyunculu & Kumarhane Konseptli Masaüstü Oyunu
 * 
 * - Sıkı, gerçekçi ahşap ıstaka taş dizilimi (sıfır boşluk)
 * - Yeri geldiğinde parlayan aktif/pasif aksiyon butonları (.btn-ready-glow)
 * - Otomatik 30s sıra geri sayımı & AFK ceza/otomatik taş atma sistemi
 * - Gerçek oda döngüsü (SQLite veritabanı persistence)
 * - Düzeltilmiş Giriş & Kayıt modalı (sekme hatası & hata mesajları giderildi)
 * - In-App PHP'siz çalışan Native Yönetim Paneli (Admin Dashboard)
 */

import { GameSession } from '../core/GameSession.js';
import { sound } from './sound.js';
import { Tile, COLOR_NAMES_TR } from '../core/Tile.js';
import { MeldValidator } from '../core/MeldValidator.js';
import { BotAI } from '../core/BotAI.js';
import { ICONS } from './icons.js';

class AppController {
  constructor() {
    this.game = null;
    this.currentRoom = null;
    this.selectedTileIds = new Set();
    this.selectedTableMeldIndex = null;
    this.rackSlots = null;
    this.currentUser = null;
    this.authToken = localStorage.getItem('token') || null;
    this.ws = null;
    this.turnTimerInterval = null;
    this.turnTimerSeconds = 30;
    this.graceTimerInterval = null;
    this.giftCountdownTimer = null;
    this.isSpectator = false;
    this.isServerAuthoritative = false;
    this._httpSyncTimer = null;
    this.serverSeatIndex = 0;
    this.lastServerTurnKey = null;
    this.pendingSpectateRoom = null;
    this.botHelper = new BotAI({ name: 'helper', seat: 0 });
    this.roomSeats = [null, null, null, null];
    this.ytPlayer = null;
    this.ytReady = false;
    this.ytCurrentVideoId = null;
    this.ytMediaState = null;
    this.autoDraw = false;
    this.autoPlay = false;
    this.autoTurnTimeout = null;
    this.lastTeaSender = null;
    this.init();
  }

  async init() {
    this.injectSVGIcons();
    this.bindAuthSystem();
    this.bindAdminDashboard();
    this.bindLobbyControls();
    this.bindTableControls();
    this.bindChatSystem();
    this.bindAvatarUpload();
    this.bindFriendsSystem();
    this.bindInviteSystem();
    this.bindSpectatorSystem();
    this.bindSeatPlayerCards();
    this.bindFullscreen();
    this.bindMobileScaling();
    this.bindTableDrawDrag();
    this.initDailyGiftCountdown();
    this.initYouTubeIntegration();
    this.initAutoPlayAndTea();
    this.initShopAndDailyRewards();
    this.initCommunityAndThemeFeatures();
    this.initLobbyChatAndTv();
    this.initRoomVoiceChat();
    this.bindNewEngagementFeatures();
    this.initMobileBridge();

    // OAuth (Google / Facebook) dönüş parametrelerini yakala
    const urlParams = new URLSearchParams(window.location.search);
    const oauthToken = urlParams.get('oauth_token');
    const oauthError = urlParams.get('oauth_error');
    if (oauthToken) {
      this.authToken = oauthToken;
      localStorage.setItem('token', oauthToken);
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    await this.checkAuthStatus();
    await this.loadLobbyData();
    this.connectWebSocket();
    this.startLiveLobbySync();

    if (oauthToken && this.currentUser) {
      this.showToast(`Hoş geldin ${this.currentUser.username}! Sosyal giriş başarılı.`);
    } else if (oauthError) {
      const errMap = {
        google_not_configured: 'Google girişi henüz yapılandırılmamış. Yönetici config.json veya Admin Panelden Google Client ID & Secret girmelidir.',
        facebook_not_configured: 'Facebook girişi henüz yapılandırılmamış. Yönetici config.json veya Admin Panelden Facebook App ID & Secret girmelidir.',
        google_cancelled: 'Google girişi iptal edildi.',
        facebook_cancelled: 'Facebook girişi iptal edildi.'
      };
      this.showToast(errMap[oauthError] || `Sosyal giriş hatası: ${oauthError}`, true);
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    // URL parametreleri kontrolü
    if (urlParams.get('error') === 'admin_required') {
      this.showToast('Bu yönetim paneline sadece Yönetici (Admin) hesaplar erişebilir!', true);
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (urlParams.get('admin') === '1') {
      if (this.currentUser && this.currentUser.role === 'admin') {
        window.location.assign('/admin');
        return;
      } else {
        this.showToast('Bu yönetim paneline sadece Yönetici (Admin) hesaplar erişebilir!', true);
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    }
  }

  // ========================================================
  // 1. SVG İKONLARI DOM'A YERLEŞTİRME
  // ========================================================
  injectSVGIcons() {
    const setHtml = (id, html) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = html;
    };

    const setAllClass = (cls, html) => {
      document.querySelectorAll(`.${cls}`).forEach(el => { el.innerHTML = html; });
    };

    setHtml('logo-icon-slot', ICONS.chip);
    setAllClass('icon-chip-slot', ICONS.chip);
    setAllClass('icon-diamond-slot', ICONS.diamond);
    setAllClass('icon-gift-slot', ICONS.gift);
    setAllClass('icon-user-slot', ICONS.user);
    setAllClass('icon-shield-slot', ICONS.shield);
    setAllClass('icon-fs-slot', ICONS.fullscreen);
    setAllClass('icon-play-slot', ICONS.play);
    setAllClass('icon-plus-slot', ICONS.plus);
    setAllClass('icon-menu-slot', ICONS.menu);
    setAllClass('icon-stats-slot', ICONS.stats);
    setAllClass('icon-trophy-slot', ICONS.trophy);
    setAllClass('icon-chat-slot', ICONS.chat);
    setAllClass('icon-sound-slot', ICONS.soundOn);
    setAllClass('icon-back-slot', ICONS.back);
    setAllClass('icon-sortdouble-slot', ICONS.sortDouble);
    setAllClass('icon-star-slot', ICONS.star);
    setAllClass('icon-target-slot', ICONS.target);
    setAllClass('icon-discard-slot', ICONS.discard);

    setAllClass('icon-friends-slot', ICONS.friends || ICONS.user);
    setAllClass('icon-camera-slot', ICONS.camera || ICONS.star);

    setHtml('btn-close-auth', ICONS.close);
    setHtml('btn-close-profile', ICONS.close);
    setHtml('btn-close-table-menu', ICONS.close);
    setHtml('btn-close-scoreboard', ICONS.close);
    setHtml('btn-close-create-room', ICONS.close);
    setHtml('btn-close-chat', ICONS.close);
    setHtml('btn-close-admin-dash', ICONS.close);
    setHtml('btn-close-friends', ICONS.close);
    setHtml('btn-close-invite', ICONS.close);
    setHtml('btn-close-player-card', ICONS.close);
  }

  showAlertPopup(title, message, icon = '🔔') {
    return new Promise(resolve => {
      const modal = document.getElementById('modal-alert-popup');
      const titleEl = document.getElementById('alert-popup-title');
      const msgEl = document.getElementById('alert-popup-message');
      const iconEl = document.getElementById('alert-popup-icon');
      const okBtn = document.getElementById('btn-alert-popup-ok');

      if (titleEl) titleEl.textContent = title;
      if (msgEl) msgEl.textContent = message;
      if (iconEl) iconEl.textContent = icon;

      if (modal && okBtn) {
        modal.classList.add('open');
        const onOk = () => {
          modal.classList.remove('open');
          okBtn.removeEventListener('click', onOk);
          resolve();
        };
        okBtn.addEventListener('click', onOk);
      } else {
        this.showToast(`${title}: ${message}`, true);
        resolve();
      }
    });
  }

  // ========================================================
  // 2. KULLANICI GİRİŞ, KAYIT VE PROFİL SİSTEMİ
  // ========================================================
  async checkAuthStatus() {
    if (!this.authToken) {
      this.promptAuthGateway();
      return;
    }

    try {
      const res = await fetch('/api/auth/me', {
        headers: { 'Authorization': `Bearer ${this.authToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        this.setUser(data.user);
      } else {
        this.authToken = null;
        localStorage.removeItem('token');
        this.promptAuthGateway();
      }
    } catch (e) {
      this.promptAuthGateway();
    }
  }

  promptAuthGateway() {
    this.currentUser = null;
    this.clearIdleTimers?.();
    const authView = document.getElementById('auth-view');
    const lobbyView = document.getElementById('lobby-view');
    const tableView = document.getElementById('table-view');

    if (authView) {
      authView.classList.remove('hidden');
      authView.style.display = 'flex';
    }
    if (lobbyView) {
      lobbyView.classList.add('hidden');
      lobbyView.style.display = 'none';
    }
    if (tableView) {
      tableView.classList.add('hidden');
      tableView.style.display = 'none';
    }

    const nameEl = document.getElementById('lobby-user-name');
    if (nameEl) nameEl.textContent = 'Giriş Yapılmadı';
    const chipsEl = document.getElementById('lobby-chips-count');
    if (chipsEl) chipsEl.textContent = '0';
    const diamEl = document.getElementById('lobby-diamonds-count');
    if (diamEl) diamEl.textContent = '0';
    const lvlEl = document.getElementById('lobby-user-level');
    if (lvlEl) lvlEl.textContent = 'Giriş Gerekli';

    const authBtn = document.getElementById('btn-open-auth');
    if (authBtn) authBtn.innerHTML = `${ICONS.user} Giriş / Kayıt`;

    const adminBtn = document.getElementById('btn-open-admin-modal');
    if (adminBtn) adminBtn.style.display = 'none';
    const linkAdmin = document.getElementById('link-admin-panel');
    if (linkAdmin) linkAdmin.style.display = 'none';
  }

  getAvatarUrl(avatar) {
    if (!avatar) return './public/gfx/ali.webp';
    if (avatar.startsWith('http://') || avatar.startsWith('https://') || avatar.startsWith('data:')) {
      return avatar;
    }
    if (avatar.startsWith('/public/') || avatar.startsWith('./public/')) {
      return avatar;
    }
    if (avatar.startsWith('uploads/') || avatar.startsWith('/uploads/')) {
      const ver = this._avatarVer ? `?v=${this._avatarVer}` : '';
      return `/public/gfx/${avatar.replace(/^\//, '')}${ver}`;
    }
    return `./public/gfx/${avatar}`;
  }

  setUser(user) {
    this.currentUser = user;
    this.sessionKicked = false;
    // Giriş/kayıt sonrası açık WebSocket bağlantısını anında kimliklendir (F5 atmadan canlı sohbet & oyun çalışsın!)
    if (this.authToken) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try { this.ws.send(JSON.stringify({ action: 'auth', token: this.authToken })); } catch (e) {}
      } else if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
        this.connectWebSocket();
      }
    }
    if (typeof this.refreshLobbyChat === 'function') this.refreshLobbyChat();
    if (typeof this.checkUnreadSupportTickets === 'function') this.checkUnreadSupportTickets();
    // Giriş yapıldığı anda 5 dakikalık hareketsizlik sayacını temiz sıfırdan başlat (mobilde otomatik iptal edilir)
    this.syncMobileDeviceWithAccount?.();
    this.bumpIdleActivity?.();
    const avatarPath = this.getAvatarUrl(user.avatar);

    // Zorunlu Auth Gateway ekranını gizle, Lobi ekranını aç
    const authView = document.getElementById('auth-view');
    if (authView) {
      authView.classList.add('hidden');
      authView.style.display = 'none';
    }

    const tableView = document.getElementById('table-view');
    const lobbyView = document.getElementById('lobby-view');
    const inTable = document.body.classList.contains('in-table-mode') || !!this.currentRoom;
    if (lobbyView && !inTable && (!tableView || tableView.classList.contains('hidden'))) {
      lobbyView.classList.remove('hidden');
      lobbyView.style.display = 'block';
    }

    // Lobi Elemanları
    const nameEl = document.getElementById('lobby-user-name');
    if (nameEl) nameEl.textContent = user.username;
    const chipsEl = document.getElementById('lobby-chips-count');
    if (chipsEl) chipsEl.textContent = (user.chips || 0).toLocaleString('tr-TR');
    const diamEl = document.getElementById('lobby-diamonds-count');
    if (diamEl) diamEl.textContent = (user.diamonds || 0).toLocaleString('tr-TR');
    const lvlEl = document.getElementById('lobby-user-level');
    if (lvlEl) lvlEl.textContent = `Seviye ${user.level || 1}`;
    const avEl = document.getElementById('lobby-user-avatar');
    if (avEl) avEl.src = avatarPath;

    // Masa Elemanları
    const tableChips = document.getElementById('table-chips-val');
    if (tableChips) tableChips.textContent = (user.chips || 0).toLocaleString('tr-TR');
    const tableDiam = document.getElementById('table-diamonds-val');
    if (tableDiam) tableDiam.textContent = (user.diamonds || 0).toLocaleString('tr-TR');
    const tableUser = document.getElementById('table-user-name');
    if (tableUser) tableUser.textContent = user.username;
    const tableLvl = document.getElementById('table-user-lvl');
    if (tableLvl) tableLvl.textContent = `Seviye ${user.level || 1}`;
    const tableAv = document.getElementById('table-user-avatar');
    if (tableAv) tableAv.src = avatarPath;

    // Profil Modalı Elemanları (Varsa benzersiz Görünen İsim öncelikli)
    const shownName = user.display_name || user.username;
    const lobbyName = document.getElementById('lobby-user-name');
    if (lobbyName) lobbyName.textContent = shownName;
    const tableName = document.getElementById('table-user-name');
    if (tableName) tableName.textContent = shownName;
    const profAv = document.getElementById('prof-avatar-img');
    if (profAv) profAv.src = avatarPath;
    const profName = document.getElementById('prof-username-title');
    if (profName) profName.textContent = shownName;

    // Bot modu seçimi sadece Admin'e veya Admin panelden açıldığında görünür
    const oppGroup = document.getElementById('create-room-opponent-group');
    if (oppGroup) {
      oppGroup.style.display = (user.role === 'admin' || this.allowBotRooms) ? 'block' : 'none';
    }

    // İlk kayıtta benzersiz Görünen İsim seçilmemişse zorunlu isim seçme penceresini aç
    if (user.needsDisplayName && !this._displayNamePrompted) {
      this._displayNamePrompted = true;
      const dnModal = document.getElementById('modal-display-name');
      const dnInput = document.getElementById('input-display-name');
      if (dnInput && !dnInput.value) dnInput.value = user.username || '';
      if (dnModal) dnModal.classList.add('open');
    }
    const profRole = document.getElementById('prof-role-badge');
    if (profRole) profRole.textContent = user.role === 'admin' ? 'Yönetici' : 'Oyuncu';
    const profChips = document.getElementById('prof-chips-val');
    if (profChips) profChips.textContent = (user.chips || 0).toLocaleString('tr-TR');
    const profDiam = document.getElementById('prof-diamonds-val');
    if (profDiam) profDiam.textContent = (user.diamonds || 0).toLocaleString('tr-TR');
    const profLvl = document.getElementById('prof-level-val');
    if (profLvl) profLvl.textContent = user.level || 1;
    const uWins = Number(user.wins || 0);
    const uGames = Number(user.games_played || 0);
    const uLosses = Math.max(0, uGames - uWins);
    const uWinRate = uGames > 0 ? Math.round((uWins / uGames) * 100) : 0;
    const profWinRate = document.getElementById('prof-winrate-val');
    if (profWinRate) profWinRate.textContent = `%${uWinRate}`;
    const profWins = document.getElementById('prof-wins-val');
    if (profWins) profWins.textContent = uWins.toLocaleString('tr-TR');
    const profLosses = document.getElementById('prof-losses-val');
    if (profLosses) profLosses.textContent = uLosses.toLocaleString('tr-TR');
    const profEmail = document.getElementById('prof-email-input');
    if (profEmail && document.activeElement !== profEmail) profEmail.value = user.email || '';
    const profFullName = document.getElementById('prof-fullname-input');
    if (profFullName && document.activeElement !== profFullName) profFullName.value = user.full_name || '';
    const profIban = document.getElementById('prof-iban-input');
    if (profIban && document.activeElement !== profIban) profIban.value = user.iban || '';

    // Oyuncu ID (#100001) & Kopyalama Butonu
    const pCode = user.player_code || String(100000 + (user.id || 1));
    const profIdEl = document.getElementById('prof-player-id');
    if (profIdEl) profIdEl.textContent = `#${pCode}`;
    const btnCopyId = document.getElementById('btn-copy-player-id');
    if (btnCopyId) {
      btnCopyId.onclick = () => {
        try { navigator.clipboard?.writeText(pCode); } catch (e) {}
        this.showToast(`📋 Oyuncu ID kopyalandı: #${pCode} (Arkadaşın bu ID ile seni ekleyebilir!)`);
      };
    }

    // Rütbe (Acemi -> Çırak -> Kalfa -> Usta -> Büyük Usta) & XP Hesaplama
    const lvl = user.level || 1;
    const rankPts = user.rank_points || 0;
    const rInfo = user.rankInfo || (
      rankPts >= 1500 ? { title: 'Büyük Usta', icon: '👑' } :
      rankPts >= 700 ? { title: 'Usta', icon: '⚔️' } :
      rankPts >= 300 ? { title: 'Kalfa', icon: '🛡️' } :
      rankPts >= 100 ? { title: 'Çırak', icon: '⚒️' } :
      { title: 'Acemi', icon: '🥉' }
    );
    const rankDisplay = `${rInfo.icon} ${rInfo.title} • ${rankPts} Puan`;
    if (profRole) profRole.textContent = user.role === 'admin' ? `👑 Yönetici • ${rankDisplay}` : rankDisplay;

    const lobbyLvlEl = document.getElementById('lobby-user-lvl');
    if (lobbyLvlEl) lobbyLvlEl.textContent = `Sv.${lvl} • ${rInfo.icon} ${rInfo.title} • #${pCode}`;

    const xpNeeded = lvl * 1000;
    const curXp = user.xp || 0;
    // WS kimlik doğrulamasını anında gönder & Günlük Hediye "Hazır!" rozetini güncelle & Çerçeveyi uygula
    this.sendWsAuth();
    this.updateDailyGiftBadge();
    this.applyRealAvatarFrame('#lobby-user-avatar', user.equipped_frame, false);
    this.applyRealAvatarFrame('#prof-avatar-img', user.equipped_frame, false);
    this.applyRealAvatarFrame('#table-user-avatar', user.equipped_frame, true);
    this.startNotificationsSync?.();
    this.maybeStartOnboardingTour();
    const xpPercent = Math.min(100, Math.floor((curXp / xpNeeded) * 100));
    const xpFill = document.getElementById('prof-xp-fill');
    if (xpFill) xpFill.style.width = `${xpPercent}%`;
    const xpText = document.getElementById('prof-xp-text');
    if (xpText) xpText.textContent = `${curXp} / ${xpNeeded} XP`;

    // İflas Desteği Butonu (< 10.000 Çip ise göster)
    const rescueBtn = document.getElementById('btn-bankruptcy-rescue');
    if (rescueBtn) rescueBtn.style.display = (user.chips || 0) < 10000 ? 'inline-flex' : 'none';

    // Mağaza Bakiye & 2x XP Durumu
    const shopChips = document.getElementById('shop-chips-val');
    if (shopChips) shopChips.textContent = (user.chips || 0).toLocaleString('tr-TR');
    const shopDiam = document.getElementById('shop-diamonds-val');
    if (shopDiam) shopDiam.textContent = (user.diamonds || 0).toLocaleString('tr-TR');
    const boostEl = document.getElementById('shop-boost-status');
    const hasBoost = user.xp_boost_until && new Date(user.xp_boost_until).getTime() > Date.now();
    if (boostEl) boostEl.style.display = hasBoost ? 'inline-flex' : 'none';

    // Kuşanılan Avatar Çerçevesini Uygula
    const frameClassMap = { frame_gold: 'frame-gold', frame_emerald: 'frame-emerald', frame_fire: 'frame-fire' };
    const activeFrameCls = frameClassMap[user.equipped_frame] || '';
    document.querySelectorAll('.user-avatar-mini, .profile-avatar-large, .player-avatar-small').forEach(el => {
      el.classList.remove('frame-gold', 'frame-emerald', 'frame-fire');
      if (activeFrameCls) el.classList.add(activeFrameCls);
    });

    // Kuşanılan Masa Temasını Uygula
    const themeClassMap = { theme_royal: 'theme-royal', theme_bordeaux: 'theme-bordeaux', theme_obsidian: 'theme-obsidian' };
    const activeThemeCls = themeClassMap[user.equipped_theme] || '';
    const tableSurf = document.querySelector('.table-surface');
    if (tableSurf) {
      tableSurf.classList.remove('theme-royal', 'theme-bordeaux', 'theme-obsidian');
      if (activeThemeCls) tableSurf.classList.add(activeThemeCls);
    }

    // Kuşanılan Dekorlu Istaka Temasını Uygula
    this.shopEquippedRack = user.equipped_rack || 'default';
    this.applyEquippedRackTheme(this.shopEquippedRack);

    // 5 Dakika Hareketsiz Kalınca Otomatik Çıkış Takibi
    this.startIdleAutoLogout?.();

    const authBtn = document.getElementById('btn-open-auth');
    if (authBtn) authBtn.textContent = 'Hesabım';

    // Admin Yetki Kontrolü: Admin butonlarını sadece hesabı admin olanlar görebilir
    const isAdmin = !!(user && user.role === 'admin');
    const adminBtn = document.getElementById('btn-open-admin-modal');
    if (adminBtn) adminBtn.style.display = isAdmin ? 'inline-flex' : 'none';
    const linkAdmin = document.getElementById('link-admin-panel');
    if (linkAdmin) linkAdmin.style.display = isAdmin ? 'flex' : 'none';
  }

  bindAuthSystem() {
    const authModal = document.getElementById('modal-auth');
    const btnOpenAuth = document.getElementById('btn-open-auth');
    const btnCloseAuth = document.getElementById('btn-close-auth');

    // Sekme Değiştirme (Giriş / Kayıt - style.display ile %100 ayrık)
    const tabLoginBtn = document.getElementById('tab-login-btn');
    const tabRegisterBtn = document.getElementById('tab-register-btn');
    const paneLogin = document.getElementById('auth-login-pane');
    const paneRegister = document.getElementById('auth-register-pane');
    const loginErrBox = document.getElementById('login-error-msg');
    const regErrBox = document.getElementById('reg-error-msg');

    const switchModalAuthTab = (target) => {
      if (target === 'register') {
        tabRegisterBtn?.classList.add('active');
        tabLoginBtn?.classList.remove('active');
        if (paneRegister) {
          paneRegister.style.display = 'block';
          paneRegister.classList.remove('hidden');
          paneRegister.classList.add('active');
        }
        if (paneLogin) {
          paneLogin.style.display = 'none';
          paneLogin.classList.add('hidden');
          paneLogin.classList.remove('active');
        }
      } else {
        tabLoginBtn?.classList.add('active');
        tabRegisterBtn?.classList.remove('active');
        if (paneLogin) {
          paneLogin.style.display = 'block';
          paneLogin.classList.remove('hidden');
          paneLogin.classList.add('active');
        }
        if (paneRegister) {
          paneRegister.style.display = 'none';
          paneRegister.classList.add('hidden');
          paneRegister.classList.remove('active');
        }
      }
      if (loginErrBox) loginErrBox.style.display = 'none';
      if (regErrBox) regErrBox.style.display = 'none';
    };

    this.openAuthModal = (tab = 'login') => {
      authModal?.classList.add('open');
      switchModalAuthTab(tab);
    };

    btnOpenAuth?.addEventListener('click', () => {
      if (this.currentUser) {
        document.getElementById('modal-profile')?.classList.add('open');
      } else {
        this.openAuthModal('login');
      }
    });

    btnCloseAuth?.addEventListener('click', () => {
      authModal?.classList.remove('open');
    });

    tabLoginBtn?.addEventListener('click', () => switchModalAuthTab('login'));
    tabRegisterBtn?.addEventListener('click', () => switchModalAuthTab('register'));

    // Giriş Formu
    document.getElementById('form-login')?.addEventListener('submit', async e => {
      e.preventDefault();
      if (loginErrBox) loginErrBox.style.display = 'none';

      const u = document.getElementById('login-username').value.trim();
      const p = document.getElementById('login-password').value;

      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: u, password: p })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          this.authToken = data.token;
          localStorage.setItem('token', data.token);
          this.setUser(data.user);
          authModal?.classList.remove('open');
          this.showToast(`Hoş geldin, ${data.user.username}!`);
          sound.playMeld();
        } else {
          const errText = data.reason || data.error || 'Giriş yapılamadı.';
          if (loginErrBox) {
            loginErrBox.textContent = errText;
            loginErrBox.style.display = 'block';
          }
          this.showAlertPopup('Giriş Yapılamadı', errText, '⚠️');
        }
      } catch (err) {
        if (loginErrBox) {
          loginErrBox.textContent = 'Giriş servisine bağlanılamadı.';
          loginErrBox.style.display = 'block';
        }
      }
    });

    // Kayıt Formu
    document.getElementById('form-register')?.addEventListener('submit', async e => {
      e.preventDefault();
      if (regErrBox) regErrBox.style.display = 'none';

      const u = document.getElementById('reg-username').value.trim();
      const p = document.getElementById('reg-password').value;
      const avatarRadio = document.querySelector('input[name="reg-avatar"]:checked');
      const av = avatarRadio ? avatarRadio.value : 'ali.webp';

      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: u, password: p, avatar: av })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          this.authToken = data.token;
          localStorage.setItem('token', data.token);
          this.setUser(data.user);
          authModal?.classList.remove('open');
          this.showToast(`Kayıt Başarılı! 100.000 Hoş Geldin Çipi Eklendi.`);
          sound.playMeld();
        } else {
          const errText = data.reason || data.error || 'Kayıt yapılamadı.';
          if (regErrBox) {
            regErrBox.textContent = errText;
            regErrBox.style.display = 'block';
          }
          this.showAlertPopup('Kayıt Başarısız', errText, '⚠️');
        }
      } catch (err) {
        if (regErrBox) {
          regErrBox.textContent = 'Kayıt servisine bağlanılamadı.';
          regErrBox.style.display = 'block';
        }
      }
    });

    // Zorunlu Auth Gateway Sekmeleri (Giriş / Kayıt)
    const gateTabLogin = document.getElementById('gate-tab-login-btn');
    const gateTabRegister = document.getElementById('gate-tab-register-btn');
    const gatePaneLogin = document.getElementById('gate-login-pane');
    const gatePaneRegister = document.getElementById('gate-register-pane');
    const gateLoginErr = document.getElementById('gate-login-error');
    const gateRegErr = document.getElementById('gate-reg-error');

    gateTabLogin?.addEventListener('click', () => {
      gateTabLogin.classList.add('active');
      gateTabRegister?.classList.remove('active');
      if (gatePaneLogin) {
        gatePaneLogin.style.display = 'block';
        gatePaneLogin.classList.remove('hidden');
      }
      if (gatePaneRegister) {
        gatePaneRegister.style.display = 'none';
        gatePaneRegister.classList.add('hidden');
      }
      if (gateLoginErr) gateLoginErr.style.display = 'none';
      const authView = document.getElementById('auth-view');
      const authCard = document.querySelector('.auth-card-main');
      if (authView) authView.scrollTop = 0;
      if (authCard) authCard.scrollTop = 0;
    });

    gateTabRegister?.addEventListener('click', () => {
      gateTabRegister.classList.add('active');
      gateTabLogin?.classList.remove('active');
      if (gatePaneRegister) {
        gatePaneRegister.style.display = 'block';
        gatePaneRegister.classList.remove('hidden');
      }
      if (gatePaneLogin) {
        gatePaneLogin.style.display = 'none';
        gatePaneLogin.classList.add('hidden');
      }
      if (gateRegErr) gateRegErr.style.display = 'none';
      // Mobilde Kayıt Ol sekmesine geçince üst alanlar kırpılmasın diye başa kaydır
      const authView = document.getElementById('auth-view');
      const authCard = document.querySelector('.auth-card-main');
      if (authView) authView.scrollTop = 0;
      if (authCard) authCard.scrollTop = 0;
      window.scrollTo?.(0, 0);
      setTimeout(() => {
        if (authView) authView.scrollTop = 0;
        gateTabRegister.scrollIntoView?.({ behavior: 'auto', block: 'nearest' });
      }, 40);
    });

    // Gateway Giriş Formu
    document.getElementById('gate-form-login')?.addEventListener('submit', async e => {
      e.preventDefault();
      if (gateLoginErr) gateLoginErr.style.display = 'none';
      const u = document.getElementById('gate-login-username').value.trim();
      const p = document.getElementById('gate-login-password').value;
      const recaptchaToken = (this.recaptchaEnabled && window.grecaptcha && this._recaptchaLoginId !== undefined)
        ? window.grecaptcha.getResponse(this._recaptchaLoginId)
        : '';
      if (this.recaptchaEnabled && !recaptchaToken) {
        if (gateLoginErr) {
          gateLoginErr.textContent = 'Lütfen "Ben robot değilim" doğrulamasını tamamlayın.';
          gateLoginErr.style.display = 'block';
        }
        return;
      }

      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: u, password: p, recaptchaToken })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          this.authToken = data.token;
          localStorage.setItem('token', data.token);
          localStorage.setItem('okey_auth_token', data.token);
          this.setUser(data.user);
          this.showToast(`Hoş geldin, ${data.user.username}!`);
          sound.playMeld();
          this.loadLobbyData();
        } else {
          if (this.recaptchaEnabled && window.grecaptcha && this._recaptchaLoginId !== undefined) {
            try { window.grecaptcha.reset(this._recaptchaLoginId); } catch (e) {}
          }
          const errText = data.reason || data.error || 'Giriş yapılamadı.';
          if (gateLoginErr) {
            gateLoginErr.textContent = errText;
            gateLoginErr.style.display = 'block';
          }
        }
      } catch (err) {
        if (gateLoginErr) {
          gateLoginErr.textContent = 'Giriş servisine bağlanılamadı.';
          gateLoginErr.style.display = 'block';
        }
      }
    });

    // Gateway Kayıt Formu
    document.getElementById('gate-form-register')?.addEventListener('submit', async e => {
      e.preventDefault();
      if (gateRegErr) gateRegErr.style.display = 'none';
      const u = document.getElementById('gate-reg-username').value.trim();
      const em = document.getElementById('gate-reg-email')?.value.trim() || '';
      const p = document.getElementById('gate-reg-password').value;
      const avatarRadio = document.querySelector('input[name="gate-reg-avatar"]:checked');
      const av = avatarRadio ? avatarRadio.value : 'ali.webp';
      const recaptchaToken = (this.recaptchaEnabled && window.grecaptcha && this._recaptchaRegId !== undefined)
        ? window.grecaptcha.getResponse(this._recaptchaRegId)
        : '';
      if (this.recaptchaEnabled && !recaptchaToken) {
        if (gateRegErr) {
          gateRegErr.textContent = 'Lütfen "Ben robot değilim" doğrulamasını tamamlayın.';
          gateRegErr.style.display = 'block';
        }
        return;
      }

      const acceptTermsEl = document.getElementById('gate-reg-accept-terms');
      if (acceptTermsEl && !acceptTermsEl.checked) {
        if (gateRegErr) {
          gateRegErr.textContent = 'Kayıt olmak için Üyelik Sözleşmesi, Gizlilik Politikası ve KVKK metnini onaylamanız gerekmektedir.';
          gateRegErr.style.display = 'block';
        }
        return;
      }

      const refInput = document.getElementById('gate-reg-referral');
      const referralCode = refInput ? refInput.value.trim() : '';

      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: u, email: em, password: p, avatar: av, recaptchaToken, acceptedTerms: true, referralCode })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          if (referralCode) {
            try {
              localStorage.setItem('claimed_ref_' + referralCode, '1');
              localStorage.setItem('claimed_ref_' + referralCode.toUpperCase(), '1');
            } catch (e) {}
          }
          this.authToken = data.token;
          localStorage.setItem('token', data.token);
          localStorage.setItem('okey_auth_token', data.token);
          this.setUser(data.user);
          const bonusTxt = Number(data.user?.chips || 0).toLocaleString('tr-TR');
          if (data.referralBonus) {
            const rbParts = [];
            if (data.referralBonus.chips > 0) rbParts.push(`+${Number(data.referralBonus.chips).toLocaleString('tr-TR')} Çip`);
            if (data.referralBonus.diamonds > 0) rbParts.push(`+${Number(data.referralBonus.diamonds).toLocaleString('tr-TR')} Elmas`);
            this.showToast(`Kayıt Başarılı! ${data.referralBonus.code} bonusu (${rbParts.join(' & ')}) dahil toplam ${bonusTxt} Çip hesabınızda!`);
          } else {
            this.showToast(`Kayıt Başarılı! ${bonusTxt} Hoş Geldin Çipi Eklendi.`);
          }
          sound.playMeld();
          this.loadLobbyData();
        } else {
          if (this.recaptchaEnabled && window.grecaptcha && this._recaptchaRegId !== undefined) {
            try { window.grecaptcha.reset(this._recaptchaRegId); } catch (e) {}
          }
          const errText = data.reason || data.error || 'Kayıt yapılamadı.';
          if (gateRegErr) {
            gateRegErr.textContent = errText;
            gateRegErr.style.display = 'block';
          }
        }
      } catch (err) {
        if (gateRegErr) {
          gateRegErr.textContent = 'Kayıt servisine bağlanılamadı.';
          gateRegErr.style.display = 'block';
        }
      }
    });

    // Profil Modalı
    const profileModal = document.getElementById('modal-profile');
    document.getElementById('btn-open-profile')?.addEventListener('click', () => {
      profileModal?.classList.add('open');
    });
    document.getElementById('btn-close-profile')?.addEventListener('click', () => {
      profileModal?.classList.remove('open');
    });
    document.getElementById('btn-close-profile-ok')?.addEventListener('click', () => {
      profileModal?.classList.remove('open');
    });

    // Çıkış Yap
    document.getElementById('btn-logout-user')?.addEventListener('click', () => {
      localStorage.removeItem('token');
      this.authToken = null;
      this._mobileDeviceSyncedForUser = null;
      try { window.HanciApp?.onUserLogout?.(); } catch (e) {}
      profileModal?.classList.remove('open');
      this.promptAuthGateway();
      this.showToast('Çıkış yapıldı.');
    });

    // Günlük Hediye Alma
    const claimDailyGift = async () => {
      if (!this.authToken) {
        this.showToast('Günlük hediye almak için lütfen giriş yapın veya kayıt olun!');
        authModal?.classList.add('open');
        return;
      }
      try {
        const res = await fetch('/api/user/daily-bonus', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${this.authToken}` }
        });
        const data = await res.json();
        if (data.success) {
          if (data.user) {
            this.currentUser.chips = data.user.chips;
            this.currentUser.diamonds = data.user.diamonds;
          } else if (data.chips !== undefined) {
            this.currentUser.chips = data.chips;
            this.currentUser.diamonds = data.diamonds;
          }
          this.setUser(this.currentUser);
          sound.playMeld();
          this.showToast(data.message || 'Tebrikler! Günlük Hediye Kazandınız!');
        } else {
          this.showToast(data.message || data.reason || 'Hediye şu anda alınamıyor.');
        }
      } catch (err) {
        this.showToast('Hediye servisine bağlanılamadı.');
      }
    };

    document.getElementById('btn-lobby-gift')?.addEventListener('click', () => this.openDailyRewardsModal());
    document.getElementById('table-gift-box')?.addEventListener('click', () => this.openDailyRewardsModal());
    document.getElementById('btn-table-rewards')?.addEventListener('click', () => this.openDailyRewardsModal());
    document.getElementById('btn-menu-rewards')?.addEventListener('click', () => {
      document.getElementById('modal-table-menu')?.classList.remove('open');
      this.openDailyRewardsModal();
    });
  }

  // ========================================================
  // 2.1 PROFİL FOTOĞRAFI (PP) YÜKLEME & HIZLI AVATAR SİSTEMİ
  // ========================================================
  bindAvatarUpload() {
    const fileInput = document.getElementById('input-pp-upload');
    const triggerBtn = document.getElementById('btn-trigger-pp');

    // Masadaki profil şeridine tıklayınca da profil modalı açılsın
    document.querySelector('.player-identity-strip')?.addEventListener('click', () => {
      if (this.currentUser) this.setUser(this.currentUser);
      document.getElementById('modal-profile')?.classList.add('open');
    });

    // Kendi profil fotoğrafına tıklayınca büyüt (Lightbox)
    document.getElementById('prof-avatar-img')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const src = e.currentTarget.src;
      const name = this.currentUser?.display_name || this.currentUser?.username || 'Profil Fotoğrafı';
      this.openAvatarLightbox(src, name);
    });

    // Masa içi rakip/oyuncu mini profil penceresi & Avatar Lightbox bağla
    this.bindTableSeatMiniProfiles();

    // Hazır Avatar Seçimi
    document.querySelectorAll('.quick-av-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const av = btn.getAttribute('data-avatar');
        if (!av || !this.authToken) return;
        try {
          const res = await fetch('/api/user/avatar', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${this.authToken}`
            },
            body: JSON.stringify({ avatar: av })
          });
          const data = await res.json();
          if (res.ok && data.success && data.user) {
            this.setUser(data.user);
            this.showToast('Avatarınız güncellendi!');
            sound.playClick();
          }
        } catch (e) {
          this.showToast('Avatar değiştirilemedi.', true);
        }
      });
    });

    // İflas Desteği Butonu
    document.getElementById('btn-bankruptcy-rescue')?.addEventListener('click', async () => {
      if (!this.authToken) return;
      try {
        const res = await fetch('/api/user/bankruptcy-rescue', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${this.authToken}` }
        });
        const data = await res.json();
        if (res.ok && data.success && data.user) {
          this.setUser(data.user);
          this.showToast(data.message || '+25.000 Çip eklendi!');
          sound.playMeld();
        } else {
          this.showToast(data.reason || 'Destek alınamadı.', true);
        }
      } catch (e) {
        this.showToast('Sunucuya bağlanılamadı.', true);
      }
    });

    if (!fileInput || !triggerBtn) return;

    triggerBtn.addEventListener('click', () => {
      fileInput.click();
    });

    // Resmi canvas ile 360x360 boyutuna sıkıştır (her boyutta fotoğraf anında ve hatasız yüklenir)
    const compressImageToDataUrl = (file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Dosya okunamadı'));
      reader.onload = ev => {
        const img = new Image();
        img.onerror = () => resolve(ev.target.result); // Fallback ham base64
        img.onload = () => {
          const maxDim = 360;
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
            else { w = Math.round((w * maxDim) / h); h = maxDim; }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });

    fileInput.addEventListener('change', async e => {
      const file = e.target.files && e.target.files[0];
      fileInput.value = '';
      if (!file) return;

      if (!file.type.startsWith('image/')) {
        this.showToast('Lütfen geçerli bir resim dosyası seçin.', true);
        return;
      }

      if (!this.authToken) {
        this.showToast('Profil fotoğrafı yüklemek için giriş yapmalısınız.', true);
        return;
      }

      try {
        this.showToast('Profil fotoğrafı yükleniyor...');
        const compressedDataUrl = await compressImageToDataUrl(file);
        const res = await fetch('/api/user/upload-avatar', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.authToken}`
          },
          body: JSON.stringify({ image: compressedDataUrl })
        });

        const data = await res.json();
        if (res.ok && data.success) {
          this._avatarVer = Date.now();
          if (data.user) {
            this.setUser(data.user);
          } else {
            this.currentUser.avatar = data.avatar;
            this.setUser(this.currentUser);
          }
          this.showToast('Profil fotoğrafınız başarıyla güncellendi!');
          sound.playMeld();
        } else {
          this.showToast(data.reason || 'Fotoğraf yüklenemedi.', true);
        }
      } catch (err) {
        this.showToast('Fotoğraf yüklenirken hata oluştu.', true);
      }
    });
  }

  // ========================================================
  // 2.1.5 MASA İÇİ MİNİ PROFİL PENCERESİ & AVATAR BÜYÜTME
  // ========================================================
  openAvatarLightbox(src, caption = '') {
    const overlay = document.getElementById('avatar-lightbox-overlay');
    const imgEl = document.getElementById('avatar-lightbox-img');
    const capEl = document.getElementById('avatar-lightbox-caption');
    if (!overlay || !imgEl) return;
    imgEl.src = src || './public/gfx/ali.webp';
    if (capEl) capEl.textContent = caption || '';
    overlay.classList.add('open');
  }

  bindTableSeatMiniProfiles() {
    const miniOverlay = document.getElementById('player-mini-profile-overlay');
    const lightboxOverlay = document.getElementById('avatar-lightbox-overlay');

    document.getElementById('btn-close-mini-profile')?.addEventListener('click', () => {
      miniOverlay?.classList.remove('open');
    });
    miniOverlay?.addEventListener('click', (e) => {
      if (e.target === miniOverlay) miniOverlay.classList.remove('open');
    });

    document.getElementById('btn-close-avatar-lightbox')?.addEventListener('click', () => {
      lightboxOverlay?.classList.remove('open');
    });
    lightboxOverlay?.addEventListener('click', (e) => {
      if (e.target === lightboxOverlay) lightboxOverlay.classList.remove('open');
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        lightboxOverlay?.classList.remove('open');
        miniOverlay?.classList.remove('open');
      }
    });

    // Mini profil içindeki fotoğrafa tıklayınca büyüt
    document.getElementById('mini-prof-avatar-wrap')?.addEventListener('click', () => {
      const img = document.getElementById('mini-prof-avatar');
      const name = document.getElementById('mini-prof-name')?.textContent || '';
      if (img) this.openAvatarLightbox(img.src, name);
    });

    // Masadaki rakip/oyuncu koltuklarına tıklayınca Facebook tarzı mini profil aç
    for (let i = 1; i <= 3; i++) {
      const seatEl = document.getElementById(`seat-${i}`);
      if (!seatEl) continue;
      seatEl.addEventListener('click', (e) => {
        if (seatEl.classList.contains('empty-seat')) return;
        e.stopPropagation();
        sound.playClick();
        let seatData = null;
        try {
          if (seatEl.dataset.player) seatData = JSON.parse(seatEl.dataset.player);
        } catch (err) {}
        if (!seatData) {
          const fallbackName = seatEl.querySelector('.player-name')?.textContent?.trim();
          const fallbackImg = seatEl.querySelector('.avatar-wrap img')?.getAttribute('src');
          if (!fallbackName || fallbackName.includes('Bekleniyor')) return;
          seatData = { name: fallbackName, avatar: fallbackImg || 'ali.webp', isBot: true, level: 2 };
        }
        this.openSeatMiniProfile(seatData, i);
      });
    }
  }

  async openSeatMiniProfile(seatData, seatVisualIndex = 1) {
    const overlay = document.getElementById('player-mini-profile-overlay');
    if (!overlay || !seatData) return;

    const avEl = document.getElementById('mini-prof-avatar');
    const nameEl = document.getElementById('mini-prof-name');
    const tagEl = document.getElementById('mini-prof-tag');
    const subEl = document.getElementById('mini-prof-sub');
    const rankEl = document.getElementById('mini-prof-rank');
    const rateEl = document.getElementById('mini-prof-winrate');
    const winsEl = document.getElementById('mini-prof-wins');
    const lossesEl = document.getElementById('mini-prof-losses');
    const chipsEl = document.getElementById('mini-prof-chips');
    const gamesEl = document.getElementById('mini-prof-total-games');
    const btnAddFriend = document.getElementById('btn-mini-add-friend');
    const btnSendGift = document.getElementById('btn-mini-send-gift');

    const isBot = !!seatData.isBot || !seatData.dbId;
    const isSelf = !isBot && this.currentUser && seatData.dbId === this.currentUser.id;
    const displayName = seatData.display_name || seatData.name || 'Oyuncu';
    const avatarSrc = this.getAvatarUrl(seatData.avatar);

    if (avEl) {
      avEl.src = avatarSrc;
      this.applyRealAvatarFrame(avEl, seatData.equipped_frame || '', false);
    }
    if (nameEl) nameEl.textContent = displayName;
    if (tagEl) tagEl.textContent = isBot ? '🤖 BOT' : `#${seatData.player_code || (100000 + (seatData.dbId || 0))}`;
    if (subEl) subEl.textContent = isBot ? `Yapay Zeka • Seviye ${seatData.level || 2}` : `@${seatData.username || seatData.name} • Seviye ${seatData.level || 1}`;
    if (rankEl) rankEl.textContent = isBot ? '🤖 Akıllı Masa Botu' : '⏳ Bilgiler yükleniyor...';
    if (rateEl) rateEl.textContent = isBot ? '%54' : '...';
    if (winsEl) winsEl.textContent = isBot ? '42' : '...';
    if (lossesEl) lossesEl.textContent = isBot ? '36' : '...';
    if (chipsEl) chipsEl.textContent = isBot ? '250.000' : '...';
    if (gamesEl) gamesEl.textContent = isBot ? '🎮 78 El' : '🎮 ...';

    if (btnAddFriend) {
      btnAddFriend.style.display = (!isBot && !isSelf) ? 'inline-flex' : 'none';
      btnAddFriend.disabled = false;
      btnAddFriend.textContent = '➕ Arkadaş Ekle';
      btnAddFriend.onclick = async () => {
        if (!this.authToken) {
          this.showToast('Arkadaş eklemek için giriş yapmalısınız.', true);
          return;
        }
        btnAddFriend.disabled = true;
        btnAddFriend.textContent = '⏳ Ekleniyor...';
        try {
          const targetCode = seatData.username || seatData.name || String(seatData.dbId || '');
          const res = await fetch('/api/friends/add', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${this.authToken}`
            },
            body: JSON.stringify({ username: targetCode })
          });
          const data = await res.json();
          if (res.ok && data.success) {
            this.showToast(data.message || `${displayName} arkadaş olarak eklendi!`);
            btnAddFriend.textContent = '✅ Arkadaş Eklendi';
          } else {
            this.showToast(data.reason || 'Arkadaş eklenemedi.', true);
            btnAddFriend.disabled = false;
            btnAddFriend.textContent = '➕ Arkadaş Ekle';
          }
        } catch (e) {
          this.showToast('Bağlantı hatası.', true);
          btnAddFriend.disabled = false;
          btnAddFriend.textContent = '➕ Arkadaş Ekle';
        }
      };
    }

    if (btnSendGift) {
      btnSendGift.style.display = isSelf ? 'none' : 'inline-flex';
      btnSendGift.onclick = () => {
        overlay.classList.remove('open');
        const teaBtn = document.getElementById('btn-top-tea');
        if (teaBtn) teaBtn.click();
      };
    }

    overlay.classList.add('open');

    // Gerçek oyuncuysa sunucudan güncel istatistikleri çek
    if (!isBot) {
      try {
        const qs = seatData.dbId
          ? `id=${encodeURIComponent(seatData.dbId)}`
          : `username=${encodeURIComponent(seatData.username || seatData.name)}`;
        const res = await fetch(`/api/users/public?${qs}`);
        const data = await res.json();
        if (res.ok && data.success && data.profile) {
          const p = data.profile;
          if (avEl) avEl.src = this.getAvatarUrl(p.avatar);
          if (nameEl) nameEl.textContent = p.display_name || p.username;
          if (tagEl) tagEl.textContent = `#${p.player_code}`;
          if (subEl) subEl.textContent = `@${p.username} • Seviye ${p.level}`;
          const rIcon = p.rankInfo?.icon || '🥉';
          const rTitle = p.rankInfo?.title || 'Acemi';
          if (rankEl) rankEl.textContent = p.role === 'admin'
            ? `👑 Yönetici • ${rIcon} ${rTitle} (${p.rank_points} Puan)`
            : `${rIcon} ${rTitle} • ${p.rank_points} Rütbe Puanı`;
          if (rateEl) rateEl.textContent = `%${p.win_rate}`;
          if (winsEl) winsEl.textContent = (p.wins || 0).toLocaleString('tr-TR');
          if (lossesEl) lossesEl.textContent = (p.losses || 0).toLocaleString('tr-TR');
          if (chipsEl) chipsEl.textContent = (p.chips || 0).toLocaleString('tr-TR');
          if (gamesEl) gamesEl.textContent = `🎮 ${(p.games_played || 0).toLocaleString('tr-TR')} El`;
        }
      } catch (e) {}
    }
  }

  // ========================================================
  // 2.2 ARKADAŞ SİSTEMİ (FRIENDS SYSTEM)
  // ========================================================
  bindFriendsSystem() {
    const modalFriends = document.getElementById('modal-friends');
    const btnOpenFriends = document.getElementById('btn-open-friends');
    const btnCloseFriends = document.getElementById('btn-close-friends');

    btnOpenFriends?.addEventListener('click', () => {
      if (!this.currentUser) {
        this.showToast('Arkadaşlarınızı görmek için lütfen giriş yapın!');
        this.openAuthModal('login');
        return;
      }
      modalFriends?.classList.add('open');
      this.loadFriendsList();
    });

    btnCloseFriends?.addEventListener('click', () => {
      modalFriends?.classList.remove('open');
    });

    // Sekmeler
    const tabListBtn = document.getElementById('tab-friends-list-btn');
    const tabAddBtn = document.getElementById('tab-add-friend-btn');
    const paneList = document.getElementById('friends-list-pane');
    const paneAdd = document.getElementById('friends-add-pane');

    tabListBtn?.addEventListener('click', () => {
      tabListBtn.classList.add('active');
      tabAddBtn.classList.remove('active');
      if (paneList) { paneList.classList.remove('hidden'); paneList.style.display = 'block'; }
      if (paneAdd) { paneAdd.classList.add('hidden'); paneAdd.style.display = 'none'; }
      this.loadFriendsList();
    });

    tabAddBtn?.addEventListener('click', async () => {
      tabAddBtn.classList.add('active');
      tabListBtn.classList.remove('active');
      if (paneAdd) { paneAdd.classList.remove('hidden'); paneAdd.style.display = 'block'; }
      if (paneList) { paneList.classList.add('hidden'); paneList.style.display = 'none'; }

      // Çevrimiçi oyuncuları hızlı ekleme önerisi olarak listele
      const sugEl = document.getElementById('friends-suggestions-list');
      if (sugEl && this.authToken) {
        try {
          const r = await fetch('/api/users/online', { headers: { 'Authorization': `Bearer ${this.authToken}` } });
          const d = await r.json();
          const users = (d.users || []).slice(0, 10);
          if (users.length > 0) {
            sugEl.innerHTML = `<div style="font-size:11px;color:#94a3b8;font-weight:700;margin-bottom:6px;">🟢 Şu An Aktif Oyuncular</div>` + users.map(u => `
              <div class="friend-row" style="margin-bottom:6px;">
                <div class="friend-user-info">
                  <div class="friend-avatar-wrap"><img src="${this.getAvatarUrl(u.avatar)}" alt="${u.username}"><span class="online-dot online"></span></div>
                  <div class="friend-text">
                    <span class="friend-name">${u.display_name || u.username}</span>
                    <span class="friend-meta">ID: #${u.player_code || (100000 + u.id)} • Sv.${u.level || 1}</span>
                  </div>
                </div>
                <button type="button" class="btn btn-success btn-sm btn-quick-add-friend" data-uname="${u.username}">+ Ekle</button>
              </div>
            `).join('');
            sugEl.querySelectorAll('.btn-quick-add-friend').forEach(b => {
              b.addEventListener('click', () => {
                if (inputFriend) inputFriend.value = b.dataset.uname;
                handleAdd();
              });
            });
          } else {
            sugEl.innerHTML = '<div style="font-size:12px;color:#94a3b8;text-align:center;padding:8px;">Yukarıdan arkadaşınızın <b>#ID</b> numarasını veya <b>kullanıcı adını</b> yazarak ekleyebilirsiniz.</div>';
          }
        } catch (e) {}
      }
    });

    // Arkadaş Ekleme Butonu
    const inputFriend = document.getElementById('input-search-friend');
    const btnAddFriend = document.getElementById('btn-search-friend');
    const msgBox = document.getElementById('friend-add-msg');

    const handleAdd = async () => {
      const username = inputFriend ? inputFriend.value.trim() : '';
      if (!username) return;

      try {
        const res = await fetch('/api/friends/add', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.authToken}`
          },
          body: JSON.stringify({ username })
        });
        const data = await res.json();
        if (msgBox) {
          msgBox.style.display = 'block';
          if (res.ok && data.success) {
            msgBox.style.color = '#4caf50';
            msgBox.style.borderColor = 'rgba(76, 175, 80, 0.4)';
            msgBox.textContent = `${username} arkadaş listenize eklendi!`;
            if (inputFriend) inputFriend.value = '';
            sound.playMeld();
            this.loadFriendsList();
          } else {
            msgBox.style.color = '#ff5252';
            msgBox.style.borderColor = 'rgba(255, 82, 82, 0.4)';
            msgBox.textContent = data.reason || 'Kullanıcı eklenemedi.';
          }
        }
      } catch (err) {
        if (msgBox) {
          msgBox.style.display = 'block';
          msgBox.textContent = 'İstek gönderilemedi.';
        }
      }
    };

    btnAddFriend?.addEventListener('click', handleAdd);
    inputFriend?.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAdd();
      }
    });
  }

  async loadFriendsList() {
    const listBody = document.getElementById('friends-list-body');
    const badge = document.getElementById('friends-count-badge');
    if (!listBody || !this.authToken) return;

    try {
      const res = await fetch('/api/friends', {
        headers: { 'Authorization': `Bearer ${this.authToken}` }
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        listBody.innerHTML = '<div style="text-align: center; color: #90a4ae; padding: 20px;">Arkadaşlar yüklenemedi.</div>';
        return;
      }

      const friends = data.friends || [];
      if (badge) badge.textContent = friends.length;

      if (friends.length === 0) {
        listBody.innerHTML = `
          <div style="text-align: center; color: #90a4ae; padding: 30px;">
            <p style="margin-bottom: 10px;">Henüz arkadaşınız bulunmuyor.</p>
            <p style="font-size: 12px; color: #78909c;">Yukarıdaki "Arkadaş Ekle" sekmesinden veya masadaki oyunculara tıklayarak arkadaş edinebilirsiniz!</p>
          </div>
        `;
        return;
      }

      listBody.innerHTML = '';
      friends.forEach(f => {
        const row = document.createElement('div');
        row.className = 'friend-row';
        row.innerHTML = `
          <div class="friend-info">
            <div class="friend-avatar">
              <img src="${this.getAvatarUrl(f.avatar)}" alt="${f.username}">
              <span class="online-dot ${f.isOnline ? 'online' : 'offline'}" title="${f.isOnline ? 'Çevrimiçi' : 'Çevrimdışı'}"></span>
            </div>
            <div>
              <div class="friend-name">${f.username}</div>
              <div class="friend-meta">${f.isOnline ? '🟢 Çevrimiçi' : '⚪ Çevrimdışı'}</div>
            </div>
          </div>
          <div class="friend-actions" style="display:flex; gap:6px; align-items:center;">
            <button class="btn btn-primary btn-sm btn-dm-friend" data-id="${f.id}" style="position:relative;">
              💬 Mesaj${f.unreadMessages > 0 ? ` <span class="notif-badge" style="position:static; display:inline-block; margin-left:3px;">${f.unreadMessages}</span>` : ''}
            </button>
            <button class="btn btn-secondary btn-sm btn-remove-friend" data-id="${f.id}">Sil</button>
          </div>
        `;

        row.querySelector('.btn-dm-friend')?.addEventListener('click', () => {
          this.openDmModal(f);
        });

        row.querySelector('.btn-remove-friend')?.addEventListener('click', async () => {
          if (!confirm(`${f.username} arkadaş listenizden çıkarılsın mı?`)) return;
          try {
            await fetch('/api/friends/remove', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${this.authToken}`
              },
              body: JSON.stringify({ friendId: f.id })
            });
            this.loadFriendsList();
          } catch (e) {}
        });

        listBody.appendChild(row);
      });
    } catch (err) {
      listBody.innerHTML = '<div style="text-align: center; color: #90a4ae; padding: 20px;">Yükleme hatası.</div>';
    }
  }

  // ========================================================
  // 2.3 MASAYA DAVET SİSTEMİ (INVITE PLAYERS)
  // ========================================================
  bindInviteSystem() {
    const modalInvite = document.getElementById('modal-invite');
    const btnCloseInvite = document.getElementById('btn-close-invite');
    btnCloseInvite?.addEventListener('click', () => {
      modalInvite?.classList.remove('open');
    });

    const tabFriends = document.getElementById('tab-invite-friends-btn');
    const tabOnline = document.getElementById('tab-invite-online-btn');

    tabFriends?.addEventListener('click', () => {
      tabFriends.classList.add('active');
      tabOnline?.classList.remove('active');
      this.renderInviteList('friends');
    });

    tabOnline?.addEventListener('click', () => {
      tabOnline.classList.add('active');
      tabFriends?.classList.remove('active');
      this.renderInviteList('online');
    });
  }

  openInviteModal() {
    if (!this.currentRoom) return;
    document.getElementById('modal-invite')?.classList.add('open');
    const uname = this.currentUser?.username || 'oyuncu';
    const link = `${window.location.origin}/?ref=${encodeURIComponent(uname)}&room=${encodeURIComponent(this.currentRoom.id)}`;
    const inp = document.getElementById('table-invite-link-input');
    if (inp) inp.value = link;
    const btn = document.getElementById('btn-copy-table-invite-link');
    if (btn) {
      btn.onclick = async () => {
        let copied = false;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(link);
            copied = true;
          }
        } catch (e) {}
        if (!copied && inp) {
          try { inp.select(); inp.setSelectionRange(0, 99999); copied = document.execCommand('copy'); } catch (e) {}
        }
        this.showToast(copied ? '✅ Masa davet linki kopyalandı! Arkadaşına yapıştırıp gönderebilirsin.' : 'Linki kutudan seçip kopyalayabilirsin.');
      };
    }
    this.renderInviteList('friends');
  }

  async renderInviteList(type = 'friends') {
    const container = document.getElementById('invite-users-list');
    if (!container) return;
    container.innerHTML = '<div style="text-align: center; color: #90a4ae; padding: 20px;">Yükleniyor...</div>';

    try {
      let users = [];
      if (type === 'friends') {
        const res = await fetch('/api/friends', {
          headers: { 'Authorization': `Bearer ${this.authToken}` }
        });
        const data = await res.json();
        users = (data.friends || []).filter(f => f.isOnline);
      } else {
        const res = await fetch('/api/users/online', {
          headers: { 'Authorization': `Bearer ${this.authToken}` }
        });
        const data = await res.json();
        users = data.users || [];
      }

      // Masada zaten oturanları çıkar
      const seatedNames = new Set((this.roomSeats || []).filter(Boolean).map(s => s.name));
      users = users.filter(u => !seatedNames.has(u.username) && (!this.currentUser || u.id !== this.currentUser.id));

      if (users.length === 0) {
        container.innerHTML = `
          <div style="text-align: center; color: #90a4ae; padding: 30px;">
            ${type === 'friends' ? 'Şu anda çevrimiçi arkadaşınız bulunmuyor.' : 'Şu anda davet edilebilecek başka aktif oyuncu yok.'}
          </div>
        `;
        return;
      }

      const isEsli = !!this.currentRoom?.rules?.isEsli;

      container.innerHTML = '';
      users.forEach(u => {
        const row = document.createElement('div');
        row.className = 'invite-row';
        row.innerHTML = `
          <div style="display: flex; align-items: center; gap: 10px;">
            <img src="${this.getAvatarUrl(u.avatar)}" style="width: 38px; height: 38px; border-radius: 50%; object-fit: cover;">
            <div>
              <div style="color: #fff; font-weight: 700; font-size: 13px;">${u.username}</div>
              <div style="color: #90a4ae; font-size: 11px;">Seviye ${u.level || 1} • ${(u.chips || 0).toLocaleString('tr-TR')} Çip</div>
            </div>
          </div>
          <div style="display: flex; gap: 6px; align-items: center;">
            ${isEsli ? `
              <button class="btn btn-gold btn-sm btn-do-invite-partner" style="font-size: 11px; padding: 6px 10px; font-weight: 700;">🤝 Eş Olarak</button>
              <button class="btn btn-secondary btn-sm btn-do-invite" style="font-size: 11px; padding: 6px 10px; font-weight: 700;">⚔️ Rakip Olarak</button>
            ` : `
              <button class="btn btn-success btn-sm btn-do-invite">Davet Et</button>
            `}
          </div>
        `;

        const doSendInvite = async (asPartner, clickedBtn) => {
          if (!this.currentRoom || !this.authToken) return;
          clickedBtn.disabled = true;
          try {
            const res = await fetch('/api/rooms/invite', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${this.authToken}`
              },
              body: JSON.stringify({
                targetUserId: u.id,
                roomId: this.currentRoom.id,
                asPartner: !!asPartner
              })
            });
            const d = await res.json();
            if (d.success) {
              const parent = clickedBtn.parentElement;
              if (parent) {
                parent.innerHTML = `<span style="color: #81c784; font-size: 12px; font-weight: 700;">${d.deliveredLive ? 'İletildi ✓' : 'Bildirime Gönderildi ✓'}</span>`;
              }
              this.showToast(`${u.username} masaya ${asPartner ? 'EŞ OLARAK' : ''} davet edildi! 🤝`);
            } else {
              clickedBtn.disabled = false;
              this.showToast(d.reason || 'Davet gönderilemedi.', true);
            }
          } catch (e) {
            clickedBtn.disabled = false;
            this.showToast('Davet gönderilemedi, bağlantıyı kontrol edin.', true);
          }
        };

        const btnPartner = row.querySelector('.btn-do-invite-partner');
        const btnNormal = row.querySelector('.btn-do-invite');

        btnPartner?.addEventListener('click', () => doSendInvite(true, btnPartner));
        btnNormal?.addEventListener('click', () => doSendInvite(false, btnNormal));

        container.appendChild(row);
      });
    } catch (err) {
      container.innerHTML = '<div style="text-align: center; color: #90a4ae; padding: 20px;">Oyuncular yüklenemedi.</div>';
    }
  }

  showIncomingInvite(msg) {
    const card = document.getElementById('incoming-invite-card');
    if (!card) return;

    const from = msg.fromUser || {};
    const room = msg.room || {};
    const asPartner = !!msg.asPartner;

    const avEl = document.getElementById('invite-from-avatar');
    if (avEl) avEl.src = this.getAvatarUrl(from.avatar);
    const userEl = document.getElementById('invite-from-username');
    if (userEl) userEl.textContent = from.username || 'Bir Oyuncu';

    const cardTitleEl = card.querySelector('.invite-card-title');
    if (cardTitleEl) {
      if (asPartner) {
        cardTitleEl.innerHTML = `🤝 <span id="invite-from-username" style="color: #ffd54f; font-weight: 800;">${from.username || 'Bir Oyuncu'}</span> seni EŞLİ masaya <b>EŞİ OLARAK</b> davet etti!`;
      } else {
        cardTitleEl.innerHTML = `<span id="invite-from-username">${from.username || 'Bir Oyuncu'}</span> seni masaya davet etti!`;
      }
    }

    const roomNameEl = document.getElementById('invite-room-name');
    if (roomNameEl) roomNameEl.textContent = (asPartner ? '🤝 ' : '') + (room.name || 'Okey Masası');
    const stakeEl = document.getElementById('invite-room-stake');
    if (stakeEl) stakeEl.textContent = (room.stake || 25000).toLocaleString('tr-TR');
    const countEl = document.getElementById('invite-room-players');
    if (countEl) countEl.textContent = `${room.playersCount || 1}/4`;

    card.style.display = 'flex';
    sound.playTurnAlert();
    this.triggerHaptic('medium');

    document.getElementById('btn-accept-invite')?.addEventListener('click', () => {
      card.style.display = 'none';
      if (this.currentRoom) {
        this.leaveTableToLobby();
      }
      this.joinTable(room, false, asPartner);
    }, { once: true });

    document.getElementById('btn-decline-invite')?.addEventListener('click', () => {
      card.style.display = 'none';
    }, { once: true });

    // 15 saniye sonra otomatik kapat
    setTimeout(() => {
      if (card.style.display !== 'none') card.style.display = 'none';
    }, 15000);
  }

  // ========================================================
  // 2.4 İZLEYİCİ (SEYİRCİ) MODU
  // ========================================================
  bindSpectatorSystem() {
    const modalSpectate = document.getElementById('modal-spectate');
    const btnConfirm = document.getElementById('btn-confirm-spectate');
    const btnCancel = document.getElementById('btn-cancel-spectate');

    btnConfirm?.addEventListener('click', () => {
      modalSpectate?.classList.remove('open');
      if (this.pendingSpectateRoom) {
        this.joinTable(this.pendingSpectateRoom, true);
        this.pendingSpectateRoom = null;
      }
    });

    btnCancel?.addEventListener('click', () => {
      modalSpectate?.classList.remove('open');
      this.pendingSpectateRoom = null;
    });
  }

  // ========================================================
  // 2.5 MASADAKİ OYUNCU PROFİL KARTLARI (Yeni Mini Profil kullanılıyor)
  // ========================================================
  bindSeatPlayerCards() {
    // Eski modal-player-card kaldırıldı; bindTableSeatMiniProfiles() yeni mini profili açar.
  }

  // ========================================================
  // 3. IN-APP YÖNETİM PANELİ (NATIVE ADMIN DASHBOARD)
  // ========================================================
  bindAdminDashboard() {
    const navigateToAdminPanel = () => {
      if (!this.currentUser || this.currentUser.role !== 'admin') {
        this.showToast('Bu yönetim paneline sadece Yönetici (Admin) hesaplar erişebilir!', true);
        return;
      }
      const token = this.authToken || localStorage.getItem('token') || '';
      window.location.href = token ? `/admin?token=${encodeURIComponent(token)}` : '/admin';
    };

    document.getElementById('btn-open-admin-modal')?.addEventListener('click', navigateToAdminPanel);
    document.getElementById('link-admin-panel')?.addEventListener('click', () => {
      document.getElementById('modal-table-menu')?.classList.remove('open');
      navigateToAdminPanel();
    });

    document.getElementById('btn-close-admin-dash')?.addEventListener('click', () => {
      adminModal?.classList.remove('open');
    });

    // Kullanıcı Arama
    document.getElementById('admin-user-search')?.addEventListener('input', e => {
      const q = e.target.value.toLowerCase();
      document.querySelectorAll('#admin-users-table-body tr').forEach(row => {
        const name = row.dataset.username || '';
        row.style.display = name.includes(q) ? '' : 'none';
      });
    });

    // Ayarları Kaydet
    document.getElementById('btn-save-admin-settings')?.addEventListener('click', async () => {
      const startChips = document.getElementById('setting-start-chips').value;
      const dailyChips = document.getElementById('setting-daily-chips').value;

      try {
        const res = await fetch('/api/admin/settings', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.authToken}`
          },
          body: JSON.stringify({
            starting_chips: startChips,
            daily_bonus_chips: dailyChips
          })
        });
        if (res.ok) {
          this.showToast('Sistem ve ekonomi ayarları kaydedildi!');
        } else {
          this.showAlertPopup('Yetki Hatası', 'Admin olarak giriş yapmalısınız.', '🔒');
        }
      } catch (e) {
        this.showAlertPopup('Hata', 'Ayarlar kaydedilemedi.', '⚠️');
      }
    });
  }

  async openAdminDashboard() {
    const adminModal = document.getElementById('modal-admin');
    adminModal?.classList.add('open');

    // İstatistikleri ve kullanıcıları yükle
    try {
      const statsRes = await fetch('/api/admin/stats', {
        headers: { 'Authorization': `Bearer ${this.authToken}` }
      });
      if (statsRes.ok) {
        const sData = await statsRes.json();
        const stats = sData.stats || {};
        document.getElementById('admin-stat-users').textContent = (stats.totalUsers || 0).toLocaleString('tr-TR');
        document.getElementById('admin-stat-rooms').textContent = stats.activeRooms || 0;
        document.getElementById('admin-stat-chips').textContent = (stats.totalChips || 5000000).toLocaleString('tr-TR');
      }

      const usersRes = await fetch('/api/admin/users', {
        headers: { 'Authorization': `Bearer ${this.authToken}` }
      });
      if (usersRes.ok) {
        const uData = await usersRes.json();
        this.renderAdminUsersTable(uData.users || []);
      }
    } catch (e) {
      console.warn('Admin paneli yüklenirken hata:', e);
    }
  }

  renderAdminUsersTable(users) {
    const tbody = document.getElementById('admin-users-table-body');
    if (!tbody) return;
    tbody.innerHTML = '';

    users.forEach(u => {
      const tr = document.createElement('tr');
      tr.dataset.username = u.username.toLowerCase();
      tr.innerHTML = `
        <td>${u.id}</td>
        <td><b>${u.username}</b></td>
        <td>${(u.chips || 0).toLocaleString('tr-TR')}</td>
        <td>${u.diamonds || 0}</td>
        <td>Seviye ${u.level || 1}</td>
        <td><span class="role-badge">${u.role}</span></td>
        <td>${u.is_banned ? '<span style="color:#ef5350; font-weight:800;">Banlı</span>' : '<span style="color:#66bb6a; font-weight:800;">Aktif</span>'}</td>
        <td>
          <button class="admin-btn-action admin-btn-chip btn-add-chips" data-id="${u.id}">+100K Çip</button>
          <button class="admin-btn-action admin-btn-chip btn-sub-chips" style="background:#546e7a;" data-id="${u.id}">-50K Çip</button>
          <button class="admin-btn-action ${u.is_banned ? 'admin-btn-unban' : 'admin-btn-ban'} btn-toggle-ban" data-id="${u.id}" data-banned="${u.is_banned}">${u.is_banned ? 'Ban Aç' : 'Banla'}</button>
          <button class="admin-btn-action admin-btn-role btn-toggle-role" data-id="${u.id}" data-role="${u.role}">${u.role === 'admin' ? 'Üye Yap' : 'Admin Yap'}</button>
        </td>
      `;

      // Hızlı Buton Olayları
      tr.querySelector('.btn-add-chips')?.addEventListener('click', async () => {
        await this.adminUpdateUser(u.id, { chips: (u.chips || 0) + 100000 });
      });

      tr.querySelector('.btn-sub-chips')?.addEventListener('click', async () => {
        await this.adminUpdateUser(u.id, { chips: Math.max(0, (u.chips || 0) - 50000) });
      });

      tr.querySelector('.btn-toggle-ban')?.addEventListener('click', async () => {
        await this.adminUpdateUser(u.id, { is_banned: !u.is_banned });
      });

      tr.querySelector('.btn-toggle-role')?.addEventListener('click', async () => {
        await this.adminUpdateUser(u.id, { role: u.role === 'admin' ? 'user' : 'admin' });
      });

      tbody.appendChild(tr);
    });
  }

  async adminUpdateUser(userId, changes) {
    try {
      const res = await fetch('/api/admin/users/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.authToken}`
        },
        body: JSON.stringify({ userId, ...changes })
      });
      if (res.ok) {
        this.openAdminDashboard(); // Tabloyu anında tazele
        this.showToast('Kullanıcı güncellendi!');
      } else {
        this.showAlertPopup('Yetki Hatası', 'Kullanıcı güncellenemedi (Admin yetkisi gerekli).', '🔒');
      }
    } catch (e) {
      this.showAlertPopup('Hata', 'İşlem hatası oluştu.', '⚠️');
    }
  }

  initDailyGiftCountdown() {
    // 15 dakikalık sahte sayaç kaldırıldı; gerçek Günlük Hediye durumuna göre "Hazır!" gösterir
    this.updateDailyGiftBadge();
  }

  async updateDailyGiftBadge() {
    const t1 = document.getElementById('table-gift-timer');
    const t2 = document.getElementById('lobby-gift-timer');
    if (!this.authToken) {
      if (t1) t1.textContent = 'Günlük';
      if (t2) t2.textContent = 'Günlük';
      return;
    }
    try {
      const res = await fetch('/api/user/daily-status', {
        headers: { 'Authorization': `Bearer ${this.authToken}` }
      });
      const d = await res.json();
      if (d.success) {
        const label = d.canClaim ? 'Hazır!' : 'Alındı ✓';
        const color = d.canClaim ? '#4ade80' : '#94a3b8';
        [t1, t2].forEach(el => {
          if (el) {
            el.textContent = label;
            el.style.color = color;
            el.style.fontWeight = d.canClaim ? '900' : '700';
          }
        });
      }
    } catch (e) {}
  }

  // ========================================================
  // 4. WEBSOCKET BAĞLANTISI (CANLI MULTIPLAYER & SOHBET)
  // ========================================================
  sendWsAuth() {
    if (this.authToken && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ action: 'auth', token: this.authToken }));
      } catch (e) {}
    }
  }

  connectWebSocket() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendWsAuth();
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
      return;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host || 'localhost:3000';
    const wsUrl = `${protocol}//${host}/ws`;

    try {
      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        if (this.authToken) {
          this.ws.send(JSON.stringify({ action: 'auth', token: this.authToken }));
        }
        // Masa açılırken WS henüz bağlanıyorsa bekleyen join_room isteğini şimdi gönder!
        if (this._pendingJoinRoomPayload && this.authToken) {
          const payload = { ...this._pendingJoinRoomPayload, token: this.authToken };
          this._pendingJoinRoomPayload = null;
          try { this.ws.send(JSON.stringify(payload)); } catch (e) {}
        } else if (this.currentRoom?.id && this.isServerAuthoritative) {
          this.sendServerMove('request_sync');
        }
        clearInterval(this.wsPingInterval);
        this.wsPingInterval = setInterval(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            try { this.ws.send(JSON.stringify({ action: 'ping' })); } catch (e) {}
          }
        }, 25000);
      };

      this.ws.onmessage = event => {
        try {
          const msg = JSON.parse(event.data);
          this.handleWsMessage(msg);
        } catch (e) {}
      };

      this.ws.onclose = () => {
        clearInterval(this.wsPingInterval);
        if (this.sessionKicked) return;
        setTimeout(() => this.connectWebSocket(), 2500);
      };

      if (!this._wsVisibilityBound) {
        this._wsVisibilityBound = true;
        document.addEventListener('visibilitychange', () => {
          if (document.hidden || this.sessionKicked) return;
          if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            this.connectWebSocket();
          }
          // Arka plandan dönünce oyun durumunu & bildirimleri ANINDA eşitle!
          if (this.currentRoom?.id && this.isServerAuthoritative) {
            this.sendMoveViaHttp({
              action: 'game_action',
              roomId: this.currentRoom.id,
              move: 'request_sync',
              spectate: !!this.isSpectator
            });
          }
          if (this.authToken && this.currentUser) {
            this.syncNotificationsAndPolls?.(true);
          }
        });
      }
    } catch (e) {}
  }

  handleWsMessage(msg) {
    if (!msg) return;

    if (msg.type === 'force_logout' || msg.type === 'auth_error') {
      const reason = msg.reason || 'Hesabınıza başka bir cihazdan giriş yapıldı. Bu oturum sonlandırıldı.';
      this.sessionKicked = true;
      this.authToken = null;
      this.currentUser = null;
      this.currentRoom = null;
      try { localStorage.removeItem('okey_auth_token'); } catch (e) {}
      try { document.cookie = 'auth_token=; Path=/; Max-Age=0'; } catch (e) {}
      try { if (this.ws) this.ws.close(); } catch (e) {}

      // Tüm açık modalları ve masa ekranını kapat, giriş ekranına at
      document.querySelectorAll('.modal-overlay.open').forEach(m => m.classList.remove('open'));
      const tableView = document.getElementById('table-view');
      const lobbyView = document.getElementById('lobby-view');
      const shopView = document.getElementById('shop-view');
      const authView = document.getElementById('auth-view');
      if (tableView) tableView.style.display = 'none';
      if (lobbyView) lobbyView.style.display = 'none';
      if (shopView) shopView.style.display = 'none';
      if (authView) authView.style.display = 'flex';

      const errEl = document.getElementById('login-error-msg');
      if (errEl) {
        errEl.textContent = '⚠️ ' + reason;
        errEl.style.display = 'block';
      }
      this.showToast('⚠️ ' + reason, true);
      return;
    }

    if (msg.type === 'auth_success') {
      this.sessionKicked = false;
      return;
    }

    if (msg.type === 'leave_room_success') {
      this.loadLobbyData();
      return;
    }

    if (msg.type === 'room_closed') {
      this.showToast(msg.message || 'Masa kapatıldı.', true);
      this.leaveTableToLobby();
      return;
    }

    if (msg.type === 'chat' || msg.type === 'chat_message') {
      const myUsername = (this.currentUser?.username || 'Siz').toLowerCase();
      const senderLower = (msg.sender || '').toLowerCase();
      // Gönderen kendimizse veya mesajı zaten anında bastıysak mükerrer eklemeyi engelle
      if (msg.msgId && this.sentMessageIds?.has(msg.msgId)) {
        return;
      }
      if (senderLower === myUsername || msg.sender === 'Siz') {
        return;
      }
      if (this.currentRoom) {
        this.addChatMessage(msg.sender, msg.message);
        this.showChatBubble(msg.sender, msg.message);
        const drawer = document.getElementById('chat-drawer');
        if (!drawer || !drawer.classList.contains('open')) {
          this.incNotifBadge('table_chat');
        }
      }
      return;
    }

    if (msg.type === 'payment_success') {
      if (msg.user) this.setUser(msg.user);
      document.getElementById('modal-paytr-checkout')?.classList.remove('open');
      this.showToast(msg.message || '✅ PayTR ödemeniz onaylandı, ürün hesabınıza eklendi!');
      try { this.openShopModal(); } catch (e) {}
      sound.playMeld();
      return;
    }

    if (msg.type === 'inventory_update') {
      if (this.currentUser) {
        if (msg.giftCounts) this.currentUser.giftCounts = msg.giftCounts;
        if (Array.isArray(msg.ownedItems)) this.currentUser.ownedItems = msg.ownedItems;
      }
      return;
    }

    if (msg.type === 'online_count_update') {
      const cntEl = document.getElementById('lobby-online-count');
      if (cntEl && typeof msg.count === 'number') {
        cntEl.textContent = Math.max(1, msg.count).toLocaleString('tr-TR');
      }
      return;
    }

    if (msg.type === 'lobby_rooms_update') {
      if (typeof msg.onlineCount === 'number') {
        const cntEl = document.getElementById('lobby-online-count');
        if (cntEl) cntEl.textContent = Math.max(1, msg.onlineCount).toLocaleString('tr-TR');
      }
      // Eğer kullanıcı şu an lobideyse, masaları canlı olarak anında güncelle
      if (!this.currentRoom && Array.isArray(msg.rooms)) {
        this.renderRoomsGrid(msg.rooms);
      }
      return;
    }

    if (msg.type === 'room_invite') {
      this.incNotifBadge('friends');
      this.showIncomingInvite(msg);
      return;
    }

    if (msg.type === 'friend_added') {
      this.incNotifBadge('friends');
      this.showToast(`👥 ${msg.friend.username} seni arkadaş olarak ekledi!`);
      sound.playTurnAlert();
      this.loadFriendsList();
      return;
    }

    if (msg.type === 'support_ticket_reply') {
      const supModal = document.getElementById('modal-support');
      if (!supModal || !supModal.classList.contains('open')) {
        this.incNotifBadge('support');
      }
      this.showToast(`🎫 Destek talebinize yanıt geldi (#${msg.ticketId})!`);
      sound.playTurnAlert();
      return;
    }

    if (msg.type === 'live_poll' && msg.poll) {
      if (this._dismissedPollIds) this._dismissedPollIds.delete(Number(msg.poll.id));
      this.showLivePoll(msg.poll);
      this.syncNotificationsAndPolls?.(false);
      return;
    }
    if (msg.type === 'live_poll_update' && msg.poll) {
      if (this._activeLivePoll && Number(this._activeLivePoll.id) === Number(msg.poll.id)) {
        const merged = { ...msg.poll, myVote: this._activeLivePoll.myVote };
        this.showLivePoll(merged, true);
      }
      return;
    }
    if (msg.type === 'live_poll_closed') {
      if (this._activeLivePoll && (!msg.pollId || Number(this._activeLivePoll.id) === Number(msg.pollId))) {
        this.closeLivePoll();
      }
      return;
    }

    if (msg.type === 'private_message' && msg.message) {
      const pm = msg.message;
      const dmModal = document.getElementById('modal-dm');
      const isViewingThis = dmModal && dmModal.classList.contains('open') && this._activeDmFriend &&
        (Number(this._activeDmFriend.id) === Number(pm.sender_id) || Number(this._activeDmFriend.id) === Number(pm.receiver_id));
      if (isViewingThis) {
        this.appendDmBubble(pm);
        if (this.currentUser && Number(pm.sender_id) !== Number(this.currentUser.id)) {
          fetch(`/api/messages/${pm.sender_id}`, { headers: { 'Authorization': `Bearer ${this.authToken}` } }).catch(() => {});
        }
      } else if (this.currentUser && Number(pm.sender_id) !== Number(this.currentUser.id)) {
        this.incNotifBadge('friends');
        this.showDmNotificationBar({
          notifId: msg.notifId,
          senderId: pm.sender_id,
          senderName: msg.sender?.display_name || pm.sender_name || 'Arkadaşın',
          senderAvatar: msg.sender?.avatar || pm.sender_avatar || 'ali.webp',
          text: String(pm.message || '')
        });
        this._lastNotifiedDmId = Math.max(this._lastNotifiedDmId || 0, Number(pm.id || 0));
        sound.playTurnAlert();
        this.triggerHaptic('medium');
      }
      this.loadFriendsList();
      return;
    }

    if (msg.type === 'admin_gift_received') {
      if (msg.user) {
        this.setUser(msg.user);
      } else if (this.currentUser) {
        if (msg.chips > 0) this.currentUser.chips = (this.currentUser.chips || 0) + Number(msg.chips);
        if (msg.diamonds > 0) this.currentUser.diamonds = (this.currentUser.diamonds || 0) + Number(msg.diamonds);
        this.setUser(this.currentUser);
      }
      this.showSpecialGiftPopup({
        notifId: msg.notifId,
        title: msg.title || '🎁 Özel Gün Hediyesi!',
        message: msg.message || 'Yönetimden hesabınıza özel hediye tanımlandı!',
        chips: msg.chips || 0,
        diamonds: msg.diamonds || 0
      });
      this.syncNotificationsAndPolls?.(false);
      return;
    }

    if (msg.type === 'level_up_reward') {
      if (msg.user) {
        this.setUser(msg.user);
      } else if (this.currentUser) {
        if (msg.newLevel) this.currentUser.level = msg.newLevel;
        if (msg.bonusChips > 0) this.currentUser.chips = (this.currentUser.chips || 0) + Number(msg.bonusChips);
        if (msg.bonusDiamonds > 0) this.currentUser.diamonds = (this.currentUser.diamonds || 0) + Number(msg.bonusDiamonds);
        this.setUser(this.currentUser);
      }
      const rewardTxt = [
        msg.bonusChips > 0 ? `+${Number(msg.bonusChips).toLocaleString('tr-TR')} Çip` : '',
        msg.bonusDiamonds > 0 ? `+${Number(msg.bonusDiamonds).toLocaleString('tr-TR')} Elmas` : ''
      ].filter(Boolean).join(' ve ');
      this.showToast(`🎉 Tebrikler! Seviye ${msg.newLevel} oldunuz! ${rewardTxt ? 'Seviye bonusu: ' + rewardTxt : ''}`);
      sound.playWin();
      this.syncNotificationsAndPolls?.(false);
      return;
    }

    if (msg.type === 'theme_updated') {
      this.refreshSiteThemeLive?.();
      return;
    }

    // Lobi Genel Sohbet & Global Canlı TV olayları (Masada olunmasa da LOBİDE canlı işlenmeli!)
    if (msg.type === 'lobby_chat_message' && msg.item) {
      this.appendLobbyChatMessage(msg.item);
      const isMine = this.currentUser && Number(msg.item.user_id) === Number(this.currentUser.id);
      const chatEl = document.getElementById('lobby-general-chat');
      const isViewingLobbyChat = (window.innerWidth <= 1024)
        ? !!chatEl?.classList.contains('mobile-chat-open')
        : (document.activeElement?.id === 'lobby-chat-input');
      if (!isMine && !isViewingLobbyChat) {
        this.incNotifBadge('lobby_chat');
      }
      return;
    }
    if (msg.type === 'lobby_chat_deleted' && msg.id) {
      document.querySelector(`[data-lobby-msg-id="${msg.id}"]`)?.remove();
      return;
    }
    if (msg.type === 'lobby_chat_cleared') {
      const box = document.getElementById('lobby-chat-messages');
      if (box) box.innerHTML = '<div style="color:#64748b; text-align:center; padding:12px; font-size:11px;">Sohbet yönetici tarafından temizlendi.</div>';
      return;
    }
    if (msg.type === 'lobby_chat_settings' && msg.settings) {
      this.applyLobbyChatSettings(msg.settings);
      return;
    }
    if (msg.type === 'lobby_chat_error') {
      this.showToast(msg.reason || 'Mesaj gönderilemedi.', true);
      return;
    }
    if (msg.type === 'tv_broadcast_update' && msg.tv) {
      this.applyTvBroadcast(msg.tv);
      return;
    }
    if (msg.type === 'yt_sync' || msg.type === 'yt_heartbeat_sync') {
      const mediaState = msg.mediaState || msg.media;
      if (mediaState) this.syncWithServerMedia(mediaState);
      if (msg.message) this.showToast(msg.message);
      return;
    }

    // Kullanıcı bir masada oturmuyorsa masa içi oyun bildirimlerini işleme
    if (!this.currentRoom && msg.type !== 'join_room_response') {
      if (msg.type === 'player_joined' || msg.type === 'player_left') {
        this.loadLobbyData();
      }
      return;
    }

    if (msg.type === 'join_room_response') {
      if (msg.isFull && !this.isSpectator) {
        this.pendingSpectateRoom = this.currentRoom;
        document.getElementById('modal-spectate')?.classList.add('open');
        return;
      }
      if (msg.success) {
        if (msg.isSpectator) {
          this.isSpectator = true;
          const specBadge = document.getElementById('spectator-badge');
          if (specBadge) specBadge.style.display = 'block';
          this.showToast('Masaya izleyici olarak katıldınız.');
        }
        if (msg.roomState?.seats) {
          this.updateTableSeats(msg.roomState.seats);
        }
        if (msg.roomState?.mediaSync) {
          this.syncWithServerMedia(msg.roomState.mediaSync);
        }
        const isHost = !!msg.isHost;
        this.isRoomHost = isHost;
        const btnFillBots = document.getElementById('btn-host-fill-bots');
        if (btnFillBots) {
          btnFillBots.style.display = (isHost && !msg.roomState?.isGameRunning && !this.isSpectator) ? 'inline-flex' : 'none';
        }
      } else if (msg.reason) {
        this.showToast(msg.reason, true);
      }
    } else if (msg.type === 'player_joined') {
      this.showToast(`${msg.player.name} masaya katıldı!`);
      if (msg.seats) this.updateTableSeats(msg.seats);
      const isHost = this.isRoomHost || (this.currentRoom && this.currentUser && this.currentRoom.createdBy === this.currentUser.id);
      const btnFillBots = document.getElementById('btn-host-fill-bots');
      if (btnFillBots && !this.isSpectator) {
        btnFillBots.style.display = (isHost && msg.seats.filter(Boolean).length < 4 && (!this.game || !this.isGameRunning)) ? 'inline-flex' : 'none';
      }
      this.loadLobbyData();
    } else if (msg.type === 'player_left') {
      this.showToast(`${msg.username || 'Bir oyuncu'} masadan ayrıldı, yerine Bot geçti.`);
      if (msg.seats) this.updateTableSeats(msg.seats);
      if (this.game && msg.seatIndex !== undefined) {
        this.game.replacePlayerWithBot(msg.seatIndex, msg.username || 'Oyuncu');
      }
      const isHost = this.isRoomHost || (this.currentRoom && this.currentUser && this.currentRoom.createdBy === this.currentUser.id);
      const btnFillBots = document.getElementById('btn-host-fill-bots');
      if (btnFillBots && !this.isSpectator && !msg.isGameRunning) {
        btnFillBots.style.display = isHost ? 'inline-flex' : 'none';
      }
      this.loadLobbyData();
    } else if (msg.type === 'game_started') {
      this.showToast('4 oyuncu tamamlandı! Oyun başlıyor...');
      const btnFillBots = document.getElementById('btn-host-fill-bots');
      if (btnFillBots) btnFillBots.style.display = 'none';
      if (msg.seats) this.updateTableSeats(msg.seats);
      this.startHumanMatch(msg);
    } else if (msg.type === 'game_state_sync' && msg.state) {
      this.applyServerGameState(msg.state, msg.event || 'sync', msg);
    } else if (msg.type === 'game_action_error') {
      this.showToast(msg.reason || 'Geçersiz hamle.', true);
    } else if (msg.type === 'fill_bots_response') {
      if (this._fillBotsFallbackTimer) {
        clearTimeout(this._fillBotsFallbackTimer);
        this._fillBotsFallbackTimer = null;
      }
      const btnFillBots = document.getElementById('btn-host-fill-bots');
      if (msg.success) {
        if (btnFillBots) { btnFillBots.style.display = 'none'; btnFillBots.disabled = false; btnFillBots.textContent = '🤖 Botlarla Başlat'; }
        if (msg.seats) this.updateTableSeats(msg.seats);
        if (msg.gameState && !this.game) {
          this.applyServerGameState(msg.gameState, 'round_start', msg);
        }
      } else {
        if (btnFillBots) {
          btnFillBots.disabled = false;
          btnFillBots.style.display = 'inline-flex';
          btnFillBots.textContent = '🤖 Botlarla Başlat';
        }
        if (msg.reason) this.showToast(msg.reason, true);
      }
    } else if (msg.type === 'pregame_countdown') {
      if (msg.seats) this.updateTableSeats(msg.seats);
      this.updatePreGameCountdownUI(msg.countdownEndAt, msg.readySeats || []);
    } else if (msg.type === 'game_aborted') {
      this.handleGameAborted(msg);
    } else if (msg.type === 'room_update') {
      if (this.currentRoom && this.currentRoom.id === msg.roomId && msg.room) {
        this.currentRoom = { ...this.currentRoom, ...msg.room };
        if (msg.room.seats) this.updateTableSeats(msg.room.seats);
      }
    } else if (msg.type === 'round_end') {
      const finishData = msg.result || msg;
      if (msg.winnerName) finishData.winnerName = msg.winnerName;
      const reKey = `${this.currentRoom?.id || 'r'}_${finishData.round || 1}_${msg.winnerSeat ?? finishData.winnerIndex ?? -1}`;
      if (this._lastShownRoundEndKey !== reKey) {
        this._lastShownRoundEndKey = reKey;
        if (!msg.isDraw && msg.potPrize > 0) {
          this.showToast(`🏆 Kazanan: ${finishData.winnerName || 'Oyuncu'} • Ödül: ${Number(msg.potPrize || 0).toLocaleString('tr-TR')} Çip (%${msg.rakePercent || 3} komisyon)`);
        }
        this.showCelebrationModal(finishData, false);
        this.refreshCurrentUserBalance?.();
      }
    } else if (msg.type === 'next_round_started') {
      this._lastShownRoundEndKey = null;
      document.getElementById('modal-victory-celebration')?.classList.remove('open');
      document.getElementById('modal-scoreboard')?.classList.remove('open');
      this.stopCelebrationConfetti();
      this.showToast('Yeni el başladı! (Oda sahibi oyunu başlattı)');
      if (this.game && !this.isServerAuthoritative) {
        this.game.startRound();
      }
    } else if (msg.type === 'yt_sync' || msg.type === 'yt_heartbeat_sync') {
      const mediaState = msg.mediaState || msg.media;
      if (mediaState) {
        this.syncWithServerMedia(mediaState);
      }
      if (msg.message) {
        this.showToast(msg.message);
      }
    } else if (msg.type === 'yt_error') {
      this.showToast(`YouTube: ${msg.reason || 'İşlem başarısız'}`);
    } else if (msg.type === 'tea_treat') {
      if (msg.id) {
        if (!this._seenRoomGiftIds) this._seenRoomGiftIds = new Set();
        if (this._seenRoomGiftIds.has(msg.id)) return;
        this._seenRoomGiftIds.add(msg.id);
      }
      const fromName = msg.sender || 'Bir Oyuncu';
      const targetName = msg.targetName || 'tüm masaya';
      const giftIcon = msg.giftIcon || '☕';
      const giftName = msg.giftName || 'Tavşan Kanı Çay';
      this.addChatMessage(`${giftIcon} Hediye`, `${fromName}, ${targetName} ${giftName} hediye etti! ${giftIcon}`);
      this.playGiftShowcaseAndDock({
        sender: fromName,
        targetSeat: typeof msg.targetSeat === 'number' ? msg.targetSeat : -1,
        targetName,
        giftIcon,
        giftName
      });
      if (fromName !== (this.currentUser?.username || 'Siz')) {
        this.showIncomingTea(fromName, giftIcon, giftName);
      }
    } else if (msg.type === 'tea_thanks') {
      const fromName = msg.sender || 'Oyuncu';
      const line = msg.message || 'Eyvallah kral, eline sağlık! ☕';
      this.addChatMessage(fromName, line);
      this.showChatBubble(fromName, line);
    } else if (msg.type === 'site_announcement' && msg.announcement) {
      this.showSiteAnnouncement(msg.announcement);
    } else if (msg.type === 'table_gift') {
      const fromName = msg.sender || 'Oyuncu';
      const targetName = msg.targetName || 'tüm masaya';
      const giftIcon = msg.giftIcon || '🧿';
      const giftName = msg.giftName || 'Hediye';
      const line = `${giftIcon} ${fromName}, ${targetName} ${giftName} gönderdi!`;
      this.addChatMessage('🎁 Hediye', line);
      this.playGiftShowcaseAndDock({
        sender: fromName,
        targetSeat: typeof msg.targetSeat === 'number' ? msg.targetSeat : -1,
        targetName,
        giftIcon,
        giftName
      });
    } else if (msg.type === 'lobby_chat_message' && msg.item) {
      this.appendLobbyChatMessage(msg.item);
    } else if (msg.type === 'lobby_chat_deleted' && msg.id) {
      document.querySelector(`[data-lobby-msg-id="${msg.id}"]`)?.remove();
    } else if (msg.type === 'lobby_chat_cleared') {
      const box = document.getElementById('lobby-chat-messages');
      if (box) box.innerHTML = '<div style="color:#64748b; text-align:center; padding:12px; font-size:11px;">Sohbet yönetici tarafından temizlendi.</div>';
    } else if (msg.type === 'lobby_chat_settings' && msg.settings) {
      this.applyLobbyChatSettings(msg.settings);
    } else if (msg.type === 'lobby_chat_error') {
      this.showToast(msg.reason || 'Mesaj gönderilemedi.', true);
    } else if (msg.type === 'tv_broadcast_update' && msg.tv) {
      this.applyTvBroadcast(msg.tv);
    } else if (msg.type === 'voice_peers' || msg.type === 'voice_peer_joined' || msg.type === 'voice_peer_left' || msg.type === 'voice_signal' || msg.type === 'voice_speaking' || msg.type === 'voice_audio') {
      this.handleVoiceWsMessage(msg);
    }
  }

  // ========================================================
  // 5. LOBİ VE GERÇEK MASALAR
  // ========================================================
  async loadLobbyData() {
    try {
      const roomsRes = await fetch('/api/rooms');
      if (roomsRes.ok) {
        const rData = await roomsRes.json();
        if (typeof rData.onlineCount === 'number') {
          const cntEl = document.getElementById('lobby-online-count');
          if (cntEl) cntEl.textContent = Math.max(1, rData.onlineCount).toLocaleString('tr-TR');
        }
        this.renderRoomsGrid(rData.rooms || []);
      }
    } catch (e) {
      this.renderRoomsGrid([]);
    }
  }

  renderRoomsGrid(rooms) {
    this._lastRoomsList = Array.isArray(rooms) ? rooms : [];
    const grid = document.getElementById('rooms-grid');
    if (!grid) return;
    grid.innerHTML = '';

    if (!this._lastRoomsList.length) {
      grid.innerHTML = `
        <div style="grid-column: 1 / -1; background: rgba(18, 32, 44, 0.6); border: 1.5px dashed rgba(240, 195, 101, 0.4); border-radius: 12px; padding: 30px; text-align: center;">
          <h4 style="color: var(--gold-primary); font-size: 16px; margin-bottom: 8px;">Açık Oyun Masası Bulunmuyor</h4>
          <p style="color: #90a4ae; font-size: 13px; margin-bottom: 16px;">Hemen yukarıdaki 'Oda Kur' butonuna tıklayarak masanızı açın ve gerçek oyuncularla oynamaya başlayın!</p>
          <button class="btn btn-success" id="btn-empty-create" style="margin: auto;">${ICONS.plus} İlk Masayı Kur</button>
        </div>
      `;
      document.getElementById('btn-empty-create')?.addEventListener('click', () => {
        document.getElementById('modal-create-room')?.classList.add('open');
      });
      return;
    }

    const buildRoomCard = (room) => {
      const card = document.createElement('div');
      card.className = 'room-card';

      const isDuz = room.rules?.gameType === 'duz';
      const tagElements = isDuz ? [
        '<span class="room-tag" style="background: rgba(168, 85, 247, 0.2); color: #c084fc;">Düz Okey</span>',
        `<span class="room-tag">${room.rules?.totalRounds || 5} El</span>`
      ].join('') : [
        '<span class="room-tag" style="background: rgba(56, 189, 248, 0.2); color: #38bdf8;">101 Okey</span>',
        room.rules?.isKatlamali ? '<span class="room-tag">Katlamalı</span>' : '<span class="room-tag">Klasik</span>',
        room.rules?.hasPenalties ? '<span class="room-tag">Cezalı</span>' : '<span class="room-tag">Cezasız</span>',
        room.rules?.isEsli ? '<span class="room-tag">Eşli</span>' : '<span class="room-tag">Tekli</span>',
        `<span class="room-tag">${room.rules?.totalRounds || 5} El</span>`
      ].filter(Boolean).join('');

      const isRoomFull = !!room.isFull || (room.playersCount >= 4);
      const reqRankPts = room.minRankPoints || 0;
      const reqRankTag = reqRankPts > 0
        ? `<span class="room-tag" style="background:rgba(245,158,11,0.18);border-color:rgba(245,158,11,0.5);color:#fde68a;">🔒 ${room.minRankTitle || 'Özel Salon'} (${reqRankPts}+ Puan)</span>`
        : '';

      card.innerHTML = `
        <div class="room-card-top">
          <div>
            <div class="room-name">${room.name}</div>
            <div class="room-stake">${ICONS.chip} ${(room.stake || 0).toLocaleString('tr-TR')} Çip</div>
          </div>
          <span class="room-badge">${room.badge || 'Standart'}</span>
        </div>
        <div class="room-tags">
          ${tagElements}
          ${reqRankTag}
        </div>
        <div class="room-bottom" style="gap:6px;">
          <span class="room-players ${isRoomFull ? 'room-full-badge' : ''}">● ${isRoomFull ? '4/4 (Dolu)' : `${room.playersCount || 1}/4 Oyuncu`}${room.isGameRunning ? ' • Oyunda' : ''}</span>
          <div style="display:flex; gap:6px; align-items:center;">
            ${(room.isGameRunning && !isRoomFull) ? `<button type="button" class="btn btn-secondary btn-sm btn-spectate-room" style="padding:7px 10px;">👁️ İzle</button>` : ''}
            <button class="btn ${isRoomFull ? 'btn-secondary' : 'btn-success'} btn-join-room">${isRoomFull ? '👁️ İzle' : `${ICONS.play} Masaya Otur`}</button>
          </div>
        </div>
      `;

      card.querySelector('.btn-spectate-room')?.addEventListener('click', () => {
        sound.playClick();
        if (!this.currentUser) {
          this.showToast('Masayı izlemek için lütfen giriş yapın!');
          this.openAuthModal('login');
          return;
        }
        this.joinTable(room, true);
      });

      card.querySelector('.btn-join-room').addEventListener('click', () => {
        sound.playClick();
        if (!this.currentUser) {
          this.showToast('Masaya katılmak için lütfen giriş yapın veya kayıt olun!');
          this.openAuthModal('login');
          return;
        }
        if (!isRoomFull && reqRankPts > 0 && (this.currentUser.rank_points || 0) < reqRankPts && this.currentUser.role !== 'admin') {
          this.showToast(`🔒 Bu özel salona girmek için en az ${reqRankPts} Rütbe Puanı (${room.minRankTitle || ''}) gerekiyor! (Sizin: ${this.currentUser.rank_points || 0} Puan)`, true);
          return;
        }
        if (isRoomFull) {
          this.pendingSpectateRoom = room;
          document.getElementById('modal-spectate')?.classList.add('open');
        } else {
          this.joinTable(room, false);
        }
      });

      return card;
    };

    const mode = this._roomGroupMode || 'all';
    if (mode === 'all') {
      this._lastRoomsList.forEach(room => grid.appendChild(buildRoomCard(room)));
      return;
    }

    const groups = new Map();
    this._lastRoomsList.forEach(room => {
      let key = '';
      let order = 0;
      if (mode === 'stake') {
        const s = Number(room.stake || 0);
        if (s <= 5000) { key = '🪙 Acemi Masaları (≤ 5.000 Çip)'; order = 1; }
        else if (s <= 25000) { key = '💰 Orta Seviye Masalar (5.001 – 25.000 Çip)'; order = 2; }
        else if (s <= 100000) { key = '💎 Usta Masaları (25.001 – 100.000 Çip)'; order = 3; }
        else { key = '👑 VIP / Yüksek Bahis Masaları (100.000+ Çip)'; order = 4; }
      } else {
        const pts = Number(room.minRankPoints || 0);
        if (pts <= 0) { key = '🌿 Herkese Açık Masalar'; order = 1; }
        else if (pts < 500) { key = `🥉 ${room.minRankTitle || 'Bronz / Gümüş'} (${pts}+ Puan)`; order = 2; }
        else if (pts < 1500) { key = `🥇 ${room.minRankTitle || 'Altın / Platin'} (${pts}+ Puan)`; order = 3; }
        else { key = `👑 ${room.minRankTitle || 'Elmas / Efsane'} (${pts}+ Puan)`; order = 4; }
      }
      if (!groups.has(key)) groups.set(key, { order, items: [] });
      groups.get(key).items.push(room);
    });

    Array.from(groups.entries())
      .sort((a, b) => a[1].order - b[1].order)
      .forEach(([title, grp]) => {
        const hdr = document.createElement('div');
        hdr.className = 'room-group-heading';
        hdr.innerHTML = `<span>${title}</span><span class="room-group-count">${grp.items.length} Masa</span>`;
        grid.appendChild(hdr);
        grp.items.forEach(room => grid.appendChild(buildRoomCard(room)));
      });
  }

  bindLobbyControls() {
    document.getElementById('btn-quick-play')?.addEventListener('click', async () => {
      if (this._quickPlayBusy) return;
      sound.playClick();
      if (!this.currentUser) {
        this.openAuthModal('login');
        return;
      }

      const btn = document.getElementById('btn-quick-play');
      const prevHtml = btn ? btn.innerHTML : '';
      this._quickPlayBusy = true;
      if (btn) {
        btn.disabled = true;
        btn.classList.add('is-loading');
        btn.innerHTML = '⏳ Yükleniyor...';
      }

      try {
        // Hızlı Başla: Önce boş yeri olan, oyunu henüz başlamamış ve giriş şartı tutan açık bir canlı odaya at!
        try {
          const res = await fetch('/api/rooms');
          const data = await res.json();
          const myChips = this.currentUser.chips || 0;
          const myRank = this.currentUser.rank_points || 0;
          const openRoom = (data.rooms || []).find(r =>
            !r.isFull && !r.isGameRunning && (r.playersCount || 0) < 4 &&
            (this.currentUser.role === 'admin' || myRank >= (r.minRankPoints || 0)) &&
            myChips >= (r.minChips || r.stake || 0)
          );
          if (openRoom) {
            this.showToast(`🎲 "${openRoom.name}" masasına yerleştiriliyorsunuz...`);
            this.joinTable(openRoom, false);
            return;
          }
        } catch (e) {}

        // Açık boş oda yoksa anında yeni bir canlı çok oyunculu masa kur ve otur
        try {
          const createRes = await fetch('/api/rooms/create', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': this.authToken ? `Bearer ${this.authToken}` : ''
            },
            body: JSON.stringify({
              name: `${this.currentUser.display_name || this.currentUser.username}'in Hızlı Masası`,
              stake: 2500,
              totalRounds: 5,
              gameType: '101',
              opponentType: 'humans',
              isPrivate: false
            })
          });
          const cd = await createRes.json();
          if (cd.success && cd.room) {
            this.joinTable(cd.room, false);
            return;
          }
          if (cd.reason) {
            this.showToast(cd.reason, true);
            return;
          }
        } catch (e) {}
        this.showToast('Şu an uygun boş masa bulunamadı. Yeni Masa Kur ile oda açabilirsiniz.', true);
      } finally {
        this._quickPlayBusy = false;
        if (btn) {
          btn.disabled = false;
          btn.classList.remove('is-loading');
          btn.innerHTML = prevHtml;
        }
      }
    });

    document.getElementById('btn-open-create-room')?.addEventListener('click', () => {
      if (!this.currentUser) {
        this.setUser({ id: 1, username: 'Oyuncu', chips: 100000, diamonds: 500, level: 1, avatar: 'ali.webp' });
      }
      document.getElementById('modal-create-room')?.classList.add('open');
    });
    document.getElementById('btn-close-create-room')?.addEventListener('click', () => {
      document.getElementById('modal-create-room')?.classList.remove('open');
    });
    document.getElementById('btn-cancel-create-room')?.addEventListener('click', () => {
      document.getElementById('modal-create-room')?.classList.remove('open');
    });

    const gameTypeSelect = document.getElementById('create-room-game-type');
    const options101 = document.getElementById('create-room-101-options');
    gameTypeSelect?.addEventListener('change', () => {
      if (gameTypeSelect.value === 'duz') {
        if (options101) options101.style.display = 'none';
      } else {
        if (options101) options101.style.display = 'block';
      }
    });

    document.getElementById('btn-submit-create-room')?.addEventListener('click', async () => {
      if (this._createRoomBusy) return;
      if (!this.currentUser) {
        this.setUser({ id: 1, username: 'Oyuncu', chips: 100000, diamonds: 500, level: 1, avatar: 'ali.webp' });
      }

      const submitBtn = document.getElementById('btn-submit-create-room');
      const prevSubmitHtml = submitBtn ? submitBtn.innerHTML : '';
      this._createRoomBusy = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '⏳ Masa Kuruluyor...';
      }

      const name = document.getElementById('create-room-name').value.trim() || 'Özel Masa';
      const gameType = document.getElementById('create-room-game-type')?.value || '101';
      const isDuz = gameType === 'duz';
      const canUseBots = this.currentUser?.role === 'admin' || !!this.allowBotRooms;
      const rawOpp = document.getElementById('create-room-opponent-type')?.value || 'humans';
      const opponentType = (rawOpp === 'bots' && canUseBots) ? 'bots' : 'humans';
      const isPrivate = !!document.getElementById('create-room-private')?.checked;
      const stake = parseInt(document.getElementById('create-room-stake').value, 10) || 25000;
      const totalRounds = parseInt(document.getElementById('create-room-rounds').value, 10) || 5;
      const minRankPoints = parseInt(document.getElementById('create-room-min-rank')?.value || '0', 10) || 0;
      const isKatlamali = isDuz ? false : document.getElementById('create-room-katlamali').checked;
      const hasPenalties = isDuz ? false : document.getElementById('create-room-penalties').checked;
      const isEsli = isDuz ? false : document.getElementById('create-room-esli').checked;

      const newRoom = {
        name,
        stake,
        minRankPoints,
        minChips: stake,
        isPrivate,
        rules: {
          isKatlamali,
          hasPenalties,
          isEsli,
          hasGosterge: gameType !== '101',
          totalRounds,
          gameType,
          opponentType,
          minRankPoints,
          isPrivate
        }
      };

      try {
        const res = await fetch('/api/rooms/create', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': this.authToken ? `Bearer ${this.authToken}` : ''
          },
          body: JSON.stringify(newRoom)
        });
        const d = await res.json();
        if (d.success && d.room) {
          newRoom.id = d.room.id;
          newRoom.createdBy = d.room.createdBy || (this.currentUser ? this.currentUser.id : null);
          document.getElementById('modal-create-room')?.classList.remove('open');
          this.joinTable(d.room || newRoom);
          return;
        } else {
          this.showToast(d.reason || 'Masa oluşturulamadı.', true);
          return;
        }
      } catch (e) {
        // Çevrimdışı / yerel yedek ID oluşturma
        newRoom.id = 'M' + Math.floor(1000 + Math.random() * 9000);
        newRoom.createdBy = this.currentUser ? this.currentUser.id : null;
        document.getElementById('modal-create-room')?.classList.remove('open');
        this.joinTable(newRoom);
      } finally {
        this._createRoomBusy = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = prevSubmitHtml;
        }
      }
    });
  }

  // ========================================================
  // 6. MASA VE OYUN BAŞLATMA
  // ========================================================
  joinTable(room, asSpectator = false, asPartner = false) {
    this.afkTimeoutCount = 0;
    this.afkStartedAt = null;
    this.bumpIdleActivity?.();
    document.body.classList.add('in-table-mode');
    this.syncTvDockPlacement?.();
    if (!this.currentUser) {
      this.setUser({ id: 1, username: 'Oyuncu', chips: 100000, diamonds: 500, level: 1, avatar: 'ali.webp' });
    }

    if (!room) {
      room = {
        id: 'M' + Math.floor(1000 + Math.random() * 9000),
        name: 'Hızlı 101 Masası',
        stake: 25000,
        rules: { gameType: '101', totalRounds: 5, isKatlamali: false, hasPenalties: true, isEsli: false, opponentType: 'bots' }
      };
    }

    this.isSpectator = !!asSpectator;
    this.isServerAuthoritative = false;
    this.stopHttpGameSyncFallback();
    this._pendingJoinRoomPayload = null;

    // Önceki oyun veya zamanlayıcıları temizle
    if (this.game) {
      try {
        this.game.destroy();
      } catch (err) {}
      this.game = null;
    }
    clearInterval(this.turnTimerInterval);
    this.turnTimerInterval = null;
    clearInterval(this.graceTimerInterval);
    this.graceTimerInterval = null;
    clearTimeout(this.autoTurnTimeout);
    this.autoTurnTimeout = null;
    this.stopCelebrationConfetti();
    this.leaveVoiceChat();
    this.rackSlots = null;
    this.selectedTileIds.clear();

    this.currentRoom = room;
    this.rackSlots = null;
    this.selectedTileIds.clear();
    this.selectedTableMeldIndex = null;

    // Tüm açık modalları kapat
    document.querySelectorAll('.modal-overlay.open').forEach(m => m.classList.remove('open'));

    // Görünüm geçişleri (Lobi & Auth kapat, Masa görünümünü flex yap)
    const authEl = document.getElementById('auth-view');
    if (authEl) {
      authEl.classList.add('hidden');
      authEl.style.display = 'none';
    }

    const lobbyEl = document.getElementById('lobby-view');
    if (lobbyEl) {
      lobbyEl.classList.add('hidden');
      lobbyEl.style.display = 'none';
    }

    const tableEl = document.getElementById('table-view');
    if (tableEl) {
      tableEl.classList.remove('hidden');
      tableEl.style.display = 'flex';
    }

    // Seyirci Bildirimi
    const specBadge = document.getElementById('spectator-badge');
    if (specBadge) {
      specBadge.style.display = this.isSpectator ? 'block' : 'none';
    }

    // Masa Bilgi Kartını Güncelle
    const codeEl = document.getElementById('table-room-code');
    const roomName = room.name || 'Özel Masa';
    if (codeEl) {
      codeEl.textContent = room.id ? `#${room.id}` : (roomName.includes('#') ? roomName.substring(roomName.indexOf('#')) : '#MASA');
    }
    const isDuz = room.rules?.gameType === 'duz';
    if (isDuz) {
      document.body.classList.add('duz-okey-mode');
    } else {
      document.body.classList.remove('duz-okey-mode');
    }
    const modeEl = document.getElementById('table-mode-tag');
    const stakeEl = document.getElementById('table-stake-tag');
    const esliEl = document.getElementById('table-esli-tag');
    const cezaEl = document.getElementById('table-ceza-tag');
    const sep101Els = document.querySelectorAll('.info-sep-101');
    const btnOpenSeries = document.getElementById('btn-open-series');
    const btnOpenDoubles = document.getElementById('btn-open-doubles');
    const btnLayOff = document.getElementById('btn-lay-off');
    const btnStealOkey = document.getElementById('btn-steal-okey');
    const meldsContainer = document.getElementById('table-melds-container');

    if (stakeEl) {
      stakeEl.textContent = `🪙 ${Number(room.stake || 0).toLocaleString('tr-TR')} Çip`;
    }

    if (isDuz) {
      if (modeEl) modeEl.textContent = 'Düz Okey';
      if (esliEl) esliEl.style.display = 'none';
      if (cezaEl) cezaEl.style.display = 'none';
      sep101Els.forEach(el => el.style.display = 'none');
      if (btnOpenSeries) btnOpenSeries.style.display = 'none';
      if (btnOpenDoubles) btnOpenDoubles.style.display = 'none';
      if (btnLayOff) btnLayOff.style.display = 'none';
      if (btnStealOkey) btnStealOkey.style.display = 'none';
      if (meldsContainer) meldsContainer.style.display = 'none';
    } else {
      if (modeEl) modeEl.textContent = room.rules?.isKatlamali ? 'Katlamalı' : 'Katlamasız';
      if (esliEl) {
        esliEl.style.display = '';
        esliEl.textContent = room.rules?.isEsli ? 'Eşli' : 'Tek';
      }
      if (cezaEl) {
        cezaEl.style.display = '';
        cezaEl.textContent = room.rules?.hasPenalties ? 'Cezalı' : 'Cezasız';
      }
      sep101Els.forEach(el => el.style.display = '');
      if (btnOpenSeries) btnOpenSeries.style.display = '';
      if (btnOpenDoubles) btnOpenDoubles.style.display = '';
      if (btnLayOff) btnLayOff.style.display = '';
      if (btnStealOkey) btnStealOkey.style.display = '';
      if (meldsContainer) meldsContainer.style.display = '';
    }
    const roundEl = document.getElementById('table-round-tag');
    if (roundEl) roundEl.textContent = `El 1/${room.rules?.totalRounds || 5}`;

    const isBotMatch = room.rules?.opponentType === 'bots';

    if (isBotMatch) {
      // Tek kişilik bot antrenman masası: anında botlarla başlat
      const btnHostFill = document.getElementById('btn-host-fill-bots');
      if (btnHostFill) btnHostFill.style.display = 'none';

      const isDuz = room.rules?.gameType === 'duz';
    if (isDuz) {
      document.body.classList.add('duz-okey-mode');
    } else {
      document.body.classList.remove('duz-okey-mode');
    }
      try {
        this.game = new GameSession({
          players: [
            { id: this.currentUser.id, name: this.currentUser.username, isBot: false },
            { id: 'p1', name: 'Doğan Yıldız', isBot: true },
            { id: 'p2', name: 'Nur Kaya', isBot: true },
            { id: 'p3', name: 'Ebru Uçar', isBot: true }
          ],
          rules: {
            ...(room.rules || {}),
            gameType: isDuz ? 'duz' : '101'
          }
        });

        this.bindGameEvents();
        this.game.startRound();
        this.updateTableSeats([
          { id: `u_${this.currentUser.id}`, dbId: this.currentUser.id, name: this.currentUser.username, display_name: this.currentUser.display_name || this.currentUser.username, avatar: this.currentUser.avatar, equipped_frame: this.currentUser.equipped_frame, level: this.currentUser.level || 1, isBot: false },
          { id: 'p1', name: 'Doğan Yıldız', display_name: 'Doğan Yıldız', avatar: 'adam.webp', level: 2, isBot: true },
          { id: 'p2', name: 'Nur Kaya', display_name: 'Nur Kaya', avatar: 'denise.webp', level: 2, isBot: true },
          { id: 'p3', name: 'Ebru Uçar', display_name: 'Ebru Uçar', avatar: 'yasmin.webp', level: 2, isBot: true }
        ]);
        this.renderAll(true);

        if (this.ws && this.ws.readyState === WebSocket.OPEN && room.id) {
          this.ws.send(JSON.stringify({
            action: 'join_room',
            token: this.authToken,
            roomId: room.id,
            username: this.currentUser?.username || 'Oyuncu',
            asSpectator: false
          }));
        }
      } catch (err) {
        console.error('Error starting table game:', err);
        this.showToast('Masa başlatılırken bir hata oluştu: ' + err.message, true);
      }
    } else {
      // Gerçek Çok Oyunculu Masa: Sunucu WebSocket Odasına Bağlan
      const isHost = this.currentUser && room.createdBy === this.currentUser.id;
      const btnHostFill = document.getElementById('btn-host-fill-bots');
      if (btnHostFill) {
        btnHostFill.style.display = (isHost && !this.isSpectator) ? 'inline-flex' : 'none';
      }

      // Önceden gelen koltuk bilgisi varsa çiz
      if (room.seats && Array.isArray(room.seats)) {
        this.updateTableSeats(room.seats);
      } else {
        // Koltukları boş olarak hazırla
        this.updateTableSeats([
          { name: this.currentUser.username, avatar: this.currentUser.avatar, level: this.currentUser.level, isBot: false },
          null, null, null
        ]);
      }

      const joinPayload = {
        action: 'join_room',
        token: this.authToken,
        roomId: room.id,
        username: this.currentUser.username,
        asSpectator: this.isSpectator,
        asPartner: !!asPartner
      };
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(joinPayload));
      } else {
        // WS henüz bağlanıyorsa kuyruğa al + HTTP yedek ile masaya ANINDA katıl/izle!
        this._pendingJoinRoomPayload = joinPayload;
        this.connectWebSocket();
        if (this.authToken) {
          fetch('/api/rooms/join', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
            body: JSON.stringify({ roomId: room.id, asSpectator: this.isSpectator, asPartner: !!asPartner })
          }).then(r => r.json()).then(d => {
            if (d.success) {
              if (d.roomState?.seats) this.updateTableSeats(d.roomState.seats);
              if (typeof d.isHost === 'boolean') {
                this.isRoomHost = d.isHost;
                const btnFillBots = document.getElementById('btn-host-fill-bots');
                if (btnFillBots) {
                  btnFillBots.style.display = (d.isHost && !d.roomState?.isGameRunning && !this.isSpectator) ? 'inline-flex' : 'none';
                }
              }
              if (d.gameState) {
                this.applyServerGameState(d.gameState, 'join_sync', d);
              }
              this.startHttpGameSyncFallback();
            } else if (d.reason) {
              this.showToast(d.reason, true);
            }
          }).catch(() => {});
        }
      }

      if (this.isSpectator) {
        this.showToast('Masaya izleyici olarak katıldınız.');
      } else {
        this.showToast('Masaya oturdunuz. Diğer oyuncular bekleniyor...');
      }
    }
  }

  startHumanMatch(msg) {
    if (this.game && !this.isServerAuthoritative) {
      try { this.game.destroy(); } catch (e) {}
    }
    this.isServerAuthoritative = true;
    this.lastServerTurnKey = null;
    if (msg && msg.roomInfo) {
      this.currentRoom = { ...(this.currentRoom || {}), ...msg.roomInfo };
    }
    if (msg && msg.seats) {
      this.updateTableSeats(msg.seats);
    }
    // Sunucu game_started ardından hemen game_state_sync gönderir; gecikirse aktif olarak iste
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.currentRoom) {
      this.sendServerMove('request_sync');
    }
  }

  rehydrateTile(raw) {
    if (!raw) return null;
    if (raw instanceof Tile) return raw;
    const t = new Tile({
      id: raw.id,
      color: raw.color,
      value: raw.value,
      isFakeJoker: !!(raw.isFakeJoker || raw.isFakeOkey)
    });
    t.isOkey = !!raw.isOkey;
    return t;
  }

  sendServerMove(move, payload = {}) {
    if (!this.currentRoom || !this.currentRoom.id) {
      return { success: false, reason: 'Aktif masa bulunamadı.' };
    }
    const packet = {
      action: 'game_action',
      token: this.authToken,
      roomId: this.currentRoom.id,
      move,
      ...payload
    };
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(packet));
        return { success: true, pending: true };
      } catch (e) {}
    }
    // Kalıcı Çözüm: WS kopuk veya proxy engelliyse hamleyi anında HTTP üzerinden yürüt!
    this.sendMoveViaHttp(packet);
    this.startHttpGameSyncFallback();
    return { success: true, pending: true, viaHttp: true };
  }

  async sendMoveViaHttp(packet) {
    if (!this.authToken || !packet?.roomId) return;
    try {
      const res = await fetch('/api/rooms/action', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.authToken}`
        },
        body: JSON.stringify(packet)
      });
      const d = await res.json();
      if (d && d.gameState) {
        this.applyServerGameState(d.gameState, d.event || packet.move || 'http_sync', d);
      }
      if (!d.success && d.reason && packet.move !== 'request_sync') {
        this.showToast(d.reason, true);
      }
    } catch (e) {
      if (packet.move !== 'request_sync') {
        this.showToast('Sunucu yanıt vermedi, tekrar deneniyor...', true);
      }
    }
  }

  startHttpGameSyncFallback() {
    if (this._httpSyncTimer) return;
    this._httpSyncTimer = setInterval(async () => {
      if (!this.currentRoom?.id || !this.authToken || this.currentRoom.rules?.opponentType === 'bots') {
        this.stopHttpGameSyncFallback();
        return;
      }
      // WS tekrar bağlanıp açıldıysa HTTP polling'i durdur (sıfır gereksiz yük!)
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.stopHttpGameSyncFallback();
        return;
      }
      if (this._httpSyncInFlight) return;
      this._httpSyncInFlight = true;
      try {
        const specQ = this.isSpectator ? '&spectate=1' : '';
        const res = await fetch(`/api/rooms/state?roomId=${encodeURIComponent(this.currentRoom.id)}${specQ}&_t=${Date.now()}`, {
          headers: { 'Authorization': `Bearer ${this.authToken}` },
          cache: 'no-store'
        });
        if (!res.ok) return;
        const d = await res.json();
        if (d.success) {
          if (d.seats) this.updateTableSeats(d.seats);
          if (Array.isArray(d.recentGifts)) this.processRecentRoomGifts(d.recentGifts);
          if (Array.isArray(d.recentChats)) this.processRecentRoomChats(d.recentChats);
          if (typeof d.unreadDmCount === 'number' || d.latestUnreadDm) {
            this.handleLiveDmSync(d.unreadDmCount || 0, d.latestUnreadDm || null);
          }
          if (d.gameState) {
            this.updatePreGameCountdownUI(null, []);
            this.isServerAuthoritative = true;
            this.applyServerGameState(d.gameState, 'http_sync', d);
          } else {
            if (d.lastGameAborted) {
              this.handleGameAborted({ ...d.lastGameAborted, seats: d.seats });
            }
            this.updatePreGameCountdownUI(d.countdownEndAt || null, d.readySeats || []);
          }
        }
      } catch (e) {} finally {
        this._httpSyncInFlight = false;
      }
    }, 800);
  }

  stopHttpGameSyncFallback() {
    if (this._httpSyncTimer) {
      clearInterval(this._httpSyncTimer);
      this._httpSyncTimer = null;
    }
    this._httpSyncInFlight = false;
  }

  handleGameAborted(info) {
    if (!info) return;
    const abortKey = String(info.id || info.timestamp || info.message || '');
    if (abortKey && this._lastHandledAbortId === abortKey) return;
    this._lastHandledAbortId = abortKey;

    this.game = null;
    this.serverState = null;
    this.isServerAuthoritative = false;
    this._lastShownRoundEndKey = null;
    this.updatePreGameCountdownUI(null, []);

    document.getElementById('modal-victory-celebration')?.classList.remove('open');
    document.getElementById('modal-scoreboard')?.classList.remove('open');
    if (typeof this.stopCelebrationConfetti === 'function') this.stopCelebrationConfetti();

    // Masa üzerindeki taşları ve ıstakayı temizle
    const rackTop = document.getElementById('rack-row-0');
    const rackBot = document.getElementById('rack-row-1');
    if (rackTop) rackTop.innerHTML = '';
    if (rackBot) rackBot.innerHTML = '';
    const meldsArea = document.getElementById('table-melds-area');
    if (meldsArea) meldsArea.innerHTML = '';
    for (let i = 0; i < 4; i++) {
      const dp = document.getElementById(`discard-pile-${i}`);
      if (dp) dp.innerHTML = '';
    }

    if (info.seats) this.updateTableSeats(info.seats);
    const btnFillBots = document.getElementById('btn-host-fill-bots');
    if (btnFillBots && this.isRoomHost) {
      btnFillBots.style.display = 'inline-flex';
      btnFillBots.disabled = false;
      btnFillBots.textContent = '🤖 Botlarla Başlat';
    }

    const msgText = info.message || 'Bir oyuncu masadan ayrıldığı için oyun bozuldu. Kalan oyuncuların bahsi iade edildi.';
    this.showToast(`⚠️ ${msgText}`, true);
    if (typeof this.appendTableChat === 'function') {
      this.appendTableChat('Sistem', msgText, true);
    }
    this.refreshCurrentUserBalance?.();
  }

  applyServerGameState(state, eventName = 'sync', meta = {}) {
    if (!state) return;
    this.isServerAuthoritative = true;

    // Masa bilgi çubuğunu (Çip / Katlamalı-Katlamasız / El) her zaman sunucuyla eşitle
    const srvStake = state.stake ?? this.currentRoom?.stake;
    const srvRules = state.rules || this.currentRoom?.rules || {};
    if (srvStake !== undefined) {
      const stEl = document.getElementById('table-stake-tag');
      if (stEl) stEl.textContent = `🪙 ${Number(srvStake || 0).toLocaleString('tr-TR')} Çip`;
    }
    if (srvRules && srvRules.gameType !== 'duz') {
      const mEl = document.getElementById('table-mode-tag');
      if (mEl) mEl.textContent = srvRules.isKatlamali ? 'Katlamalı' : 'Katlamasız';
    }
    if (state.round && (srvRules.totalRounds || this.currentRoom?.rules?.totalRounds)) {
      const rEl = document.getElementById('table-round-tag');
      if (rEl) rEl.textContent = `El ${state.round}/${srvRules.totalRounds || this.currentRoom?.rules?.totalRounds || 5}`;
    }

    const mySeat = (typeof state.mySeatIndex === 'number' && state.mySeatIndex >= 0) ? state.mySeatIndex : 0;
    this.serverSeatIndex = mySeat;
    this.mySeatIndex = state.mySeatIndex;
    this.isSpectator = !!state.isSpectator;

    const rot = (arr, fallback = null) => [0, 1, 2, 3].map(offset => {
      const idx = (mySeat + offset) % 4;
      return (Array.isArray(arr) && arr[idx] !== undefined) ? arr[idx] : fallback;
    });

    const toVisualSeat = (srvSeat) => (typeof srvSeat === 'number' && srvSeat >= 0) ? ((srvSeat - mySeat + 4) % 4) : 0;

    const myHandTiles = (state.myHand || []).map(t => this.rehydrateTile(t)).filter(Boolean);
    const visualHandCounts = rot(state.handCounts, 0);
    const hands = [
      myHandTiles,
      new Array(visualHandCounts[1] || 0).fill(null),
      new Array(visualHandCounts[2] || 0).fill(null),
      new Array(visualHandCounts[3] || 0).fill(null)
    ];

    const rotatedSeats = rot(state.seats, null);
    const players = rotatedSeats.map((s, visualIdx) => ({
      id: s ? s.id : `p_${visualIdx}`,
      name: s ? s.name : (visualIdx === 0 ? (this.currentUser?.display_name || this.currentUser?.username || 'Siz') : `Oyuncu ${visualIdx + 1}`),
      isBot: s ? !!s.isBot : false,
      isPartner: visualIdx === 2 && !!state.rules?.isEsli,
      seat: visualIdx,
      serverSeat: (mySeat + visualIdx) % 4
    }));

    const tableMelds = (state.tableMelds || []).map((m, idx) => {
      const tiles = (m.tiles || []).map(t => this.rehydrateTile(t)).filter(Boolean);
      tiles.playerIndex = toVisualSeat(m.playerIndex);
      tiles.serverMeldIndex = (typeof m.index === 'number') ? m.index : idx;
      return tiles;
    });

    const tableDoubles = (state.tableDoubles || []).map((p, idx) => {
      const tiles = (p.tiles || []).map(t => this.rehydrateTile(t)).filter(Boolean);
      tiles.playerIndex = toVisualSeat(p.playerIndex);
      tiles.serverDoubleIndex = (typeof p.index === 'number') ? p.index : idx;
      return tiles;
    });

    const playerMelds = rot(state.playerMelds, []).map((list, visualIdx) =>
      (list || []).map(m => {
        const tiles = (m || []).map(t => this.rehydrateTile(t)).filter(Boolean);
        tiles.playerIndex = visualIdx;
        return tiles;
      })
    );

    const playerDoubles = rot(state.playerDoubles, []).map((list, visualIdx) =>
      (list || []).map(p => {
        const tiles = (p || []).map(t => this.rehydrateTile(t)).filter(Boolean);
        tiles.playerIndex = visualIdx;
        return tiles;
      })
    );

    const discardPiles = rot(state.discardPiles, []).map(pile =>
      (pile || []).map(t => this.rehydrateTile(t)).filter(Boolean)
    );

    const visualActivePlayer = toVisualSeat(state.activePlayer);
    const totalScores = rot(state.totalScores, 0);
    const self = this;

    // Proxy GameSession nesnesi: Tüm UI fonksiyonları (render, drag-drop, butonlar) bunu okur ve hamleleri sunucuya iletir!
    this.game = {
      isServerProxy: true,
      players,
      rules: state.rules || this.currentRoom?.rules || { gameType: '101' },
      hands,
      activePlayer: visualActivePlayer,
      hasDrawn: !!state.hasDrawn,
      turnPhase: state.turnPhase || 'draw',
      takenDiscardTile: this.rehydrateTile(state.takenDiscardTile),
      hasOpenedSeries: rot(state.hasOpenedSeries, false),
      hasOpenedDouble: rot(state.hasOpenedDouble, false),
      openedScores: rot(state.openedScores, 0),
      currentMinScore: state.currentMinScore || 101,
      currentMinPairs: state.currentMinPairs || 5,
      tableMelds,
      tableDoubles,
      playerMelds,
      playerDoubles,
      discardPiles,
      gostergeClaimed: !!state.gostergeClaimed,
      isRoundOver: !!state.isRoundOver,
      deck: {
        indicatorTile: this.rehydrateTile(state.indicator),
        okeyInfo: state.okeyInfo || null,
        remainingCount: typeof state.remainingTiles === 'number' ? state.remainingTiles : 0
      },
      scoreboard: {
        playerNames: players.map(p => p.name),
        totalScores,
        currentRound: state.currentRound || 1,
        totalRounds: state.totalRounds || 5,
        isEsli: !!state.rules?.isEsli,
        gameType: state.rules?.gameType || '101',
        roundHistory: Array.isArray(state.roundHistory) ? state.roundHistory : [],
        history: Array.isArray(state.roundHistory) ? state.roundHistory : [],
        currentRoundPenalties: Array.isArray(state.currentRoundPenalties) ? state.currentRoundPenalties : [0, 0, 0, 0],
        isGameOver: () => (state.currentRound || 1) >= (state.totalRounds || 5),
        getOverallWinner: () => {
          const isDuz = state.rules?.gameType === 'duz';
          let bestIdx = 0;
          for (let i = 1; i < 4; i++) {
            if (isDuz ? (totalScores[i] > totalScores[bestIdx]) : (totalScores[i] < totalScores[bestIdx])) {
              bestIdx = i;
            }
          }
          return { winnerIndex: bestIdx, winnerName: players[bestIdx]?.name || 'Oyuncu', totalScores };
        }
      },
      // Sunucu Otoriteli Proxy Hamle Metodları
      drawFromDeck: () => self.sendServerMove('draw_deck'),
      drawFromDiscard: () => self.sendServerMove('draw_discard'),
      returnTakenDiscard: () => self.sendServerMove('return_discard'),
      openSeries: (pIdx, melds) => self.sendServerMove('open_series', {
        meldTileIds: (melds || []).map(m => m.map(t => t.id))
      }),
      openDoubles: (pIdx, pairs) => self.sendServerMove('open_doubles', {
        pairTileIds: (pairs || []).map(p => p.map(t => t.id))
      }),
      layOffTile: (pIdx, tileId, meldIdx) => {
        const realIdx = tableMelds[meldIdx]?.serverMeldIndex ?? meldIdx;
        return self.sendServerMove('lay_off', { tileId, tableMeldIndex: realIdx });
      },
      stealOkey: (pIdx, tileId, meldIdx) => {
        const realIdx = tableMelds[meldIdx]?.serverMeldIndex ?? meldIdx;
        return self.sendServerMove('steal_okey', { tileId, tableMeldIndex: realIdx });
      },
      discardTile: (pIdx, tileId) => self.sendServerMove('discard', { tileId }),
      finishHand: (pIdx, tileId) => self.sendServerMove('finish_duz', { tileId: tileId || null }),
      claimIndicator: () => self.sendServerMove('claim_gosterge'),
      applyPenalty: () => {},
      advanceTurn: () => ({ success: true }),
      startRound: () => {},
      replacePlayerWithBot: () => {},
      destroy: () => {}
    };

    // Istaka Konum Koruması (Rack Preservation): Yeni el geldiyse sıfırla, aynı elde taş yerlerini koru (sıfır kopya, sıfır kayıp!)
    const serverRound = state.round ?? state.currentRound ?? null;
    const roundChanged = serverRound !== null && this._lastSyncedRound !== undefined && this._lastSyncedRound !== serverRound;
    this._lastSyncedRound = serverRound;
    this._lastServerHand = myHandTiles;

    const isFreshDeal = eventName === 'round_start' || eventName === 'game_started' || roundChanged || !Array.isArray(this.rackSlots) || this.rackSlots.length !== 28;
    if (isFreshDeal) {
      this.rackSlots = new Array(28).fill(null);
      myHandTiles.forEach((t, idx) => {
        if (idx < 28) this.rackSlots[idx] = t;
      });
      this.selectedTileIds.clear();
      this.selectedTableMeldIndex = null;
    } else {
      const handMap = new Map(myHandTiles.map(t => [t.id, t]));
      const placedIds = new Set();
      for (let i = 0; i < 28; i++) {
        const cur = this.rackSlots[i];
        if (cur && handMap.has(cur.id) && !placedIds.has(cur.id)) {
          this.rackSlots[i] = handMap.get(cur.id);
          placedIds.add(cur.id);
        } else {
          this.rackSlots[i] = null;
        }
      }
      // Yeni gelen taşları ilk boş slota koy
      for (const t of myHandTiles) {
        if (!placedIds.has(t.id)) {
          const emptyIdx = this.rackSlots.findIndex(s => s === null);
          if (emptyIdx !== -1) {
            this.rackSlots[emptyIdx] = t;
            placedIds.add(t.id);
          }
        }
      }
      // Elden çıkan seçili taşları temizle
      for (const sid of Array.from(this.selectedTileIds)) {
        if (!handMap.has(sid)) this.selectedTileIds.delete(sid);
      }
    }

    if (state.seats) {
      this.updateTableSeats(state.seats);
    }
    this.updateDynamicPlayerNames();

    // Ses, Görsel & Mobil Titreşim Geri Bildirimleri
    try {
      const mySeatNow = (this.game && this.game.activePlayer === 0);
      if (mySeatNow && this._lastHapticActivePlayer !== 0) {
        this.triggerHaptic('heavy');
      }
      this._lastHapticActivePlayer = this.game ? this.game.activePlayer : -1;

      if (eventName === 'tile_drawn') {
        sound.playClick();
        if (meta.actorSeat === this.serverSeatIndex) this.triggerHaptic('light');
      } else if (eventName === 'side_tile_returned') {
        sound.playClick();
        if (meta.actorSeat === this.serverSeatIndex) {
          this.triggerHaptic('light');
          this.selectedTileIds.clear();
          this.showToast('↩️ Yandan aldığınız taş geri verildi. Desteden taş çekebilirsiniz.');
        }
      } else if (eventName === 'indicator_claimed') {
        sound.playFanfare();
        this.triggerHaptic('success');
        this.showToast(`⭐ ${meta.actorName || 'Oyuncu'} Gösterge yaptı!`, false);
      } else if (eventName === 'tile_discarded') {
        sound.playDiscard();
        if (meta.actorSeat === this.serverSeatIndex) this.triggerHaptic('light');
      } else if (eventName === 'meld_opened') {
        sound.playMeld();
        if (meta.actorSeat === this.serverSeatIndex) this.triggerHaptic('success');
        if (meta.meldType === 'series' && meta.points) {
          this.showMeld3DBanner(`SERİ ${meta.points}`);
        } else if (meta.meldType === 'double' && meta.count) {
          this.showMeld3DBanner(meta.laidOffOnPairOpener ? `+${meta.count} ÇİFT İŞLENDİ` : `ÇİFT ${meta.count}`);
        }
      } else if (eventName === 'tile_laid_off' || eventName === 'okey_stolen') {
        sound.playClick();
        if (meta.actorSeat === this.serverSeatIndex) this.triggerHaptic('success');
      } else if (eventName === 'penalty') {
        sound.playPenalty();
        if (meta.actorSeat === this.serverSeatIndex) this.triggerHaptic('error');
        if (meta.penaltyReason) {
          this.showToast(`${meta.actorName || 'Oyuncu'}: ${meta.penaltyReason} (+${meta.penaltyPoints || 101} Ceza)`, true);
        }
      }
    } catch (soundErr) {}

    // Önce arayüzü çiz ki tüm DOM elemanları güncel sıraya göre hazır olsun
    this.renderAll(isFreshDeal);

    if (Array.isArray(state.recentGifts)) {
      this.processRecentRoomGifts(state.recentGifts);
    }
    if (Array.isArray(state.recentChats)) {
      this.processRecentRoomChats(state.recentChats);
    }

    // HTTP yedek modunda veya WS kaçırıldığında el bitişini (taş bitmesi dahil) KESİNLİKLE göster + bakiye yenile!
    if (!state.isRoundOver) {
      this._lastShownRoundEndKey = null;
      if (this._autoNextRoundCountdownTimer) {
        clearInterval(this._autoNextRoundCountdownTimer);
        this._autoNextRoundCountdownTimer = null;
      }
      document.getElementById('modal-victory-celebration')?.classList.remove('open');
      this.stopCelebrationConfetti();
    }
    if (state.isRoundOver && state.lastRoundSummary) {
      const sum = state.lastRoundSummary;
      const finishData = { ...(sum.result || sum) };
      if (sum.winnerName) finishData.winnerName = sum.winnerName;
      const reKey = `${state.roomId || 'r'}_${finishData.round || state.currentRound || 1}_${sum.winnerSeat ?? finishData.winnerIndex ?? -1}`;
      if (this._lastShownRoundEndKey !== reKey) {
        this._lastShownRoundEndKey = reKey;
        if (!sum.isDraw && sum.potPrize > 0) {
          this.showToast(`🏆 Kazanan: ${finishData.winnerName || 'Oyuncu'} • Ödül: ${Number(sum.potPrize || 0).toLocaleString('tr-TR')} Çip (%${sum.rakePercent || 3} komisyon)`);
        }
        this.showCelebrationModal(finishData, false);
        if (this.authToken) {
          fetch('/api/auth/me', { headers: { 'Authorization': `Bearer ${this.authToken}` } })
            .then(r => r.json()).then(d => { if (d?.success && d.user) this.setUser(d.user); }).catch(() => {});
        }
      }
    }

    // Sıra değiştiyse geri sayımı ve Oto Çek / Oto Oyna tetikleyicisini güncelle
    if (visualActivePlayer !== 0 && this.graceTimerInterval) {
      clearInterval(this.graceTimerInterval);
      this.graceTimerInterval = null;
    }
    const turnKey = `${state.currentRound}_${state.activePlayer}_${state.hasDrawn ? 1 : 0}`;
    if (turnKey !== this.lastServerTurnKey && !state.isRoundOver) {
      const prevPlayerPart = this.lastServerTurnKey ? this.lastServerTurnKey.split('_')[1] : null;
      this.lastServerTurnKey = turnKey;
      if (prevPlayerPart !== String(state.activePlayer)) {
        this.startTurnCountdown();
      } else if (visualActivePlayer === 0 && !this.isSpectator) {
        this.maybeTriggerAutoTurn();
      }
    } else if (visualActivePlayer === 0 && !state.isRoundOver && !this.isSpectator && (this.autoPlay || (this.autoDraw && !state.hasDrawn))) {
      this.maybeTriggerAutoTurn();
    }
  }

  updateTableSeats(seats) {
    if (!seats || !Array.isArray(seats)) return;
    this.roomSeats = seats;

    const isEsli = !!this.currentRoom?.rules?.isEsli;

    // Kendi koltuğumuzu bul (online masada 1, 2 veya 3. koltukta olabiliriz) -> bakış açısını bize göre döndür
    let mySeatIdx = 0;
    if (this.currentUser) {
      const foundIdx = seats.findIndex(s => s && (
        (s.dbId && s.dbId === this.currentUser.id) ||
        (s.name && s.name === this.currentUser.username)
      ));
      if (foundIdx >= 0) mySeatIdx = foundIdx;
    }

    // Rakipler: offset 1 (sağ), 2 (üst - eş), 3 (sol)
    for (let i = 1; i <= 3; i++) {
      const p = seats[(mySeatIdx + i) % 4];
      const seatEl = document.getElementById(`seat-${i}`);
      if (!seatEl) continue;

      const nameEl = seatEl.querySelector('.player-name');
      const lvlEl = seatEl.querySelector('.player-lvl');
      const imgEl = seatEl.querySelector('.avatar-wrap img');

      let partnerBadgeEl = seatEl.querySelector('.seat-partner-badge');
      if (!partnerBadgeEl) {
        partnerBadgeEl = document.createElement('div');
        partnerBadgeEl.className = 'seat-partner-badge';
        seatEl.querySelector('.player-info')?.appendChild(partnerBadgeEl);
      }

      if (isEsli) {
        if (i === 2) {
          partnerBadgeEl.textContent = '🤝 EŞİNİZ';
          partnerBadgeEl.className = 'seat-partner-badge badge-partner';
          partnerBadgeEl.style.display = 'inline-block';
        } else {
          partnerBadgeEl.textContent = '⚔️ RAKİP';
          partnerBadgeEl.className = 'seat-partner-badge badge-rival';
          partnerBadgeEl.style.display = 'inline-block';
        }
      } else {
        partnerBadgeEl.style.display = 'none';
      }

      if (p) {
        seatEl.classList.remove('empty-seat');
        seatEl.dataset.player = JSON.stringify(p);
        if (nameEl) nameEl.textContent = p.display_name || p.name;
        if (lvlEl) lvlEl.textContent = `Seviye ${p.level || 1}`;
        if (imgEl) {
          imgEl.src = this.getAvatarUrl(p.avatar);
          this.applyRealAvatarFrame(imgEl, p.equipped_frame, true); // Oyun içinde sabit kare (sıfır kasma!)
        }
      } else {
        seatEl.classList.add('empty-seat');
        delete seatEl.dataset.player;
        if (nameEl) nameEl.textContent = isEsli && i === 2 ? 'Eş Bekleniyor...' : 'Oyuncu Bekleniyor...';
        if (lvlEl) lvlEl.textContent = 'Boş Koltuk';
        if (imgEl) {
          imgEl.src = './public/gfx/ali.webp';
          this.applyRealAvatarFrame(imgEl, 'none', true);
        }
      }
    }

    // Kendi profil fotoğrafımız ve ismimiz her zaman alt barda doğru görünsün
    const mySeat = seats[mySeatIdx];
    const myNameEl = document.getElementById('table-user-name');
    const myAvEl = document.getElementById('table-user-avatar');
    if (myNameEl) myNameEl.textContent = this.currentUser?.username || mySeat?.name || 'Siz';
    if (myAvEl) myAvEl.src = this.getAvatarUrl(this.currentUser?.avatar || mySeat?.avatar);

    const myMetaEl = document.getElementById('table-user-lvl');
    if (myMetaEl) {
      const lvl = this.currentUser?.level || mySeat?.level || 1;
      if (isEsli) {
        const partnerSeat = seats[(mySeatIdx + 2) % 4];
        const partnerName = partnerSeat ? partnerSeat.name : 'Eş Bekleniyor';
        myMetaEl.textContent = `Seviye ${lvl} • 🤝 Eş: ${partnerName}`;
      } else {
        myMetaEl.textContent = `Seviye ${lvl}`;
      }
    }

    // Ortadaki pusula, köşe tepsileri ve çeteleyi gerçek oyuncu/bot isimleriyle güncelle
    this.updateDynamicPlayerNames();
  }

  updateDynamicPlayerNames() {
    const seats = this.roomSeats || [];
    const name0 = seats[0]?.name || this.currentUser?.username || 'Siz';
    const name1 = (seats[1]?.name || (this.game?.players?.[1]?.name) || 'Doğan Yıldız');
    const name2 = (seats[2]?.name || (this.game?.players?.[2]?.name) || 'Nur Kaya');
    const name3 = (seats[3]?.name || (this.game?.players?.[3]?.name) || 'Ebru Uçar');

    const getShort = str => (str || '').split(' ')[0] || str;

    // 1. Ortadaki Sıra Pusulası (Turn Compass Bar)
    const dir0 = document.querySelector('#turn-dir-0 .dir-name');
    if (dir0) dir0.textContent = 'Siz';
    const dir1 = document.querySelector('#turn-dir-1 .dir-name');
    if (dir1) dir1.textContent = getShort(name1);
    const dir2 = document.querySelector('#turn-dir-2 .dir-name');
    if (dir2) dir2.textContent = getShort(name2);
    const dir3 = document.querySelector('#turn-dir-3 .dir-name');
    if (dir3) dir3.textContent = getShort(name3);

    // 2. Köşelerdeki Sağa Taş Atma Tepsileri
    const tray0 = document.querySelector('#discard-tray-0 .discard-tray-label');
    if (tray0) tray0.textContent = 'Sizin Sağınız';
    const tray1 = document.querySelector('#discard-tray-1 .discard-tray-label');
    if (tray1) tray1.textContent = `${getShort(name1)}'ın Sağı`;
    const tray2 = document.querySelector('#discard-tray-2 .discard-tray-label');
    if (tray2) tray2.textContent = `${getShort(name2)}'ın Sağı`;
    const tray3 = document.querySelector('#discard-tray-3 .discard-tray-label');
    if (tray3) tray3.textContent = `${getShort(name3)}'ın Sağı (Solunuz)`;

    // 3. Masadaki Açılan Per Alanları (101 Okey)
    const zone0 = document.querySelector('#player-melds-zone-0 .zone-badge');
    if (zone0) zone0.textContent = 'Sizin Önünüz';
    const zone1 = document.querySelector('#player-melds-zone-1 .zone-badge');
    if (zone1) zone1.textContent = `${getShort(name1)}'ın Önü`;
    const zone2 = document.querySelector('#player-melds-zone-2 .zone-badge');
    if (zone2) zone2.textContent = `${getShort(name2)}'ın Önü`;
    const zone3 = document.querySelector('#player-melds-zone-3 .zone-badge');
    if (zone3) zone3.textContent = `${getShort(name3)}'ın Önü`;

    // 4. Çetele Tablosu Başlıkları
    const th0 = document.getElementById('th-seat-0');
    if (th0) th0.textContent = 'Siz';
    const th1 = document.getElementById('th-seat-1');
    if (th1) th1.textContent = name1;
    const th2 = document.getElementById('th-seat-2');
    if (th2) th2.textContent = name2;
    const th3 = document.getElementById('th-seat-3');
    if (th3) th3.textContent = name3;
  }

  updatePreGameCountdownUI(countdownEndAt, readySeats = []) {
    const box = document.getElementById('table-pregame-countdown');
    const numEl = document.getElementById('pregame-countdown-num');
    const cntEl = document.getElementById('pregame-ready-count');
    const btn = document.getElementById('btn-pregame-ready');
    if (!box) return;

    if (!countdownEndAt || this.isServerAuthoritative) {
      box.style.display = 'none';
      if (this._preGameUiTimer) { clearInterval(this._preGameUiTimer); this._preGameUiTimer = null; }
      return;
    }
    this._preGameEndAt = countdownEndAt;
    const readyList = Array.isArray(readySeats) ? readySeats : [];
    const myIdx = (this.roomSeats || []).findIndex(s => s && !s.isBot && Number(s.dbId) === Number(this.currentUser?.id));
    const iAmReady = myIdx >= 0 && readyList.includes(myIdx);

    if (cntEl) cntEl.textContent = `${readyList.length} / 4 Oyuncu Hazır`;
    if (btn) {
      btn.disabled = iAmReady;
      btn.textContent = iAmReady ? '✅ Hazırsınız! Diğerleri bekleniyor...' : '✅ Hazırım!';
      btn.onclick = async () => {
        if (!this.authToken || !this.currentRoom?.id) return;
        btn.disabled = true;
        btn.textContent = '⏳ Gönderiliyor...';
        try {
          const r = await fetch('/api/rooms/ready', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
            body: JSON.stringify({ roomId: this.currentRoom.id })
          });
          const d = await r.json();
          if (d.success) {
            if (d.started && d.gameState) {
              this.updatePreGameCountdownUI(null, []);
              this.isServerAuthoritative = true;
              this.applyServerGameState(d.gameState, 'game_started', d);
            } else {
              this.updatePreGameCountdownUI(d.countdownEndAt || this._preGameEndAt, d.readySeats || []);
            }
          }
        } catch (e) {}
      };
    }

    const renderSec = () => {
      const rem = Math.max(0, Math.ceil((this._preGameEndAt - Date.now()) / 1000));
      if (numEl) numEl.textContent = `${rem}s`;
      if (rem > 0 && rem <= 3 && this._lastPreGameTickSec !== rem) {
        this._lastPreGameTickSec = rem;
        this.triggerHaptic('light');
      }
      if (rem <= 0 && this._preGameUiTimer) {
        clearInterval(this._preGameUiTimer);
        this._preGameUiTimer = null;
      }
    };
    box.style.display = 'block';
    renderSec();
    if (!this._preGameUiTimer) {
      this._preGameUiTimer = setInterval(renderSec, 250);
    }
  }

  leaveTableToLobby() {
    this.updatePreGameCountdownUI(null, []);
    this.afkTimeoutCount = 0;
    this.afkStartedAt = null;
    document.body.classList.remove('in-table-mode');
    this.syncTvDockPlacement?.();
    clearInterval(this.turnTimerInterval);
    this.turnTimerInterval = null;
    clearInterval(this.graceTimerInterval);
    this.graceTimerInterval = null;
    clearTimeout(this.autoTurnTimeout);
    this.autoTurnTimeout = null;
    this.stopCelebrationConfetti();
    this.leaveVoiceChat();
    this.rackSlots = null;
    this.selectedTileIds.clear();

    const leavingRoomId = this.currentRoom ? this.currentRoom.id : null;
    if (leavingRoomId) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({
          action: 'leave_room',
          roomId: leavingRoomId,
          userId: this.currentUser ? this.currentUser.id : null
        }));
      }
      // Kalıcı Çözüm: WS kopuk olsa bile HTTP ile sunucuya ayrıldığımızı anında bildir!
      if (this.authToken) {
        fetch('/api/rooms/leave', {
          method: 'POST',
          keepalive: true,
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({ roomId: leavingRoomId })
        }).then(() => this.loadLobbyData()).catch(() => {});
      }
    }

    if (this.game) {
      try {
        this.game.destroy();
      } catch (err) {
        console.warn('Game destroy error:', err);
      }
      this.game = null;
    }

    this.currentRoom = null;
    this.mySeatIndex = null;
    this.isSpectator = false;
    this.isServerAuthoritative = false;
    this.stopHttpGameSyncFallback();
    this.serverSeatIndex = 0;
    this.lastServerTurnKey = null;
    this.roomSeats = [null, null, null, null];
    const specBadge = document.getElementById('spectator-badge');
    if (specBadge) specBadge.style.display = 'none';
    const btnHostFill = document.getElementById('btn-host-fill-bots');
    if (btnHostFill) btnHostFill.style.display = 'none';

    document.getElementById('modal-table-menu')?.classList.remove('open');
    document.getElementById('modal-scoreboard')?.classList.remove('open');
    document.getElementById('quick-phrases-popup')?.classList.remove('open');
    document.body.classList.remove('duz-okey-mode');

    const tableEl = document.getElementById('table-view');
    if (tableEl) {
      tableEl.classList.add('hidden');
      tableEl.style.display = 'none';
    }

    const lobbyEl = document.getElementById('lobby-view');
    if (lobbyEl) {
      lobbyEl.classList.remove('hidden');
      lobbyEl.style.display = 'block';
    }

    this.loadLobbyData();
    setTimeout(() => {
      this.loadLobbyData();
    }, 250);
    this.showToast('Masadan ayrıldınız.');
  }

  // Yeni / Sonraki Eli Başlatma İsteği (Tek Kişilik veya Çok Oyunculu — WS + HTTP Garantili!)
  async handleNextRoundRequest() {
    const isOnlineMultiplayer = this.currentRoom && this.currentRoom.rules?.opponentType !== 'bots';
    const isHost = this.isRoomHost || (this.currentRoom && this.currentUser && this.currentRoom.createdBy === this.currentUser.id);

    if (isOnlineMultiplayer) {
      if (!isHost) {
        this.showToast('Yeni eli sadece masa kurucusu (oda sahibi) başlatabilir!', true);
        return;
      }
      this._lastShownRoundEndKey = null;
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({
          action: 'start_next_round',
          roomId: this.currentRoom.id
        }));
        this.showToast('Sonraki el başlatılıyor...');
      } else if (this.authToken && this.currentRoom?.id) {
        try {
          this.showToast('Sonraki el başlatılıyor...');
          const res = await fetch('/api/rooms/next-round', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
            body: JSON.stringify({ roomId: this.currentRoom.id })
          });
          const d = await res.json();
          if (res.ok && d.success) {
            document.getElementById('modal-victory-celebration')?.classList.remove('open');
            document.getElementById('modal-scoreboard')?.classList.remove('open');
            this.stopCelebrationConfetti();
            if (d.gameState) this.applyServerGameState(d.gameState, 'round_start', d);
          } else {
            this.showToast(d.reason || 'Sonraki el başlatılamadı.', true);
          }
        } catch (e) {
          this.showToast('Sunucuya bağlanılamadı.', true);
        }
      }
    } else {
      document.getElementById('modal-victory-celebration')?.classList.remove('open');
      document.getElementById('modal-scoreboard')?.classList.remove('open');
      this.stopCelebrationConfetti();
      if (this.game) {
        this.game.startRound();
      }
    }
  }

  // ========================================================
  // 7. OYUN OLAYLARI VE SIRA SÜRESİ YÖNETİMİ
  // ========================================================
  bindGameEvents() {
    this.game.on('roundStart', data => {
      this.rackSlots = null;
      sound.playClick();
      this.showToast(`Yeni El Başladı! Gösterge: ${COLOR_NAMES_TR[data.indicator.color]} ${data.indicator.value}`);
      this.renderAll(true);
      this.updateActivePlayer();
      this.updatePlayerStatuses();
      this.calculateHandPoints();
      this.startTurnCountdown();

      if (this.game.activePlayer === 0) {
        sound.playTurnAlert();
      }
    });

    this.game.on('turnChange', () => {
      this.updateActivePlayer();
      this.updateActionButtons();
      this.calculateHandPoints();
      this.startTurnCountdown();

      if (this.game.activePlayer === 0) {
        sound.playTurnAlert();
      }
    });

    this.game.on('tileDrawn', data => {
      const p = data.playerIndex;
      let sourceEl;
      let targetEl;
      const isBack = data.source === 'deck' && p !== 0;

      if (data.source === 'deck') {
        sourceEl = document.getElementById('draw-pile');
      } else {
        sourceEl = document.getElementById(`discard-slot-${data.leftPlayerIndex}`);
      }

      if (p === 0) {
        targetEl = document.getElementById('rack-row-1');
      } else {
        targetEl = document.getElementById(`seat-${p}`);
      }

      this.animateTileFlight({
        fromEl: sourceEl,
        toEl: targetEl,
        tileData: data.tile,
        isTileBack: isBack,
        duration: 440,
        onComplete: () => {
          sound.playClick();
          if (p === 0) this.renderRack();
          this.renderTablePiles();
          this.updateActivePlayer();
          this.updateActionButtons();
          this.calculateHandPoints();

          if (p !== 0) {
            this.showSeatAction(p, data.source === 'deck' ? 'Desteden Çekti' : 'Yandan Aldı');
          }
        }
      });
    });

    this.game.on('sideTileReturned', data => {
      this.selectedTileIds.clear();
      this.renderAll();
      sound.playClick();
      if (data.playerIndex === 0 && !data.cleaned) {
        this.showToast('↩️ Yandan aldığınız taş geri verildi. Desteden taş çekebilirsiniz.');
      }
    });

    this.game.on('meldOpened', data => {
      sound.playMeld();
      const typeText = data.type === 'series' ? `SERİ ${data.points}` : `ÇİFT ${data.count}`;
      this.showMeld3DBanner(typeText);
      this.showToast(`${data.playerName} ${typeText} açtı!`);
      if (data.playerIndex === 0) {
        this.grantUserProgress({ xp: 60, chips: 0, openedMeld: true });
      }
      this.renderTableMelds();
      this.renderTablePiles();
      this.renderRack();
      this.updatePlayerStatuses();
      this.calculateHandPoints();
      this.updateActionButtons();
    });

    this.game.on('tileLaidOff', data => {
      sound.playClick();
      this.showToast(`${data.playerName} masaya taş işledi.`);
      this.renderTableMelds();
      this.renderTablePiles();
      this.renderRack();
      this.calculateHandPoints();
      this.updateActionButtons();
    });

    this.game.on('okeyStolen', data => {
      sound.playMeld();
      this.showToast(`${data.playerName} masadaki Okey'i aldı!`);
      this.renderTableMelds();
      this.renderTablePiles();
      this.renderRack();
      this.calculateHandPoints();
      this.updateActionButtons();
    });

    this.game.on('tileDiscarded', data => {
      const p = data.playerIndex;
      const sourceEl = p === 0 ? (document.querySelector('.rack .tile.selected') || document.getElementById('rack-row-1')) : document.getElementById(`seat-${p}`);
      const targetEl = document.getElementById(`discard-slot-${p}`);

      this.animateTileFlight({
        fromEl: sourceEl,
        toEl: targetEl,
        tileData: data.tile,
        isTileBack: false,
        duration: 400,
        onComplete: () => {
          sound.playDiscard();
          this.renderTablePiles();
          if (p === 0) this.renderRack();
          this.selectedTileIds.clear();
          this.updateActivePlayer();
          this.updateActionButtons();
          this.calculateHandPoints();

          if (p !== 0) {
            this.showSeatAction(p, 'Taş Attı');
          }
        }
      });
    });

    this.game.on('penalty', data => {
      sound.playPenalty();
      this.showToast(`${data.playerName} ${data.reason} (+${data.points} Ceza)!`, true);
    });

    this.game.on('chat', data => {
      this.addChatMessage(data.sender, data.message);
      this.showChatBubble(data.sender, data.message);
    });

    this.game.on('indicatorClaimed', data => {
      sound.playMeld();
      this.showToast(`${data.playerName} gösterge yaptı (-101 Puan)!`);
    });

    this.game.on('roundEnd', data => {
      clearInterval(this.turnTimerInterval);
      clearInterval(this.graceTimerInterval);
      sound.playMeld();
      const won = data && data.winnerIndex === 0;
      const stake = this.currentRoom?.stake || 25000;
      this.grantUserProgress({
        xp: won ? (data.finishType === 'okey' || data.finishType === 'double' ? 250 : 180) : 45,
        chips: won ? stake * 2 : 0,
        played: true,
        won
      });
      this.showCelebrationModal(data, false);
    });

    this.game.on('gameOver', data => {
      clearInterval(this.turnTimerInterval);
      clearInterval(this.graceTimerInterval);
      sound.playMeld();
      this.showCelebrationModal(data, true);
    });
  }

  // ========================================================
  // 8. GERÇEKÇİ SIRA SÜRESİ VE OTOMATİK TAŞ ATMA SİSTEMİ
  // ========================================================
  startTurnCountdown() {
    clearInterval(this.turnTimerInterval);
    clearInterval(this.graceTimerInterval);

    const active = this.game.activePlayer;
    const activePlayerObj = this.game.players && this.game.players[active];
    // Gerçek oyuncu kontrolü (aktif koltuktaki oyuncu insan mı?)
    const isHuman = (active === 0) || (activePlayerObj ? !activePlayerObj.isBot : (this.roomSeats && this.roomSeats[active] && !this.roomSeats[active].isBot));

    // Gerçek oyuncuya (biz veya canlı insan rakip) tam 60 saniye düşünme süresi
    // Botlara ~10 saniye süre
    this.turnTimerSeconds = isHuman ? 60 : 10;

    const updateTimerDisplays = val => {
      for (let i = 1; i <= 3; i++) {
        const gauge = document.getElementById(`turn-timer-${i}`);
        if (gauge) {
          const seatP = this.game.players && this.game.players[i];
          const seatIsHuman = seatP ? !seatP.isBot : (this.roomSeats && this.roomSeats[i] && !this.roomSeats[i].isBot);
          const defaultSecs = seatIsHuman ? '60' : '10';

          gauge.textContent = (i === active) ? val : defaultSecs;
          if (i === active) {
            gauge.style.borderColor = val <= 10 ? '#ff5252' : '#00e5ff';
            gauge.style.color = val <= 10 ? '#ff5252' : '#00e5ff';
          } else {
            gauge.style.borderColor = '';
            gauge.style.color = '';
          }
        }
      }

      const titleEl = document.getElementById('turn-title');
      const subEl = document.getElementById('turn-subtitle');
      if (active === 0) {
        if (titleEl) {
          titleEl.textContent = `SIRA SİZDE! (${val}s)`;
          titleEl.style.color = val <= 10 ? '#ff5252' : '#ffe082';
        }
      } else {
        const activeName = activePlayerObj?.name || 'OYUNCU';
        if (titleEl) {
          titleEl.textContent = `SIRA: ${activeName.toUpperCase()} (${val}s)`;
          titleEl.style.color = val <= 10 ? '#ff5252' : '#e0e0e0';
        }
        if (subEl) {
          subEl.textContent = isHuman ? 'Düşünme süresi: 60 saniye' : 'Bot düşünüyor...';
        }
      }
    };

    updateTimerDisplays(this.turnTimerSeconds);

    if (active === 0) {
      this.maybeTriggerAutoTurn();
    }

    this.turnTimerInterval = setInterval(() => {
      if (this.turnTimerSeconds > 0) {
        this.turnTimerSeconds--;
        updateTimerDisplays(this.turnTimerSeconds);
      } else {
        clearInterval(this.turnTimerInterval);
        this.handleTurnTimeout();
      }
    }, 1000);
  }

  handleTurnTimeout() {
    if (!this.game) return;
    const active = this.game.activePlayer;
    // Sunucu otoriteli masada diğer oyuncuların veya botların sırasını istemci yönetmez
    if (this.isServerAuthoritative && active !== 0) return;
    const activePlayerObj = this.game.players && this.game.players[active];
    const isHuman = (active === 0) || (activePlayerObj ? !activePlayerObj.isBot : false);

    if (active === 0) {
      sound.playPenalty();
      if (!this.game.hasDrawn) {
        // Otomatik taş çek ve atış için 10 saniye süre ver
        this.showToast('Süre doldu! Desteden otomatik taş çekildi. Lütfen bir taş atın.', true);
        this.game.drawFromDeck(0);

        let graceSecs = 10;
        this.graceTimerInterval = setInterval(() => {
          if (!this.game || this.game.isRoundOver || this.game.activePlayer !== 0) {
            clearInterval(this.graceTimerInterval);
            return;
          }
          if (graceSecs > 0) {
            graceSecs--;
            const titleEl = document.getElementById('turn-title');
            if (titleEl) {
              titleEl.textContent = `HIZLI AT! (${graceSecs}s)`;
              titleEl.style.color = '#ff5252';
            }
          } else {
            clearInterval(this.graceTimerInterval);
            this.forceAutoDiscard(0);
          }
        }, 1000);
      } else {
        // Zaten taş çekmiş ama atmamış -> otomatik en sağdaki taşı at
        this.forceAutoDiscard(0);
      }
    } else if (isHuman) {
      // Masadaki diğer GERÇEK oyuncunun 60 saniye süresi dolduysa
      try {
        if (!this.game.hasDrawn) {
          this.game.drawFromDeck(active);
        }
        this.forceAutoDiscard(active);
        this.showToast(`${activePlayerObj?.name || 'Oyuncu'} süresi dolduğu için taş otomatik atıldı.`);
      } catch (err) {
        console.warn('Human timeout fallback error:', err);
        if (this.game && !this.game.isRoundOver && this.game.activePlayer === active) {
          this.game.advanceTurn();
        }
      }
    } else {
      // Bot AFK veya Bekleme Güvenliği: Eğer bot sırası takıldıysa garantili zorla çek ve at
      try {
        if (!this.game.hasDrawn) {
          this.game.drawFromDeck(active);
        }
        this.forceAutoDiscard(active);
      } catch (err) {
        console.warn('Bot timeout fallback error:', err);
        if (this.game && !this.game.isRoundOver && this.game.activePlayer === active) {
          this.game.advanceTurn();
        }
      }
    }
  }

  forceAutoDiscard(playerIdx, isFromTimeout = true) {
    if (!this.game) return;
    const hand = this.game.hands[playerIdx];
    if (!hand || hand.length === 0) return;

    // Süre dolduğunda oyunu kilitlemeden taşı otomatik at (masadan atma / oturum kapatma YOK)
    if (playerIdx === 0 && isFromTimeout && !this.autoPlay) {
      this.showToast('⏱️ Süre dolduğu için taşınız otomatik atıldı.');
    }

    const lastTile = hand[hand.length - 1];
    const res = this.game.discardTile(playerIdx, lastTile.id);
    if (!res || !res.success) {
      this.game.takenDiscardTile = null;
      if (this.game.hands[playerIdx] && this.game.hands[playerIdx].length > 0) {
        this.game.discardTile(playerIdx, this.game.hands[playerIdx][0].id);
      }
      if (!this.game.isRoundOver && this.game.activePlayer === playerIdx) {
        this.game.advanceTurn();
      }
    }
  }

  // 3D Altın Açılış Bannerı (SERİ 102 / ÇİFT 5)
  showMeld3DBanner(text) {
    const banner = document.getElementById('meld-3d-banner');
    if (!banner) return;
    banner.textContent = text;
    banner.classList.remove('pop-show');
    void banner.offsetWidth;
    banner.classList.add('pop-show');
    clearTimeout(this.meldBannerTimeout);
    this.meldBannerTimeout = setTimeout(() => {
      banner.classList.remove('pop-show');
    }, 2400);
  }

  // Istakadaki taşların konumuna, yan yana dizilimine ve Okey'in yerine göre canlı per/çift hesabı
  evaluateRackMelds() {
    if (!this.rackSlots || !this.game) return { totalPoints: 0, meldsCount: 0, tilesInMelds: 0, pairsCount: 0, validTileIds: new Set() };
    const okeyInfo = this.game.deck?.okeyInfo;
    const isDuz = this.game.rules?.gameType === 'duz';

    let totalPoints = 0;
    let meldsCount = 0;
    let tilesInMelds = 0;
    let pairsCount = 0;
    const validMeldTileIds = new Set();
    const validPairTileIds = new Set();
    const melds = [];
    const pairs = [];

    const rows = [
      this.rackSlots.slice(0, 14),
      this.rackSlots.slice(14, 28)
    ];

    rows.forEach(row => {
      let currentGroup = [];

      const processGroup = (group) => {
        if (!group || group.length < 2) return;

        // 1. Önce tüm grup tek bir seri/per mi? (örn. [5,6,7] veya [10,11,12,13])
        if (group.length >= 3) {
          const res = MeldValidator.validateMeld(group, okeyInfo, isDuz);
          if (res && res.valid) {
            totalPoints += res.points;
            meldsCount++;
            tilesInMelds += group.length;
            melds.push([...group]);
            group.forEach(t => validMeldTileIds.add(t.id));
            return;
          }

          // Eğer tüm grup tek bir per değilse, içindeki ardışık alt perleri tara (6+ taşlı uzun seriler dahil)
          let i = 0;
          while (i < group.length) {
            let matched = false;
            for (let len = group.length - i; len >= 3; len--) {
              const sub = group.slice(i, i + len);
              const subRes = MeldValidator.validateMeld(sub, okeyInfo, isDuz);
              if (subRes && subRes.valid) {
                totalPoints += subRes.points;
                meldsCount++;
                tilesInMelds += len;
                melds.push([...sub]);
                sub.forEach(t => validMeldTileIds.add(t.id));
                i += len;
                matched = true;
                break;
              }
            }
            if (!matched) {
              if (i + 1 < group.length) {
                const pairRes = MeldValidator.validatePair([group[i], group[i+1]], okeyInfo);
                if (pairRes && pairRes.valid) {
                  pairsCount++;
                  pairs.push([group[i], group[i+1]]);
                  validPairTileIds.add(group[i].id);
                  validPairTileIds.add(group[i+1].id);
                  i += 2;
                  continue;
                }
              }
              i++;
            }
          }
          return;
        }

        // 2. 2 taşlı çift kontrolü
        if (group.length === 2) {
          const pairRes = MeldValidator.validatePair(group, okeyInfo);
          if (pairRes && pairRes.valid) {
            pairsCount++;
            pairs.push([...group]);
            group.forEach(t => validPairTileIds.add(t.id));
          }
        }
      };

      for (let i = 0; i < 14; i++) {
        const tile = row[i];
        if (tile) {
          currentGroup.push(tile);
        } else {
          if (currentGroup.length > 0) {
            processGroup(currentGroup);
            currentGroup = [];
          }
        }
      }
      if (currentGroup.length > 0) {
        processGroup(currentGroup);
      }
    });

    // Geçerli perler her zaman yeşil yanar; eğer oyuncu çift gidiyorsa (veya 3+ çift dizmişse) çiftler de yeşil yanar
    const validTileIds = new Set(validMeldTileIds);
    const isGoingPairs = !!(this.game.hasOpenedDouble && this.game.hasOpenedDouble[0]) || (pairsCount >= 3 && totalPoints < 60);
    if (isGoingPairs) {
      validPairTileIds.forEach(id => validTileIds.add(id));
    }

    return { totalPoints, meldsCount, tilesInMelds, pairsCount, validTileIds, melds, pairs };
  }

  // Canlı El Puanı ve Kalan Taş Hesaplama (101 Okey Per, Çift & Kalan Ceza Puanı)
  calculateHandPoints() {
    if (!this.game || !this.game.hands || !this.game.hands[0]) return;
    const hand = this.game.hands[0];
    const isDuz = this.game.rules?.gameType === 'duz';
    const okeyInfo = this.game.deck?.okeyInfo;

    const meldScoreEl = document.getElementById('hand-meld-score');
    const meldBadgeEl = document.getElementById('hand-meld-badge');
    const pairScoreEl = document.getElementById('hand-pair-score');
    const pairBadgeEl = document.getElementById('hand-pair-badge');
    const selectBadgeEl = document.getElementById('hand-select-badge');
    const selectScoreEl = document.getElementById('hand-select-score');
    const penaltyBadgeEl = document.getElementById('hand-penalty-badge');
    const penaltyScoreEl = document.getElementById('hand-penalty-score');
    const handCountEl = document.getElementById('hand-count-val');

    // Istakadaki taşların konumuna ve dizilimine göre anlık per & çift puanı
    const rackEval = this.evaluateRackMelds();

    // Düz Okey Modu:
    if (isDuz) {
      if (meldBadgeEl) {
        meldBadgeEl.style.display = 'flex';
        const label = meldBadgeEl.querySelector('.badge-label');
        if (label) label.textContent = 'PERLİ:';
        if (meldScoreEl) meldScoreEl.textContent = `${rackEval.tilesInMelds} / 14 TAŞ`;
        if (rackEval.tilesInMelds >= 14) {
          meldBadgeEl.classList.add('ready-to-open');
        } else {
          meldBadgeEl.classList.remove('ready-to-open');
        }
      }

      if (pairBadgeEl) {
        pairBadgeEl.style.display = 'flex';
        const label = pairBadgeEl.querySelector('.badge-label');
        if (label) label.textContent = 'ÇİFT:';
        if (pairScoreEl) pairScoreEl.textContent = `${rackEval.pairsCount} / 7 ÇİFT`;
        if (rackEval.pairsCount >= 7) {
          pairBadgeEl.classList.add('ready-to-open');
        } else {
          pairBadgeEl.classList.remove('ready-to-open');
        }
      }

      if (selectBadgeEl) selectBadgeEl.style.display = 'none';
      if (penaltyBadgeEl) penaltyBadgeEl.style.display = 'none';

      if (handCountEl) {
        const canFinishByRack = (rackEval.tilesInMelds >= 14 || rackEval.pairsCount >= 7);
        const winCheck = (hand.length === 15) ? MeldValidator.checkDuzOkeyWinningHand(hand, okeyInfo) : { canFinish: false };

        if (hand.length === 15) {
          if (canFinishByRack || winCheck.canFinish) {
            handCountEl.textContent = '15 TAŞ (🏆 BİTİR!)';
            handCountEl.style.color = '#ffd54f';
          } else {
            handCountEl.textContent = '15 TAŞ (Taş Atın)';
            handCountEl.style.color = '';
          }
        } else {
          handCountEl.textContent = `${hand.length} TAŞ`;
          handCountEl.style.color = '';
        }
      }
      return;
    }

    // 101 Okey Modu:
    const hasOpened = !!(this.game.hasOpenedSeries[0] || this.game.hasOpenedDouble[0]);
    const minScore = this.game.currentMinScore || 101;
    const minPairs = this.game.currentMinPairs || 5;

    // Eğer ıstakada henüz per oluşturulmadıysa (0 puan ise) olası en iyi kombini hesapla
    let displayMeldPoints = rackEval.totalPoints;
    let displayPairsCount = rackEval.pairsCount;
    if (displayMeldPoints === 0 && this.botHelper && okeyInfo) {
      const best = this.botHelper.findBestMelds(hand, okeyInfo);
      if (best && best.totalPoints > 0) {
        displayMeldPoints = best.totalPoints;
      }
    }
    if (displayPairsCount === 0 && this.botHelper && okeyInfo) {
      const pairs = this.botHelper.findPairs(hand, okeyInfo);
      if (pairs && pairs.length > 0) {
        displayPairsCount = pairs.length;
      }
    }

    if (handCountEl) handCountEl.textContent = `${hand.length} TAŞ`;

    if (!hasOpened) {
      if (meldBadgeEl) {
        meldBadgeEl.style.display = 'flex';
        const label = meldBadgeEl.querySelector('.badge-label');
        if (label) label.textContent = 'PERLER:';
        if (meldScoreEl) meldScoreEl.textContent = `${displayMeldPoints} / ${minScore}`;
        if (displayMeldPoints >= minScore) {
          meldBadgeEl.classList.add('ready-to-open');
        } else {
          meldBadgeEl.classList.remove('ready-to-open');
        }
      }

      if (pairBadgeEl) {
        pairBadgeEl.style.display = 'flex';
        const label = pairBadgeEl.querySelector('.badge-label');
        if (label) label.textContent = 'ÇİFT:';
        if (pairScoreEl) pairScoreEl.textContent = `${displayPairsCount} / ${minPairs}`;
        if (displayPairsCount >= minPairs) {
          pairBadgeEl.classList.add('ready-to-open');
        } else {
          pairBadgeEl.classList.remove('ready-to-open');
        }
      }

      if (penaltyBadgeEl) penaltyBadgeEl.style.display = 'none';
    } else {
      // El açıldıktan sonra: Elde kalan sayı (Çift açıldıysa x2 olarak!) gösterilir
      if (meldBadgeEl) meldBadgeEl.style.display = 'none';
      if (pairBadgeEl) pairBadgeEl.style.display = 'none';

      let rawHandSum = 0;
      for (const t of hand) {
        if (t.isOkey) rawHandSum += (okeyInfo?.value || 0) + 101;
        else if (t.isFakeJoker) rawHandSum += (okeyInfo?.value || 0);
        else rawHandSum += (t.value || 0);
      }
      const openedDouble = !!(this.game.hasOpenedDouble && this.game.hasOpenedDouble[0]);
      const effectivePenalty = openedDouble ? (rawHandSum * 2) : rawHandSum;

      if (penaltyBadgeEl) {
        penaltyBadgeEl.style.display = 'flex';
        const pLabel = penaltyBadgeEl.querySelector('.badge-label');
        if (pLabel) pLabel.textContent = openedDouble ? 'EL (ÇİFT ×2):' : 'KALAN EL:';
        if (penaltyScoreEl) {
          penaltyScoreEl.textContent = openedDouble
            ? `${effectivePenalty} (${rawHandSum}×2)`
            : `${rawHandSum}`;
        }
      }
    }

    // 2. Seçili Taşların Puan Hesabı
    if (this.selectedTileIds && this.selectedTileIds.size >= 3) {
      const selected = hand.filter(t => this.selectedTileIds.has(t.id));
      const valRes = MeldValidator.validateMeld(selected, okeyInfo);
      let selSum = 0;
      for (const t of selected) {
        if (t.isFakeJoker) selSum += (okeyInfo?.value || 0);
        else selSum += (t.value || 0);
      }
      if (selectBadgeEl) {
        selectBadgeEl.style.display = 'flex';
        if (selectScoreEl) {
          selectScoreEl.textContent = valRes.valid ? `${selSum} (Geçerli ✓)` : `${selSum}`;
        }
      }
    } else {
      if (selectBadgeEl) selectBadgeEl.style.display = 'none';
    }
  }

  // ========================================================
  // 9. MASA KONTROLLERİ VE BUTONLAR
  // ========================================================
  bindTableControls() {
    const menuModal = document.getElementById('modal-table-menu');
    document.getElementById('btn-table-menu')?.addEventListener('click', () => {
      menuModal?.classList.add('open');
    });
    document.getElementById('btn-close-table-menu')?.addEventListener('click', () => {
      menuModal?.classList.remove('open');
    });

    document.getElementById('btn-menu-sound')?.addEventListener('click', () => {
      sound.enabled = !sound.enabled;
      this.showToast(`Ses: ${sound.enabled ? 'Açık' : 'Kapalı'}`);
    });

    document.getElementById('btn-menu-scoreboard')?.addEventListener('click', () => {
      menuModal?.classList.remove('open');
      this.openScoreboardModal();
    });

    document.getElementById('btn-menu-rewards')?.addEventListener('click', () => {
      menuModal?.classList.remove('open');
      document.getElementById('modal-rewards')?.classList.add('open');
    });

    document.getElementById('btn-menu-fullscreen')?.addEventListener('click', () => {
      menuModal?.classList.remove('open');
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else {
        if (document.exitFullscreen) document.exitFullscreen();
      }
    });

    document.getElementById('btn-menu-rules')?.addEventListener('click', () => {
      this.showAlertPopup('101 Okey Kuralları', '• El açmak için serilerin toplamı en az 101 puan olmalıdır.\n• Çift açmak için en az 5 çift gereklidir.\n• Katlamalı oyunda her açılış bir önceki açılıştan yüksek olmalıdır.\n• Taş işlemek veya okey almak için önce elinizi açmış olmalısınız.', '📜');
    });

    document.getElementById('btn-quick-leave-table')?.addEventListener('click', () => {
      this.leaveTableToLobby();
    });

    document.getElementById('btn-menu-leave')?.addEventListener('click', () => {
      menuModal?.classList.remove('open');
      this.leaveTableToLobby();
    });

    // Oda Sahibi: Boşlukları Botla Doldur ve Başlat (WS + Otomatik HTTP Yedek — Asla Takılmaz!)
    document.getElementById('btn-host-fill-bots')?.addEventListener('click', async () => {
      if (!this.currentRoom) return;
      const btnFill = document.getElementById('btn-host-fill-bots');
      const prevTxt = btnFill ? btnFill.textContent : '🤖 Botlarla Başlat';
      if (btnFill) {
        btnFill.disabled = true;
        btnFill.textContent = '⏳ Başlatılıyor...';
      }
      this.showToast('Boş koltuklar botlarla dolduruluyor ve oyun başlatılıyor...');

      const startViaHttp = async () => {
        try {
          const r = await fetch('/api/rooms/start', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': this.authToken ? `Bearer ${this.authToken}` : ''
            },
            body: JSON.stringify({ roomId: this.currentRoom.id })
          });
          const d = await r.json();
          if (d.success) {
            if (btnFill) { btnFill.style.display = 'none'; btnFill.disabled = false; btnFill.textContent = prevTxt; }
            if (d.seats) this.updateTableSeats(d.seats);
            if (d.gameState && !this.game) {
              this.applyServerGameState(d.gameState, 'round_start', d);
            } else if (!this.game) {
              this.startHumanMatch(d);
            }
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
              this.startHttpGameSyncFallback();
            }
          } else {
            this.showToast(d.reason || 'Oyun başlatılamadı.', true);
            if (btnFill) { btnFill.disabled = false; btnFill.textContent = prevTxt; }
          }
        } catch (e) {
          this.showToast('Sunucuya bağlanılamadı, tekrar deneyin.', true);
          if (btnFill) { btnFill.disabled = false; btnFill.textContent = prevTxt; }
        }
      };

      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({
          action: 'fill_bots_and_start',
          token: this.authToken,
          roomId: this.currentRoom.id,
          userId: this.currentUser ? this.currentUser.id : null
        }));
        // WS yanıtı 2.2 saniyede gelmezse otomatik olarak HTTP ile başlat (Plesk proxy koruması)
        if (this._fillBotsFallbackTimer) clearTimeout(this._fillBotsFallbackTimer);
        this._fillBotsFallbackTimer = setTimeout(() => {
          if (!this.game) startViaHttp();
        }, 2200);
      } else {
        await startViaHttp();
      }
    });

    // Masaya Oyuncu Davet Et Modalı
    document.getElementById('btn-table-invite')?.addEventListener('click', () => {
      this.openInviteModal();
    });

    // Taş Çekme
    document.getElementById('draw-pile')?.addEventListener('click', () => {
      if (this.game && this.game.activePlayer === 0 && !this.game.hasDrawn) {
        this.game.drawFromDeck(0);
      }
    });

    document.getElementById('discard-tray-3')?.addEventListener('click', () => {
      if (!this.game || this.game.activePlayer !== 0) return;
      const isDuz = this.game.rules?.gameType === 'duz' || this.currentRoom?.rules?.gameType === 'duz';
      if (!this.game.hasDrawn) {
        const res = this.game.drawFromDiscard(0);
        if (res && !res.success) this.showToast(res.reason, true);
      } else if (!isDuz && this.game.takenDiscardTile) {
        const res = this.game.returnTakenDiscard(0);
        if (res && res.success) {
          if (!res.pending) {
            this.selectedTileIds.clear();
            this.renderAll();
          }
        } else if (res && res.reason) {
          this.showToast(res.reason, true);
        }
      }
    });

    // Istaka Seri & Çift Diz
    document.getElementById('btn-sort-series')?.addEventListener('click', () => {
      sound.playClick();
      this.sortRackSeries();
    });

    document.getElementById('btn-sort-doubles')?.addEventListener('click', () => {
      sound.playClick();
      this.sortRackDoubles();
    });

    // Geri Al Butonu (Perleri veya Taşları Geri Toplama)
    document.getElementById('btn-revert-melds')?.addEventListener('click', () => {
      sound.playClick();
      this.handleRevertMelds();
    });

    // Sağ Hızlı Taş Atma Peronu ve Sağ Tepsi Yuvası
    const perch = document.getElementById('rack-discard-perch');
    perch?.addEventListener('click', () => {
      if (this.selectedTileIds.size === 1) {
        this.handleDiscard();
      } else {
        this.showToast('Lütfen önce atmak istediğiniz taşa tıklayın.');
      }
    });

    document.getElementById('discard-tray-0')?.addEventListener('click', () => {
      if (this.selectedTileIds.size === 1) {
        this.handleDiscard();
      } else {
        this.showToast('Lütfen önce atmak istediğiniz taşa tıklayın.');
      }
    });

    // Alt Aksiyon Butonları
    document.getElementById('btn-open-series')?.addEventListener('click', () => {
      this.handleOpenSeries();
    });

    document.getElementById('btn-open-doubles')?.addEventListener('click', () => {
      this.handleOpenDoubles();
    });

    document.getElementById('btn-lay-off')?.addEventListener('click', () => {
      this.handleLayOff();
    });

    document.getElementById('btn-auto-layoff')?.addEventListener('click', () => {
      this.handleAutoLayOff();
    });

    document.getElementById('btn-steal-okey')?.addEventListener('click', () => {
      this.handleStealOkey();
    });

    document.getElementById('btn-return-side-tile')?.addEventListener('click', () => {
      if (!this.game) return;
      const res = this.game.returnTakenDiscard(0);
      if (res && res.success) {
        if (!res.pending) {
          this.selectedTileIds.clear();
          this.renderAll();
        }
      } else {
        this.showToast(res?.reason || 'Geri verilecek taş yok.', true);
      }
    });

    document.getElementById('btn-finish-duz')?.addEventListener('click', () => {
      this.handleFinishDuz();
    });

    document.getElementById('btn-claim-gosterge')?.addEventListener('click', () => {
      if (!this.game) return;
      const res = this.game.claimIndicator(0);
      if (res && res.success) {
        if (!res.pending) {
          sound.playFanfare();
          this.showToast('Tebrikler! Gösterge yaptınız, rakiplerinizden 1 puan düşürüldü.');
          this.updateActionButtons();
        }
      } else {
        this.showToast(res ? res.reason : 'Gösterge elinizde bulunmuyor.', true);
      }
    });

    document.getElementById('btn-claim-indicator')?.addEventListener('click', () => {
      const res = this.game.claimIndicator(0);
      if (!res.success) this.showToast(res.reason, true);
    });

    document.getElementById('btn-discard')?.addEventListener('click', () => {
      this.handleDiscard();
    });

    // Skor Tablosu
    document.getElementById('btn-open-scoreboard')?.addEventListener('click', () => {
      this.openScoreboardModal();
    });
    document.getElementById('btn-close-scoreboard')?.addEventListener('click', () => {
      document.getElementById('modal-scoreboard')?.classList.remove('open');
    });

    document.getElementById('btn-next-round')?.addEventListener('click', () => {
      this.handleNextRoundRequest();
    });

    document.getElementById('btn-modal-leave-lobby')?.addEventListener('click', () => {
      document.getElementById('modal-scoreboard')?.classList.remove('open');
      this.leaveTableToLobby();
    });
  }

  // ========================================================
  // 10. CANLI SOHBET SİSTEMİ
  // ========================================================
  bindChatSystem() {
    const chatDrawer = document.getElementById('chat-drawer');
    const btnToggleChat = document.getElementById('btn-toggle-chat');
    const btnCloseChat = document.getElementById('btn-close-chat');

    btnToggleChat?.addEventListener('click', () => {
      chatDrawer?.classList.toggle('open');
    });

    document.getElementById('btn-top-chat')?.addEventListener('click', () => {
      chatDrawer?.classList.toggle('open');
    });

    btnCloseChat?.addEventListener('click', () => {
      chatDrawer?.classList.remove('open');
    });

    document.querySelectorAll('.quick-phrase-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const text = btn.textContent.trim();
        this.sendChatMessage(text);
      });
    });

    const chatInput = document.getElementById('chat-input');
    const submitChat = () => {
      const text = chatInput?.value.trim();
      if (text) {
        this.sendChatMessage(text);
        if (chatInput) chatInput.value = '';
      }
    };

    document.getElementById('chat-form')?.addEventListener('submit', e => {
      e.preventDefault();
      submitChat();
    });

    document.querySelector('#chat-form button')?.addEventListener('click', e => {
      e.preventDefault();
      submitChat();
    });

    chatInput?.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitChat();
      }
    });
  }

  sendChatMessage(message) {
    if (!message || !message.trim()) return;
    const now = Date.now();
    if (this.lastChatSentAt && now - this.lastChatSentAt < 1500) {
      this.showToast('Çok hızlı mesaj gönderiyorsunuz, lütfen biraz bekleyin.', true);
      return;
    }
    const cleanText = message.trim();
    if (this.lastChatText === cleanText && this.lastChatSentAt && now - this.lastChatSentAt < 5000) {
      this.showToast('Aynı mesajı art arda gönderemezsiniz.', true);
      return;
    }
    this.lastChatSentAt = now;
    this.lastChatText = cleanText;

    const sender = this.currentUser?.username || 'Siz';
    const msgId = 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
    this.sentMessageIds = this.sentMessageIds || new Set();
    this.sentMessageIds.add(msgId);

    // 1. Gönderen tarafında anında göster (Sıfır gecikme, kaybolmaz)
    this.addChatMessage(sender, cleanText);
    this.showChatBubble(sender, cleanText, 0);

    // 2. Canlı sunucuya ve odadaki diğer oyunculara WebSocket ile ilet; WS kopuksa HTTP /api/rooms/chat ile %100 ilet!
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({
        action: 'send_chat',
        sender,
        message: cleanText,
        msgId,
        roomId: this.currentRoom?.id || 'LAL2Y6'
      }));
    } else if (this.authToken && this.currentRoom?.id) {
      fetch('/api/rooms/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
        body: JSON.stringify({
          roomId: this.currentRoom.id,
          message: cleanText,
          msgId
        })
      }).catch(() => {});
    }

    // 3. Bot antrenman masasındaysak botlardan biri doğal karşılık versin
    if (this.currentRoom?.rules?.opponentType === 'bots') {
      const randomSeat = [1, 2, 3][Math.floor(Math.random() * 3)];
      const botName = (this.game?.players?.[randomSeat]?.name) || (randomSeat === 1 ? 'Doğan Yıldız' : randomSeat === 2 ? 'Nur Kaya' : 'Ebru Uçar');
      const botReplies = [
        'İyi oyunlar! 😊',
        'Bol şans!',
        'Hadi bakalım, güzel bir el olsun.',
        'Okey bende :)',
        'Tebrikler!',
        'Seri dizdim bekliyorum 👍'
      ];
      setTimeout(() => {
        if (!this.currentRoom) return;
        const randomReply = botReplies[Math.floor(Math.random() * botReplies.length)];
        this.addChatMessage(botName, randomReply);
        this.showChatBubble(botName, randomReply, randomSeat);
      }, 1400);
    }
  }

  addChatMessage(sender, message) {
    const container = document.getElementById('chat-messages');
    if (!container) return;
    const msgEl = document.createElement('div');
    msgEl.className = 'chat-msg';
    msgEl.innerHTML = `<span class="sender">${sender}:</span> <span class="text">${message}</span>`;
    container.appendChild(msgEl);
    container.scrollTop = container.scrollHeight;
  }

  showChatBubble(playerName, message, explicitSeatIdx = null) {
    let seatIdx = explicitSeatIdx;
    if (seatIdx === null || seatIdx === undefined) {
      if (playerName === 'Siz' || (this.currentUser && playerName === this.currentUser.username)) {
        seatIdx = 0;
      } else {
        // Aktif oyundaki veya odadaki gerçek isimden koltuk indeksini dinamik bul
        if (this.game && this.game.players) {
          const found = this.game.players.findIndex(p => p && p.name === playerName);
          if (found !== -1) seatIdx = found;
        }
        if ((seatIdx === null || seatIdx === undefined) && this.roomSeats) {
          const foundR = this.roomSeats.findIndex(p => p && p.name === playerName);
          if (foundR !== -1) seatIdx = foundR;
        }
        if (seatIdx === null || seatIdx === undefined) {
          const seatMap = { 'Doğan Yıldız': 1, 'Nur Kaya': 2, 'Ebru Uçar': 3 };
          seatIdx = seatMap[playerName] !== undefined ? seatMap[playerName] : 1;
        }
      }
    }

    const bubble = document.getElementById(`speech-bubble-${seatIdx}`);
    if (bubble) {
      bubble.textContent = message;
      bubble.classList.add('show');
      clearTimeout(bubble._hideTimer);
      bubble._hideTimer = setTimeout(() => bubble.classList.remove('show'), 3500);
    }
  }

  // ========================================================
  // 11. RENDER FONKSİYONLARI VE SIKI ISTAKA DİZİLİMİ
  // ========================================================
  renderAll(animateDeal = false) {
    this.renderRack(animateDeal);
    this.renderTablePiles();
    this.renderTableMelds();
    this.updateActivePlayer();
    this.updatePlayerStatuses();
    this.updateActionButtons();
    this.calculateHandPoints();
    this.updateActionButtons();
  }

  ensureRackSlots() {
    const hand = (this.game && this.game.hands[0]) ? this.game.hands[0] : [];
    if (!Array.isArray(this.rackSlots) || this.rackSlots.length !== 28) {
      this.rackSlots = Array(28).fill(null);
      hand.forEach((tile, i) => {
        if (i < 28) this.rackSlots[i] = tile;
      });
      return;
    }

    const handMap = new Map(hand.map(t => [t.id, t]));
    const seenIds = new Set();
    for (let i = 0; i < 28; i++) {
      const cur = this.rackSlots[i];
      if (cur && handMap.has(cur.id) && !seenIds.has(cur.id)) {
        this.rackSlots[i] = handMap.get(cur.id);
        seenIds.add(cur.id);
      } else {
        this.rackSlots[i] = null;
      }
    }

    for (const tile of hand) {
      if (!seenIds.has(tile.id)) {
        const emptyIdx = this.rackSlots.findIndex(s => s === null);
        if (emptyIdx !== -1) {
          this.rackSlots[emptyIdx] = tile;
          seenIds.add(tile.id);
        }
      }
    }
  }

  syncHandsFromSlots() {
    if (!this.rackSlots || !this.game) return;
    // Tekrarlanan ID'leri temizle ve sunucu otoriteli elde asla taş kaybına izin verme
    const seen = new Set();
    const cleanOrdered = [];
    for (let i = 0; i < this.rackSlots.length; i++) {
      const t = this.rackSlots[i];
      if (t && !seen.has(t.id)) {
        seen.add(t.id);
        cleanOrdered.push(t);
      } else if (t) {
        this.rackSlots[i] = null;
      }
    }
    if (this.isServerAuthoritative && Array.isArray(this._lastServerHand)) {
      for (const srvTile of this._lastServerHand) {
        if (srvTile && !seen.has(srvTile.id)) {
          const emptyIdx = this.rackSlots.findIndex(s => s === null);
          if (emptyIdx !== -1) this.rackSlots[emptyIdx] = srvTile;
          seen.add(srvTile.id);
          cleanOrdered.push(srvTile);
        }
      }
    }
    this.game.hands[0] = cleanOrdered;
    this.calculateHandPoints();
    this.updateActionButtons();
  }

  renderRack(animateDeal = false) {
    const rack1 = document.getElementById('rack-row-1');
    const rack2 = document.getElementById('rack-row-2');
    if (!rack1 || !rack2) return;
    rack1.innerHTML = '';
    rack2.innerHTML = '';

    this.ensureRackSlots();
    const rackEval = this.evaluateRackMelds();
    const validIds = rackEval.validTileIds || new Set();

    // 101 Okey: Masada açılan per veya çift varsa (elini açmamış olsan bile!) işlek taşları altında ▲ ile net göster!
    const islekIds = new Set();
    const isDuzMode = this.game?.rules?.gameType === 'duz';
    const okeyInfo = this.game?.deck?.okeyInfo;
    if (!isDuzMode && okeyInfo) {
      const tableMelds = this.game?.tableMelds || [];
      const handTiles = (this.game?.hands?.[0] || []).filter(Boolean);
      if (tableMelds.length > 0) {
        for (const t of handTiles) {
          if (t.isOkey) continue;
          if (MeldValidator.isTilePlayableOnTable(t, tableMelds, okeyInfo)) {
            islekIds.add(t.id);
          } else if (tableMelds.some(m => MeldValidator.canStealOkey(t, m, okeyInfo).canSteal)) {
            islekIds.add(t.id);
          }
        }
      }
      const anyPairOpened = Array.isArray(this.game?.hasOpenedDouble) && this.game.hasOpenedDouble.some(Boolean);
      if (anyPairOpened && this.botHelper && handTiles.length >= 2) {
        const pairs = this.botHelper.findPairs(handTiles, okeyInfo) || [];
        for (const pair of pairs) {
          for (const pt of pair) {
            if (pt && !pt.isOkey) islekIds.add(pt.id);
          }
        }
      }
    }

    for (let slotIdx = 0; slotIdx < 28; slotIdx++) {
      const tile = this.rackSlots[slotIdx];
      const slotEl = document.createElement('div');
      slotEl.className = 'rack-slot';
      slotEl.dataset.slotIndex = slotIdx;

      if (tile) {
        const tileEl = this.createTileElement(tile);
        tileEl.dataset.slotIndex = slotIdx;
        tileEl.dataset.tileId = tile.id;

        // Istakada geçerli per/seri oluşturan taşlar yeşil parlar
        if (validIds.has(tile.id)) {
          tileEl.classList.add('in-valid-meld');
        }

        // El açıldıktan sonra masaya (kendine veya başkasına) işlek taş işareti
        if (islekIds.has(tile.id)) {
          tileEl.classList.add('is-islek');
          tileEl.title = 'İşlek Taş — Masadaki pere/çifte işlenebilir';
          const islekMark = document.createElement('span');
          islekMark.className = 'tile-islek-mark';
          islekMark.textContent = '▲';
          tileEl.appendChild(islekMark);
        }


        if (this.selectedTileIds.has(tile.id)) {
          tileEl.classList.add('selected');
        }

        if (animateDeal) {
          tileEl.classList.add('dealing');
          tileEl.style.setProperty('--delay', slotIdx % 14);
        }

        this.bindTileDragEvents(tileEl, tile, slotIdx);
        slotEl.appendChild(tileEl);
      } else {
        slotEl.classList.add('empty');
      }

      // Slot Tıklama ile Kolay Taşıma (Boş slota tıklayınca seçili taşları buraya taşı)
      slotEl.addEventListener('click', e => {
        if (e.target.closest('.tile')) return; // Taşın kendi tıklaması bindTileDragEvents içinde
        if (this.selectedTileIds.size > 0) {
          const selIds = Array.from(this.selectedTileIds);
          let targetIdx = slotIdx;
          for (const sId of selIds) {
            const srcIdx = this.rackSlots.findIndex(t => t && t.id === sId);
            if (srcIdx !== -1 && targetIdx < 28) {
              const destTile = this.rackSlots[targetIdx];
              this.rackSlots[targetIdx] = this.rackSlots[srcIdx];
              this.rackSlots[srcIdx] = destTile;
              targetIdx++;
            }
          }
          this.selectedTileIds.clear();
          this.syncHandsFromSlots();
          this.renderRack();
          sound.playClick();
        }
      });

      if (slotIdx < 14) {
        rack1.appendChild(slotEl);
      } else {
        rack2.appendChild(slotEl);
      }
    }

    this.calculateHandPoints();
    this.updateActionButtons();
  }

  // ========================================================
  // 12. SÜRÜKLE & BIRAK ETKİLEŞİM SİSTEMİ
  // ========================================================
  bindTileDragEvents(tileEl, tile, slotIndex) {
    let startX = 0, startY = 0, hasMoved = false, ghostEl = null;

    const onPointerDown = e => {
      if (e.button !== undefined && e.button !== 0) return;
      startX = e.clientX;
      startY = e.clientY;
      hasMoved = false;

      const onPointerMove = moveEvent => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;

        if (!hasMoved && Math.hypot(dx, dy) > 5) {
          hasMoved = true;
          ghostEl = this.createTileElement(tile);
          ghostEl.className = `tile ${tile.color} dragging-ghost`;
          ghostEl.style.position = 'fixed';
          ghostEl.style.left = `${moveEvent.clientX - 28}px`;
          ghostEl.style.top = `${moveEvent.clientY - 35}px`;
          ghostEl.style.pointerEvents = 'none';
          ghostEl.style.zIndex = '99999';
          document.body.appendChild(ghostEl);

          tileEl.classList.add('source-dragging');
        }

        if (hasMoved && ghostEl) {
          ghostEl.style.left = `${moveEvent.clientX - 28}px`;
          ghostEl.style.top = `${moveEvent.clientY - 35}px`;
          this.updateDragHoverEffects(moveEvent.clientX, moveEvent.clientY);
        }
      };

      const onPointerUp = upEvent => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);

        this.clearDragHoverEffects();

        if (ghostEl) {
          ghostEl.remove();
          ghostEl = null;
        }
        tileEl.classList.remove('source-dragging');

        if (hasMoved) {
          this.handleTileDrop(tile, slotIndex, upEvent.clientX, upEvent.clientY);
        } else {
          sound.playClick();
          // Taş Tıklama: Çoklu taş seçimi (Per veya Çift açmak için 3, 4, 5, 10 taş seçebilme)
          if (this.selectedTileIds.has(tile.id)) {
            this.selectedTileIds.delete(tile.id);
          } else {
            this.selectedTileIds.add(tile.id);
          }
          this.renderRack();
          this.updateActionButtons();
        }
      };

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    };

    tileEl.addEventListener('pointerdown', onPointerDown);
  }

  handleTileDrop(tile, sourceSlotIndex, clientX, clientY) {
    const targetEl = document.elementFromPoint(clientX, clientY);
    if (!targetEl) return;

    // 1. Istaka Yuvası (İstediğin gibi serbest dizme ve takas - Manyetik Yakalama)
    let slotEl = targetEl.closest('.rack-slot');
    if (!slotEl) {
      const rackContainer = targetEl.closest('.rack, .rack-container, #rack-row-1, #rack-row-2');
      if (rackContainer) {
        const allSlots = Array.from(document.querySelectorAll('.rack-slot'));
        let closestSlot = null;
        let minDist = Infinity;
        for (const s of allSlots) {
          const rect = s.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const dist = Math.hypot(clientX - cx, clientY - cy);
          if (dist < minDist) {
            minDist = dist;
            closestSlot = s;
          }
        }
        if (closestSlot && minDist < 90) {
          slotEl = closestSlot;
        }
      }
    }

    if (slotEl) {
      const targetSlotIndex = parseInt(slotEl.dataset.slotIndex, 10);
      if (targetSlotIndex !== sourceSlotIndex) {
        // Taşı eski yuvasından al; hedef doluysa yer değiştirmek yerine komşu taşları kaydırarak yanına ekle!
        this.rackSlots[sourceSlotIndex] = null;
        if (!this.rackSlots[targetSlotIndex]) {
          this.rackSlots[targetSlotIndex] = tile;
        } else {
          const rowStart = targetSlotIndex < 14 ? 0 : 14;
          const rowEnd = rowStart + 13;

          // Aynı satırda önce sağa, sonra sola en yakın boş yuvayı ara
          let rightEmpty = -1;
          for (let i = targetSlotIndex + 1; i <= rowEnd; i++) {
            if (!this.rackSlots[i]) { rightEmpty = i; break; }
          }
          let leftEmpty = -1;
          for (let i = targetSlotIndex - 1; i >= rowStart; i--) {
            if (!this.rackSlots[i]) { leftEmpty = i; break; }
          }

          let chosenEmpty = -1;
          if (rightEmpty !== -1 && leftEmpty !== -1) {
            chosenEmpty = (rightEmpty - targetSlotIndex) <= (targetSlotIndex - leftEmpty) ? rightEmpty : leftEmpty;
          } else if (rightEmpty !== -1) {
            chosenEmpty = rightEmpty;
          } else if (leftEmpty !== -1) {
            chosenEmpty = leftEmpty;
          }

          if (chosenEmpty > targetSlotIndex) {
            for (let i = chosenEmpty; i > targetSlotIndex; i--) {
              this.rackSlots[i] = this.rackSlots[i - 1];
            }
            this.rackSlots[targetSlotIndex] = tile;
          } else if (chosenEmpty !== -1 && chosenEmpty < targetSlotIndex) {
            for (let i = chosenEmpty; i < targetSlotIndex; i++) {
              this.rackSlots[i] = this.rackSlots[i + 1];
            }
            this.rackSlots[targetSlotIndex] = tile;
          } else {
            // Satır tamamen doluysa diğer satırdaki ilk boş yuvaya kaydır
            const anyEmpty = this.rackSlots.findIndex(s => s === null);
            if (anyEmpty !== -1) {
              this.rackSlots[anyEmpty] = this.rackSlots[targetSlotIndex];
              this.rackSlots[targetSlotIndex] = tile;
            } else {
              this.rackSlots[sourceSlotIndex] = this.rackSlots[targetSlotIndex];
              this.rackSlots[targetSlotIndex] = tile;
            }
          }
        }
        this.syncHandsFromSlots();
        this.renderRack();
        sound.playClick();
      }
      return;
    }

    // 1.5 Sol Taş Tepsisi (101 Okey: Yandan alınan taşı sürükleyip geri bırakma!)
    const discardSlot3 = targetEl.closest('#discard-slot-3, #discard-tray-3');
    if (discardSlot3) {
      const isDuz = this.game.rules?.gameType === 'duz' || this.currentRoom?.rules?.gameType === 'duz';
      if (this.game.activePlayer !== 0) {
        this.showToast('Sıra sizde değil!', true);
        return;
      }
      if (!isDuz && this.game.takenDiscardTile) {
        if (tile.id !== this.game.takenDiscardTile.id) {
          this.showToast('Sadece soldan aldığınız taşı geri bırakabilirsiniz! ("Yandan Geri Ver" butonunu da kullanabilirsiniz.)', true);
          return;
        }
        const res = this.game.returnTakenDiscard(0);
        if (res && res.success) {
          if (!res.pending) {
            this.rackSlots[sourceSlotIndex] = null;
            this.selectedTileIds.clear();
            this.syncHandsFromSlots();
            this.renderAll();
          }
        } else if (res && res.reason) {
          this.showToast(res.reason, true);
        }
      }
      return;
    }

    // 2. Sağ Taş Atma Tepsisi veya Sağ Peron Yuvası
    const discardSlot0 = targetEl.closest('#discard-slot-0, #discard-tray-0, #rack-discard-perch, .discard-perch-slot');
    if (discardSlot0) {
      if (this.game.activePlayer !== 0) {
        this.showToast('Sıra sizde değil!', true);
        return;
      }
      if (!this.game.hasDrawn) {
        this.showToast('Önce desteden veya soldan taş çekmelisiniz!', true);
        return;
      }
      const res = this.game.discardTile(0, tile.id);
      if (!res.success) {
        this.showToast(res.reason, true);
      } else if (!res.pending) {
        this.rackSlots[sourceSlotIndex] = null;
        this.syncHandsFromSlots();
      }
      return;
    }

    // 3. Masadaki Per
    const meldEl = targetEl.closest('.table-meld');
    if (meldEl && meldEl.dataset.meldIndex !== undefined) {
      const meldIdx = parseInt(meldEl.dataset.meldIndex, 10);
      const targetMeld = this.game.tableMelds[meldIdx];

      if (!targetMeld) return;

      if (!this.game.hasOpenedSeries[0] && !this.game.hasOpenedDouble[0]) {
        this.showToast('Masaya taş işlemek veya Okey almak için önce elinizi açmalısınız!', true);
        return;
      }

      const canSteal = MeldValidator.canStealOkey(tile, targetMeld, this.game.deck.okeyInfo);
      if (canSteal.canSteal) {
        const res = this.game.stealOkey(0, tile.id, meldIdx);
        if (res.success) {
          if (!res.pending) {
            this.rackSlots[sourceSlotIndex] = canSteal.okeyTile;
            this.syncHandsFromSlots();
            this.renderAll();
            this.showToast('Masadaki Okeyi aldınız!');
            sound.playMeld();
          }
          return;
        }
      }

      const canLay = MeldValidator.canLayOffTile(tile, targetMeld, this.game.deck.okeyInfo);
      if (canLay.canLayOff) {
        const res = this.game.layOffTile(0, tile.id, meldIdx);
        if (res.success) {
          if (!res.pending) {
            this.rackSlots[sourceSlotIndex] = null;
            this.syncHandsFromSlots();
            this.renderAll();
            this.showToast('Taşı masaya işlediniz!');
            sound.playClick();
          }
          return;
        } else {
          this.showToast(res.reason, true);
        }
      } else {
        this.showToast('Bu taş seçilen pere işlenemez.', true);
      }
      return;
    }

    // 4. Masanın Ortası (El Açma)
    const centerBoard = targetEl.closest('#table-melds-container');
    if (centerBoard) {
      this.handleOpenSeries();
      return;
    }

    this.renderRack();
  }

  updateDragHoverEffects(clientX, clientY) {
    this.clearDragHoverEffects();
    const targetEl = document.elementFromPoint(clientX, clientY);
    if (!targetEl) return;

    const slotEl = targetEl.closest('.rack-slot');
    if (slotEl) {
      slotEl.classList.add('drag-over');
      return;
    }

    const discard0 = targetEl.closest('#discard-slot-0, #discard-tray-0, #rack-discard-perch');
    if (discard0) {
      discard0.classList.add('drag-over-discard');
      return;
    }

    const meldEl = targetEl.closest('.table-meld');
    if (meldEl) {
      meldEl.classList.add('drag-over-meld');
      return;
    }

    const centerBoard = targetEl.closest('#table-melds-container');
    if (centerBoard) {
      centerBoard.classList.add('drag-over-board');
    }
  }

  clearDragHoverEffects() {
    document.querySelectorAll('.drag-over, .drag-over-discard, .drag-over-meld, .drag-over-board')
      .forEach(el => el.classList.remove('drag-over', 'drag-over-discard', 'drag-over-meld', 'drag-over-board'));
  }

  bindTableDrawDrag() {
    const drawPile = document.getElementById('draw-pile');
    const discardSlot3 = document.getElementById('discard-tray-3');

    if (drawPile) {
      this.bindDragSource(drawPile, () => {
        if (this.game && this.game.activePlayer === 0 && !this.game.hasDrawn) {
          return { type: 'deck' };
        }
        return null;
      });
    }

    if (discardSlot3) {
      this.bindDragSource(discardSlot3, () => {
        if (this.game && this.game.activePlayer === 0 && !this.game.hasDrawn) {
          const leftPile = this.game.discardPiles[3];
          if (leftPile && leftPile.length > 0) {
            return { type: 'discard', tile: leftPile[leftPile.length - 1] };
          }
        }
        return null;
      });
    }
  }

  bindDragSource(sourceEl, getDragData) {
    let startX = 0, startY = 0, hasMoved = false, ghostEl = null;

    sourceEl.addEventListener('pointerdown', e => {
      if (e.button !== undefined && e.button !== 0) return;
      const dragData = getDragData();
      if (!dragData) return;

      startX = e.clientX;
      startY = e.clientY;
      hasMoved = false;

      const onPointerMove = moveEvent => {
        if (!hasMoved && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > 6) {
          hasMoved = true;
          ghostEl = document.createElement('div');
          ghostEl.className = 'flying-tile-wrapper';
          ghostEl.style.position = 'fixed';
          ghostEl.style.left = `${moveEvent.clientX - 28}px`;
          ghostEl.style.top = `${moveEvent.clientY - 35}px`;
          ghostEl.style.pointerEvents = 'none';
          ghostEl.style.zIndex = '99999';

          if (dragData.type === 'deck') {
            const back = document.createElement('div');
            back.className = 'tile-back';
            ghostEl.appendChild(back);
          } else {
            ghostEl.appendChild(this.createTileElement(dragData.tile));
          }
          document.body.appendChild(ghostEl);
        }

        if (hasMoved && ghostEl) {
          ghostEl.style.left = `${moveEvent.clientX - 28}px`;
          ghostEl.style.top = `${moveEvent.clientY - 35}px`;

          const targetEl = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
          const rack = targetEl?.closest('.rack');
          if (rack) document.querySelector('.rack')?.classList.add('drag-over');
          else document.querySelector('.rack')?.classList.remove('drag-over');
        }
      };

      const onPointerUp = upEvent => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);

        document.querySelector('.rack')?.classList.remove('drag-over');
        if (ghostEl) {
          ghostEl.remove();
          ghostEl = null;
        }

        if (hasMoved) {
          const targetEl = document.elementFromPoint(upEvent.clientX, upEvent.clientY);
          const rack = targetEl?.closest('.rack, .rack-slot');
          if (rack) {
            if (dragData.type === 'deck') {
              this.game.drawFromDeck(0);
            } else {
              const res = this.game.drawFromDiscard(0);
              if (!res.success) this.showToast(res.reason, true);
            }
          }
        }
      };

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    });
  }

  // ========================================================
  // 13. YARDIMCI GÖRSELLEŞTİRME VE DUYARLILIK
  // ========================================================
  bindMobileScaling() {
    let lastRackScale = '';
    let lastBoardScale = '';
    let resizeTimer = null;

    const adjustScale = () => {
      const w = window.innerWidth;
      const h = window.innerHeight - 50;
      if (w <= 0 || h <= 0) return;

      const isMobile = w <= 960 || h <= 540;
      let rackScale;
      let boardScale;

      if (isMobile) {
        // Mobilde Seri Diz/Çift Diz ıstakanın üstüne alındığı için ıstaka ekran genişliğinden tam yararlanır
        rackScale = Math.min(0.90, (w - 16) / 995, (h * 0.42) / 225);
        boardScale = Math.min(0.74, (w - 140) / 860, (h * 0.40) / 250);
        rackScale = Math.max(0.45, rackScale);
        boardScale = Math.max(0.42, boardScale);
      } else {
        // Masaüstünde (1366px, 1920px, 2K) büyük, net ve doyurucu görünüm
        rackScale = Math.min(1.28, (w - 48) / 860, (h * 0.42) / 200);
        boardScale = Math.min(1.22, (w - 140) / 820, (h * 0.56) / 290);
        rackScale = Math.max(0.82, rackScale);
        boardScale = Math.max(0.82, boardScale);
      }

      const rStr = rackScale.toFixed(2);
      const bStr = boardScale.toFixed(2);
      if (rStr !== lastRackScale) {
        lastRackScale = rStr;
        document.documentElement.style.setProperty('--rack-scale', rStr);
      }
      if (bStr !== lastBoardScale) {
        lastBoardScale = bStr;
        document.documentElement.style.setProperty('--board-scale', bStr);
      }

      const isPortrait = window.innerHeight > window.innerWidth && window.innerWidth < 900;
      const rotatePrompt = document.getElementById('rotate-prompt');
      if (rotatePrompt && !this.dismissedRotate) {
        const nextDisplay = isPortrait ? 'flex' : 'none';
        if (rotatePrompt.style.display !== nextDisplay) {
          rotatePrompt.style.display = nextDisplay;
        }
      }
    };

    const debouncedAdjust = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        requestAnimationFrame(adjustScale);
      }, 120);
    };

    window.addEventListener('resize', debouncedAdjust, { passive: true });
    window.addEventListener('orientationchange', () => setTimeout(adjustScale, 250), { passive: true });
    adjustScale();

    document.getElementById('btn-force-landscape')?.addEventListener('click', async () => {
      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
        if (screen.orientation && screen.orientation.lock) {
          await screen.orientation.lock('landscape');
        }
        const rotatePrompt = document.getElementById('rotate-prompt');
        if (rotatePrompt) rotatePrompt.style.display = 'none';
      } catch (e) {
        this.showToast('Lütfen telefonunuzu elinizle yatay konuma çevirin! 📱');
      }
    });

    document.getElementById('btn-dismiss-rotate')?.addEventListener('click', () => {
      this.dismissedRotate = true;
      const rotatePrompt = document.getElementById('rotate-prompt');
      if (rotatePrompt) rotatePrompt.style.display = 'none';
    });
  }

  bindFullscreen() {
    const toggleFS = () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else {
        if (document.exitFullscreen) document.exitFullscreen();
      }
    };

    document.getElementById('btn-fullscreen-lobby')?.addEventListener('click', toggleFS);
    document.getElementById('btn-fullscreen-table')?.addEventListener('click', toggleFS);
  }

  renderTablePiles() {
    const deckCountEl = document.getElementById('deck-count');
    if (deckCountEl) deckCountEl.textContent = `${this.game.deck.remainingCount} Taş`;

    const indWrap = document.getElementById('indicator-tile-slot');
    if (indWrap) {
      indWrap.innerHTML = '';
      if (this.game.deck.indicatorTile) {
        indWrap.appendChild(this.createTileElement(this.game.deck.indicatorTile));
      }
    }

    // Masa Ortasında Okey Taşı Önizlemesi
    const okeySlot = document.getElementById('okey-tile-slot');
    if (okeySlot && this.game.deck?.okeyInfo) {
      okeySlot.innerHTML = '';
      const okeyPreviewTile = {
        color: this.game.deck.okeyInfo.color,
        value: this.game.deck.okeyInfo.value,
        isOkey: false,
        isFakeJoker: false
      };
      okeySlot.appendChild(this.createTileElement(okeyPreviewTile));
    }

    // Masa Ortasında Açma Barajı Kutusu (Katlamalı / Klasik 101)
    const threshScoreEl = document.getElementById('table-threshold-score');
    const threshPairsEl = document.getElementById('table-threshold-pairs');
    if (threshScoreEl) threshScoreEl.textContent = this.game.currentMinScore || 101;
    if (threshPairsEl) threshPairsEl.textContent = `${this.game.currentMinPairs || 5} Çift`;

    for (let p = 0; p < 4; p++) {
      const slot = document.getElementById(`discard-slot-${p}`);
      if (slot) {
        slot.innerHTML = '';
        const pile = this.game.discardPiles[p];
        if (pile && pile.length > 0) {
          slot.appendChild(this.createTileElement(pile[pile.length - 1]));
        }
      }
    }
  }

  renderTableMelds() {
    const unifiedEl = document.getElementById('unified-table-melds');
    if (unifiedEl) unifiedEl.innerHTML = '';

    // Geriye dönük uyumluluk: eski zone-melds varsa temizle
    for (let p = 0; p < 4; p++) {
      const zEl = document.getElementById(`zone-melds-${p}`);
      if (zEl) zEl.innerHTML = '';
    }

    // Masada açılan tüm serileri gerçek masadaki gibi tek parça orta çuhaya diz
    (this.game.tableMelds || []).forEach((meld, idx) => {
      const meldDiv = document.createElement('div');
      meldDiv.className = 'table-meld';
      meldDiv.dataset.meldIndex = idx;
      if (this.selectedTableMeldIndex === idx) meldDiv.classList.add('selected');

      meld.forEach(tile => meldDiv.appendChild(this.createTileElement(tile, true)));

      meldDiv.addEventListener('click', () => {
        sound.playClick();
        if (this.selectedTableMeldIndex === idx) this.selectedTableMeldIndex = null;
        else this.selectedTableMeldIndex = idx;
        this.renderTableMelds();
        this.updateActionButtons();
      });

      if (unifiedEl) {
        unifiedEl.appendChild(meldDiv);
      } else {
        const pIdx = (meld.playerIndex !== undefined) ? meld.playerIndex : 0;
        const targetZone = document.getElementById(`zone-melds-${pIdx}`) || document.getElementById('zone-melds-0');
        if (targetZone) targetZone.appendChild(meldDiv);
      }
    });

    // Masada açılan tüm çiftleri de aynı orta çuhaya diz
    (this.game.tableDoubles || []).forEach((pair, idx) => {
      const pairDiv = document.createElement('div');
      pairDiv.className = 'table-meld table-double-meld';
      pairDiv.dataset.doubleIndex = idx;
      pair.forEach(tile => pairDiv.appendChild(this.createTileElement(tile, true)));

      if (unifiedEl) {
        unifiedEl.appendChild(pairDiv);
      } else {
        const pIdx = (pair.playerIndex !== undefined) ? pair.playerIndex : 0;
        const targetZone = document.getElementById(`zone-melds-${pIdx}`) || document.getElementById('zone-melds-0');
        if (targetZone) targetZone.appendChild(pairDiv);
      }
    });
  }

  createTileElement(tile) {
    const el = document.createElement('div');
    el.className = `tile ${tile.color}`;
    if (tile.isOkey) el.classList.add('is-okey');
    if (tile.isFakeJoker) el.classList.add('is-fake');

    if (tile.isFakeJoker) {
      // Sahte Okey Simgesi: "SAHTE" yazmak yerine özgün Türk okeyi çiçek/yıldız rozeti (✦)
      const symEl = document.createElement('span');
      symEl.className = 'tile-fake-symbol';
      symEl.textContent = '✦';
      el.appendChild(symEl);
    } else {
      const numEl = document.createElement('span');
      numEl.className = 'tile-number';
      numEl.textContent = tile.value;

      const dotEl = document.createElement('span');
      dotEl.className = 'tile-dot';

      el.appendChild(numEl);
      el.appendChild(dotEl);
    }

    return el;
  }

  updateActivePlayer() {
    const active = this.game.activePlayer;
    const activePlayerName = this.game.players[active].name;
    const hasDrawn = this.game.hasDrawn;

    for (let i = 0; i < 4; i++) {
      const seatEl = document.getElementById(`seat-${i}`);
      if (seatEl) {
        if (i === active) seatEl.classList.add('active');
        else seatEl.classList.remove('active');
      }

      const dirSlot = document.getElementById(`turn-dir-${i}`);
      if (dirSlot) {
        if (i === active) dirSlot.classList.add('active');
        else dirSlot.classList.remove('active');
      }

      const pill = document.getElementById(`seat-turn-${i}`);
      if (pill) {
        if (i === active) {
          pill.style.display = 'inline-block';
          pill.textContent = 'Sırada';
        } else {
          pill.style.display = 'none';
        }
      }
    }

    const centerPill = document.getElementById('turn-center-pill');
    const titleEl = document.getElementById('turn-title');
    const subEl = document.getElementById('turn-subtitle');
    const drawPile = document.getElementById('draw-pile');

    const trayLeft = document.getElementById('discard-tray-3');
    const trayRight = document.getElementById('discard-tray-0');
    const isDuz = this.game?.rules?.gameType === 'duz' || this.currentRoom?.rules?.gameType === 'duz';

    if (active === 0) {
      if (centerPill) centerPill.className = 'turn-center-pill your-turn';
      if (!hasDrawn) {
        if (subEl) subEl.textContent = 'Desteden veya soldaki tepsiden taş çekin';
        if (drawPile) drawPile.classList.add('can-draw');
        if (trayLeft) trayLeft.classList.add('can-draw');
        if (trayRight) trayRight.classList.remove('can-discard-target');
        const hint = document.getElementById('player-turn-hint');
        if (hint) hint.textContent = 'SIRA SİZDE! Desteden veya soldan taş çekin';
      } else {
        if (subEl) subEl.textContent = isDuz ? 'Taşınızı sağa atın veya eliniz bittiyse Eli Bitir\'e basın' : 'Elinizi açın, taş işleyin veya sağa taş atın';
        if (drawPile) drawPile.classList.remove('can-draw');
        if (trayLeft) trayLeft.classList.remove('can-draw');
        if (trayRight) trayRight.classList.add('can-discard-target');
        const hint = document.getElementById('player-turn-hint');
        if (hint) hint.textContent = isDuz ? 'SIRA SİZDE! Sağa taş atın veya Eli Bitirin' : 'SIRA SİZDE! Elinizi açın veya sağa taş atın';
      }
    } else {
      if (centerPill) centerPill.className = 'turn-center-pill bot-turn';
      if (titleEl) titleEl.textContent = `SIRA: ${activePlayerName.toUpperCase()}`;
      if (subEl) subEl.textContent = 'Düşünüyor...';
      if (drawPile) drawPile.classList.remove('can-draw');
      if (trayLeft) trayLeft.classList.remove('can-draw');
      if (trayRight) trayRight.classList.remove('can-discard-target');
    }
  }

  showSeatAction(seatIndex, message) {
    const badge = document.getElementById(`seat-float-${seatIndex}`);
    if (badge) {
      badge.textContent = message;
      badge.classList.remove('show');
      void badge.offsetWidth;
      badge.classList.add('show');
      setTimeout(() => badge.classList.remove('show'), 1500);
    }
  }

  animateTileFlight({ fromEl, toEl, tileData, isTileBack = false, duration = 440, onComplete }) {
    if (!fromEl || !toEl) {
      if (onComplete) onComplete();
      return;
    }

    const surface = document.querySelector('.table-surface');
    if (!surface) {
      if (onComplete) onComplete();
      return;
    }

    const surfRect = surface.getBoundingClientRect();
    const fromRect = fromEl.getBoundingClientRect();
    const toRect = toEl.getBoundingClientRect();

    const halfW = 28;
    const halfH = 35;

    const startX = fromRect.left - surfRect.left + (fromRect.width / 2) - halfW;
    const startY = fromRect.top - surfRect.top + (fromRect.height / 2) - halfH;

    const endX = toRect.left - surfRect.left + (toRect.width / 2) - halfW;
    const endY = toRect.top - surfRect.top + (toRect.height / 2) - halfH;

    const dx = endX - startX;
    const dy = endY - startY;

    const animLayer = document.getElementById('animation-layer') || surface;
    const flyWrap = document.createElement('div');
    flyWrap.className = 'flying-tile-wrapper';
    flyWrap.style.left = `${startX}px`;
    flyWrap.style.top = `${startY}px`;
    flyWrap.style.width = '56px';
    flyWrap.style.height = '70px';

    if (isTileBack || !tileData) {
      const back = document.createElement('div');
      back.className = 'tile-back';
      flyWrap.appendChild(back);
    } else {
      const tileEl = this.createTileElement(tileData);
      flyWrap.appendChild(tileEl);
    }

    animLayer.appendChild(flyWrap);
    sound.playTileSlide();

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const rotate = dx > 0 ? 10 : -10;
        flyWrap.style.transition = `transform ${duration}ms cubic-bezier(0.2, 0.85, 0.3, 1), opacity ${duration}ms ease`;
        flyWrap.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(0.96) rotate(${rotate}deg)`;
      });
    });

    setTimeout(() => {
      flyWrap.remove();
      toEl.classList.remove('tile-impact');
      void toEl.offsetWidth;
      toEl.classList.add('tile-impact');
      setTimeout(() => toEl.classList.remove('tile-impact'), 300);
      if (onComplete) onComplete();
    }, duration + 20);
  }

  updatePlayerStatuses() {
    for (let i = 1; i <= 3; i++) {
      const statusEl = document.getElementById(`meld-status-${i}`);
      if (statusEl) {
        if (this.game.hasOpenedSeries[i]) {
          statusEl.className = 'player-meld-status';
          statusEl.textContent = `SERİ ${this.game.openedScores[i]}`;
        } else if (this.game.hasOpenedDouble[i]) {
          statusEl.className = 'player-meld-status';
          statusEl.textContent = 'ÇİFT 5';
        } else {
          statusEl.className = 'player-meld-status not-opened';
          statusEl.textContent = 'Açmadı';
        }
      }
    }
  }

  // ========================================================
  // 14. AKTİF / PASİF BUTON DURUMLARI (GELİŞMİŞ KONTROL & GLOW)
  // ========================================================
  updateActionButtons() {
    if (!this.game) return;
    const isDuz = this.game.rules?.gameType === 'duz';
    const isMyTurn = this.game.activePlayer === 0;
    const hasDrawn = this.game.hasDrawn;
    const hand = this.game.hands[0] || [];

    const btnSeries = document.getElementById('btn-open-series');
    const btnDoubles = document.getElementById('btn-open-doubles');
    const btnLayOff = document.getElementById('btn-lay-off');
    const btnSteal = document.getElementById('btn-steal-okey');
    const btnFinishDuz = document.getElementById('btn-finish-duz');
    const btnClaimGosterge = document.getElementById('btn-claim-gosterge');

    if (isDuz) {
      if (btnSeries) btnSeries.style.display = 'none';
      if (btnDoubles) btnDoubles.style.display = 'none';
      if (btnLayOff) btnLayOff.style.display = 'none';
      if (btnSteal) btnSteal.style.display = 'none';
      if (btnFinishDuz) btnFinishDuz.style.display = 'inline-flex';

      // Gösterge kontrolü
      if (btnClaimGosterge) {
        const ind = this.game.deck?.indicatorTile;
        const canClaim = !this.game.gostergeClaimed && this.game.rules?.hasGosterge && ind &&
          hand.some(t => t.color === ind.color && t.value === ind.value);
        btnClaimGosterge.style.display = canClaim ? 'inline-flex' : 'none';
        btnClaimGosterge.disabled = !canClaim;
      }

      // Düz Okey Bitiş Kontrolü
      let canFinish = false;
      let winCheck = null;
      if (hand.length === 15 && this.game.deck?.okeyInfo) {
        const candidateId = this.selectedTileIds.size === 1 ? Array.from(this.selectedTileIds)[0] : null;
        winCheck = MeldValidator.checkDuzOkeyWinningHand(hand, this.game.deck.okeyInfo, candidateId);
        canFinish = winCheck && winCheck.canFinish;
      }

      if (btnFinishDuz) {
        btnFinishDuz.disabled = !canFinish || !isMyTurn;
        const fullSpan = btnFinishDuz.querySelector('.btn-text-full');
        if (canFinish && isMyTurn) {
          btnFinishDuz.classList.add('btn-ready-to-finish');
          const typeSuffix = (winCheck?.finishType === 'okey' || winCheck?.finishType === 'double_okey')
            ? ' (Okey At)'
            : (winCheck?.finishType === 'double' ? ' (Çift Bit)' : '');
          if (fullSpan) fullSpan.textContent = `🏆 ELİ BİTİR${typeSuffix}`;
        } else {
          btnFinishDuz.classList.remove('btn-ready-to-finish');
          if (fullSpan) fullSpan.textContent = '🏆 ELİ BİTİR';
        }
      }
    } else {
      if (btnSeries) btnSeries.style.display = '';
      if (btnDoubles) btnDoubles.style.display = '';
      if (btnLayOff) btnLayOff.style.display = '';
      if (btnSteal) btnSteal.style.display = '';
      if (btnFinishDuz) btnFinishDuz.style.display = 'none';
      if (btnClaimGosterge) btnClaimGosterge.style.display = 'none';
    }

    const hasOpenedSeriesBefore = !!this.game.hasOpenedSeries[0];
    const hasOpenedDoubleBefore = !!this.game.hasOpenedDouble[0];

    // 1. Seri Açma Kontrolü (Hem ıstakadaki dizili perler hem AI taraması; dinamik baraj destekli!)
    const minScore = this.game.currentMinScore || 101;
    const minPairs = this.game.currentMinPairs || 5;
    let hasHand101 = false;
    let hasHand5Pairs = false;

    const rackEval = this.evaluateRackMelds ? this.evaluateRackMelds() : null;
    if (rackEval) {
      if ((rackEval.totalPoints || 0) >= minScore) hasHand101 = true;
      if ((rackEval.pairsCount || 0) >= minPairs) hasHand5Pairs = true;
    }

    if (this.botHelper && this.game.deck?.okeyInfo) {
      const best = this.botHelper.findBestMelds(hand, this.game.deck.okeyInfo);
      if (best && (best.totalPoints || 0) >= minScore) hasHand101 = true;
      const pairs = this.botHelper.findPairs(hand, this.game.deck.okeyInfo);
      if (pairs && pairs.length >= minPairs) hasHand5Pairs = true;
    }

    const canOpenSeries = isMyTurn && hasDrawn && (
      hasOpenedSeriesBefore ? (hand.length >= 3) : (hasHand101 || this.selectedTileIds.size >= 3)
    );
    if (btnSeries) {
      btnSeries.disabled = !canOpenSeries;
      if (canOpenSeries) btnSeries.classList.add('btn-ready-glow');
      else btnSeries.classList.remove('btn-ready-glow');
    }

    // 2. Çift Açma / Çift Açan Birine Çift İşleme Kontrolü
    const pairOpenerExists = !!(this.game.hasOpenedDouble && this.game.hasOpenedDouble.some((o, idx) => o && idx !== 0));
    const canLayOffPairsOnOpener = hasOpenedSeriesBefore && pairOpenerExists && hand.length >= 2;
    const canOpenDoubles = isMyTurn && hasDrawn && (
      (hasOpenedDoubleBefore || canLayOffPairsOnOpener) ? (hand.length >= 2) : (hasHand5Pairs || this.selectedTileIds.size >= 10)
    );
    if (btnDoubles) {
      btnDoubles.disabled = !canOpenDoubles;
      const fullTxt = btnDoubles.querySelector('.btn-text-full');
      if (fullTxt) fullTxt.textContent = canLayOffPairsOnOpener ? 'Çift İşle' : 'El Aç (Çift)';
      if (canOpenDoubles) btnDoubles.classList.add('btn-ready-glow');
      else btnDoubles.classList.remove('btn-ready-glow');
    }

    // 2.5 Yandan Alınan Taşı Geri Ver Butonu (101 Okey)
    const btnReturnSide = document.getElementById('btn-return-side-tile');
    if (btnReturnSide) {
      const showReturn = !isDuz && isMyTurn && !!this.game.takenDiscardTile;
      btnReturnSide.style.display = showReturn ? 'inline-flex' : 'none';
      btnReturnSide.disabled = !showReturn;
    }

    // 3. Taş Atma Kontrolü (Sıra sizdeyse ve taş çekilmişse aktif)
    const canDiscard = isMyTurn && hasDrawn;
    const hasSelectedTile = this.selectedTileIds.size === 1;
    const btnDiscard = document.getElementById('btn-discard');
    if (btnDiscard) {
      btnDiscard.disabled = !canDiscard;
      if (canDiscard && hasSelectedTile) btnDiscard.classList.add('btn-ready-glow');
      else btnDiscard.classList.remove('btn-ready-glow');
    }

    // 4. Taş İşleme & Okey Çalma Kontrolü
    const hasOpened = hasOpenedSeriesBefore || hasOpenedDoubleBefore;
    let hasLayOffMoves = false;
    let hasStealMoves = false;

    if (hasOpened && this.botHelper && this.game.deck?.okeyInfo) {
      const moves = this.botHelper.findLayOffMoves(hand, this.game.tableMelds, this.game.deck.okeyInfo);
      hasLayOffMoves = moves && moves.length > 0;
      const steal = this.botHelper.findOkeyStealMoves(hand, this.game.tableMelds, this.game.deck.okeyInfo);
      hasStealMoves = !!steal;
    }

    const canLayOff = isMyTurn && hasDrawn && hasOpened;
    if (btnLayOff) {
      btnLayOff.disabled = !canLayOff;
      if (canLayOff && (hasLayOffMoves || this.selectedTileIds.size === 1)) {
        btnLayOff.classList.add('btn-ready-glow');
      } else {
        btnLayOff.classList.remove('btn-ready-glow');
      }
    }

    const btnAutoLayOff = document.getElementById('btn-auto-layoff');
    if (btnAutoLayOff) {
      btnAutoLayOff.style.display = isDuz ? 'none' : '';
      const canAutoLay = canLayOff && (hasLayOffMoves || hasStealMoves);
      btnAutoLayOff.disabled = !canAutoLay;
      if (canAutoLay) btnAutoLayOff.classList.add('btn-ready-glow');
      else btnAutoLayOff.classList.remove('btn-ready-glow');
    }

    const canSteal = isMyTurn && hasDrawn && hasOpened;
    if (btnSteal) {
      btnSteal.disabled = !canSteal;
      if (canSteal && (hasStealMoves || this.selectedTileIds.size === 1)) {
        btnSteal.classList.add('btn-ready-glow');
      } else {
        btnSteal.classList.remove('btn-ready-glow');
      }
    }

    // 5. Geri Al Butonu
    const btnRevert = document.getElementById('btn-revert-melds');
    if (btnRevert) {
      btnRevert.disabled = !(isMyTurn && (hasOpened || this.selectedTileIds.size > 0));
    }

    // 6. Deste ve Tepsi Taş Çekme / Atma / Geri Bırakma Parlamaları
    const drawPile = document.getElementById('draw-pile');
    const trayLeft = document.getElementById('discard-tray-3');
    const trayRight = document.getElementById('discard-tray-0');
    if (drawPile) {
      if (isMyTurn && !hasDrawn) {
        drawPile.classList.add('can-draw');
        if (trayLeft) {
          trayLeft.classList.add('can-draw');
          trayLeft.title = 'Soldan taş çekmek için tıklayın veya sürükleyin';
        }
      } else {
        drawPile.classList.remove('can-draw');
        if (trayLeft) {
          if (!isDuz && isMyTurn && !!this.game.takenDiscardTile) {
            trayLeft.classList.add('can-draw');
            trayLeft.title = 'Yandan aldığınız taşı geri bırakmak için tıklayın veya taşı buraya sürükleyin';
          } else {
            trayLeft.classList.remove('can-draw');
            trayLeft.title = 'Sol oyuncunun attığı taş';
          }
        }
      }
    }
    if (trayRight) {
      if (isMyTurn && hasDrawn) {
        trayRight.classList.add('can-discard-target');
      } else {
        trayRight.classList.remove('can-discard-target');
      }
    }
  }

  showToast(text, isPenalty = false) {
    // Global toast banner (Lobi, Mağaza, Giriş ve Oyun Masası dahil HER YERDE görünür!)
    let gBanner = document.getElementById('global-toast-banner');
    if (!gBanner) {
      gBanner = document.createElement('div');
      gBanner.id = 'global-toast-banner';
      gBanner.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:999999;padding:10px 20px;border-radius:12px;font-size:13px;font-weight:800;max-width:92vw;text-align:center;box-shadow:0 8px 28px rgba(0,0,0,0.75);pointer-events:none;opacity:0;transition:opacity 0.2s ease;';
      document.body.appendChild(gBanner);
    }
    gBanner.textContent = text;
    gBanner.style.background = isPenalty ? 'linear-gradient(135deg,#b71c1c,#7f1d1d)' : 'linear-gradient(135deg,#0f2d3a,#071922)';
    gBanner.style.border = isPenalty ? '1.5px solid #ff5252' : '1.5px solid #ffd54f';
    gBanner.style.color = isPenalty ? '#ffebee' : '#fff8e1';
    gBanner.style.opacity = '1';

    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      if (gBanner) gBanner.style.opacity = '0';
    }, 3600);
  }

  handleFinishDuz() {
    if (!this.game) return;
    if (this.game.activePlayer !== 0) {
      this.showToast('Sıra sizde değil!', true);
      return;
    }
    if (!this.game.hasDrawn) {
      this.showToast('Önce desteden veya solunuzdan taş çekmelisiniz!', true);
      return;
    }

    const selectedId = this.selectedTileIds.size === 1 ? Array.from(this.selectedTileIds)[0] : null;
    if (this.isServerAuthoritative) {
      this.sendServerMove('finish_duz', { tileId: selectedId });
      return;
    }
    const res = this.game.finishHand(0, selectedId);
    if (!res.success) {
      this.showToast(res.reason, true);
    } else {
      sound.playFanfare();
      this.showToast('Tebrikler! Eli başarıyla bitirdiniz! 🏆');

      // Çok oyunculu canlı masadaysa sunucuya ve diğer herkese bitişi duyur
      if (this.ws && this.ws.readyState === WebSocket.OPEN && this.currentRoom && this.currentRoom.rules?.opponentType !== 'bots') {
        this.ws.send(JSON.stringify({
          action: 'finish_hand',
          roomId: this.currentRoom.id,
          winnerIndex: this.mySeatIndex !== null ? this.mySeatIndex : 0,
          finishType: res.roundResult?.finishType || 'normal',
          discardTileId: selectedId
        }));
      }
    }
  }

  handleDiscard() {
    if (!this.game) return;
    this.afkTimeoutCount = 0;
    this.afkStartedAt = null;
    if (this.game.activePlayer !== 0) {
      this.showToast('Sıra sizde değil!', true);
      return;
    }
    if (!this.game.hasDrawn) {
      this.showToast('Önce desteden veya soldan taş çekmelisiniz!', true);
      return;
    }

    let tileId;
    if (this.selectedTileIds.size === 1) {
      tileId = Array.from(this.selectedTileIds)[0];
    } else {
      const hand = this.game.hands[0];
      if (!hand || hand.length === 0) return;
      tileId = hand[hand.length - 1].id;
    }

    // 101 Okey Kuralı: İşlek taş yana atılırsa 101 ceza puanı! (Sunucu modunda cezayı sunucu bildirir)
    const isDuzMode = this.game.rules?.gameType === 'duz';
    const tileObj = this.game.hands[0].find(t => t.id === tileId);
    if (!this.isServerAuthoritative && !isDuzMode && this.game.hands[0].length > 1 && tileObj && this.game.tableMelds && this.game.tableMelds.length > 0) {
      const isIslek = MeldValidator.isTilePlayableOnTable(tileObj, this.game.tableMelds, this.game.deck.okeyInfo);
      if (isIslek && this.game.rules.hasPenalties) {
        this.showToast('İşlek taş yana atıldığı için 101 ceza puanı uygulandı!', true);
      }
    }

    const res = this.game.discardTile(0, tileId);
    if (!res.success) {
      this.showToast(res.reason, true);
    } else if (res.pending) {
      this.selectedTileIds.clear();
    } else {
      this.selectedTileIds.clear();
      const slotIdx = this.rackSlots ? this.rackSlots.findIndex(t => t && t.id === tileId) : -1;
      if (slotIdx !== -1) this.rackSlots[slotIdx] = null;
      this.syncHandsFromSlots();
      this.renderAll();
    }
  }

  handleOpenSeries() {
    if (!this.game) return;
    if (this.game.activePlayer !== 0) {
      this.showToast('Sıra sizde değil!', true);
      return;
    }
    if (!this.game.hasDrawn) {
      this.showToast('Önce desteden veya soldan taş çekmelisiniz!', true);
      return;
    }

    const hand = this.game.hands[0];
    const bot = this.botHelper;
    const minScore = this.game.hasOpenedSeries[0] ? 0 : (this.game.currentMinScore || 101);
    const takenId = this.game.takenDiscardTile ? this.game.takenDiscardTile.id : null;
    const containsTaken = (melds) => !takenId || melds.some(m => m.some(t => t.id === takenId));

    let meldsToOpen = [];
    if (this.selectedTileIds.size >= 3) {
      const selected = hand.filter(t => this.selectedTileIds.has(t.id));
      const res = bot.findBestMelds(selected, this.game.deck.okeyInfo);
      meldsToOpen = res.melds || [];
    } else {
      // 1. Oyuncunun ıstakada kendi dizdiği geçerli perleri al
      const rackEval = this.evaluateRackMelds ? this.evaluateRackMelds() : null;
      const rackMelds = (rackEval && Array.isArray(rackEval.melds)) ? rackEval.melds : [];
      const rackPts = rackEval ? (rackEval.totalPoints || 0) : 0;

      // 2. AI çözücünün bulduğu en iyi perleri al
      const botRes = bot.findBestMelds(hand, this.game.deck.okeyInfo);
      const botMelds = (botRes && Array.isArray(botRes.melds)) ? botRes.melds : [];
      const botPts = botRes ? (botRes.totalPoints || 0) : 0;

      const rackValid = rackMelds.length > 0 && rackPts >= minScore;
      const botValid = botMelds.length > 0 && botPts >= minScore;

      // Yandan taş alındıysa o taşı içeren çözümü önceliklendir, yoksa ıstaka dizilimini tercih et!
      if (rackValid && containsTaken(rackMelds)) {
        meldsToOpen = rackMelds;
      } else if (botValid && containsTaken(botMelds)) {
        meldsToOpen = botMelds;
      } else if (rackValid) {
        meldsToOpen = rackMelds;
      } else if (botValid) {
        meldsToOpen = botMelds;
      } else {
        meldsToOpen = rackPts >= botPts ? rackMelds : botMelds;
      }
    }

    if (meldsToOpen.length === 0) {
      this.showToast(`Geçerli bir per grubu oluşturulamadı (En az ${minScore} puan gerekli)!`, true);
      return;
    }

    if (takenId && !containsTaken(meldsToOpen)) {
      this.showToast('Soldan aldığınız taşı açtığınız perlerden birinde kullanmalısınız (veya "Taşı Bırak" ile iade edebilirsiniz)!', true);
      return;
    }

    // Elde yere atacak en az 1 taş kalmasını garanti et (tüm taşlar perlere girdiyse en düşük per'i elde bırak)
    let totalOpenCount = meldsToOpen.reduce((s, m) => s + m.length, 0);
    if (hand.length - totalOpenCount < 1 && meldsToOpen.length > 1) {
      const sortedMelds = [...meldsToOpen].sort((a, b) => {
        const pa = MeldValidator.validateMeld(a, this.game.deck.okeyInfo, false)?.points || 0;
        const pb = MeldValidator.validateMeld(b, this.game.deck.okeyInfo, false)?.points || 0;
        return pb - pa;
      });
      const trimmed = sortedMelds.slice(0, -1);
      const trimmedPts = trimmed.reduce((s, m) => s + (MeldValidator.validateMeld(m, this.game.deck.okeyInfo, false)?.points || 0), 0);
      if (trimmedPts >= minScore && containsTaken(trimmed)) {
        meldsToOpen = trimmed;
      }
    }

    const res = this.game.openSeries(0, meldsToOpen);
    if (!res.success) {
      this.showToast(res.reason, true);
    } else if (res.pending) {
      this.selectedTileIds.clear();
    } else {
      this.selectedTileIds.clear();
      const openedTileIds = new Set(meldsToOpen.flat().map(t => t.id));
      if (this.rackSlots) {
        for (let i = 0; i < this.rackSlots.length; i++) {
          if (this.rackSlots[i] && openedTileIds.has(this.rackSlots[i].id)) {
            this.rackSlots[i] = null;
          }
        }
      }
      this.syncHandsFromSlots();
      this.renderAll();
      this.showToast('Tebrikler! Perleriniz masaya açıldı.');
    }
  }

  handleOpenDoubles() {
    if (!this.game) return;
    if (this.game.activePlayer !== 0) {
      this.showToast('Sıra sizde değil!', true);
      return;
    }
    if (!this.game.hasDrawn) {
      this.showToast('Önce desteden veya soldan taş çekmelisiniz!', true);
      return;
    }

    const hand = this.game.hands[0];
    const bot = this.botHelper;
    const okeyInfo = this.game.deck.okeyInfo;
    const anyOtherPairOpener = this.game.hasOpenedDouble.some((opened, idx) => opened && idx !== 0);
    const canLayOffPairs = !!this.game.hasOpenedDouble[0] || (!!this.game.hasOpenedSeries[0] && anyOtherPairOpener);
    const minReqPairs = canLayOffPairs ? 1 : (this.game.currentMinPairs || 5);

    let pairs = [];
    // 1. Oyuncu özel olarak 2+ taş seçtiyse önce seçili çiftleri dene
    if (this.selectedTileIds.size >= 2 && this.selectedTileIds.size % 2 === 0) {
      const selected = hand.filter(t => this.selectedTileIds.has(t.id));
      if (selected.length === 2 && MeldValidator.validatePair(selected, okeyInfo).valid) {
        pairs = [selected];
      } else {
        pairs = bot.findPairs(selected, okeyInfo);
      }
    } else {
      // 2. Istakadaki dizili çiftler vs AI çift taraması (hangisi daha fazlaysa onu al)
      const rackEval = this.evaluateRackMelds ? this.evaluateRackMelds() : null;
      const rackPairs = (rackEval && Array.isArray(rackEval.pairs)) ? rackEval.pairs : [];
      const botPairs = bot.findPairs(hand, okeyInfo) || [];
      pairs = rackPairs.length >= botPairs.length ? rackPairs : botPairs;
    }

    // Elde yere atacak en az 1 taş kalmalı
    while (pairs.length > 0 && hand.length - (pairs.length * 2) < 1) {
      pairs = pairs.slice(0, -1);
    }

    if (pairs.length < minReqPairs) {
      this.showToast(
        canLayOffPairs
          ? 'Masadaki çiftlere işlenebilecek geçerli bir çift bulunamadı!'
          : `Çift açmak için en az ${minReqPairs} çift gereklidir (Şu an: ${pairs.length} çift)!`,
        true
      );
      return;
    }

    const res = this.game.openDoubles(0, pairs);
    if (!res.success) {
      this.showToast(res.reason, true);
    } else if (res.pending) {
      this.selectedTileIds.clear();
    } else {
      this.selectedTileIds.clear();
      const openedTileIds = new Set(pairs.flat().map(t => t.id));
      if (this.rackSlots) {
        for (let i = 0; i < this.rackSlots.length; i++) {
          if (this.rackSlots[i] && openedTileIds.has(this.rackSlots[i].id)) {
            this.rackSlots[i] = null;
          }
        }
      }
      this.syncHandsFromSlots();
      this.renderAll();
      this.showToast(res.laidOffOnPairOpener ? `✅ ${pairs.length} çift başarıyla işlendi!` : 'Tebrikler! Çiftleriniz masaya açıldı.');
    }
  }

  handleRevertMelds() {
    if (!this.game) return;
    if (this.game.activePlayer !== 0) {
      this.showToast('Sıra sizde değil!', true);
      return;
    }
    if (!this.isServerAuthoritative && (this.game.hasOpenedSeries[0] || this.game.hasOpenedDouble[0])) {
      this.game.applyPenalty(0, 101, 'Perleri Geri Toplama');
      this.showToast('Açtığınız perleri geri topladınız! 101 Okey kuralı gereği 101 ceza puanı uygulandı.', true);
      sound.playPenalty();
      this.game.hasOpenedSeries[0] = false;
      this.game.hasOpenedDouble[0] = false;
      this.renderAll();
    } else {
      this.selectedTileIds.clear();
      this.selectedTableMeldIndex = null;
      this.renderRack();
      this.showToast('Seçimler sıfırlandı.');
    }
  }

  handleAutoLayOff() {
    if (!this.game) return;
    if (this.game.activePlayer !== 0) {
      this.showToast('Sıra sizde değil!', true);
      return;
    }
    if (!this.game.hasDrawn) {
      this.showToast('Önce taş çekmelisiniz!', true);
      return;
    }
    if (!this.game.hasOpenedSeries[0] && !this.game.hasOpenedDouble[0]) {
      this.showToast('Taş işleyebilmeniz için önce elinizi açmalısınız!', true);
      return;
    }

    if (this.isServerAuthoritative) {
      this.sendServerMove('auto_lay_off');
      return;
    }

    const okeyInfo = this.game.deck.okeyInfo;
    let laidCount = 0;
    let stolenCount = 0;
    let changed = true;

    while (changed) {
      changed = false;
      const hand = [...this.game.hands[0]];

      // 1. Önce masadan çalınabilecek Okey varsa al
      for (const tile of hand) {
        if (tile.isOkey) continue;
        for (let mIdx = 0; mIdx < this.game.tableMelds.length; mIdx++) {
          const canSteal = MeldValidator.canStealOkey(tile, this.game.tableMelds[mIdx], okeyInfo);
          if (canSteal.canSteal) {
            const res = this.game.stealOkey(0, tile.id, mIdx);
            if (res.success) {
              stolenCount++;
              changed = true;
              break;
            }
          }
        }
        if (changed) break;
      }
      if (changed) continue;

      // 2. Masadaki perlere işlenebilecek taşları işle (elde en az 1 atacak taş kalmalı)
      if (this.game.hands[0].length <= 1) break;
      for (const tile of hand) {
        if (tile.isOkey) continue;
        if (this.game.hands[0].length <= 1) break;
        for (let mIdx = 0; mIdx < this.game.tableMelds.length; mIdx++) {
          const canLay = MeldValidator.canLayOffTile(tile, this.game.tableMelds[mIdx], okeyInfo);
          if (canLay.canLayOff) {
            const res = this.game.layOffTile(0, tile.id, mIdx);
            if (res.success) {
              laidCount++;
              changed = true;
              break;
            }
          }
        }
        if (changed) break;
      }
      // 3. Masada çift açan varsa (kendisi veya rakip) eldeki geçerli çiftleri de işle!
      const anyPairOpened = this.game.hasOpenedDouble && this.game.hasOpenedDouble.some(Boolean);
      if (anyPairOpened && this.game.hands[0].length >= 3 && this.botHelper) {
        let availPairs = this.botHelper.findPairs(this.game.hands[0], okeyInfo) || [];
        while (availPairs.length > 0 && this.game.hands[0].length - (availPairs.length * 2) < 1) {
          availPairs = availPairs.slice(0, -1);
        }
        if (availPairs.length > 0) {
          const dRes = this.game.openDoubles(0, availPairs);
          if (dRes && dRes.success) {
            laidCount += availPairs.length * 2;
            const laidPairIds = new Set(availPairs.flat().map(t => t.id));
            if (this.rackSlots) {
              for (let i = 0; i < this.rackSlots.length; i++) {
                if (this.rackSlots[i] && laidPairIds.has(this.rackSlots[i].id)) this.rackSlots[i] = null;
              }
            }
            this.syncHandsFromSlots();
            changed = true;
          }
        }
      }
    }

    if (laidCount > 0 || stolenCount > 0) {
      this.selectedTileIds.clear();
      this.selectedTableMeldIndex = null;
      this.renderAll();
      sound.playMeld();
      const parts = [];
      if (stolenCount > 0) parts.push(`${stolenCount} Okey alındı`);
      if (laidCount > 0) parts.push(`${laidCount} taş işlendi`);
      this.showToast(`⚡ Otomatik İşle: ${parts.join(', ')}!`);
    } else {
      this.showToast('Elinde masaya işlenecek taş bulunamadı.', true);
    }
  }

  handleLayOff() {
    if (!this.game) return;
    if (!this.game.hasOpenedSeries[0] && !this.game.hasOpenedDouble[0]) {
      this.showToast('Taş işleyebilmeniz için önce elinizi açmalısınız!', true);
      return;
    }

    const hand = this.game.hands[0];
    const okeyInfo = this.game.deck.okeyInfo;

    // 0. Masada çift açan varsa ve oyuncu 2 taş (çift) seçtiyse doğrudan çift işle!
    const anyPairOpened = this.game.hasOpenedDouble && this.game.hasOpenedDouble.some(Boolean);
    if (anyPairOpened && this.selectedTileIds.size === 2) {
      const selPair = hand.filter(t => this.selectedTileIds.has(t.id));
      if (selPair.length === 2 && MeldValidator.validatePair(selPair, okeyInfo).valid) {
        const dRes = this.game.openDoubles(0, [selPair]);
        if (dRes && dRes.success) {
          this.selectedTileIds.clear();
          const ids = new Set(selPair.map(t => t.id));
          if (this.rackSlots) {
            for (let i = 0; i < this.rackSlots.length; i++) {
              if (this.rackSlots[i] && ids.has(this.rackSlots[i].id)) this.rackSlots[i] = null;
            }
          }
          this.syncHandsFromSlots();
          this.renderAll();
          this.showToast('✅ Çiftiniz masaya başarıyla işlendi!');
          return;
        }
        if (dRes && dRes.reason) {
          this.showToast(dRes.reason, true);
          return;
        }
      }
    }

    // 1. Oyuncu hem taş hem de masadan per seçtiyse
    if (this.selectedTileIds.size === 1 && this.selectedTableMeldIndex !== null) {
      const tileId = Array.from(this.selectedTileIds)[0];
      const res = this.game.layOffTile(0, tileId, this.selectedTableMeldIndex);
      if (!res.success) {
        this.showToast(res.reason, true);
      } else {
        this.selectedTileIds.clear();
        this.selectedTableMeldIndex = null;
        this.renderAll();
      }
      return;
    }

    // 2. Oyuncu 1 taş seçti ama masadan per seçmediyse: masadaki tüm perleri kontrol et
    if (this.selectedTileIds.size === 1) {
      const tileId = Array.from(this.selectedTileIds)[0];
      const tile = hand.find(t => t.id === tileId);
      for (let mIdx = 0; mIdx < this.game.tableMelds.length; mIdx++) {
        const meld = this.game.tableMelds[mIdx];
        if (MeldValidator.canLayOffTile(tile, meld, okeyInfo).canLayOff) {
          const res = this.game.layOffTile(0, tileId, mIdx);
          if (res.success) {
            this.selectedTileIds.clear();
            this.showToast('Taş masadaki uygun pere başarıyla işlendi!');
            this.renderAll();
            return;
          }
        }
      }
      this.showToast('Seçtiğiniz taş masadaki serilerden hiçbirine eklenemiyor.', true);
      return;
    }

    // 3. Oyuncu taş seçmediyse: önce serilere uyabilen taşı, yoksa masada çift açan varsa eldeki çifti işle
    if (this.botHelper) {
      const moves = this.botHelper.findLayOffMoves(hand, this.game.tableMelds, okeyInfo);
      if (moves && moves.length > 0) {
        const move = moves[0];
        const res = this.game.layOffTile(0, move.tile.id, move.meldIndex);
        if (res.success) {
          this.showToast(`${move.tile.value} taşı masadaki pere işlendi!`);
          this.renderAll();
          return;
        }
      }
      if (anyPairOpened && hand.length >= 3) {
        const availPairs = this.botHelper.findPairs(hand, okeyInfo) || [];
        if (availPairs.length > 0) {
          const dRes = this.game.openDoubles(0, [availPairs[0]]);
          if (dRes && dRes.success) {
            const ids = new Set(availPairs[0].map(t => t.id));
            if (this.rackSlots) {
              for (let i = 0; i < this.rackSlots.length; i++) {
                if (this.rackSlots[i] && ids.has(this.rackSlots[i].id)) this.rackSlots[i] = null;
              }
            }
            this.syncHandsFromSlots();
            this.renderAll();
            this.showToast('✅ Çiftiniz masaya başarıyla işlendi!');
            return;
          }
        }
      }
    }
    this.showToast('Elinizdeki taşlardan hiçbiri masadaki perlere işlenemiyor.', true);
  }

  handleStealOkey() {
    if (!this.game) return;
    if (!this.game.hasOpenedSeries[0] && !this.game.hasOpenedDouble[0]) {
      this.showToast('Okey alabilmek için önce elinizi açmış olmalısınız!', true);
      return;
    }

    const hand = this.game.hands[0];
    const okeyInfo = this.game.deck.okeyInfo;

    // 1. Oyuncu hem taş hem de masadan per seçtiyse
    if (this.selectedTileIds.size === 1 && this.selectedTableMeldIndex !== null) {
      const tileId = Array.from(this.selectedTileIds)[0];
      const res = this.game.stealOkey(0, tileId, this.selectedTableMeldIndex);
      if (!res.success) {
        this.showToast(res.reason, true);
      } else {
        this.selectedTileIds.clear();
        this.selectedTableMeldIndex = null;
        this.renderAll();
      }
      return;
    }

    // 2. Otomatik Okey çalma
    if (this.botHelper) {
      const move = this.botHelper.findOkeyStealMoves(hand, this.game.tableMelds, okeyInfo);
      if (move) {
        const res = this.game.stealOkey(0, move.playerTile.id, move.meldIndex);
        if (res.success) {
          this.showToast(`Masadaki Okey'i aldınız!`);
          this.renderAll();
          return;
        }
      }
    }
    this.showToast('Masadaki Okey\'i alabilecek bir taşa sahip değilsiniz.', true);
  }

  placeGroupsOnRackSafely(groups, leftoverTiles, originalHand) {
    const slots = Array(28).fill(null);
    const placedIds = new Set();

    const placeTileAt = (tile, preferredIdx) => {
      if (!tile || placedIds.has(tile.id)) return preferredIdx;
      let idx = preferredIdx;
      while (idx < 28 && slots[idx] !== null) idx++;
      if (idx >= 28) {
        idx = slots.findIndex(s => s === null);
      }
      if (idx !== -1) {
        slots[idx] = tile;
        placedIds.add(tile.id);
        return idx + 1;
      }
      return 28;
    };

    const totalTiles = originalHand.length;
    const totalGroupTiles = groups.reduce((s, g) => s + g.length, 0);
    const remainingAfterGroups = totalTiles - totalGroupTiles;

    let currentSlot = 0;
    for (const group of groups) {
      // Satır sonuna sığmıyorsa ve alt satırda yeterli yer varsa alt satıra geç
      if (currentSlot < 14 && currentSlot + group.length > 14) {
        const remainingCount = totalTiles - placedIds.size;
        if (28 - 14 >= remainingCount) {
          currentSlot = 14;
        }
      }
      for (const tile of group) {
        currentSlot = placeTileAt(tile, currentSlot);
      }
      // Sadece kalan tüm taşlara yetecek boşluk varsa 1 boşluk bırak
      const remainingTilesNow = totalTiles - placedIds.size;
      const freeAfterGap = 28 - (currentSlot + 1);
      if (currentSlot < 28 && freeAfterGap >= remainingTilesNow) {
        currentSlot++;
      }
    }

    // Kalan taşlar 14'ten az veya eşitse ve üst satırda yer harcamadan alt satıra sığıyorsa alt satıra geç
    if (currentSlot < 14 && remainingAfterGroups <= 14) {
      currentSlot = 14;
    }

    for (const tile of leftoverTiles) {
      currentSlot = placeTileAt(tile, currentSlot);
    }

    // Mutlak güvenlik garantisi: originalHand içindeki HİÇBİR taş asla kaybolamaz!
    for (const tile of originalHand) {
      if (tile && !placedIds.has(tile.id)) {
        const emptyIdx = slots.findIndex(s => s === null);
        if (emptyIdx !== -1) {
          slots[emptyIdx] = tile;
          placedIds.add(tile.id);
        }
      }
    }

    this.rackSlots = slots;
  }

  sortRackSeries() {
    if (!this.game || !this.game.hands || !this.game.hands[0]) return;
    const hand = [...this.game.hands[0]];
    const bot = this.botHelper;
    const { melds, unusedTiles } = bot.findBestMelds(hand, this.game.deck.okeyInfo);

    const sortedUnused = [...(unusedTiles || [])].sort((a, b) =>
      String(a.color || '').localeCompare(String(b.color || '')) || (a.value || 0) - (b.value || 0)
    );
    this.placeGroupsOnRackSafely(melds || [], sortedUnused, hand);
    this.syncHandsFromSlots();
    this.renderRack();
  }

  sortRackDoubles() {
    if (!this.game || !this.game.hands || !this.game.hands[0]) return;
    const hand = [...this.game.hands[0]];
    const bot = this.botHelper;
    const pairs = bot.findPairs(hand, this.game.deck.okeyInfo) || [];

    const pairTileIds = new Set();
    pairs.forEach(p => p.forEach(t => pairTileIds.add(t.id)));
    const singles = hand
      .filter(t => !pairTileIds.has(t.id))
      .sort((a, b) => String(a.color || '').localeCompare(String(b.color || '')) || (a.value || 0) - (b.value || 0));

    this.placeGroupsOnRackSafely(pairs, singles, hand);
    this.syncHandsFromSlots();
    this.renderRack();
  }

  openScoreboardModal() {
    const body = document.getElementById('scoreboard-table-body');
    if (!body || !this.game || !this.game.scoreboard) return;
    body.innerHTML = '';

    const history = this.game.scoreboard.roundHistory || this.game.scoreboard.history || [];
    history.forEach(r => {
      const isDraw = r.isDraw || r.finishType === 'draw' || !r.winnerName;
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${r.round}. El</td>
        <td>${r.roundScores[0]}</td>
        <td>${r.roundScores[1]}</td>
        <td>${r.roundScores[2]}</td>
        <td>${r.roundScores[3]}</td>
        <td>${isDraw ? '⚖️ Berabere (Taş Bitti)' : `${r.winnerName} (${r.finishType})`}</td>
      `;
      body.appendChild(tr);
    });

    const totalTr = document.createElement('tr');
    totalTr.className = 'total-row';
    totalTr.innerHTML = `
      <td>TOPLAM</td>
      <td>${this.game.scoreboard.totalScores[0]}</td>
      <td>${this.game.scoreboard.totalScores[1]}</td>
      <td>${this.game.scoreboard.totalScores[2]}</td>
      <td>${this.game.scoreboard.totalScores[3]}</td>
      <td>-</td>
    `;
    body.appendChild(totalTr);

    document.getElementById('modal-scoreboard')?.classList.add('open');

    const isOnlineMultiplayer = this.currentRoom && this.currentRoom.rules?.opponentType !== 'bots';
    const isHost = this.isRoomHost || (this.currentRoom && this.currentUser && this.currentRoom.createdBy === this.currentUser.id);
    const btnNextRound = document.getElementById('btn-next-round');
    if (btnNextRound) {
      if (isOnlineMultiplayer && !isHost) {
        btnNextRound.textContent = '⏳ Oda Sahibi Bekleniyor...';
        btnNextRound.disabled = true;
      } else {
        btnNextRound.textContent = isOnlineMultiplayer ? '▶ Sonraki Eli Başlat' : 'Devam Et (Sonraki El)';
        btnNextRound.disabled = false;
      }
    }
  }

  showCelebrationModal(data, isGameOver = false) {
    const modal = document.getElementById('modal-victory-celebration');
    if (!modal) return;

    const isDraw = !!(data.isDraw || data.winnerIndex === -1 || !data.winnerName);
    const myCompareIdx = this.isServerAuthoritative ? this.serverSeatIndex : 0;
    const isWinnerMe = !isDraw && (
      (typeof data.winnerIndex === 'number' && data.winnerIndex === myCompareIdx) ||
      (data.winnerName && (data.winnerName === this.currentUser?.username || data.winnerName === this.currentUser?.display_name))
    );

    // Skor tablosu geçmişini de doldur ki "Skor Tablosu"na basınca anında tüm el skorları görünsün!
    if (this.game && this.game.scoreboard && Array.isArray(data.roundScores)) {
      const rNo = data.round || this.game.scoreboard.currentRound || 1;
      if (!Array.isArray(this.game.scoreboard.roundHistory)) this.game.scoreboard.roundHistory = [];
      const alreadyLogged = this.game.scoreboard.roundHistory.some(h => h.round === rNo);
      if (!alreadyLogged) {
        this.game.scoreboard.roundHistory.push({
          round: rNo,
          roundScores: data.roundScores,
          totalScores: data.totalScores || this.game.scoreboard.totalScores || [0, 0, 0, 0],
          winnerName: data.winnerName || '-'
        });
      }
      if (Array.isArray(data.totalScores)) {
        this.game.scoreboard.totalScores = [...data.totalScores];
      }
    }
    const ribbonEl = document.getElementById('celebration-ribbon');
    const titleEl = document.getElementById('celebration-winner-title');
    const finishBadgeEl = document.getElementById('celebration-finish-badge');
    const rewardValEl = document.getElementById('celebration-reward-val');

    if (isDraw) {
      if (ribbonEl) ribbonEl.textContent = '⚖️ EL BERABERE BİTTİ ⚖️';
      if (titleEl) titleEl.textContent = 'Destedeki taşlar tükendi, bu el kimse bitiremedi!';
      if (finishBadgeEl) {
        finishBadgeEl.textContent = 'Berabere (Ortada Taş Bitti) ⚖️';
        finishBadgeEl.style.borderColor = '#90a4ae';
        finishBadgeEl.style.color = '#cfd8dc';
      }
      if (rewardValEl) {
        rewardValEl.textContent = '0 Çip (Berabere - Kesinti Yok)';
        rewardValEl.style.color = '#b0bec5';
      }
    } else {
      if (ribbonEl) {
        ribbonEl.textContent = isWinnerMe ? '★ TEBRİKLER! ŞAMPİYON OLDUNUZ ★' : `★ ${(data.winnerName ? data.winnerName.toUpperCase() : 'RAKİP')} KAZANDI ★`;
      }

      if (titleEl) {
        titleEl.textContent = isWinnerMe ? 'Harika Bir Zafer Kazandınız!' : `${data.winnerName || 'Rakip Oyuncu'} Bu Eli Kazandı`;
      }

      const isDuz = this.game?.rules?.gameType === 'duz' || this.currentRoom?.rules?.gameType === 'duz';

      if (finishBadgeEl) {
        if (isDuz) {
          if (data.finishType === 'double_okey') {
            finishBadgeEl.textContent = 'Çift & Okey Atarak Bitiş (Rakiplerden -8 Puan) 👑';
            finishBadgeEl.style.borderColor = '#ffd54f';
            finishBadgeEl.style.color = '#ffe082';
          } else if (data.finishType === 'okey') {
            finishBadgeEl.textContent = 'Okey Atarak Bitiş (Rakiplerden -4 Puan) ⭐';
            finishBadgeEl.style.borderColor = '#ffd54f';
            finishBadgeEl.style.color = '#ffe082';
          } else if (data.finishType === 'double') {
            finishBadgeEl.textContent = '7 Çift ile Bitiş (Rakiplerden -4 Puan) 🔥';
            finishBadgeEl.style.borderColor = '#ea80fc';
            finishBadgeEl.style.color = '#f8bbd0';
          } else {
            finishBadgeEl.textContent = 'Normal Bitiş (Rakiplerden -2 Puan) ✓';
            finishBadgeEl.style.borderColor = '#80deea';
            finishBadgeEl.style.color = '#80deea';
          }
        } else {
          if (data.deckEmpty || data.finishType === 'draw') {
            const winScoreVal = Array.isArray(data.roundScores) && typeof data.winnerIndex === 'number'
              ? data.roundScores[data.winnerIndex]
              : null;
            finishBadgeEl.textContent = winScoreVal !== null
              ? `Taş Bitti — En Az Puanla Kazandı (${winScoreVal} Puan) 🏆`
              : 'Taş Bitti — En Az Puanla Kazandı 🏆';
            finishBadgeEl.style.borderColor = '#4ade80';
            finishBadgeEl.style.color = '#86efac';
          } else if (data.finishType === 'okey') {
            finishBadgeEl.textContent = 'Okey Atarak Bitiş (-101 Puan x2) ⭐';
            finishBadgeEl.style.borderColor = '#ffd54f';
            finishBadgeEl.style.color = '#ffe082';
          } else if (data.finishType === 'double') {
            finishBadgeEl.textContent = 'Çiftten Bitiş (-101 Puan x2) 🔥';
            finishBadgeEl.style.borderColor = '#ea80fc';
            finishBadgeEl.style.color = '#f8bbd0';
          } else if (data.finishType === 'hand') {
            finishBadgeEl.textContent = 'Elden Bitiş (-101 Puan x2) ⚡';
            finishBadgeEl.style.borderColor = '#38bdf8';
            finishBadgeEl.style.color = '#bae6fd';
          } else {
            finishBadgeEl.textContent = 'Normal Bitiş (-101 Puan) ✓';
            finishBadgeEl.style.borderColor = '#80deea';
            finishBadgeEl.style.color = '#80deea';
          }
        }
      }

      // 4 Oyuncunun Elinde Kalan Sayı & Puan Dökümü (Çift açanlar ×2 net görünür!)
      const breakdownEl = document.getElementById('celebration-hand-breakdown');
      if (breakdownEl) {
        const list = Array.isArray(data.handBreakdown) ? data.handBreakdown : null;
        if (list && list.length > 0 && !isDuz) {
          const isDeckEmptyWin = !!(data.deckEmpty || data.finishType === 'draw');
          const rowsHtml = list.map(item => {
            const isWinSeat = Number(item.playerIndex) === Number(data.winnerIndex);
            const nameEsc = this.escapeHtml ? this.escapeHtml(item.playerName || `Oyuncu ${item.playerIndex + 1}`) : (item.playerName || `Oyuncu ${item.playerIndex + 1}`);
            let detailTxt = '';
            if (isWinSeat && !isDeckEmptyWin) {
              detailTxt = 'El Bitirdi (0 Taş)';
            } else if (item.neverOpened) {
              detailTxt = `Açmadı • El: ${item.rawHandPoints} (Ceza: ${item.effectiveHandPoints})`;
            } else if (item.hasOpenedDouble) {
              detailTxt = `Çift Açtı (×2) • El: ${item.rawHandPoints} × 2 = ${item.rawHandPoints * 2}`;
            } else {
              detailTxt = `Elinde Kalan: ${item.rawHandPoints} Puan (${item.tileCount} Taş)`;
            }
            if (item.inRoundPenalty) {
              const penSign = item.inRoundPenalty > 0 ? `+${item.inRoundPenalty}` : `${item.inRoundPenalty}`;
              detailTxt += ` • Tur Cezası: ${penSign}`;
            }
            const scoreSign = item.roundScore > 0 ? `+${item.roundScore}` : `${item.roundScore}`;
            const scoreColor = isWinSeat ? '#4ade80' : (item.roundScore > 100 ? '#f87171' : '#fde047');
            return `
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:6px 8px; border-radius:8px; background:${isWinSeat ? 'rgba(34,197,94,0.14)' : 'rgba(255,255,255,0.03)'}; border:1px solid ${isWinSeat ? 'rgba(74,222,128,0.4)' : 'rgba(255,255,255,0.06)'}; margin-bottom:5px;">
                <div style="min-width:0;">
                  <div style="font-size:12.5px; font-weight:800; color:${isWinSeat ? '#86efac' : '#f1f5f9'};">${isWinSeat ? '🏆 ' : ''}${nameEsc}</div>
                  <div style="font-size:11px; color:#cbd5e1;">${detailTxt}</div>
                </div>
                <div style="text-align:right; flex-shrink:0;">
                  <div style="font-size:13.5px; font-weight:900; color:${scoreColor};">${scoreSign} Puan</div>
                  <div style="font-size:10px; color:#94a3b8;">Toplam: ${item.totalScore}</div>
                </div>
              </div>
            `;
          }).join('');
          breakdownEl.innerHTML = `<div style="font-size:11px; font-weight:800; color:#f0c365; text-transform:uppercase; letter-spacing:0.6px; margin-bottom:6px;">📊 El Sonu Oyuncu Sayıları</div>${rowsHtml}`;
          breakdownEl.style.display = 'block';
        } else if (Array.isArray(data.roundScores) && !isDuz) {
          const names = this.game?.players?.map(p => p.name) || ['Oyuncu 1', 'Oyuncu 2', 'Oyuncu 3', 'Oyuncu 4'];
          const rowsHtml = data.roundScores.map((sc, idx) => {
            const isWinSeat = idx === Number(data.winnerIndex);
            const nEsc = this.escapeHtml ? this.escapeHtml(names[idx] || `Oyuncu ${idx + 1}`) : (names[idx] || `Oyuncu ${idx + 1}`);
            const sTxt = sc > 0 ? `+${sc}` : `${sc}`;
            return `<div style="display:flex; justify-content:space-between; padding:5px 8px; border-radius:7px; background:${isWinSeat ? 'rgba(34,197,94,0.14)' : 'rgba(255,255,255,0.03)'}; margin-bottom:4px; font-size:12px;"><span style="font-weight:800; color:${isWinSeat ? '#86efac' : '#f1f5f9'};">${isWinSeat ? '🏆 ' : ''}${nEsc}</span><strong style="color:${isWinSeat ? '#4ade80' : '#fde047'};">${sTxt} Puan</strong></div>`;
          }).join('');
          breakdownEl.innerHTML = `<div style="font-size:11px; font-weight:800; color:#f0c365; margin-bottom:6px;">📊 El Sonu Oyuncu Sayıları</div>${rowsHtml}`;
          breakdownEl.style.display = 'block';
        } else {
          breakdownEl.style.display = 'none';
        }
      }

      if (rewardValEl) {
        const baseStake = this.currentRoom?.stake || 25000;
        const multiplier = (data.finishType === 'okey' || data.finishType === 'double' || data.finishType === 'double_okey') ? 2 : 1;
        const totalChips = baseStake * multiplier;
        rewardValEl.textContent = isWinnerMe ? `+${totalChips.toLocaleString('tr-TR')} Çip` : `-${baseStake.toLocaleString('tr-TR')} Çip`;
        rewardValEl.style.color = isWinnerMe ? '#ffd54f' : '#ef5350';
      }

      // Sadece kazanan varken kutlama konfeti animasyonunu başlat
      this.startCelebrationConfetti();
      if (isWinnerMe) this.triggerHaptic('success');
    }

    const isOnlineMultiplayer = this.currentRoom && this.currentRoom.rules?.opponentType !== 'bots';
    const isHost = this.isRoomHost || (this.currentRoom && this.currentUser && this.currentRoom.createdBy === this.currentUser.id);

    // 7 Saniye Otomatik Yeni El Geri Sayımı (Ekrandaki bildirim kaybolup yeni el otomatik başlar!)
    if (this._autoNextRoundCountdownTimer) {
      clearInterval(this._autoNextRoundCountdownTimer);
      this._autoNextRoundCountdownTimer = null;
    }
    let autoSecs = 7;
    const btnContinue = document.getElementById('btn-celebration-continue');
    const updateAutoLabel = () => {
      if (!btnContinue) return;
      btnContinue.disabled = false;
      btnContinue.textContent = `▶ Yeni El (${autoSecs}s)`;
    };
    updateAutoLabel();
    this._autoNextRoundCountdownTimer = setInterval(() => {
      autoSecs--;
      if (autoSecs > 0) {
        updateAutoLabel();
      } else {
        clearInterval(this._autoNextRoundCountdownTimer);
        this._autoNextRoundCountdownTimer = null;
        modal.classList.remove('open');
        document.getElementById('modal-scoreboard')?.classList.remove('open');
        this.stopCelebrationConfetti();
        if (!isOnlineMultiplayer && this.game && this.game.isRoundOver) {
          this.handleNextRoundRequest();
        }
      }
    }, 1000);
    if (btnContinue) {
      btnContinue.onclick = () => {
        if (this._autoNextRoundCountdownTimer) {
          clearInterval(this._autoNextRoundCountdownTimer);
          this._autoNextRoundCountdownTimer = null;
        }
        this.handleNextRoundRequest();
      };
    }

    const btnScores = document.getElementById('btn-celebration-scores');
    if (btnScores) {
      btnScores.onclick = () => {
        this.stopCelebrationConfetti();
        modal.classList.remove('open');
        this.openScoreboardModal();
      };
    }

    const btnLobby = document.getElementById('btn-celebration-lobby');
    if (btnLobby) {
      btnLobby.onclick = () => {
        this.stopCelebrationConfetti();
        modal.classList.remove('open');
        this.leaveTableToLobby();
      };
    }

    modal.classList.add('open');
  }

  startCelebrationConfetti() {
    const canvas = document.getElementById('celebration-confetti-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ['#f0c365', '#ffd54f', '#00e5ff', '#ff4081', '#76ff03', '#ffffff', '#e040fb'];
    const particles = [];
    const count = 110;

    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * -canvas.height * 0.7,
        w: Math.random() * 10 + 6,
        h: Math.random() * 6 + 4,
        color: colors[Math.floor(Math.random() * colors.length)],
        vx: (Math.random() - 0.5) * 4,
        vy: Math.random() * 4 + 3,
        rot: Math.random() * 360,
        rotSpeed: (Math.random() - 0.5) * 10,
        opacity: 1
      });
    }

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.rotSpeed;
        if (p.y > canvas.height) {
          p.y = -20;
          p.x = Math.random() * canvas.width;
        }

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rot * Math.PI) / 180);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = p.opacity;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      this.confettiAnimId = requestAnimationFrame(render);
    };

    this.confettiAnimId = requestAnimationFrame(render);
  }

  stopCelebrationConfetti() {
    if (this.confettiAnimId) {
      cancelAnimationFrame(this.confettiAnimId);
      this.confettiAnimId = null;
    }
    const canvas = document.getElementById('celebration-confetti-canvas');
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  // ========================================================
  // 13. EŞZAMANLI YOUTUBE OYNATICI (SERVER-AUTHORITATIVE)
  // ========================================================
  setupYtPlayer() {
    if (this.ytPlayer || !window.YT || !window.YT.Player) return;
    try {
      const target = document.getElementById('yt-player-target');
      if (!target) return;
      this.ytPlayer = new window.YT.Player('yt-player-target', {
        height: '160',
        width: '100%',
        playerVars: {
          autoplay: 1,
          controls: 0,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          enablejsapi: 1,
          origin: window.location.origin
        },
        events: {
          onReady: () => {
            this.ytReady = true;
            if (this.ytPlayer.unMute) {
              try { this.ytPlayer.unMute(); } catch (e) {}
            }
            if (this.ytPlayer.setVolume) {
              try { this.ytPlayer.setVolume(100); } catch (e) {}
            }
            if (this.ytMediaState) {
              this.syncWithServerMedia(this.ytMediaState);
            }
          },
          onStateChange: (e) => {
            // 0: Ended -> Otomatik sonraki videoya geç
            if (e.data === 0) {
              this.sendMediaAction('yt_skip');
            }
          }
        }
      });
    } catch (err) {
      console.warn('YouTube Player init error:', err);
    }
  }

  initYouTubeIntegration() {
    window.onYouTubeIframeAPIReady = () => {
      this.setupYtPlayer();
    };
    if (window.YT && window.YT.Player) {
      this.setupYtPlayer();
    }

    // Üst bar buton: Gizle / Göster
    const toggleBtn = document.getElementById('btn-toggle-yt-player');
    const widget = document.getElementById('yt-sync-widget');
    toggleBtn?.addEventListener('click', () => {
      if (!widget) return;
      if (widget.style.display === 'none' || !widget.style.display) {
        widget.style.display = 'flex';
        if (!this.ytPlayer && window.YT && window.YT.Player) {
          this.setupYtPlayer();
        }
      } else {
        widget.style.display = 'none';
      }
    });

    // Küçült / Büyüt
    document.getElementById('btn-yt-minimize')?.addEventListener('click', () => {
      widget?.classList.toggle('minimized');
    });

    // Kapat
    document.getElementById('btn-yt-close')?.addEventListener('click', () => {
      if (widget) widget.style.display = 'none';
    });

    // Play / Pause
    const handleTogglePlay = () => {
      const isPlaying = !!this.ytMediaState?.isPlaying;
      this.sendMediaAction(isPlaying ? 'yt_pause' : 'yt_play');
    };
    document.getElementById('btn-yt-quick-play')?.addEventListener('click', handleTogglePlay);
    document.getElementById('btn-yt-toggle-play')?.addEventListener('click', handleTogglePlay);

    // Prev / Next
    document.getElementById('btn-yt-prev')?.addEventListener('click', () => {
      this.sendMediaAction('yt_seek', { positionSeconds: 0 });
    });
    document.getElementById('btn-yt-next')?.addEventListener('click', () => {
      this.sendMediaAction('yt_skip');
    });

    // Playlist Çekmecesi Aç/Kapat
    document.getElementById('btn-yt-toggle-playlist')?.addEventListener('click', () => {
      const panel = document.getElementById('yt-playlist-panel');
      if (panel) {
        panel.style.display = (panel.style.display === 'none' || !panel.style.display) ? 'block' : 'none';
      }
    });

    // URL / Video Ekleme Formu
    document.getElementById('yt-add-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('yt-url-input');
      const val = input?.value?.trim();
      if (!val) return;
      if (widget && (widget.style.display === 'none' || !widget.style.display)) {
        widget.style.display = 'flex';
      }
      this.sendMediaAction('yt_add', { urlOrId: val, url: val, link: val });
      if (input) input.value = '';
    });

    // İlerleme Çubuğu Tıklama ile İlerletme (Seek)
    const track = document.getElementById('yt-progress-track');
    track?.addEventListener('click', (e) => {
      if (!this.ytPlayer || !this.ytPlayer.getDuration) return;
      const duration = this.ytPlayer.getDuration() || 0;
      if (duration <= 0) return;
      const rect = track.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const targetSec = Math.floor(ratio * duration);
      this.sendMediaAction('yt_seek', { positionSeconds: targetSec });
    });

    // Her saniye süreyi ve ilerleme çubuğunu pürüzsüz güncelle
    setInterval(() => {
      this.updateYtProgressUI();
    }, 1000);
  }

  sendWs(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
      return true;
    }
    return false;
  }

  sendMediaAction(action, data = {}) {
    const roomId = this.currentRoom?.id || this.currentRoomId || (this.game && this.game.roomId) || 'LAL2Y6';
    const payload = {
      type: 'table_action',
      action,
      data,
      ...data,
      roomId
    };
    if (!this.sendWs(payload)) {
      this.showToast('Sunucu bağlantısı aktif değil.');
    }
  }

  syncWithServerMedia(mediaState) {
    if (!mediaState) return;
    this.ytMediaState = mediaState;

    // Admin ise kontrol butonlarını aç, normal oyuncu ise salt okunur tut
    const isAdmin = this.currentUser?.role === 'admin';
    document.querySelectorAll('.yt-admin-only').forEach(el => {
      el.style.display = isAdmin ? '' : 'none';
    });

    // Global yayın aktifse ve widget gizliyse, küçültülmüş şerit olarak göster (hiçbir yeri kapatmaz)
    const widget = document.getElementById('yt-sync-widget');
    if (widget && mediaState.videoId && mediaState.isPlaying && widget.style.display === 'none' && !this.ytManuallyClosed) {
      widget.style.display = 'flex';
      widget.classList.add('minimized');
      if (typeof this.ensureYouTubeIframeApi === 'function') this.ensureYouTubeIframeApi();
    }

    // Yerel Sessize Al (Mute) butonu bağlama (bir kez)
    const muteBtn = document.getElementById('btn-yt-local-mute');
    if (muteBtn && !muteBtn.dataset.bound) {
      muteBtn.dataset.bound = '1';
      muteBtn.addEventListener('click', () => {
        this.ytLocalMuted = !this.ytLocalMuted;
        muteBtn.textContent = this.ytLocalMuted ? '🔇' : '🔊';
        try {
          if (this.ytPlayer && typeof this.ytPlayer.mute === 'function') {
            if (this.ytLocalMuted) this.ytPlayer.mute();
            else this.ytPlayer.unMute();
          }
        } catch (e) {}
      });
    }

    // Başlık ve Bilgileri Güncelle
    const headerTitle = document.getElementById('yt-header-track-name');
    const songTitle = document.getElementById('yt-current-title');
    const displayTitle = mediaState.title || (mediaState.videoId ? `Oynatılıyor (${mediaState.videoId})` : 'Oynatıcı Boş');
    if (headerTitle) headerTitle.textContent = displayTitle;
    if (songTitle) songTitle.textContent = displayTitle;

    // Kuyruk Sayacı
    const count = mediaState.playlist ? mediaState.playlist.length : 0;
    const qCount = document.getElementById('yt-queue-count');
    const pCount = document.getElementById('yt-playlist-counter');
    if (qCount) qCount.textContent = count;
    if (pCount) pCount.textContent = `${count} parça`;

    // Çalma Listesi Çekmecesini Doldur
    const listEl = document.getElementById('yt-playlist-list');
    if (listEl) {
      if (!mediaState.playlist || mediaState.playlist.length === 0) {
        listEl.innerHTML = '<div class="yt-empty-list">Oynatma listesinde henüz parça yok.</div>';
      } else {
        listEl.innerHTML = mediaState.playlist.map((item, idx) => `
          <div class="yt-playlist-item ${idx === mediaState.currentIndex ? 'active' : ''}">
            <span class="yt-item-title">${idx + 1}. ${item.title || item.videoId}</span>
            <span class="yt-item-del" data-idx="${idx}" title="Listeden Kaldır">✕</span>
          </div>
        `).join('');

        listEl.querySelectorAll('.yt-item-del').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const idx = parseInt(btn.getAttribute('data-idx'), 10);
            this.sendMediaAction('yt_remove', { index: idx });
          });
        });
      }
    }

    // YouTube Player yoksa hazırla
    if (!this.ytPlayer && window.YT && window.YT.Player) {
      this.setupYtPlayer();
    }

    // YouTube Oynatıcı Kontrolleri
    if (!this.ytReady || !this.ytPlayer) return;

    if (mediaState.videoId) {
      if (this.ytCurrentVideoId !== mediaState.videoId) {
        this.ytCurrentVideoId = mediaState.videoId;
        if (this.ytPlayer.loadVideoById) {
          this.ytPlayer.loadVideoById({
            videoId: mediaState.videoId,
            startSeconds: mediaState.positionSeconds || 0
          });
          if (this.ytPlayer.unMute) {
            try { this.ytPlayer.unMute(); } catch (e) {}
          }
        }
      }

      // 5 Saniyelik Sapma Kuralı (Sunucu Zamanına Çek)
      const clientTime = (this.ytPlayer.getCurrentTime && this.ytPlayer.getCurrentTime()) || 0;
      const serverTime = mediaState.positionSeconds || 0;
      const drift = Math.abs(clientTime - serverTime);
      if (drift >= 4.5 && this.ytPlayer.seekTo) {
        this.ytPlayer.seekTo(serverTime, true);
      }

      // Oynat / Durdur
      const pState = this.ytPlayer.getPlayerState ? this.ytPlayer.getPlayerState() : -1;
      if (mediaState.isPlaying) {
        if (pState !== 1 && pState !== 3 && this.ytPlayer.playVideo) {
          this.ytPlayer.playVideo();
        }
      } else {
        if ((pState === 1 || pState === 3) && this.ytPlayer.pauseVideo) {
          this.ytPlayer.pauseVideo();
        }
      }

      const pBtn = document.getElementById('btn-yt-toggle-play');
      const qBtn = document.getElementById('btn-yt-quick-play');
      if (pBtn) pBtn.textContent = mediaState.isPlaying ? '⏸' : '▶';
      if (qBtn) qBtn.textContent = mediaState.isPlaying ? '⏸' : '▶';
    } else {
      if (this.ytPlayer.stopVideo) this.ytPlayer.stopVideo();
      this.ytCurrentVideoId = null;
      const pBtn = document.getElementById('btn-yt-toggle-play');
      const qBtn = document.getElementById('btn-yt-quick-play');
      if (pBtn) pBtn.textContent = '▶';
      if (qBtn) qBtn.textContent = '▶';
    }
  }

  updateYtProgressUI() {
    if (!this.ytReady || !this.ytPlayer || !this.ytPlayer.getCurrentTime) return;
    const cur = this.ytPlayer.getCurrentTime() || 0;
    const dur = this.ytPlayer.getDuration ? (this.ytPlayer.getDuration() || 0) : 0;

    const curEl = document.getElementById('yt-time-current');
    const durEl = document.getElementById('yt-time-duration');
    const fillEl = document.getElementById('yt-progress-fill');

    if (curEl) curEl.textContent = this.formatSeconds(cur);
    if (durEl) durEl.textContent = this.formatSeconds(dur);
    if (fillEl && dur > 0) {
      fillEl.style.width = `${Math.min(100, (cur / dur) * 100)}%`;
    }
  }

  formatSeconds(sec) {
    const s = Math.floor(sec || 0);
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m < 10 ? '0' : ''}${m}:${rem < 10 ? '0' : ''}${rem}`;
  }

  // ========================================================
  // 14. OTO ÇEK / OTO OYNA & ÇAY ISMARLA (KAHVEHANE MODU)
  // ========================================================
  initAutoPlayAndTea() {
    // 1. Oto Çek & Oto Oyna Anahtarları
    const chkAutoDraw = document.getElementById('toggle-auto-draw');
    const chkAutoPlay = document.getElementById('toggle-auto-play');

    chkAutoDraw?.addEventListener('change', (e) => {
      this.autoDraw = !!e.target.checked;
      this.showToast(this.autoDraw ? 'Oto Çek açıldı (Sıra gelince desteden otomatik çeker).' : 'Oto Çek kapatıldı.');
      if (this.autoDraw && this.game && this.game.activePlayer === 0 && !this.game.hasDrawn) {
        this.maybeTriggerAutoTurn();
      }
    });

    chkAutoPlay?.addEventListener('change', (e) => {
      this.autoPlay = !!e.target.checked;
      this.showToast(this.autoPlay ? '🤖 Oto Oyna açıldı (Yapay zeka yerinize oynayacak).' : 'Oto Oyna kapatıldı.');
      if (this.autoPlay && this.game && this.game.activePlayer === 0) {
        this.maybeTriggerAutoTurn();
      }
    });

    // 2. Çay Ismarla (Kahvehane Modu)
    const btnOpenTea = document.getElementById('btn-open-tea-menu');
    const teaPopover = document.getElementById('tea-treat-popover');
    const btnCloseTea = document.getElementById('btn-close-tea-popover');
    const btnTeaAll = document.getElementById('btn-tea-all');
    const btnEyvallah = document.getElementById('btn-tea-eyvallah');

    btnOpenTea?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!teaPopover) return;
      const isOpen = teaPopover.style.display === 'block';
      if (isOpen) {
        teaPopover.style.display = 'none';
        return;
      }

      const listEl = document.getElementById('tea-popover-list');
      if (listEl) {
        listEl.innerHTML = '';

        // Hediye Seçim Şeridi: Çay Dahil Tüm Hediyeler Mağazadan Paketle Alınır (13 Özel Animasyonlu Hediye!)
        const giftCatalog = [
          { id: 'gift_tea', icon: '☕', name: 'Tavşan Kanı Çay' },
          { id: 'gift_nazar', icon: '🧿', name: 'Nazar Boncuğu' },
          { id: 'gift_coffee', icon: '🍵', name: 'Türk Kahvesi' },
          { id: 'gift_soup', icon: '🍲', name: 'Mercimek Çorbası' },
          { id: 'gift_baklava', icon: '🍮', name: 'Fıstıklı Baklava' },
          { id: 'gift_hookah', icon: '💨', name: 'Nargile Keyfi' },
          { id: 'gift_rose', icon: '🌹', name: 'Kırmızı Gül' },
          { id: 'gift_bouquet', icon: '💐', name: 'Çiçek Buketi' },
          { id: 'gift_firework', icon: '🎆', name: 'Havai Fişek' },
          { id: 'gift_diamond', icon: '💎', name: 'Dev Elmas Yağmuru' },
          { id: 'gift_crown', icon: '👑', name: 'Altın Taç' },
          { id: 'gift_sportscar', icon: '🏎️', name: 'VIP Spor Araba' },
          { id: 'gift_dragon', icon: '🐉', name: 'Altın Ejderha' }
        ];
        const giftCounts = this.currentUser?.giftCounts || {};
        if (!this.selectedTableGift || this.selectedTableGift.id === 'tea') {
          this.selectedTableGift = giftCatalog.find(g => (giftCounts[g.id] || 0) > 0) || giftCatalog[0];
        }

        const pickerWrap = document.createElement('div');
        pickerWrap.className = 'tea-gift-picker';
        giftCatalog.forEach(g => {
          const qty = giftCounts[g.id] || 0;
          const isOwned = qty > 0;
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = `tea-gift-chip ${this.selectedTableGift.id === g.id ? 'active' : ''} ${!isOwned ? 'locked' : ''}`;
          chip.title = isOwned ? `${g.name} (${qty} Adet Kaldı)` : `${g.name} (Mağazadan Paket Al)`;
          chip.innerHTML = `<span>${g.icon}</span><small>x${qty}</small>`;
          chip.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (!isOwned) {
              this.showToast(`"${g.name}" çantanızda kalmadı! Mağaza → Hediyeler bölümünden paket alın 💎`, true);
              return;
            }
            this.selectedTableGift = g;
            pickerWrap.querySelectorAll('.tea-gift-chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
            // Hedef butonlardaki ikonu da anında güncelle
            listEl.querySelectorAll('.tea-target-btn span:last-child').forEach(sp => {
              sp.textContent = `${g.icon} Gönder`;
            });
          });
          pickerWrap.appendChild(chip);
        });
        listEl.appendChild(pickerWrap);

        for (let s = 1; s <= 3; s++) {
          const pName = (this.game && this.game.players && this.game.players[s]?.name) ||
                        (this.roomSeats && this.roomSeats[s]?.name) ||
                        (s === 1 ? 'Doğan Yıldız' : s === 2 ? 'Nur Kaya' : 'Ebru Uçar');
          const btn = document.createElement('button');
          btn.className = 'tea-target-btn';
          btn.innerHTML = `<span>${pName}</span><span>${this.selectedTableGift.icon} Gönder</span>`;
          btn.addEventListener('click', () => {
            teaPopover.style.display = 'none';
            this.sendTeaTreat(s, pName, this.selectedTableGift);
          });
          listEl.appendChild(btn);
        }
      }
      teaPopover.style.display = 'block';
    });

    btnCloseTea?.addEventListener('click', () => {
      if (teaPopover) teaPopover.style.display = 'none';
    });

    btnTeaAll?.addEventListener('click', () => {
      if (teaPopover) teaPopover.style.display = 'none';
      this.sendTeaTreat(-1, 'tüm masaya', this.selectedTableGift || { id: 'gift_tea', icon: '☕', name: 'Tavşan Kanı Çay' });
    });

    btnEyvallah?.addEventListener('click', () => {
      const banner = document.getElementById('tea-incoming-banner');
      if (banner) banner.style.display = 'none';
      const sender = this.currentUser?.username || 'Siz';
      const thanksLine = 'Eyvallah kral, eline sağlık! ☕';
      this.addChatMessage(sender, thanksLine);
      this.showChatBubble(sender, thanksLine);
      this.sendWs({
        action: 'tea_thanks',
        roomId: this.currentRoom?.id || 'LAL2Y6',
        sender,
        message: thanksLine
      });
    });

    document.addEventListener('click', (e) => {
      if (teaPopover && teaPopover.style.display === 'block' && !teaPopover.contains(e.target) && e.target !== btnOpenTea) {
        teaPopover.style.display = 'none';
      }
    });
  }

  maybeTriggerAutoTurn() {
    clearTimeout(this.autoTurnTimeout);
    if (!this.game || this.game.isRoundOver || this.game.activePlayer !== 0) return;

    // 1. Oto Oyna aktifse: çek + (101'de aç/işle) + at
    if (this.autoPlay) {
      this.autoTurnTimeout = setTimeout(() => {
        if (!this.game || this.game.isRoundOver || this.game.activePlayer !== 0 || !this.autoPlay) return;
        const isDuz = this.game.rules?.gameType === 'duz';
        const okeyInfo = this.game.deck?.okeyInfo;

        if (!this.game.hasDrawn) {
          this.game.drawFromDeck(0);
          if (this.isServerAuthoritative) return; // game_state_sync yeni taşla tekrar tetikleyecek
        }

        setTimeout(() => {
          if (!this.game || this.game.isRoundOver || this.game.activePlayer !== 0 || !this.autoPlay) return;
          try {
            const hand = this.game.hands[0] || [];
            let unusedTiles = hand;

            if (isDuz) {
              const winCheck = MeldValidator.checkDuzOkeyWinningHand(hand, okeyInfo);
              if (winCheck && winCheck.canFinish) {
                this.game.finishHand(0, winCheck.discardTile?.id || null);
                return;
              }
            } else if (this.botHelper && okeyInfo) {
              const best = this.botHelper.findBestMelds(hand, okeyInfo);
              if (best && best.unusedTiles) unusedTiles = best.unusedTiles;

              // 101 Okey: El açabiliyorsa aç
              if (!this.game.hasOpenedSeries[0] && !this.game.hasOpenedDouble[0]) {
                if (best && best.totalPoints >= (this.game.currentMinScore || 101) && best.melds.length > 0) {
                  const usedCount = best.melds.reduce((s, m) => s + m.length, 0);
                  if (hand.length - usedCount >= 1) {
                    this.game.openSeries(0, best.melds);
                    if (this.isServerAuthoritative) return; // game_state_sync kalan elle tekrar tetikleyecek
                  }
                }
              }
              // Açmışsa işlenecek taşları işle (yerel modda)
              if (!this.isServerAuthoritative && (this.game.hasOpenedSeries[0] || this.game.hasOpenedDouble[0])) {
                this.handleAutoLayOff();
              }
            }

            // En uygunsuz taşı at (BotAI.selectTileToDiscard ile doğru metot çağrısı)
            const currentHand = this.game.hands[0] || [];
            if (currentHand.length > 0) {
              let discardTile = currentHand[currentHand.length - 1];
              if (this.botHelper && okeyInfo && typeof this.botHelper.selectTileToDiscard === 'function') {
                const chosen = this.botHelper.selectTileToDiscard(currentHand, unusedTiles, this.game.tableMelds, okeyInfo);
                if (chosen) discardTile = chosen;
              }
              const res = this.game.discardTile(0, discardTile.id);
              if (!res || !res.success) {
                this.forceAutoDiscard(0);
              }
            }
          } catch (err) {
            console.warn('Oto Oyna hatası, yedek atış yapılıyor:', err);
            this.forceAutoDiscard(0);
          }
        }, 700);
      }, 750);
      return;
    }

    // 2. Sadece Oto Çek aktifse ve henüz taş çekilmediyse desteden otomatik çek
    if (this.autoDraw && !this.game.hasDrawn) {
      this.autoTurnTimeout = setTimeout(() => {
        if (!this.game || this.game.isRoundOver || this.game.activePlayer !== 0 || this.game.hasDrawn || !this.autoDraw) return;
        this.game.drawFromDeck(0);
      }, 650);
    }
  }

  sendTeaTreat(targetSeat, targetName, giftObj = null) {
    const now = Date.now();
    if (this.lastTeaSentAt && now - this.lastTeaSentAt < 5000) {
      const rem = Math.ceil((5000 - (now - this.lastTeaSentAt)) / 1000);
      this.showToast(`Hediye göndermek için ${rem} sn bekleyin (Spam koruması).`, true);
      return;
    }
    this.lastTeaSentAt = now;

    const rawGift = giftObj || { id: 'gift_tea', icon: '☕', name: 'Tavşan Kanı Çay' };
    const gift = rawGift.id === 'tea' ? { ...rawGift, id: 'gift_tea' } : rawGift;

    // Çay dahil tüm hediyeler ücretlidir: tek kişiye 1 adet, tüm masaya (3 kişiye) 3 adet düşer!
    const costQty = (targetSeat === -1) ? 3 : 1;
    const curCounts = this.currentUser?.giftCounts || {};
    const remQty = curCounts[gift.id] || 0;
    if (remQty < costQty) {
      this.showToast(
        targetSeat === -1
          ? `"${gift.name}" tüm masaya (3 kişiye) göndermek için en az 3 adet gerekiyor! (Çantanızda: ${remQty})`
          : `"${gift.name}" çantanızda kalmadı! Mağaza → Hediyeler bölümünden paket alabilirsiniz 💎`,
        true
      );
      return;
    }
    curCounts[gift.id] = remQty - costQty;
    if (curCounts[gift.id] <= 0) {
      delete curCounts[gift.id];
    }

    const sender = this.currentUser?.username || 'Siz';
    sound.playClick();

    const msg = targetSeat === -1
      ? `${sender} tüm masaya ${gift.name} hediye etti! ${gift.icon}`
      : `${sender}, ${targetName}'a ${gift.name} hediye etti! ${gift.icon}`;

    this.addChatMessage(`${gift.icon} Hediye`, msg);

    // 1.2 saniye ekranda gösterişli animasyon + sonrasında 10 saniye hedef koltuğun yanında dursun!
    this.playGiftShowcaseAndDock({
      sender,
      targetSeat,
      targetName,
      giftIcon: gift.icon,
      giftName: gift.name
    });

    // WebSocket ile diğer gerçek oyunculara ilet; WS kapalıysa HTTP /api/rooms/gift ile %100 ilet!
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendWs({
        action: 'tea_treat',
        roomId: this.currentRoom?.id || 'LAL2Y6',
        sender,
        targetSeat,
        targetName,
        giftId: gift.id,
        giftIcon: gift.icon,
        giftName: gift.name
      });
    } else if (this.authToken && this.currentRoom?.id) {
      fetch('/api/rooms/gift', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
        body: JSON.stringify({
          roomId: this.currentRoom.id,
          targetSeat,
          targetName,
          giftId: gift.id
        })
      }).then(r => r.json()).then(d => {
        if (d && d.success) {
          if (d.giftEvent?.id) {
            if (!this._seenRoomGiftIds) this._seenRoomGiftIds = new Set();
            this._seenRoomGiftIds.add(d.giftEvent.id);
          }
          if (d.giftCounts && this.currentUser) {
            this.currentUser.giftCounts = d.giftCounts;
          }
        } else if (d && d.reason) {
          this.showToast(d.reason, true);
        }
      }).catch(() => {});
    }

    // Sadece hediye edilen bot(lar) kendi koltuklarından kahvehane usulü teşekkür etsin
    const targets = targetSeat === -1 ? [1, 2, 3] : [targetSeat];
    const replies = gift.id === 'tea'
      ? [
          'Eyvallah kral, eline sağlık! ☕',
          'Sağ olasın, tavşan kanı olmuş! ☕',
          'İlaç gibi geldi valla, eyvallah! ☕',
          'Kesene bereket, afiyet olsun! ☕'
        ]
      : [
          `Vayy harika ${gift.name}, çok teşekkürler! ${gift.icon}`,
          `Kesene bereket kral, bayıldım! ${gift.icon}`,
          `Çok naziksin, eyvallah! ${gift.icon}`,
          `Masaya şeref verdin, sağ olasın! ${gift.icon}`
        ];

    targets.forEach((s, idx) => {
      const pObj = this.game && this.game.players && this.game.players[s];
      const isBot = pObj ? !!pObj.isBot : (this.currentRoom?.rules?.opponentType === 'bots');
      if (isBot) {
        const exactBotName = pObj?.name || (this.roomSeats && this.roomSeats[s]?.name) || (s === 1 ? 'Doğan Yıldız' : s === 2 ? 'Nur Kaya' : 'Ebru Uçar');
        setTimeout(() => {
          if (!this.currentRoom) return;
          const reply = replies[Math.floor(Math.random() * replies.length)];
          this.addChatMessage(exactBotName, reply);
          this.showChatBubble(exactBotName, reply, s);
        }, 1400 + idx * 700);
      }
    });
  }

  processRecentRoomChats(chats = []) {
    if (!Array.isArray(chats) || chats.length === 0) return;
    if (!this.sentMessageIds) this.sentMessageIds = new Set();
    const myId = Number(this.currentUser?.id || 0);
    for (const c of chats) {
      const cid = c.msgId || c.id;
      if (!cid || this.sentMessageIds.has(cid)) continue;
      this.sentMessageIds.add(cid);
      if (myId && Number(c.senderId) === myId) continue; // Gönderen zaten kendi ekranında gördü
      this.addChatMessage(c.sender || 'Oyuncu', c.message || '');
      this.showChatBubble(c.sender || 'Oyuncu', c.message || '');
    }
  }

  processRecentRoomGifts(gifts = []) {
    if (!Array.isArray(gifts) || gifts.length === 0) return;
    if (!this._seenRoomGiftIds) this._seenRoomGiftIds = new Set();
    const myId = Number(this.currentUser?.id || 0);
    for (const g of gifts) {
      if (!g || !g.id || this._seenRoomGiftIds.has(g.id)) continue;
      this._seenRoomGiftIds.add(g.id);
      if (myId && Number(g.senderId) === myId) continue; // Gönderen zaten kendi ekranında gördü
      const fromName = g.sender || 'Bir Oyuncu';
      const targetName = g.targetName || 'tüm masaya';
      const giftIcon = g.giftIcon || '🎁';
      const giftName = g.giftName || 'Hediye';
      this.addChatMessage(`${giftIcon} Hediye`, `${fromName}, ${targetName} ${giftName} hediye etti! ${giftIcon}`);
      this.playGiftShowcaseAndDock({
        sender: fromName,
        targetSeat: typeof g.targetSeat === 'number' ? g.targetSeat : -1,
        targetName,
        giftIcon,
        giftName
      });
      this.showIncomingTea(fromName, giftIcon, giftName);
    }
  }

  playGiftShowcaseAndDock({ sender = 'Oyuncu', targetSeat = -1, targetName = 'tüm masaya', giftIcon = '☕', giftName = 'Tavşan Kanı Çay' }) {
    const oldStage = document.getElementById('gift-showcase-stage');
    if (oldStage) {
      if (oldStage._rafId) cancelAnimationFrame(oldStage._rafId);
      oldStage.remove();
    }

    // Hızlı peş peşe gönderimlerde TikTok COMBO sayacı (x2, x3...)
    const now = Date.now();
    const comboKey = `${sender}|${giftName}`;
    if (this._lastGiftComboKey === comboKey && (now - (this._lastGiftComboAt || 0)) < 6500) {
      this._giftComboCount = (this._giftComboCount || 1) + 1;
    } else {
      this._lastGiftComboKey = comboKey;
      this._giftComboCount = 1;
    }
    this._lastGiftComboAt = now;
    const comboCount = this._giftComboCount;

    const lower = `${giftName} ${giftIcon}`.toLowerCase();
    let kind = 'crown';
    if (lower.includes('havai') || lower.includes('fişek') || lower.includes('fisek') || giftIcon === '🎆') kind = 'firework';
    else if (lower.includes('ejderha') || lower.includes('dragon') || giftIcon === '🐉') kind = 'dragon';
    else if (lower.includes('araba') || lower.includes('spor') || giftIcon === '🏎️') kind = 'sportscar';
    else if (lower.includes('elmas') || lower.includes('diamond') || giftIcon === '💎') kind = 'diamond';
    else if (lower.includes('nargile') || giftIcon === '💨') kind = 'hookah';
    else if (lower.includes('baklava') || giftIcon === '🍮') kind = 'baklava';
    else if (lower.includes('çorba') || lower.includes('corba') || giftIcon === '🍲') kind = 'soup';
    else if (lower.includes('kahve') || giftIcon === '🍵') kind = 'coffee';
    else if (lower.includes('çay') || lower.includes('cay') || giftIcon === '☕') kind = 'tea';
    else if (lower.includes('buket') || giftIcon === '💐') kind = 'bouquet';
    else if (lower.includes('gül') || lower.includes('gul') || giftIcon === '🌹') kind = 'rose';
    else if (lower.includes('nazar') || giftIcon === '🧿') kind = 'nazar';
    else if (lower.includes('taç') || lower.includes('tac') || giftIcon === '👑') kind = 'crown';

    const safeSender = this.escapeHtml(sender);
    const safeTarget = this.escapeHtml(targetName);
    const safeGiftName = this.escapeHtml(giftName);
    const safeIcon = this.escapeHtml(giftIcon);

    const cfgMap = {
      tea: {
        theme: 'tt-theme-tea',
        tagline: targetSeat === -1 ? '☕ TAVŞAN KANI ÇAY SERVİSİ! ☕' : '☕ SICACIK İNCE BELLİ ÇAY! ☕',
        particles: ['☕', '✨', '💨', '💛', '🌟', '🍪'],
        duration: 3600,
        heroHtml: `
          <div class="tt-scene-tea">
            <svg viewBox="0 0 260 230" class="tt-svg-scene" aria-hidden="true">
              <defs>
                <linearGradient id="teaLiquidGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#f59e0b"/>
                  <stop offset="45%" stop-color="#b91c1c"/>
                  <stop offset="100%" stop-color="#6b0f0f"/>
                </linearGradient>
                <linearGradient id="copperGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#fde68a"/>
                  <stop offset="50%" stop-color="#d97706"/>
                  <stop offset="100%" stop-color="#78350f"/>
                </linearGradient>
                <clipPath id="teaGlassClip">
                  <path d="M98,108 C94,132 103,144 103,160 C103,178 96,192 104,200 L156,200 C164,192 157,178 157,160 C157,144 166,132 162,108 Z"/>
                </clipPath>
              </defs>
              <!-- Çaydanlık (eğilip çay doldurur) -->
              <g class="tt-teapot-group">
                <ellipse cx="195" cy="56" rx="34" ry="26" fill="url(#copperGrad)" stroke="#fef3c7" stroke-width="2"/>
                <path d="M166,52 Q142,46 132,68" fill="none" stroke="url(#copperGrad)" stroke-width="8" stroke-linecap="round"/>
                <path d="M227,44 Q246,56 226,70" fill="none" stroke="#f59e0b" stroke-width="5" stroke-linecap="round"/>
                <ellipse cx="195" cy="31" rx="18" ry="6" fill="#fbbf24" stroke="#fef3c7" stroke-width="1.5"/>
                <circle cx="195" cy="24" r="5" fill="#fef08a"/>
              </g>
              <!-- Dökülen Tavşan Kanı Çay Akışı -->
              <path class="tt-pour-stream" d="M132,68 Q128,118 130,196" fill="none" stroke="url(#teaLiquidGrad)" stroke-width="6.5" stroke-linecap="round"/>
              <!-- Çay Tabağı -->
              <ellipse cx="130" cy="204" rx="52" ry="11" fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"/>
              <ellipse cx="130" cy="202" rx="36" ry="6" fill="#cbd5e1"/>
              <!-- İnce Belli Çay Bardağı Dolumu -->
              <g clip-path="url(#teaGlassClip)">
                <rect class="tt-tea-fill" x="88" y="108" width="84" height="96" fill="url(#teaLiquidGrad)"/>
                <ellipse class="tt-tea-surface" cx="130" cy="116" rx="32" ry="5" fill="#fbbf24" opacity="0.65"/>
              </g>
              <!-- Cam Bardak Çerçevesi ve Parlaması -->
              <path d="M98,108 C94,132 103,144 103,160 C103,178 96,192 104,200 L156,200 C164,192 157,178 157,160 C157,144 166,132 162,108 Z" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.88)" stroke-width="3"/>
              <path d="M107,118 C105,134 111,148 110,184" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="3" stroke-linecap="round"/>
              <!-- Yükselen Buharlar -->
              <path class="tt-steam s1" d="M114,98 Q106,80 116,64" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="3.5" stroke-linecap="round"/>
              <path class="tt-steam s2" d="M130,96 Q139,76 128,58" fill="none" stroke="rgba(255,255,255,0.8)" stroke-width="3.5" stroke-linecap="round"/>
              <path class="tt-steam s3" d="M146,98 Q154,80 144,64" fill="none" stroke="rgba(255,255,255,0.7)" stroke-width="3" stroke-linecap="round"/>
            </svg>
          </div>`
      },
      coffee: {
        theme: 'tt-theme-coffee',
        tagline: '🍵 BOL KÖPÜKLÜ TÜRK KAHVESİ! 🍵',
        particles: ['☕', '🍵', '✨', '💨', '🌟', '🍫'],
        duration: 3600,
        heroHtml: `
          <div class="tt-scene-coffee">
            <svg viewBox="0 0 260 230" class="tt-svg-scene" aria-hidden="true">
              <defs>
                <linearGradient id="coffeeGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#d6a97a"/>
                  <stop offset="22%" stop-color="#5c2d16"/>
                  <stop offset="100%" stop-color="#291208"/>
                </linearGradient>
                <linearGradient id="cezveGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#fde68a"/>
                  <stop offset="55%" stop-color="#b45309"/>
                  <stop offset="100%" stop-color="#451a03"/>
                </linearGradient>
                <clipPath id="coffeeCupClip">
                  <path d="M90,126 L170,126 C168,176 154,196 130,196 C106,196 92,176 90,126 Z"/>
                </clipPath>
              </defs>
              <!-- Bakır Cezve -->
              <g class="tt-teapot-group">
                <path d="M168,38 L216,38 L224,78 L160,78 Z" fill="url(#cezveGrad)" stroke="#fef3c7" stroke-width="2"/>
                <line x1="216" y1="48" x2="252" y2="28" stroke="#78350f" stroke-width="7" stroke-linecap="round"/>
              </g>
              <!-- Dökülen Kahve -->
              <path class="tt-pour-stream" d="M160,64 Q134,104 130,185" fill="none" stroke="#451a03" stroke-width="7" stroke-linecap="round"/>
              <!-- Fincan Tabağı -->
              <ellipse cx="130" cy="200" rx="56" ry="12" fill="#f8fafc" stroke="#d4af37" stroke-width="2.5"/>
              <!-- Fincan İçi Kahve & Bol Köpük Dolumu -->
              <g clip-path="url(#coffeeCupClip)">
                <rect class="tt-tea-fill" x="86" y="126" width="88" height="74" fill="url(#coffeeGrad)"/>
                <ellipse class="tt-coffee-foam" cx="130" cy="134" rx="38" ry="8" fill="#e7c697"/>
              </g>
              <!-- Fincan Gövdesi ve Kulpu -->
              <path d="M90,126 L170,126 C168,176 154,196 130,196 C106,196 92,176 90,126 Z" fill="rgba(255,255,255,0.1)" stroke="#fde68a" stroke-width="3.5"/>
              <path d="M168,136 C192,136 192,172 162,174" fill="none" stroke="#fde68a" stroke-width="5" stroke-linecap="round"/>
              <!-- Mis Gibi Buhar -->
              <path class="tt-steam s1" d="M112,116 Q104,96 116,78" fill="none" stroke="rgba(255,248,220,0.8)" stroke-width="3.5" stroke-linecap="round"/>
              <path class="tt-steam s2" d="M132,114 Q142,92 130,72" fill="none" stroke="rgba(255,248,220,0.85)" stroke-width="3.5" stroke-linecap="round"/>
              <path class="tt-steam s3" d="M150,116 Q158,96 146,78" fill="none" stroke="rgba(255,248,220,0.75)" stroke-width="3" stroke-linecap="round"/>
            </svg>
          </div>`
      },
      rose: {
        theme: 'tt-theme-rose',
        tagline: '🌹 AÇAN KIRMIZI GÜLLER ŞÖLENİ! 🌹',
        particles: ['🌹', '🌺', '💖', '❤️', '🌸', '✨', '💘'],
        duration: 3600,
        heroHtml: `
          <div class="tt-scene-rose">
            <svg viewBox="0 0 240 240" class="tt-svg-scene" aria-hidden="true">
              <defs>
                <radialGradient id="roseOuter" cx="50%" cy="40%" r="60%">
                  <stop offset="0%" stop-color="#fb7185"/>
                  <stop offset="65%" stop-color="#e11d48"/>
                  <stop offset="100%" stop-color="#881337"/>
                </radialGradient>
                <radialGradient id="roseInner" cx="50%" cy="45%" r="60%">
                  <stop offset="0%" stop-color="#fda4af"/>
                  <stop offset="55%" stop-color="#f43f5e"/>
                  <stop offset="100%" stop-color="#9f1239"/>
                </radialGradient>
              </defs>
              <!-- Yeşil Yapraklar -->
              <g class="tt-rose-leaves">
                <ellipse cx="72" cy="148" rx="34" ry="14" transform="rotate(-32 72 148)" fill="#15803d" stroke="#4ade80" stroke-width="1.5"/>
                <ellipse cx="168" cy="148" rx="34" ry="14" transform="rotate(32 168 148)" fill="#15803d" stroke="#4ade80" stroke-width="1.5"/>
                <ellipse cx="120" cy="176" rx="16" ry="30" fill="#166534" stroke="#4ade80" stroke-width="1.5"/>
              </g>
              <!-- Dış Taç Yapraklar (Açılır) -->
              <g class="tt-rose-layer-1">
                <ellipse cx="120" cy="68" rx="34" ry="44" fill="url(#roseOuter)" stroke="#fecdd3" stroke-width="1.2"/>
                <ellipse cx="120" cy="68" rx="34" ry="44" transform="rotate(72 120 120)" fill="url(#roseOuter)" stroke="#fecdd3" stroke-width="1.2"/>
                <ellipse cx="120" cy="68" rx="34" ry="44" transform="rotate(144 120 120)" fill="url(#roseOuter)" stroke="#fecdd3" stroke-width="1.2"/>
                <ellipse cx="120" cy="68" rx="34" ry="44" transform="rotate(216 120 120)" fill="url(#roseOuter)" stroke="#fecdd3" stroke-width="1.2"/>
                <ellipse cx="120" cy="68" rx="34" ry="44" transform="rotate(288 120 120)" fill="url(#roseOuter)" stroke="#fecdd3" stroke-width="1.2"/>
              </g>
              <!-- Orta Taç Yapraklar -->
              <g class="tt-rose-layer-2">
                <ellipse cx="120" cy="84" rx="26" ry="34" transform="rotate(36 120 120)" fill="url(#roseInner)" stroke="#ffe4e6" stroke-width="1.2"/>
                <ellipse cx="120" cy="84" rx="26" ry="34" transform="rotate(108 120 120)" fill="url(#roseInner)" stroke="#ffe4e6" stroke-width="1.2"/>
                <ellipse cx="120" cy="84" rx="26" ry="34" transform="rotate(180 120 120)" fill="url(#roseInner)" stroke="#ffe4e6" stroke-width="1.2"/>
                <ellipse cx="120" cy="84" rx="26" ry="34" transform="rotate(252 120 120)" fill="url(#roseInner)" stroke="#ffe4e6" stroke-width="1.2"/>
                <ellipse cx="120" cy="84" rx="26" ry="34" transform="rotate(324 120 120)" fill="url(#roseInner)" stroke="#ffe4e6" stroke-width="1.2"/>
              </g>
              <!-- İç Gonca Spiral -->
              <g class="tt-rose-core">
                <circle cx="120" cy="120" r="24" fill="#be123c" stroke="#fda4af" stroke-width="2"/>
                <path d="M120,120 C124,114 132,118 128,126 C122,135 108,131 110,118 C112,106 132,104 136,118" fill="none" stroke="#ffe4e6" stroke-width="3" stroke-linecap="round"/>
              </g>
            </svg>
          </div>`
      },
      bouquet: {
        theme: 'tt-theme-bouquet',
        tagline: '💐 ÇİÇEK BUKETİ BAHAR ŞÖLENİ! 💐',
        particles: ['💐', '🌷', '🌸', '🌺', '🌻', '🦋', '✨', '💖'],
        duration: 3600,
        heroHtml: `
          <div class="tt-scene-bouquet">
            <span class="tt-bq-fl f1">🌹</span>
            <span class="tt-bq-fl f2">🌷</span>
            <span class="tt-bq-fl f3">🌻</span>
            <span class="tt-bq-fl f4">🌺</span>
            <span class="tt-bq-fl f5">🌸</span>
            <span class="tt-bq-main">💐</span>
          </div>`
      },
      firework: {
        theme: 'tt-theme-firework',
        tagline: '🎆 HAVAİ FİŞEK GÖSTERİSİ! 🎆',
        particles: [],
        duration: 4000,
        useFireworksCanvas: true,
        heroHtml: `
          <div class="tt-scene-firework-badge">
            <div class="tt-fw-center-emoji">🎆</div>
          </div>`
      },
      nazar: {
        theme: 'tt-theme-nazar',
        tagline: '🧿 NAZAR BONCUĞU ENERJİ KALKANI! 🧿',
        particles: ['🧿', '💙', '⚡', '✨', '💎', '🌟'],
        duration: 3500,
        heroHtml: `
          <div class="tt-scene-nazar">
            <div class="tt-nazar-ring r1"></div>
            <div class="tt-nazar-ring r2"></div>
            <div class="tt-nazar-eye">
              <div class="tt-nazar-white">
                <div class="tt-nazar-cyan">
                  <div class="tt-nazar-pupil"></div>
                </div>
              </div>
            </div>
          </div>`
      },
      crown: {
        theme: 'tt-theme-vip',
        tagline: targetSeat === -1 ? '👑 KRALLARA LAYIK DEV HEDİYE! 👑' : '👑 ALTIN TAÇ TAKILDI! 👑',
        particles: ['👑', '💎', '🪙', '✨', '🌟', '🔥', '⚡'],
        duration: 3600,
        heroHtml: `
          <div class="tt-scene-crown">
            <div class="tt-crown-halo"></div>
            <div class="tt-crown-orbit">
              <span class="tt-orbit-dot d1">✨</span>
              <span class="tt-orbit-dot d2">💎</span>
              <span class="tt-orbit-dot d3">⭐</span>
            </div>
            <div class="tt-crown-icon">${safeIcon}</div>
          </div>`
      },
      soup: {
        theme: 'tt-theme-soup',
        tagline: '🍲 DUMANI TÜTEN MERCİMEK ÇORBASI! 🍲',
        particles: ['🍲', '🍋', '✨', '💨', '🔥', '🌟'],
        duration: 3600,
        heroHtml: `
          <div class="tt-scene-soup">
            <svg viewBox="0 0 260 220" class="tt-svg-scene" aria-hidden="true">
              <defs>
                <linearGradient id="soupBroth" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stop-color="#f59e0b"/>
                  <stop offset="50%" stop-color="#fbbf24"/>
                  <stop offset="100%" stop-color="#d97706"/>
                </linearGradient>
              </defs>
              <path class="tt-steam s1" d="M98,95 Q88,72 102,52" fill="none" stroke="rgba(255,255,255,0.8)" stroke-width="4" stroke-linecap="round"/>
              <path class="tt-steam s2" d="M130,90 Q142,64 128,42" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="4.5" stroke-linecap="round"/>
              <path class="tt-steam s3" d="M162,95 Q172,72 158,52" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="4" stroke-linecap="round"/>
              <path d="M56,118 C58,176 92,198 130,198 C168,198 202,176 204,118 Z" fill="#f8fafc" stroke="#cbd5e1" stroke-width="4"/>
              <ellipse cx="130" cy="118" rx="74" ry="20" fill="#e2e8f0" stroke="#94a3b8" stroke-width="2.5"/>
              <ellipse cx="130" cy="120" rx="64" ry="15" fill="url(#soupBroth)"/>
              <circle cx="112" cy="118" r="5" fill="#dc2626" opacity="0.85"/>
              <circle cx="144" cy="122" r="4" fill="#16a34a" opacity="0.85"/>
              <circle cx="128" cy="115" r="3.5" fill="#fef08a"/>
            </svg>
          </div>`
      },
      baklava: {
        theme: 'tt-theme-baklava',
        tagline: '🍮 FISTIKLI ALTIN BAKLAVA ZİYAFETİ! 🍮',
        particles: ['🍮', '✨', '💚', '🌟', '🍯', '💛'],
        duration: 3600,
        heroHtml: `
          <div class="tt-scene-baklava">
            <div class="tt-baklava-tray">
              <div class="tt-baklava-piece p1"></div>
              <div class="tt-baklava-piece p2"></div>
              <div class="tt-baklava-piece p3"></div>
              <div class="tt-baklava-pistachio">✨💚✨</div>
            </div>
          </div>`
      },
      hookah: {
        theme: 'tt-theme-hookah',
        tagline: '💨 NEON NARGİLE DUMAN ŞÖLENİ! 💨',
        particles: ['💨', '🟣', '🔵', '✨', '🔥', '🌟'],
        duration: 3600,
        heroHtml: `
          <div class="tt-scene-hookah">
            <div class="tt-smoke-ring sr1"></div>
            <div class="tt-smoke-ring sr2"></div>
            <div class="tt-smoke-ring sr3"></div>
            <div class="tt-hookah-ember">🔥</div>
          </div>`
      },
      diamond: {
        theme: 'tt-theme-diamond',
        tagline: '💎 DEV ELMAS YAĞMURU! 💎',
        particles: ['💎', '✨', '💠', '⚡', '🌟', '🔷'],
        duration: 3600,
        heroHtml: `
          <div class="tt-scene-diamond">
            <div class="tt-diamond-orbit"></div>
            <svg viewBox="0 0 200 180" class="tt-diamond-svg" aria-hidden="true">
              <defs>
                <linearGradient id="diamG1" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#e0f2fe"/>
                  <stop offset="45%" stop-color="#38bdf8"/>
                  <stop offset="100%" stop-color="#6366f1"/>
                </linearGradient>
              </defs>
              <polygon points="45,22 155,22 188,68 100,168 12,68" fill="url(#diamG1)" stroke="#ffffff" stroke-width="3"/>
              <polyline points="12,68 188,68" fill="none" stroke="rgba(255,255,255,0.8)" stroke-width="2.5"/>
              <polyline points="45,22 68,68 100,168 132,68 155,22" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="2"/>
              <polyline points="68,68 100,22 132,68" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="2"/>
            </svg>
          </div>`
      },
      sportscar: {
        theme: 'tt-theme-sportscar',
        tagline: '🏎️ VIP SÜPER SPOR ARABA GELDİ! 🏎️',
        particles: ['🏎️', '🔥', '💨', '⚡', '🏁', '✨'],
        duration: 3800,
        heroHtml: `
          <div class="tt-scene-car">
            <div class="tt-car-speedlines"></div>
            <div class="tt-car-drive">
              <span class="tt-car-flame">🔥💨</span>
              <span class="tt-car-emoji">🏎️</span>
            </div>
          </div>`
      },
      dragon: {
        theme: 'tt-theme-dragon',
        tagline: '🐉 EFSANEVİ ALTIN EJDERHA UYANDI! 🐉',
        particles: ['🐉', '🔥', '⚡', '👑', '💥', '✨', '🌟'],
        duration: 4000,
        heroHtml: `
          <div class="tt-scene-dragon">
            <div class="tt-dragon-aura"></div>
            <div class="tt-dragon-swoop">
              <span class="tt-dragon-emoji">🐉</span>
              <span class="tt-dragon-fire">🔥🔥🔥</span>
            </div>
          </div>`
      }
    };

    const cfg = cfgMap[kind] || cfgMap.crown;

    // Coşkulu ses + hafif ekran sarsıntısı
    try { sound.playFanfare?.(); } catch (e) {}
    const tableView = document.getElementById('table-view');
    if (tableView) {
      tableView.classList.remove('tt-gift-shake');
      void tableView.offsetWidth;
      tableView.classList.add('tt-gift-shake');
      setTimeout(() => tableView.classList.remove('tt-gift-shake'), 600);
    }

    const stage = document.createElement('div');
    stage.id = 'gift-showcase-stage';
    stage.className = `tt-gift-stage ${cfg.theme} tt-kind-${kind}`;
    stage.innerHTML = `
      <div class="tt-gift-aurora"></div>
      ${cfg.useFireworksCanvas ? '<canvas class="tt-fw-canvas"></canvas>' : '<div class="tt-gift-rays"></div>'}
      <div class="tt-shockwave tt-sw-1"></div>
      <div class="tt-shockwave tt-sw-2"></div>
      <div class="tt-particle-layer"></div>
      <div class="tt-gift-hero">
        <div class="tt-tagline">${cfg.tagline}</div>
        <div class="tt-hero-stage">${cfg.heroHtml}</div>
        <div class="tt-gift-ribbon">
          <div class="tt-ribbon-shine"></div>
          <div class="tt-ribbon-main">
            <span class="tt-ribbon-sender">👑 ${safeSender}</span>
            <span class="tt-ribbon-arrow">➤</span>
            <span class="tt-ribbon-target">${safeTarget}</span>
          </div>
          <div class="tt-ribbon-gift-name">${safeIcon} ${safeGiftName} ${comboCount > 1 ? `<span class="tt-combo-badge">x${comboCount} COMBO!</span>` : ''}</div>
        </div>
      </div>
    `;
    document.body.appendChild(stage);

    // 1) HAVAİ FİŞEK ÖZEL GERÇEK FİZİKLİ CANVAS MOTORU (Roketler fırlayıp gökyüzünde patlar!)
    if (cfg.useFireworksCanvas) {
      const canvas = stage.querySelector('.tt-fw-canvas');
      if (canvas) {
        const ctx = canvas.getContext('2d');
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = window.innerWidth;
        const h = window.innerHeight;
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        ctx.scale(dpr, dpr);

        const palettes = [
          ['#fde047', '#f59e0b', '#ffffff'],
          ['#f43f5e', '#fb7185', '#fde047'],
          ['#38bdf8', '#22d3ee', '#ffffff'],
          ['#c084fc', '#f472b6', '#fde047'],
          ['#34d399', '#a3e635', '#ffffff']
        ];
        const rockets = [];
        const sparks = [];
        const launchRocket = (delayMs, xFrac, targetYFrac) => {
          setTimeout(() => {
            if (!stage.parentElement) return;
            const pal = palettes[Math.floor(Math.random() * palettes.length)];
            rockets.push({
              x: w * xFrac,
              y: h + 10,
              vx: (Math.random() - 0.5) * 2.2,
              vy: -(h * (1 - targetYFrac)) / 24,
              targetY: h * targetYFrac,
              pal,
              trail: []
            });
          }, delayMs);
        };
        // 10 ardışık havai fişek roketi!
        launchRocket(0, 0.22, 0.28);
        launchRocket(160, 0.78, 0.26);
        launchRocket(320, 0.50, 0.20);
        launchRocket(620, 0.32, 0.34);
        launchRocket(780, 0.68, 0.32);
        launchRocket(1050, 0.16, 0.36);
        launchRocket(1220, 0.84, 0.34);
        launchRocket(1500, 0.44, 0.24);
        launchRocket(1720, 0.58, 0.22);
        launchRocket(2050, 0.50, 0.30);

        const explode = (rx, ry, pal) => {
          const count = window.innerWidth < 768 ? 55 : 85;
          for (let i = 0; i < count; i++) {
            const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
            const spd = 2.2 + Math.random() * 7.8;
            sparks.push({
              x: rx,
              y: ry,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              alpha: 1,
              decay: 0.013 + Math.random() * 0.015,
              color: pal[i % pal.length],
              size: 2.2 + Math.random() * 2.8,
              twinkle: Math.random() > 0.5
            });
          }
        };

        const tick = () => {
          if (!stage.parentElement) return;
          ctx.globalCompositeOperation = 'destination-out';
          ctx.fillStyle = 'rgba(0, 0, 0, 0.20)';
          ctx.fillRect(0, 0, w, h);
          ctx.globalCompositeOperation = 'lighter';

          for (let i = rockets.length - 1; i >= 0; i--) {
            const r = rockets[i];
            r.trail.push({ x: r.x, y: r.y });
            if (r.trail.length > 8) r.trail.shift();
            r.x += r.vx;
            r.y += r.vy;
            r.vy *= 0.985;
            for (let t = 0; t < r.trail.length; t++) {
              ctx.beginPath();
              ctx.arc(r.trail[t].x, r.trail[t].y, (t / r.trail.length) * 3.5, 0, Math.PI * 2);
              ctx.fillStyle = r.pal[0];
              ctx.globalAlpha = (t / r.trail.length) * 0.85;
              ctx.fill();
            }
            ctx.globalAlpha = 1;
            if (r.y <= r.targetY || r.vy > -1.5) {
              explode(r.x, r.y, r.pal);
              rockets.splice(i, 1);
            }
          }

          for (let i = sparks.length - 1; i >= 0; i--) {
            const s = sparks[i];
            s.x += s.vx;
            s.y += s.vy;
            s.vx *= 0.975;
            s.vy = s.vy * 0.975 + 0.11; // yerçekimi
            s.alpha -= s.decay;
            if (s.alpha <= 0.02) {
              sparks.splice(i, 1);
              continue;
            }
            ctx.globalAlpha = s.twinkle ? Math.max(0.1, s.alpha * (0.65 + Math.random() * 0.35)) : s.alpha;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
            ctx.fillStyle = s.color;
            ctx.fill();
          }
          ctx.globalAlpha = 1;
          stage._rafId = requestAnimationFrame(tick);
        };
        stage._rafId = requestAnimationFrame(tick);
      }
    }

    // 2) Diğer hediyeler için türe özel parçacık yağmuru / fırtınası
    const pLayer = stage.querySelector('.tt-particle-layer');
    if (pLayer && cfg.particles.length > 0) {
      const totalParticles = window.innerWidth < 768 ? 42 : 68;
      const confettiColors = ['#fde047', '#f43f5e', '#38bdf8', '#a855f7', '#34d399', '#fb923c'];
      for (let i = 0; i < totalParticles; i++) {
        const el = document.createElement('span');
        const isBurst = i < Math.floor(totalParticles * 0.45);
        if (isBurst) {
          el.className = 'tt-p-burst';
          el.textContent = cfg.particles[i % cfg.particles.length];
          const angle = (Math.PI * 2 * i) / Math.floor(totalParticles * 0.45) + (Math.random() - 0.5) * 0.35;
          const dist = 150 + Math.random() * Math.min(window.innerWidth, window.innerHeight) * 0.52;
          el.style.setProperty('--tx', `${Math.cos(angle) * dist}px`);
          el.style.setProperty('--ty', `${Math.sin(angle) * dist}px`);
          el.style.setProperty('--rot', `${(Math.random() - 0.5) * 420}deg`);
          el.style.fontSize = `${20 + Math.floor(Math.random() * 26)}px`;
          el.style.animationDelay = `${(Math.random() * 0.35).toFixed(2)}s`;
          el.style.animationDuration = `${(1.8 + Math.random() * 1.2).toFixed(2)}s`;
        } else {
          el.className = 'tt-p-rain';
          if (kind === 'crown' && i % 4 === 0) {
            el.classList.add('tt-p-confetti');
            el.style.background = confettiColors[i % confettiColors.length];
          } else {
            el.textContent = cfg.particles[i % cfg.particles.length];
            el.style.fontSize = `${18 + Math.floor(Math.random() * 24)}px`;
          }
          el.style.left = `${Math.random() * 100}%`;
          el.style.setProperty('--drift', `${(Math.random() - 0.5) * 140}px`);
          el.style.animationDelay = `${(Math.random() * 1.0).toFixed(2)}s`;
          el.style.animationDuration = `${(2.0 + Math.random() * 1.4).toFixed(2)}s`;
        }
        pLayer.appendChild(el);
      }
    }

    // Şölen sonrası koltuk yanına sabitle
    clearTimeout(this._giftShowcaseTimer);
    this._giftShowcaseTimer = setTimeout(() => {
      stage.classList.add('tt-fade-out');
      const targets = targetSeat === -1 ? [1, 2, 3] : [targetSeat];
      targets.forEach(s => this.showSeatTeaCup(s, giftIcon, giftName, sender));
      setTimeout(() => {
        if (stage._rafId) cancelAnimationFrame(stage._rafId);
        if (stage.parentElement) stage.remove();
      }, 450);
    }, cfg.duration || 3500);
  }

  showSeatTeaCup(seatIdx, giftIcon = '☕', giftName = 'Tavşan Kanı Çay', sender = '') {
    let anchor = null;
    if (seatIdx === 0) {
      anchor = document.querySelector('.player-identity-strip') || document.querySelector('.player-station-bottom');
    } else {
      const seatEl = document.getElementById(`seat-${seatIdx}`);
      anchor = seatEl?.querySelector('.avatar-wrap, .player-avatar-small') || seatEl;
    }
    if (!anchor) return;

    const existing = anchor.querySelector('.seat-tea-cup');
    if (existing) existing.remove();

    const cup = document.createElement('div');
    cup.className = 'seat-tea-cup seat-gift-dock';
    cup.title = sender ? `${sender} hediyesi: ${giftName}` : giftName;
    cup.innerHTML = `<span class="dock-emoji">${giftIcon}</span>`;
    anchor.appendChild(cup);

    // Hediye edilen kişinin yanında 10 saniye boyunca gururla dursun
    setTimeout(() => {
      cup.classList.add('dock-fade-out');
      setTimeout(() => {
        if (cup.parentElement) cup.remove();
      }, 300);
    }, 10000);
  }

  showIncomingTea(fromName, giftIcon = '☕', giftName = 'tavşan kanı çay') {
    this.lastTeaSender = fromName;
    const banner = document.getElementById('tea-incoming-banner');
    const textEl = document.getElementById('tea-incoming-text');
    if (textEl) textEl.textContent = `${giftIcon} ${fromName} sana ${giftName} hediye etti!`;
    if (banner) {
      banner.style.display = 'flex';
      clearTimeout(this.teaBannerTimeout);
      this.teaBannerTimeout = setTimeout(() => {
        banner.style.display = 'none';
      }, 10000);
    }
  }

  // ========================================================
  // 15. TAM SAYFA MAĞAZA (SHOP PAGE), 7 GÜNLÜK ÖDÜL & XP/ÇİP SİSTEMİ
  // ========================================================
  initShopAndDailyRewards() {
    this.shopCatalog = [];
    this.shopTariffs = [];
    this.shopActiveCategory = 'tariffs';

    document.getElementById('btn-open-shop')?.addEventListener('click', () => this.openShopModal());
    document.getElementById('btn-table-shop')?.addEventListener('click', () => {
      document.getElementById('modal-table-menu')?.classList.remove('open');
      this.openShopModal();
    });
    document.getElementById('btn-close-shop-page')?.addEventListener('click', () => {
      const shopView = document.getElementById('shop-view');
      if (shopView) {
        shopView.classList.add('hidden');
        shopView.style.display = 'none';
      }
    });

    document.querySelectorAll('#shop-tabs [data-shop-cat]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#shop-tabs [data-shop-cat]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.shopActiveCategory = btn.getAttribute('data-shop-cat') || 'tariffs';
        this.renderShopItems();
      });
    });

    document.getElementById('btn-close-daily')?.addEventListener('click', () => {
      document.getElementById('modal-daily-rewards')?.classList.remove('open');
    });

    document.getElementById('btn-claim-daily-now')?.addEventListener('click', async () => {
      if (!this.authToken) {
        this.showToast('Günlük ödül almak için giriş yapmalısınız.', true);
        return;
      }
      try {
        const res = await fetch('/api/user/daily-bonus', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${this.authToken}` }
        });
        const data = await res.json();
        if (data.success && data.user) {
          this.setUser(data.user);
          sound.playMeld();
          this.showToast(data.message || '🎁 Günlük ödül alındı!');
          if (data.levelUp) {
            setTimeout(() => {
              this.showToast(`🎉 SEVİYE ATLADIN! Seviye ${data.levelUp.newLevel} (+${data.levelUp.bonusChips.toLocaleString('tr-TR')} Çip & +${data.levelUp.bonusDiamonds} Elmas)!`);
            }, 1500);
          }
          this.openDailyRewardsModal();
        } else {
          this.showToast(data.reason || 'Ödül şu anda alınamıyor.', true);
        }
      } catch (e) {
        this.showToast('Ödül servisine bağlanılamadı.', true);
      }
    });
  }

  async openShopModal() {
    if (!this.authToken) {
      this.showToast('Mağazayı kullanmak için lütfen giriş yapın.', true);
      return;
    }
    if (this.currentUser) this.setUser(this.currentUser);
    const shopView = document.getElementById('shop-view');
    if (shopView) {
      shopView.classList.remove('hidden');
      shopView.style.display = 'flex';
    }

    try {
      const res = await fetch('/api/shop/items', {
        headers: { 'Authorization': `Bearer ${this.authToken}` }
      });
      const data = await res.json();
      if (data.success) {
        this.shopCatalog = data.items || [];
        this.shopTariffs = data.tariffs || [];
        this.shopOwnedIds = new Set(data.ownedIds || []);
        this.shopEquippedFrame = data.equippedFrame || 'none';
        this.shopEquippedTheme = data.equippedTheme || 'emerald';
        this.renderShopItems();
      }
    } catch (e) {
      this.showToast('Mağaza yüklenemedi.', true);
    }
  }

  renderShopItems() {
    const grid = document.getElementById('shop-items-grid');
    if (!grid) return;
    grid.innerHTML = '';

    // 1. TL Fiyat Tarifeleri (Çip Satın Al)
    if (this.shopActiveCategory === 'tariffs') {
      for (const pkg of (this.shopTariffs || [])) {
        const card = document.createElement('div');
        card.className = 'shop-item-card';
        card.innerHTML = `
          <div>
            <span class="tariff-badge">${pkg.badge}</span>
            <div class="shop-item-icon">${pkg.icon}</div>
            <div class="shop-item-title">${pkg.name}</div>
            <div class="shop-item-desc">🪙 <b>${pkg.chips.toLocaleString('tr-TR')} Çip</b><br>💎 +${pkg.bonusDiamonds} Bonus Elmas</div>
          </div>
          <div class="shop-item-footer">
            <span class="shop-price-tag">${pkg.priceTl.toFixed(2).replace('.', ',')} TL</span>
            <button class="btn btn-gold btn-sm btn-buy-tariff">Satın Al</button>
          </div>
        `;
        card.querySelector('.btn-buy-tariff')?.addEventListener('click', () => {
          this.openPaytrCheckout({
            id: pkg.id,
            name: pkg.name,
            price: pkg.priceTl,
            summary: `${pkg.icon} <b>${pkg.name}</b> — ${pkg.chips.toLocaleString('tr-TR')} Çip + ${pkg.bonusDiamonds} Elmas • <b>${pkg.priceTl.toFixed(2).replace('.', ',')} TL</b>`
          });
        });
        grid.appendChild(card);
      }
      return;
    }

    // 2. Elmas Mağazası (Hediyeler), Çerçeveler, Temalar, Boostlar
    const items = this.shopCatalog.filter(it => it.type === this.shopActiveCategory);

    for (const item of items) {
      const isPermanent = item.type === 'frame' || item.type === 'theme' || item.type === 'rack';
      const isGift = item.type === 'gift';
      const giftQty = isGift ? (this.currentUser?.giftCounts?.[item.id] || 0) : 0;
      const isOwned = isPermanent && this.shopOwnedIds && this.shopOwnedIds.has(item.id);
      const isEquipped = (item.type === 'frame' && this.shopEquippedFrame === item.id) ||
                         (item.type === 'theme' && this.shopEquippedTheme === item.id) ||
                         (item.type === 'rack' && this.shopEquippedRack === item.id);

      const card = document.createElement('div');
      card.className = `shop-item-card ${isOwned ? 'owned' : ''}`;
      const priceStr = item.currency === 'tl'
        ? `💳 ${Number(item.price).toFixed(2).replace('.', ',')} TL`
        : (item.currency === 'diamonds'
          ? `💎 ${item.price.toLocaleString('tr-TR')}`
          : `🪙 ${item.price.toLocaleString('tr-TR')}`);

      let actionBtnHtml = `<button class="btn btn-gold btn-sm btn-shop-act">${isGift ? `Paket Al (+${item.packQty || 1})` : 'Satın Al'}</button>`;
      if (isEquipped) {
        actionBtnHtml = `<button class="btn btn-secondary btn-sm btn-shop-act">Çıkar ✓</button>`;
      } else if (isPermanent && isOwned) {
        actionBtnHtml = `<button class="btn btn-success btn-sm btn-shop-act">Kuşan</button>`;
      }

      const giftStockBadge = isGift
        ? `<span class="tariff-badge">${giftQty > 0 ? `🎒 Çantada: ${giftQty} Adet` : `📦 ${item.packQty || 1} Adet Paket`}</span>`
        : (item.badge ? `<span class="tariff-badge">${item.badge}</span>` : '');

      const rackPreviewCls = item.type === 'rack' ? `rack-preview-swatch rack-theme-${item.id}` : '';
      const visualPreview = (item.type === 'frame' && item.image_url)
        ? `<div class="shop-frame-preview-box btn-shop-preview-trigger" title="Büyük önizleme için tıkla">
             <img class="shop-frame-av" src="${this.getAvatarUrl(this.currentUser?.avatar)}" alt="">
             <img class="shop-frame-overlay" src="${item.image_url}" alt="${item.name}">
           </div>`
        : (item.type === 'rack'
          ? `<div class="${rackPreviewCls}" title="${this.escapeHtml(item.name)}">
               <span class="rack-swatch-tile">10</span><span class="rack-swatch-tile r">11</span><span class="rack-swatch-tile b">12</span>
             </div>`
          : `<div class="shop-item-icon">${item.icon}</div>`);

      const previewBtnHtml = (item.type === 'frame' && item.image_url)
        ? `<button type="button" class="btn btn-secondary btn-sm btn-shop-preview" style="padding:5px 9px;">👁️ Önizle</button>`
        : '';

      card.innerHTML = `
        <div>
          ${giftStockBadge}
          ${visualPreview}
          <div class="shop-item-title">${item.name}</div>
          <div class="shop-item-desc">${item.description || item.desc || ''}</div>
        </div>
        <div class="shop-item-footer">
          <span class="shop-price-tag">${isOwned ? 'Envanterinde' : priceStr}</span>
          <div style="display:flex; gap:6px; align-items:center;">
            ${previewBtnHtml}
            ${actionBtnHtml}
          </div>
        </div>
      `;

      const openPreview = () => {
        if (item.type === 'frame' && item.image_url) {
          this.openFramePreviewModal(item, { isOwned, isEquipped, priceStr, onAction: () => card.querySelector('.btn-shop-act')?.click() });
        }
      };
      card.querySelector('.btn-shop-preview')?.addEventListener('click', openPreview);
      card.querySelector('.btn-shop-preview-trigger')?.addEventListener('click', openPreview);

      card.querySelector('.btn-shop-act')?.addEventListener('click', async () => {
        try {
          if (isPermanent && isOwned) {
            const targetId = isEquipped ? (item.type === 'frame' ? 'none' : (item.type === 'rack' ? 'default' : 'emerald')) : item.id;
            const res = await fetch('/api/shop/equip', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
              body: JSON.stringify({ type: item.type, itemId: targetId })
            });
            const d = await res.json();
            if (d.success && d.user) {
              this.setUser(d.user);
              this.shopEquippedFrame = d.user.equipped_frame || 'none';
              this.shopEquippedTheme = d.user.equipped_theme || 'emerald';
              this.shopEquippedRack = d.user.equipped_rack || 'default';
              this.renderShopItems();
              this.showToast(d.message || 'Güncellendi!');
              sound.playClick();
            }
          } else if (item.currency === 'tl') {
            this.openPaytrCheckout({
              id: item.id,
              name: item.name,
              price: item.price,
              summary: `${item.icon} <b>${item.name}</b> — <b>${Number(item.price).toFixed(2).replace('.', ',')} TL</b>`
            });
          } else {
            const res = await fetch('/api/shop/buy', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
              body: JSON.stringify({ itemId: item.id })
            });
            const d = await res.json();
            if (res.ok && d.success && d.user) {
              this.setUser(d.user);
              this.shopOwnedIds = new Set((d.user.inventory || []).map(i => i.item_id));
              this.shopEquippedFrame = d.user.equipped_frame || 'none';
              this.shopEquippedTheme = d.user.equipped_theme || 'emerald';
              this.shopEquippedRack = d.user.equipped_rack || 'default';
              this.renderShopItems();
              this.showToast(d.message || 'Satın alındı!');
              sound.playMeld();
            } else {
              this.showToast(d.reason || 'Satın alma başarısız.', true);
            }
          }
        } catch (err) {
          this.showToast('Mağaza işlemi sırasında hata oluştu.', true);
        }
      });

      grid.appendChild(card);
    }
  }

  async openDailyRewardsModal() {
    if (!this.authToken) {
      this.showToast('Günlük ödüller için lütfen giriş yapın.', true);
      return;
    }
    const modal = document.getElementById('modal-daily-rewards');
    const grid = document.getElementById('daily-rewards-grid');
    const infoEl = document.getElementById('daily-streak-info');
    const claimBtn = document.getElementById('btn-claim-daily-now');
    if (modal) modal.classList.add('open');

    try {
      const res = await fetch('/api/user/daily-status', {
        headers: { 'Authorization': `Bearer ${this.authToken}` }
      });
      const data = await res.json();
      if (!data.success) return;

      if (infoEl) {
        infoEl.textContent = data.canClaim
          ? `🔥 Mevcut Seri: ${data.currentStreak} Gün • Bugünkü ${data.nextDay}. Gün ödülün hazır!`
          : `🔥 Mevcut Seri: ${data.currentStreak} Gün • Sonraki ödül: ${Math.floor(data.remainingMinutes / 60)}s ${data.remainingMinutes % 60}dk sonra`;
      }
      if (claimBtn) {
        claimBtn.disabled = !data.canClaim;
        claimBtn.textContent = data.canClaim
          ? `🎁 ${data.nextDay}. GÜN ÖDÜLÜNÜ AL`
          : `⏳ ${Math.floor(data.remainingMinutes / 60)}s ${data.remainingMinutes % 60}dk Bekle`;
      }

      if (grid && data.rewards) {
        grid.innerHTML = data.rewards.map(r => {
          const isClaimed = r.day <= (data.currentStreak || 0) && !(data.canClaim && data.nextDay === 1);
          const isCurrent = data.canClaim && r.day === data.nextDay;
          return `
            <div class="daily-day-card ${isClaimed ? 'claimed' : ''} ${isCurrent ? 'current-day' : ''}">
              <div class="daily-day-title">${r.label}</div>
              <div class="daily-day-val">🪙 ${r.chips.toLocaleString('tr-TR')}</div>
              <div class="daily-day-val">💎 ${r.diamonds}</div>
              <div class="daily-day-xp">+${r.xp} XP</div>
              <div style="font-size:10px; color:${isClaimed ? '#10b981' : (isCurrent ? '#ffd54f' : '#64748b')}; font-weight:800;">
                ${isClaimed ? 'Alındı ✓' : (isCurrent ? 'HAZIR!' : 'Kilitli')}
              </div>
            </div>
          `;
        }).join('');
      }
    } catch (e) {
      this.showToast('Günlük ödül durumu alınamadı.', true);
    }
  }

  async grantUserProgress({ xp = 0, chips = 0, played = false, won = false, openedMeld = false, treatedTea = false }) {
    if (!this.authToken) return;
    try {
      const res = await fetch('/api/user/reward-progress', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.authToken}`
        },
        body: JSON.stringify({ xp, chips, played, won, openedMeld, treatedTea })
      });
      const data = await res.json();
      if (res.ok && data.success && data.user) {
        this.setUser(data.user);
        if (data.levelUp) {
          setTimeout(() => {
            this.showToast(`🎉 SEVİYE ATLADIN! Seviye ${data.levelUp.newLevel} (+${data.levelUp.bonusChips.toLocaleString('tr-TR')} Çip & +${data.levelUp.bonusDiamonds} Elmas)!`);
          }, 1200);
        }
      }
    } catch (e) {}
  }

  // ========================================================
  // 16. AÇIK/KOYU TEMA, DUYURULAR, GÖREVLER, SIRALAMA, DESTEK & DAVET LİNKİ
  // ========================================================
  initCommunityAndThemeFeatures() {
    // 1. Açık / Koyu Tema Değiştirme + Admin SQL Renklerini Yükleme
    const applyThemeMode = (mode) => {
      if (mode === 'light') {
        document.body.classList.add('light-theme');
      } else {
        document.body.classList.remove('light-theme');
      }
      const btn = document.getElementById('btn-toggle-theme');
      if (btn) {
        const ic = btn.querySelector('.qt-icon');
        const lb = btn.querySelector('.qt-label');
        if (ic && lb) {
          ic.textContent = mode === 'light' ? '☀️' : '🌙';
          lb.textContent = mode === 'light' ? 'Açık Tema' : 'Koyu Tema';
        } else {
          btn.textContent = mode === 'light' ? '☀️ Açık' : '🌙 Koyu';
        }
      }
    };

    const savedMode = localStorage.getItem('okey_theme_mode');
    if (savedMode) applyThemeMode(savedMode);

    const loadSiteTheme = () => fetch('/api/theme').then(r => r.json()).then(d => {
      if (!d.success || !d.theme) return;
      const t = d.theme;
      if (!savedMode && t.defaultMode) applyThemeMode(t.defaultMode);
      if (t.bgDark) document.documentElement.style.setProperty('--bg-dark', t.bgDark);
      if (t.accentGold) document.documentElement.style.setProperty('--gold-primary', t.accentGold);
      if (t.btnPrimary) document.documentElement.style.setProperty('--green-primary', t.btnPrimary);
      if (t.frameCatalog) {
        this.frameCatalog = t.frameCatalog;
        if (this.currentUser?.equipped_frame) {
          this.applyRealAvatarFrame('#lobby-user-avatar', this.currentUser.equipped_frame, false);
          this.applyRealAvatarFrame('#prof-avatar-img', this.currentUser.equipped_frame, false);
          this.applyRealAvatarFrame('#table-user-avatar', this.currentUser.equipped_frame, true);
        }
      }
      this.applySeasonalTheme(t.seasonalTheme || 'none', !!t.seasonalSnowEnabled, t.seasonalSnowDensity || 'light');
      if (t.startingChips && Number(t.startingChips) > 0) {
        const regBtn = document.getElementById('gate-reg-submit-btn');
        if (regBtn) {
          regBtn.innerHTML = `<span class="icon-plus-slot"></span> KAYIT OL &amp; ${Number(t.startingChips).toLocaleString('tr-TR')} ÇİP AL`;
        }
      }
      if (t.siteName) {
        const at = document.getElementById('auth-site-title');
        const lt = document.getElementById('lobby-site-title');
        if (at) at.textContent = t.siteName.toUpperCase();
        if (lt) lt.textContent = t.siteName.toUpperCase();
        document.title = t.siteName;
      }
      if (t.siteLogo) {
        const aLogo = document.getElementById('auth-site-logo');
        const aDef = document.getElementById('auth-default-logo-icon');
        const lLogo = document.getElementById('lobby-site-logo');
        const lDef = document.getElementById('logo-icon-slot');
        if (aLogo) { aLogo.src = t.siteLogo; aLogo.style.display = 'block'; }
        if (aDef) aDef.style.display = 'none';
        if (lLogo) { lLogo.src = t.siteLogo; lLogo.style.display = 'block'; }
        if (lDef) lDef.style.display = 'none';
      }

      // Admin Panelden Gelen Masa Bahis Seçenekleri (1000, 2500 vb.) ve El Sayıları (1 = Tek Ellik)
      if (Array.isArray(t.roomStakeOptions) && t.roomStakeOptions.length > 0) {
        const stakeSel = document.getElementById('create-room-stake');
        if (stakeSel) {
          stakeSel.innerHTML = t.roomStakeOptions.map(val => {
            const lbl = val <= 1000 ? 'Başlangıç' : val <= 2500 ? 'Mini' : val <= 5000 ? 'Acemi' : val <= 25000 ? 'Standart' : val <= 100000 ? 'Usta' : 'VIP';
            return `<option value="${val}" ${val === 25000 ? 'selected' : ''}>${val.toLocaleString('tr-TR')} Çip (${lbl})</option>`;
          }).join('');
        }
      }
      if (Array.isArray(t.roomRoundOptions) && t.roomRoundOptions.length > 0) {
        const roundSel = document.getElementById('create-room-rounds');
        if (roundSel) {
          roundSel.innerHTML = t.roomRoundOptions.map(val => {
            const lbl = val === 1 ? 'Tek Ellik' : val <= 3 ? 'Hızlı' : val <= 5 ? 'Standart' : val <= 7 ? 'Usta' : 'Turnuva';
            return `<option value="${val}" ${val === 5 ? 'selected' : ''}>${val} El (${lbl})</option>`;
          }).join('');
        }
      }

      // Google reCAPTCHA v2 Dinamik Yükleme (Admin Panelden Aç/Kapa)
      this.allowBotRooms = !!t.allowBotRooms;
      this.siteLegalInfo = {
        companyName: t.companyName || t.siteName || 'HancıOkey',
        domain: t.siteDomain || window.location.hostname || 'hanciokey.com',
        contactEmail: t.contactEmail || 'iletisim@hanciokey.com',
        address: t.siteAddress || 'İstanbul, Türkiye',
        phone: t.sitePhone || ''
      };
      const fEmail = document.getElementById('footer-contact-email');
      if (fEmail) fEmail.textContent = this.siteLegalInfo.contactEmail;
      const fCopy = document.getElementById('footer-brand-copy');
      if (fCopy) fCopy.textContent = `© ${this.siteLegalInfo.companyName} — ${this.siteLegalInfo.domain}`;

      // Giriş Ekranı Google Play, App Store & WhatsApp Duyuru Kanalı Linkleri (Admin Panelden Yönetilir)
      const bindExternalLink = (elId, rawUrl, emptyMsg) => {
        const el = document.getElementById(elId);
        if (!el) return;
        const url = String(rawUrl || '').trim();
        if (url && /^https?:\/\//i.test(url)) {
          el.href = url;
          el.onclick = null;
        } else {
          el.href = '#';
          el.onclick = (ev) => {
            ev.preventDefault();
            this.showToast(emptyMsg);
          };
        }
      };
      bindExternalLink('btn-dl-google-play', t.linkGooglePlay, '📱 Android uygulaması çok yakında Google Play\'de!');
      bindExternalLink('btn-dl-app-store', t.linkAppStore, '🍎 iOS uygulaması çok yakında App Store\'da!');
      bindExternalLink('btn-join-whatsapp-channel', t.linkWhatsappChannel, '💬 WhatsApp duyuru kanalı linki henüz eklenmedi.');
      const oppGrp = document.getElementById('create-room-opponent-group');
      if (oppGrp && this.currentUser) {
        oppGrp.style.display = (this.currentUser.role === 'admin' || this.allowBotRooms) ? 'block' : 'none';
      }

      this.recaptchaEnabled = !!(t.recaptchaEnabled && t.recaptchaSiteKey);
      if (this.recaptchaEnabled) {
        const renderRecaptchas = () => {
          if (!window.grecaptcha || typeof window.grecaptcha.render !== 'function') return;
          const loginBox = document.getElementById('gate-recaptcha-login');
          const regBox = document.getElementById('gate-recaptcha-register');
          if (loginBox && this._recaptchaLoginId === undefined) {
            this._recaptchaLoginId = window.grecaptcha.render(loginBox, { sitekey: t.recaptchaSiteKey, theme: 'dark' });
          }
          if (regBox && this._recaptchaRegId === undefined) {
            this._recaptchaRegId = window.grecaptcha.render(regBox, { sitekey: t.recaptchaSiteKey, theme: 'dark' });
          }
        };
        if (window.grecaptcha && typeof window.grecaptcha.render === 'function') {
          renderRecaptchas();
        } else {
          window.onHanciRecaptchaLoad = renderRecaptchas;
          if (!document.getElementById('google-recaptcha-script')) {
            const sc = document.createElement('script');
            sc.id = 'google-recaptcha-script';
            sc.src = 'https://www.google.com/recaptcha/api.js?onload=onHanciRecaptchaLoad&render=explicit';
            sc.async = true;
            sc.defer = true;
            document.head.appendChild(sc);
          }
        }
      }
      if (t.tableFelt && (!this.currentUser || !this.currentUser.equipped_theme || this.currentUser.equipped_theme === 'emerald')) {
        const surf = document.querySelector('.table-surface');
        if (surf) surf.style.background = `radial-gradient(ellipse at 50% 50%, ${t.tableFelt} 0%, #07262c 65%, #03171c 100%)`;
      }
    }).catch(() => {});
    this.refreshSiteThemeLive = loadSiteTheme;
    loadSiteTheme();

    const toggleTheme = () => {
      const next = document.body.classList.contains('light-theme') ? 'dark' : 'light';
      localStorage.setItem('okey_theme_mode', next);
      applyThemeMode(next);
      this.showToast(next === 'light' ? '☀️ Açık Tema aktif edildi.' : '🌙 Koyu Tema aktif edildi.');
    };
    document.getElementById('btn-toggle-theme')?.addEventListener('click', toggleTheme);
    document.getElementById('btn-menu-theme')?.addEventListener('click', () => {
      document.getElementById('modal-table-menu')?.classList.remove('open');
      toggleTheme();
    });

    // 2. Site İçi Duyurular & Sol Dikey Haberler Panelini Yükle
    const renderLobbyNews = (list) => {
      const box = document.getElementById('lobby-news-list');
      if (!box) return;
      if (!list || list.length === 0) {
        box.innerHTML = '<div class="news-empty-state">Henüz yeni bir haber veya duyuru bulunmuyor.</div>';
        return;
      }
      box.innerHTML = list.map(a => `
        <div class="news-item-card">
          <div class="news-item-title">📢 ${a.title}</div>
          <div class="news-item-body">${a.message}</div>
          <div class="news-item-date">${(a.created_at || '').slice(0, 16).replace('T', ' ')}</div>
        </div>
      `).join('');
    };
    this._renderLobbyNews = renderLobbyNews;
    this._lobbyNewsCache = [];

    fetch('/api/announcements').then(r => r.json()).then(d => {
      if (d.success && d.announcements) {
        this._lobbyNewsCache = d.announcements;
        renderLobbyNews(d.announcements);
        if (d.announcements.length > 0) {
          this.showSiteAnnouncement(d.announcements[0]);
        }
      }
    }).catch(() => {});
    document.getElementById('btn-close-announcement')?.addEventListener('click', () => {
      const bar = document.getElementById('site-announcement-bar');
      if (bar) bar.style.display = 'none';
    });

    // 3. Günlük Görevler
    const openQuests = async () => {
      if (!this.authToken) return this.showToast('Görevleri görmek için giriş yapmalısınız.', true);
      document.getElementById('modal-table-menu')?.classList.remove('open');
      document.getElementById('modal-quests')?.classList.add('open');
      const body = document.getElementById('quests-list-body');
      if (body) body.innerHTML = '<div style="text-align:center; padding:16px; color:#94a3b8;">Yükleniyor...</div>';
      try {
        const res = await fetch('/api/user/quests', { headers: { 'Authorization': `Bearer ${this.authToken}` } });
        const d = await res.json();
        if (d.success && body) {
          body.innerHTML = d.quests.map(q => `
            <div class="quest-row">
              <div>
                <div style="font-weight:800; font-size:13px;">${q.icon} ${q.title}</div>
                <div style="font-size:11px; color:#94a3b8;">${q.desc} • İlerleme: <b>${q.progress}/${q.target}</b></div>
                <div style="font-size:11px; color:#ffd54f; margin-top:2px;">Ödül: 🪙 ${q.rewardChips.toLocaleString('tr-TR')} • 💎 ${q.rewardDiamonds} • +${q.rewardXp} XP</div>
              </div>
              <button class="btn ${q.claimed ? 'btn-secondary' : (q.completed ? 'btn-gold' : 'btn-secondary')} btn-sm btn-claim-quest" data-qkey="${q.key}" ${(!q.completed || q.claimed) ? 'disabled' : ''}>
                ${q.claimed ? 'Alındı ✓' : (q.completed ? 'Ödülü Al' : `${q.progress}/${q.target}`)}
              </button>
            </div>
          `).join('');
          body.querySelectorAll('.btn-claim-quest').forEach(btn => {
            btn.addEventListener('click', async () => {
              const qKey = btn.getAttribute('data-qkey');
              const cRes = await fetch('/api/user/quests/claim', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
                body: JSON.stringify({ questKey: qKey })
              });
              const cd = await cRes.json();
              if (cd.success && cd.user) {
                this.setUser(cd.user);
                this.showToast(cd.message);
                sound.playMeld();
                openQuests();
              } else {
                this.showToast(cd.reason || 'Ödül alınamadı.', true);
              }
            });
          });
        }
      } catch (e) {}
    };
    document.getElementById('btn-open-quests')?.addEventListener('click', openQuests);
    document.getElementById('btn-menu-quests')?.addEventListener('click', openQuests);
    document.getElementById('btn-close-quests')?.addEventListener('click', () => document.getElementById('modal-quests')?.classList.remove('open'));

    // 4. Çok Kategorili Sıralama & Ödüller (Galibiyet, Çip, Seviye, Aktiflik)
    let activeLbCat = 'wins';
    const renderLeaderboard = async (category = 'wins') => {
      activeLbCat = category;
      document.querySelectorAll('#leaderboard-tabs .lb-tab-btn, #lb-category-tabs .lb-tab-btn').forEach(b => {
        const cat = b.dataset.cat || b.dataset.lbCat || 'wins';
        const isActive = cat === category;
        b.classList.toggle('active', isActive);
        b.classList.toggle('btn-gold', isActive);
        b.classList.toggle('btn-secondary', !isActive);
      });
      const body = document.getElementById('leaderboard-list-body');
      const rewardBanner = document.getElementById('leaderboard-rewards-banner');
      if (body) body.innerHTML = '<div style="text-align:center; padding:16px; color:#94a3b8;">Sıralama yükleniyor...</div>';
      try {
        const res = await fetch(`/api/leaderboard?category=${encodeURIComponent(category)}`);
        const d = await res.json();
        if (d.success) {
          const rw = Array.isArray(d.rewards) ? d.rewards : (d.rewards?.[category] || []);
          if (rewardBanner && Array.isArray(rw) && rw.length > 0) {
            const fmt = (obj) => {
              if (!obj) return '';
              const parts = [];
              if (obj.chips > 0) parts.push(`${Number(obj.chips).toLocaleString('tr-TR')} Çip`);
              if (obj.diamonds > 0) parts.push(`${Number(obj.diamonds).toLocaleString('tr-TR')} Elmas`);
              return parts.join(' + ');
            };
            const p1 = fmt(rw[0]), p2 = fmt(rw[1]), p3 = fmt(rw[2]);
            if (p1 || p2 || p3) {
              rewardBanner.style.display = 'block';
              rewardBanner.innerHTML = `🎁 <strong>Sıralama Ödülleri:</strong> 🥇 ${p1 || '-'} &nbsp;•&nbsp; 🥈 ${p2 || '-'} &nbsp;•&nbsp; 🥉 ${p3 || '-'}`;
            } else {
              rewardBanner.style.display = 'none';
            }
          } else if (rewardBanner) {
            rewardBanner.style.display = 'none';
          }
          if (body) {
            body.innerHTML = (d.players || []).map((p, idx) => {
              let metricHtml = `🏆 ${p.wins || 0} Galibiyet`;
              if (category === 'chips') metricHtml = `🪙 ${(p.chips || 0).toLocaleString('tr-TR')} Çip`;
              else if (category === 'level') metricHtml = `⭐ Seviye ${p.level || 1}`;
              else if (category === 'active') {
                const mins = Number(p.active_minutes || 0);
                const hrs = Math.floor(mins / 60);
                const rem = mins % 60;
                metricHtml = `⏱️ ${hrs > 0 ? `${hrs}s ${rem}dk` : `${mins} dk`}`;
              }
              return `
                <div class="lb-row">
                  <div style="display:flex; align-items:center; gap:10px;">
                    <span class="lb-rank">${idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : (idx + 1)}</span>
                    <div>
                      <div style="font-weight:800; font-size:13px;">${this.escapeHtml(p.display_name || p.username)} <span style="font-size:10px; color:#38bdf8;">Sv.${p.level || 1}</span></div>
                      <div style="font-size:11px; color:#94a3b8;">🪙 ${(p.chips || 0).toLocaleString('tr-TR')} Çip • ${p.games_played || 0} Oyun</div>
                    </div>
                  </div>
                  <div style="font-weight:900; font-size:13px; color:#ffd54f;">${metricHtml}</div>
                </div>
              `;
            }).join('') || '<div style="text-align:center; padding:16px; color:#94a3b8;">Henüz sıralama verisi yok.</div>';
          }
        } else if (body) {
          body.innerHTML = `<div style="text-align:center; padding:16px; color:#f87171;">Sıralama alınamadı: ${this.escapeHtml(d.reason || 'Bilinmeyen hata')}</div>`;
        }
      } catch (e) {
        if (body) body.innerHTML = '<div style="text-align:center; padding:16px; color:#f87171;">Sıralama yüklenirken hata oluştu. Lütfen tekrar deneyin.</div>';
      }
    };
    const openLeaderboard = () => {
      document.getElementById('modal-table-menu')?.classList.remove('open');
      document.getElementById('modal-leaderboard')?.classList.add('open');
      renderLeaderboard(activeLbCat || 'wins');
    };
    document.querySelectorAll('#leaderboard-tabs .lb-tab-btn, #lb-category-tabs .lb-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => renderLeaderboard(btn.dataset.cat || btn.dataset.lbCat || 'wins'));
    });
    document.getElementById('btn-open-leaderboard')?.addEventListener('click', openLeaderboard);
    document.getElementById('btn-menu-leaderboard')?.addEventListener('click', openLeaderboard);
    document.getElementById('btn-close-leaderboard')?.addEventListener('click', () => document.getElementById('modal-leaderboard')?.classList.remove('open'));

    // 5. Tam Sayfa Canlı Sohbet Destek Merkezi (Support Tickets & Live Chat)
    let supportTicketsCache = [];
    let activeSupportTicketId = null;
    let supportFilter = 'all';
    let supportPollInterval = null;

    const statusBadgeInfo = (st) => {
      if (st === 'answered') return { text: 'Yanıtlandı ✓', bg: 'rgba(16,185,129,0.16)', color: '#34d399' };
      if (st === 'closed') return { text: 'Kapalı 🔒', bg: 'rgba(148,163,184,0.16)', color: '#94a3b8' };
      return { text: 'Açık ●', bg: 'rgba(255,213,79,0.16)', color: '#ffd54f' };
    };

    const escapeHtmlSupport = (str) => String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const showSupportNewPane = () => {
      activeSupportTicketId = null;
      const paneNew = document.getElementById('support-pane-new');
      const paneChat = document.getElementById('support-pane-chat');
      if (paneNew) paneNew.style.display = 'block';
      if (paneChat) paneChat.style.display = 'none';
      renderSupportTicketsList();
    };

    const renderSupportChatMessages = (ticket, messages) => {
      const paneNew = document.getElementById('support-pane-new');
      const paneChat = document.getElementById('support-pane-chat');
      if (paneNew) paneNew.style.display = 'none';
      if (paneChat) paneChat.style.display = 'flex';

      const idEl = document.getElementById('support-chat-id');
      const subjEl = document.getElementById('support-chat-subject');
      const metaEl = document.getElementById('support-chat-meta');
      const statusEl = document.getElementById('support-chat-status');
      const closeBtn = document.getElementById('btn-support-close-ticket');
      const replyForm = document.getElementById('form-support-chat-reply');
      const closedBar = document.getElementById('support-chat-closed-bar');
      const msgBox = document.getElementById('support-chat-messages');

      if (idEl) idEl.textContent = `#${ticket.id}`;
      if (subjEl) subjEl.textContent = ticket.subject;
      if (metaEl) metaEl.textContent = `${ticket.category || 'Genel'} • ${ticket.created_at || ''}`;
      const st = statusBadgeInfo(ticket.status);
      if (statusEl) {
        statusEl.textContent = st.text;
        statusEl.style.background = st.bg;
        statusEl.style.color = st.color;
      }

      const isClosed = ticket.status === 'closed';
      if (closeBtn) closeBtn.style.display = isClosed ? 'none' : 'inline-flex';
      if (replyForm) replyForm.style.display = isClosed ? 'none' : 'flex';
      if (closedBar) closedBar.style.display = isClosed ? 'block' : 'none';

      if (msgBox) {
        const wasAtBottom = (msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight) < 80;
        msgBox.innerHTML = (messages || []).map(m => {
          const isAdmin = m.sender_role === 'admin';
          return `
            <div style="display:flex; flex-direction:column; align-items:${isAdmin ? 'flex-start' : 'flex-end'};">
              <div style="max-width:78%; padding:10px 14px; border-radius:${isAdmin ? '4px 14px 14px 14px' : '14px 4px 14px 14px'}; background:${isAdmin ? 'linear-gradient(135deg,#132a24,#0f221d)' : 'linear-gradient(135deg,#2a2312,#1f1a0d)'}; border:1px solid ${isAdmin ? 'rgba(16,185,129,0.38)' : 'rgba(255,213,79,0.35)'}; color:#f8fafc; box-shadow:0 4px 12px rgba(0,0,0,0.22);">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:4px;">
                  <span style="font-size:11px; font-weight:800; color:${isAdmin ? '#34d399' : '#ffd54f'};">${isAdmin ? '🛡️ ' : '👤 '}${escapeHtmlSupport(m.sender_name)}</span>
                  <span style="font-size:10px; color:#94a3b8;">${escapeHtmlSupport(m.created_at || '')}</span>
                </div>
                <div style="font-size:13px; line-height:1.45; white-space:pre-wrap; word-break:break-word;">${escapeHtmlSupport(m.message)}</div>
              </div>
            </div>
          `;
        }).join('') || '<div style="text-align:center; color:#64748b; padding:24px;">Henüz mesaj yok.</div>';
        if (wasAtBottom) msgBox.scrollTop = msgBox.scrollHeight;
      }
    };

    const openSupportTicketChat = async (ticketId) => {
      if (!this.authToken || !ticketId) return;
      activeSupportTicketId = ticketId;
      renderSupportTicketsList();
      try {
        const res = await fetch(`/api/support/tickets/${ticketId}/messages`, {
          headers: { 'Authorization': `Bearer ${this.authToken}` }
        });
        const d = await res.json();
        if (d.success && d.ticket) {
          renderSupportChatMessages(d.ticket, d.messages || []);
          const msgBox = document.getElementById('support-chat-messages');
          if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;
        }
      } catch (e) {}
    };

    const renderSupportTicketsList = () => {
      const list = document.getElementById('support-tickets-list');
      if (!list) return;
      const filtered = supportTicketsCache.filter(t => supportFilter === 'all' || t.status === supportFilter);
      if (filtered.length === 0) {
        list.innerHTML = '<div style="font-size:12px; color:#64748b; text-align:center; padding:20px;">Bu filtrede destek talebiniz bulunmuyor.</div>';
        return;
      }
      list.innerHTML = filtered.map(t => {
        const st = statusBadgeInfo(t.status);
        const isActive = Number(t.id) === Number(activeSupportTicketId);
        const preview = (t.last_message || t.message || '').slice(0, 68);
        return `
          <div class="support-ticket-row" data-ticket-id="${t.id}" style="padding:11px 12px; border-radius:10px; cursor:pointer; background:${isActive ? 'rgba(255,213,79,0.12)' : 'rgba(255,255,255,0.03)'}; border:1px solid ${isActive ? 'rgba(255,213,79,0.5)' : 'rgba(255,255,255,0.07)'}; transition:all .15s;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;">
              <span style="font-size:12px; font-weight:800; color:#f8fafc; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">#${t.id} ${escapeHtmlSupport(t.subject)}</span>
              <span style="font-size:10px; font-weight:800; padding:2px 7px; border-radius:999px; background:${st.bg}; color:${st.color}; flex-shrink:0;">${st.text}</span>
            </div>
            <div style="font-size:11px; color:#94a3b8; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtmlSupport(preview)}</div>
            <div style="display:flex; justify-content:space-between; margin-top:6px; font-size:10px; color:#64748b;">
              <span>${escapeHtmlSupport(t.category || 'Genel')}</span>
              <span>💬 ${t.msg_count || 1} mesaj</span>
            </div>
          </div>
        `;
      }).join('');

      list.querySelectorAll('.support-ticket-row').forEach(el => {
        el.addEventListener('click', () => {
          const tid = parseInt(el.dataset.ticketId, 10);
          openSupportTicketChat(tid);
        });
      });
    };

    const loadMyTickets = async (autoOpenFirst = false) => {
      if (!this.authToken) return;
      try {
        const res = await fetch('/api/support/tickets', { headers: { 'Authorization': `Bearer ${this.authToken}` } });
        const d = await res.json();
        if (d.success) {
          supportTicketsCache = d.tickets || [];
          renderSupportTicketsList();
          if (autoOpenFirst && supportTicketsCache.length > 0 && !activeSupportTicketId) {
            openSupportTicketChat(supportTicketsCache[0].id);
          } else if (activeSupportTicketId) {
            const resM = await fetch(`/api/support/tickets/${activeSupportTicketId}/messages`, {
              headers: { 'Authorization': `Bearer ${this.authToken}` }
            });
            const dm = await resM.json();
            if (dm.success && dm.ticket) renderSupportChatMessages(dm.ticket, dm.messages || []);
          }
        }
      } catch (e) {}
    };

    const openSupport = () => {
      if (!this.authToken) return this.showToast('Destek talebi için giriş yapmalısınız.', true);
      document.getElementById('modal-table-menu')?.classList.remove('open');
      document.getElementById('modal-support')?.classList.add('open');
      loadMyTickets(true);
      clearInterval(supportPollInterval);
      supportPollInterval = setInterval(() => {
        if (document.getElementById('modal-support')?.classList.contains('open')) {
          loadMyTickets(false);
        } else {
          clearInterval(supportPollInterval);
        }
      }, 5000);
    };

    const closeSupport = () => {
      clearInterval(supportPollInterval);
      supportPollInterval = null;
      document.getElementById('modal-support')?.classList.remove('open');
    };

    document.getElementById('btn-open-support')?.addEventListener('click', openSupport);
    document.getElementById('btn-menu-support')?.addEventListener('click', openSupport);
    document.getElementById('btn-close-support')?.addEventListener('click', closeSupport);
    document.getElementById('btn-support-new-view')?.addEventListener('click', showSupportNewPane);

    document.querySelectorAll('.support-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        supportFilter = btn.dataset.filter || 'all';
        document.querySelectorAll('.support-filter-btn').forEach(b => {
          const act = b === btn;
          b.style.background = act ? 'rgba(255,213,79,0.16)' : 'transparent';
          b.style.borderColor = act ? 'rgba(255,213,79,0.35)' : 'rgba(255,255,255,0.1)';
          b.style.color = act ? '#ffd54f' : '#cbd5e1';
        });
        renderSupportTicketsList();
      });
    });

    document.getElementById('form-support-ticket')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const subject = document.getElementById('support-subject')?.value?.trim();
      const category = document.getElementById('support-category')?.value || 'Genel';
      const priority = document.getElementById('support-priority')?.value || 'normal';
      const message = document.getElementById('support-message')?.value?.trim();
      if (!subject || !message) return;
      try {
        const res = await fetch('/api/support/tickets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({ subject, category, priority, message })
        });
        const d = await res.json();
        if (res.ok && d.success) {
          this.showToast(d.message);
          document.getElementById('support-subject').value = '';
          document.getElementById('support-message').value = '';
          await loadMyTickets(false);
          if (d.ticket && d.ticket.id) {
            openSupportTicketChat(d.ticket.id);
          }
        } else {
          this.showToast(d.reason || 'Talep gönderilemedi.', true);
        }
      } catch (err) {
        this.showToast('Destek servisine bağlanılamadı.', true);
      }
    });

    document.getElementById('form-support-chat-reply')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!activeSupportTicketId || !this.authToken) return;
      const inp = document.getElementById('support-chat-input');
      const message = inp?.value?.trim();
      if (!message) return;
      try {
        const res = await fetch(`/api/support/tickets/${activeSupportTicketId}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({ message, asAdmin: false })
        });
        const d = await res.json();
        if (res.ok && d.success) {
          if (inp) inp.value = '';
          renderSupportChatMessages(d.ticket, d.messages || []);
          const msgBox = document.getElementById('support-chat-messages');
          if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;
          loadMyTickets(false);
        } else {
          this.showToast(d.reason || 'Mesaj gönderilemedi.', true);
        }
      } catch (err) {
        this.showToast('Mesaj gönderilemedi.', true);
      }
    });

    document.getElementById('btn-support-close-ticket')?.addEventListener('click', async () => {
      if (!activeSupportTicketId || !this.authToken) return;
      try {
        const res = await fetch(`/api/support/tickets/${activeSupportTicketId}/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({ status: 'closed' })
        });
        const d = await res.json();
        if (res.ok && d.success) {
          this.showToast('Destek talebi kapatıldı.');
          openSupportTicketChat(activeSupportTicketId);
          loadMyTickets(false);
        }
      } catch (e) {}
    });

    // 6. Link Olarak Arkadaş Davet Etme (HTTP/Mobil Kopyalama + Anında Paylaşım Penceresi)
    const fallbackCopyText = (text) => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, 99999);
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch (e) {
        return false;
      }
    };

    const showInviteLinkPopup = (link) => {
      let pop = document.getElementById('modal-invite-link-share');
      if (!pop) {
        pop = document.createElement('div');
        pop.id = 'modal-invite-link-share';
        pop.className = 'modal-overlay';
        pop.innerHTML = `
          <div class="modal-card" style="max-width:440px;">
            <div class="modal-header">
              <h2>🔗 Arkadaşını Davet Et (+25.000 Çip)</h2>
              <button class="modal-close" id="btn-close-invite-share">✕</button>
            </div>
            <p style="font-size:12px; color:#cbd5e1; margin-bottom:10px;">Bu linki arkadaşına gönder; linkten giriş yaptığında <b>ikiniz de +25.000 Çip</b> kazanın!</p>
            <input type="text" id="invite-share-url-input" class="form-control" readonly style="margin-bottom:12px; font-weight:700; color:#ffd54f;">
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button type="button" class="btn btn-gold" id="btn-invite-share-copy" style="flex:1;">📋 Linki Kopyala</button>
              <a id="btn-invite-share-wa" target="_blank" rel="noopener" class="btn btn-success" style="flex:1; text-decoration:none; text-align:center;">💬 WhatsApp Paylaş</a>
            </div>
          </div>
        `;
        document.body.appendChild(pop);
        pop.querySelector('#btn-close-invite-share')?.addEventListener('click', () => pop.classList.remove('open'));
        pop.addEventListener('click', (ev) => { if (ev.target === pop) pop.classList.remove('open'); });
      }
      const inp = pop.querySelector('#invite-share-url-input');
      const wa = pop.querySelector('#btn-invite-share-wa');
      const copyBtn = pop.querySelector('#btn-invite-share-copy');
      if (inp) inp.value = link;
      if (wa) wa.href = `https://wa.me/?text=${encodeURIComponent('Gel beraber HancıOkey oynayalım! Bu linkten gir +25.000 Çip kazan: ' + link)}`;
      if (copyBtn) {
        copyBtn.onclick = async () => {
          let copied = false;
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(link);
              copied = true;
            }
          } catch (e) {}
          if (!copied) copied = fallbackCopyText(link);
          this.showToast(copied ? '✅ Davet linki panoya kopyalandı!' : 'Linki kutudan seçip kopyalayabilirsiniz.');
        };
      }
      pop.classList.add('open');
    };

    const copyInviteLink = async () => {
      const uname = this.currentUser?.username || 'oyuncu';
      const roomPart = this.currentRoom?.id ? `&room=${encodeURIComponent(this.currentRoom.id)}` : '';
      const link = `${window.location.origin}/?ref=${encodeURIComponent(uname)}${roomPart}`;
      let copied = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(link);
          copied = true;
        }
      } catch (e) {}
      if (!copied) copied = fallbackCopyText(link);
      this.showToast(copied ? '🔗 Davet linki kopyalandı! Arkadaşın katılınca +25.000 Çip!' : '🔗 Davet linkiniz hazır!');
      showInviteLinkPopup(link);
    };
    document.getElementById('btn-copy-invite-link')?.addEventListener('click', copyInviteLink);

    // 6.5 Hediye Kodu (Redeem Code) Modalı & Kullanım
    const redeemModal = document.getElementById('modal-redeem-code');
    const redeemInput = document.getElementById('input-redeem-code');
    const redeemFb = document.getElementById('redeem-code-feedback');
    const redeemBtn = document.getElementById('btn-submit-redeem-code');
    const openRedeemModal = () => {
      if (!this.authToken) return this.showToast('Hediye kodu kullanmak için giriş yapmalısınız.', true);
      if (redeemFb) { redeemFb.style.display = 'none'; redeemFb.textContent = ''; }
      if (redeemInput) redeemInput.value = '';
      redeemModal?.classList.add('open');
      setTimeout(() => redeemInput?.focus(), 60);
    };
    document.getElementById('btn-open-redeem')?.addEventListener('click', openRedeemModal);
    document.getElementById('btn-close-redeem')?.addEventListener('click', () => redeemModal?.classList.remove('open'));
    redeemModal?.addEventListener('click', (e) => { if (e.target === redeemModal) redeemModal.classList.remove('open'); });
    document.getElementById('form-redeem-code')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!this.authToken) return this.showToast('Önce giriş yapmalısınız.', true);
      const code = (redeemInput?.value || '').trim().toUpperCase();
      if (!code || code.length < 3) {
        if (redeemFb) {
          redeemFb.style.display = 'block';
          redeemFb.style.background = 'rgba(239,68,68,0.16)';
          redeemFb.style.color = '#fca5a5';
          redeemFb.textContent = '⚠️ Lütfen geçerli bir hediye kodu girin.';
        }
        return;
      }
      if (redeemBtn) { redeemBtn.disabled = true; redeemBtn.textContent = '⏳ Kontrol Ediliyor...'; }
      try {
        const res = await fetch('/api/redeem/claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({ code })
        });
        const d = await res.json();
        if (res.ok && d.success) {
          if (d.user) this.setUser(d.user);
          if (redeemFb) {
            redeemFb.style.display = 'block';
            redeemFb.style.background = 'rgba(34,197,94,0.18)';
            redeemFb.style.color = '#86efac';
            redeemFb.textContent = d.message || '🎉 Hediye kodu başarıyla kullanıldı!';
          }
          if (redeemInput) redeemInput.value = '';
          this.showToast(d.message || '🎉 Hediye kodu kullanıldı!');
          sound.playFanfare?.();
        } else {
          if (redeemFb) {
            redeemFb.style.display = 'block';
            redeemFb.style.background = 'rgba(239,68,68,0.16)';
            redeemFb.style.color = '#fca5a5';
            redeemFb.textContent = `❌ ${d.reason || 'Hediye kodu kullanılamadı.'}`;
          }
          this.showToast(d.reason || 'Hediye kodu kullanılamadı.', true);
        }
      } catch (err) {
        this.showToast('Sunucuya bağlanılamadı.', true);
      } finally {
        if (redeemBtn) { redeemBtn.disabled = false; redeemBtn.textContent = '🎁 Kodu Kullan & Ödülü Al'; }
      }
    });

    // Referans Kodu Canlı Doğrulama + URL ?ref=... Otomatik Doldurma
    const gateRefInput = document.getElementById('gate-reg-referral');
    const gateRefStatus = document.getElementById('gate-reg-referral-status');
    let refCheckTimer = null;
    const validateRefCodeLive = async (rawCode) => {
      if (!gateRefStatus) return;
      const code = String(rawCode || '').trim();
      if (!code) {
        gateRefStatus.style.display = 'none';
        gateRefStatus.textContent = '';
        return;
      }
      try {
        const res = await fetch(`/api/referrals/validate?code=${encodeURIComponent(code)}`);
        const d = await res.json();
        gateRefStatus.style.display = 'block';
        if (d && d.valid) {
          const parts = [];
          if (Number(d.reward_chips || 0) > 0) parts.push(`+${Number(d.reward_chips).toLocaleString('tr-TR')} Çip`);
          if (Number(d.reward_diamonds || 0) > 0) parts.push(`+${Number(d.reward_diamonds).toLocaleString('tr-TR')} Elmas`);
          gateRefStatus.style.color = '#86efac';
          gateRefStatus.textContent = `✅ Geçerli kod (${d.code}): ${parts.join(' & ') || 'Bonus hazır!'}`;
        } else {
          gateRefStatus.style.color = '#fca5a5';
          gateRefStatus.textContent = `❌ ${d?.reason || 'Geçersiz referans kodu.'}`;
        }
      } catch (e) {}
    };
    gateRefInput?.addEventListener('input', () => {
      clearTimeout(refCheckTimer);
      refCheckTimer = setTimeout(() => validateRefCodeLive(gateRefInput.value), 350);
    });
    gateRefInput?.addEventListener('blur', () => validateRefCodeLive(gateRefInput.value));

    const refParam = new URLSearchParams(window.location.search).get('ref');
    if (refParam) {
      if (gateRefInput && !gateRefInput.value) {
        gateRefInput.value = refParam.trim().toUpperCase();
        validateRefCodeLive(refParam);
      }
      if (!localStorage.getItem('claimed_ref_' + refParam) && !localStorage.getItem('claimed_ref_' + refParam.toUpperCase())) {
        setTimeout(async () => {
          if (!this.authToken || this.currentUser?.referred_by) return;
          try {
            const r = await fetch('/api/user/claim-referral', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
              body: JSON.stringify({ ref: refParam })
            });
            const d = await r.json();
            if (d.success && d.user) {
              localStorage.setItem('claimed_ref_' + refParam, '1');
              localStorage.setItem('claimed_ref_' + refParam.toUpperCase(), '1');
              this.setUser(d.user);
              this.showToast(d.message);
            }
          } catch (e) {}
        }, 2500);
      }
    }

    // 7. Profil E-posta Kaydetme
    document.getElementById('btn-save-prof-email')?.addEventListener('click', async () => {
      const email = document.getElementById('prof-email-input')?.value?.trim();
      if (!email || !this.authToken) return this.showToast('Geçerli bir e-posta girin.', true);
      try {
        const res = await fetch('/api/user/email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({ email })
        });
        const d = await res.json();
        if (res.ok && d.success && d.user) {
          this.setUser(d.user);
          this.showToast('✅ E-posta adresiniz kaydedildi!');
        } else {
          this.showToast(d.reason || 'E-posta kaydedilemedi.', true);
        }
      } catch (e) {}
    });

    // 7.5 Profil Gizli IBAN & Ad Soyad Kaydetme (Sadece Admin Görür)
    document.getElementById('btn-save-prof-payout')?.addEventListener('click', async () => {
      if (!this.authToken) return this.showToast('Önce giriş yapmalısınız.', true);
      const fullName = document.getElementById('prof-fullname-input')?.value?.trim() || '';
      const iban = document.getElementById('prof-iban-input')?.value?.trim() || '';
      try {
        const res = await fetch('/api/user/payout-info', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({ fullName, iban })
        });
        const d = await res.json();
        if (res.ok && d.success && d.user) {
          this.setUser(d.user);
          this.showToast(d.message || '🔒 IBAN ve Ad Soyad bilgileriniz güvenle kaydedildi!');
        } else {
          this.showToast(d.reason || 'IBAN bilgileri kaydedilemedi.', true);
        }
      } catch (e) {
        this.showToast('Sunucuya bağlanılamadı.', true);
      }
    });

    // 7.6 Nakit Ödül Sıralaması Modalı (Aylık Otomatik Sıfırlamalı, Süslü Podyum)
    const cashModal = document.getElementById('modal-cash-leaderboard');
    const openCashLeaderboard = async () => {
      if (!cashModal) return;
      sound.playClick();
      cashModal.classList.add('open');
      const podiumEl = document.getElementById('cash-lb-podium');
      const listEl = document.getElementById('cash-lb-list');
      const mySumEl = document.getElementById('cash-lb-my-summary');
      const monthEl = document.getElementById('cash-lb-month-badge');
      const cdEl = document.getElementById('cash-lb-countdown');
      if (listEl) listEl.innerHTML = '<div style="text-align:center;color:#94a3b8;padding:24px;">⏳ Sıralama yükleniyor...</div>';
      try {
        const headers = this.authToken ? { 'Authorization': `Bearer ${this.authToken}` } : {};
        const res = await fetch('/api/cash-leaderboard', { headers });
        const d = await res.json();
        if (!d || !d.success) {
          if (listEl) listEl.innerHTML = '<div style="text-align:center;color:#fca5a5;padding:20px;">Sıralama alınamadı.</div>';
          return;
        }
        if (monthEl) {
          const fmtTrDate = (raw) => {
            if (!raw) return '';
            const dt = new Date(raw);
            return Number.isNaN(dt.getTime()) ? raw : dt.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
          };
          const sTxt = fmtTrDate(d.resetInfo?.startDate);
          const eTxt = fmtTrDate(d.resetInfo?.endDate);
          if (sTxt && eTxt) monthEl.textContent = `📅 Dönem: ${sTxt} — ${eTxt}`;
          else if (eTxt) monthEl.textContent = `📅 Bitiş: ${eTxt}`;
          else monthEl.textContent = `📅 Dönem: ${d.monthKey || ''}`;
        }
        if (cdEl && d.resetInfo) {
          cdEl.textContent = d.resetInfo.isEnded
            ? '🏁 Dönem Tamamlandı!'
            : `⏳ ${d.resetInfo.isCustomPeriod ? 'Bitişe Kalan' : 'Otomatik Sıfırlanmaya'}: ${d.resetInfo.days}g ${d.resetInfo.hours}s ${d.resetInfo.minutes}dk`;
        }
        const rows = Array.isArray(d.leaderboard) ? d.leaderboard : [];
        const prizes = d.prizes || { first: '5.000 ₺', second: '2.500 ₺', third: '1.000 ₺' };
        const top1 = rows[0] || null;
        const top2 = rows[1] || null;
        const top3 = rows[2] || null;

        const renderPodiumCard = (item, cls, medal, prizeTxt, placeTxt) => {
          if (!item) {
            return `
              <div class="cash-podium-card ${cls}">
                <div class="cash-podium-medal">${medal}</div>
                <div class="cash-podium-name" style="color:#64748b;">${placeTxt} Boş</div>
                <div class="cash-podium-sub">İlk giren sen ol!</div>
                <div class="cash-podium-prize">💵 ${this.escapeHtml(prizeTxt)}</div>
              </div>
            `;
          }
          const av = this.getAvatarUrl(item.avatar);
          return `
            <div class="cash-podium-card ${cls}">
              <div class="cash-podium-medal">${medal}</div>
              <img class="cash-podium-avatar" src="${av}" alt="">
              <div class="cash-podium-name">${this.escapeHtml(item.display_name || item.username)}</div>
              <div class="cash-podium-score">⚡ ${Number(item.total_score || 0).toLocaleString('tr-TR')} Puan</div>
              <div class="cash-podium-sub">🏆 ${Number(item.monthly_wins || 0)} Galibiyet • ⏱️ ${Number(item.active_minutes || 0)} dk</div>
              <div class="cash-podium-prize">💵 ${this.escapeHtml(prizeTxt)}</div>
            </div>
          `;
        };
        if (podiumEl) {
          podiumEl.innerHTML =
            renderPodiumCard(top2, 'p-second', '🥈', prizes.second, '2. Sıra') +
            renderPodiumCard(top1, 'p-first', '🥇', prizes.first, '1. Sıra') +
            renderPodiumCard(top3, 'p-third', '🥉', prizes.third, '3. Sıra');
        }
        if (mySumEl) {
          if (d.myEntry) {
            const hasIban = !!(this.currentUser?.iban);
            mySumEl.innerHTML = `⭐ <b>Senin Sıran: #${d.myEntry.rank}</b> • ⚡ <b>${Number(d.myEntry.total_score).toLocaleString('tr-TR')} Puan</b> (🏆 ${d.myEntry.monthly_wins} Galibiyet, ⏱️ ${d.myEntry.active_minutes} dk) ${hasIban ? '• <span style="color:#86efac;">✅ IBAN Kayıtlı</span>' : '• <span style="color:#fde047;">⚠️ IBAN girilmedi</span>'}`;
          } else {
            mySumEl.innerHTML = '🎯 Bu ay henüz puanın yok. Aktif kalıp masa kazanarak Nakit Ödül listesine gir!';
          }
        }
        if (listEl) {
          if (rows.length === 0) {
            listEl.innerHTML = '<div style="text-align:center;color:#94a3b8;padding:24px;">Bu ay henüz sıralamaya giren oyuncu yok. İlk kazanan sen ol!</div>';
          } else {
            const myId = Number(this.currentUser?.id || 0);
            listEl.innerHTML = rows.map(r => {
              const isMe = myId && Number(r.id) === myId;
              const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : `#${r.rank}`;
              const prizeBadge = r.rank === 1 ? prizes.first : r.rank === 2 ? prizes.second : r.rank === 3 ? prizes.third : '';
              return `
                <div class="cash-lb-row ${r.rank <= 3 ? 'is-top3' : ''} ${isMe ? 'is-me' : ''}">
                  <div style="display:flex; align-items:center; gap:9px; min-width:0;">
                    <strong style="min-width:28px; color:#fde047; font-size:13px;">${medal}</strong>
                    <img src="${this.getAvatarUrl(r.avatar)}" style="width:32px; height:32px; border-radius:50%; object-fit:cover; border:1.5px solid rgba(250,204,21,0.5);" alt="">
                    <div style="min-width:0;">
                      <div style="font-size:13px; font-weight:800; color:#f8fafc; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${this.escapeHtml(r.display_name || r.username)} ${isMe ? '<span style="color:#34d399;font-size:11px;">(Siz)</span>' : ''}</div>
                      <div style="font-size:11px; color:#94a3b8;">🏆 ${Number(r.monthly_wins || 0)} Galibiyet • ⏱️ ${Number(r.active_minutes || 0)} dk Aktif</div>
                    </div>
                  </div>
                  <div style="text-align:right; flex-shrink:0;">
                    <div style="font-size:13px; font-weight:900; color:#34d399;">⚡ ${Number(r.total_score || 0).toLocaleString('tr-TR')}</div>
                    ${prizeBadge ? `<div style="font-size:10.5px; font-weight:800; color:#fde047;">💵 ${this.escapeHtml(prizeBadge)}</div>` : ''}
                  </div>
                </div>
              `;
            }).join('');
          }
        }
      } catch (e) {
        if (listEl) listEl.innerHTML = '<div style="text-align:center;color:#fca5a5;padding:20px;">Sunucuya bağlanılamadı.</div>';
      }
    };
    document.getElementById('btn-open-cash-leaderboard')?.addEventListener('click', openCashLeaderboard);
    document.getElementById('btn-close-cash-lb')?.addEventListener('click', () => cashModal?.classList.remove('open'));
    cashModal?.addEventListener('click', (e) => { if (e.target === cashModal) cashModal.classList.remove('open'); });
    document.getElementById('btn-cash-open-iban')?.addEventListener('click', () => {
      cashModal?.classList.remove('open');
      document.getElementById('modal-profile')?.classList.add('open');
      setTimeout(() => document.getElementById('prof-fullname-input')?.focus(), 120);
    });
  }

  showSiteAnnouncement(ann) {
    if (!ann) return;
    const bar = document.getElementById('site-announcement-bar');
    const txt = document.getElementById('site-announcement-text');
    if (txt) txt.textContent = `${ann.title}: ${ann.message}`;
    if (bar) bar.style.display = 'flex';
    if (this._renderLobbyNews && Array.isArray(this._lobbyNewsCache)) {
      if (!this._lobbyNewsCache.some(x => x.id === ann.id)) {
        this._lobbyNewsCache.unshift(ann);
        this._renderLobbyNews(this._lobbyNewsCache);
      }
    }
  }

  showScoreboardModal(roundData) {
    const textEl = document.getElementById('round-end-winner-text');
    if (textEl) {
      if (roundData.isDraw || roundData.finishType === 'draw' || !roundData.winnerName) {
        textEl.textContent = 'Sonuç: El Berabere Bitti (Ortada Taş Kalmadı)';
      } else {
        const fDesc = (roundData.deckEmpty || roundData.finishType === 'draw')
          ? 'Taş Bitti — En Az Puan'
          : roundData.finishType === 'okey'
            ? 'Okey Atarak'
            : roundData.finishType === 'double'
              ? 'Çiftten'
              : roundData.finishType === 'hand'
                ? 'Elden Bitiş'
                : roundData.finishType === 'double_okey'
                  ? 'Çift & Okey Atarak'
                  : 'Normal Bitiş';
        textEl.textContent = `Kazanan: ${roundData.winnerName} (${fDesc})`;
      }
    }
    this.openScoreboardModal();
  }

  // ========================================================
  // 17. BENZERSİZ GÖRÜNEN İSİM, PAYTR GÜVENLİ ÖDEME & YASAL SÖZLEŞMELER
  // ========================================================
  openPaytrCheckout(item) {
    if (!this.authToken || !this.currentUser) {
      this.showToast('Ödeme yapmak için lütfen giriş yapın.', true);
      return;
    }
    this.pendingPaytrItem = item;
    const modal = document.getElementById('modal-paytr-checkout');
    const stepForm = document.getElementById('paytr-step-form');
    const stepFrame = document.getElementById('paytr-step-iframe');
    const sumEl = document.getElementById('paytr-item-summary');
    const errEl = document.getElementById('paytr-error-box');
    const nameIn = document.getElementById('paytr-user-name');
    const emailIn = document.getElementById('paytr-user-email');

    if (stepForm) stepForm.style.display = 'block';
    if (stepFrame) stepFrame.style.display = 'none';
    if (errEl) errEl.style.display = 'none';
    if (sumEl) sumEl.innerHTML = item.summary || `<b>${item.name}</b> — <b>${Number(item.price).toFixed(2).replace('.', ',')} TL</b>`;
    if (nameIn && !nameIn.value) nameIn.value = this.currentUser.display_name || this.currentUser.username || '';
    if (emailIn && !emailIn.value) emailIn.value = this.currentUser.email || '';

    if (modal) modal.classList.add('open');
  }

  openLegalModal(type) {
    const info = this.siteLegalInfo || {
      companyName: 'HancıOkey',
      domain: 'hanciokey.com',
      contactEmail: 'iletisim@hanciokey.com',
      address: 'İstanbul, Türkiye',
      phone: ''
    };
    const titleEl = document.getElementById('legal-modal-title');
    const bodyEl = document.getElementById('legal-modal-body');
    const modal = document.getElementById('modal-legal');
    if (!titleEl || !bodyEl || !modal) return;

    const docs = {
      terms: {
        title: `📜 ${info.companyName} Üyelik ve Kullanıcı Sözleşmesi`,
        html: `
          <p><b>1. Taraflar ve Yürürlük:</b> İşbu Üyelik ve Kullanıcı Sözleşmesi, <b>https://${info.domain}</b> alan adı üzerinden hizmet sunan <b>${info.companyName}</b> ("Platform") ile siteye üye olan kullanıcı ("Üye") arasında elektronik ortamda onaylanması ile birlikte yürürlüğe girer. Üye, kayıt formundaki onay kutusunu işaretleyerek bu sözleşmenin tüm hükümlerini okuduğunu, anladığını ve kayıtsız şartsız kabul ettiğini beyan eder.</p><br>
          <p><b>2. Eğlence Amaçlı Sosyal Oyun ve Sanal Çip Beyanı (Kumar / Bahis Değildir):</b> ${info.companyName}, 101 Okey ve Düz Okey oyunlarını yalnızca <b>eğlence ve sosyalleşme</b> amacıyla sunan bir dijital oyun platformudur. Platformda kazanılan, hediye edilen veya satın alınan çip, elmas, rütbe puanı, çerçeve ve sanal hediyeler <b>hiçbir şekilde gerçek para, kripto varlık, nakit veya maddi değer taşımaz</b>. Sanal varlıkların nakde çevrilmesi, iade edilmesi, başka hesaplara ticari amaçla aktarılması veya üçüncü kişilere satılması kesinlikle yasaktır.</p><br>
          <p><b>3. Yaş Sınırı ve Hesap Güvenliği:</b> Üye, yürürlükteki mevzuata göre yasal fiil ehliyetine sahip olduğunu (18 yaşını doldurduğunu veya yasal veli/vasi onayı ile işlem yaptığını) ve kayıt sırasında verdiği bilgilerin doğru olduğunu taahhüt eder. Kullanıcı adı ve şifresinin güvenliğinden münhasıran Üye sorumludur. Her Üye aynı anda yalnızca tek aktif oturumla oynayabilir.</p><br>
          <p><b>4. Yasaklı Davranışlar ve Platformun Müdahale Hakkı:</b> Hile yazılımı, otomasyon/bot kullanımı, çoklu hesap (multi-account) ile çip aktarımı, diğer kullanıcılara hakaret/küfür/taciz, reklam/spam, sistem açıklarını istismar etme veya yasa dışı paylaşım yapılması halinde <b>${info.companyName}</b>, herhangi bir ön bildirimde bulunmaksızın ve tazminat yükümlülüğü doğmaksızın ilgili hesabı geçici veya kalıcı olarak askıya alma, sanal bakiyeyi sıfırlama ve kapatma hakkını saklı tutar.</p><br>
          <p><b>5. Sorumluluk Sınırı ve Mücbir Sebepler:</b> Platform, internet altyapısı, kullanıcı cihazı, elektrik/sunucu kesintisi, siber saldırı veya mücbir sebeplerden kaynaklanan bağlantı kopmaları, el kayıpları veya kesintilerden dolayı maddi ya da manevi tazminat sorumluluğu kabul etmez. Platform, hizmet şartlarını, oyun kurallarını ve sanal ekonomi dengesini önceden haber vermeksizin güncelleme hakkını saklı tutar.</p><br>
          <p><b>6. Fikri Mülkiyet ve Uyuşmazlıklar:</b> Site tasarımı, yazılım kodları, görseller, ses efektleri ve markalar ${info.companyName}'a aittir; izinsiz kopyalanamaz. İşbu sözleşmeden doğabilecek uyuşmazlıklarda Türkiye Cumhuriyeti hukuku uygulanır ve <b>İstanbul Mahkemeleri ve İcra Daireleri</b> yetkilidir. İletişim: <b>${info.contactEmail}</b></p>
        `
      },
      rules: {
        title: `⚖️ Topluluk Kuralları, Sanal Eşya ve Sorumluluk Reddi Beyanı`,
        html: `
          <p><b>1. Saygılı İletişim ve Sohbet Kuralları:</b> Lobi genel sohbeti, masa içi sohbet, özel mesajlaşma (DM) ve sesli sohbet alanlarında küfür, hakaret, tehdit, nefret söylemi, siyasi/dini provokasyon, kişisel veri ifşası ve başka site/uygulama reklamı yapmak kesinlikle yasaktır. İhlal durumunda sohbet yasağı veya kalıcı hesap kapatma uygulanır.</p><br>
          <p><b>2. Kullanıcı İçeriği Sorumluluğu:</b> Üyelerin sohbet, profil fotoğrafı veya kullanıcı adı olarak paylaştığı tüm içeriklerden 5651 sayılı Kanun kapsamında münhasıran ilgili Üye sorumludur. Platform, yasa dışı veya kural dışı içerikleri derhal kaldırma ve resmi mercilerle paylaşma hakkına sahiptir.</p><br>
          <p><b>3. Sanal Ürün ve Dijital Hizmetlerin Niteliği:</b> Oyun içi mağazadan temin edilen çip, elmas, avatar çerçevesi, tema ve benzeri sanal öğeler yalnızca platform içi kullanım lisansı sağlar; mülkiyet devri veya nakit karşılık oluşturmaz. Hesabın kural ihlali nedeniyle kapatılması halinde kalan sanal bakiyeler için hak veya iade talep edilemez.</p><br>
          <p><b>4. Üçüncü Taraf Medya ve Bağlantılar:</b> Platform bünyesinde sunulan YouTube veya dış yayın bağlantıları ilgili üçüncü taraf servisler tarafından sağlanır; bu servislerin erişilebilirliği veya içeriğinden ${info.companyName} sorumlu tutulamaz.</p><br>
          <p><b>5. Adil Oyun Garantisi:</b> Masalarda taş paylaşımı ve oyun akışı sunucu tarafında güvenli rastgelelik algoritmalarıyla yönetilir; istemci tarafı müdahaleler sistem tarafından engellenir ve kayıt altına alınır.</p>
        `
      },
      distance: {
        title: `📄 Mesafeli Satış Sözleşmesi (${info.companyName})`,
        html: `
          <p><b>1. Satıcı Bilgileri:</b><br>Unvan: <b>${info.companyName}</b><br>Web Sitesi: <b>https://${info.domain}</b><br>E-posta: <b>${info.contactEmail}</b><br>Adres: ${info.address}${info.phone ? `<br>Telefon: ${info.phone}` : ''}</p><br>
          <p><b>2. Sözleşmenin Konusu:</b> Alıcının ${info.domain} üzerinden elektronik ortamda siparişini verdiği dijital oyun içi çip, elmas, sanal hediye paketi ve kozmetik ürünlerin satışı ve anında dijital teslimatına ilişkin 6502 sayılı Tüketicinin Korunması Hakkında Kanun ve Mesafeli Sözleşmeler Yönetmeliği hükümlerince hak ve yükümlülüklerin belirlenmesidir.</p><br>
          <p><b>3. Teslimat ve İfa:</b> Ödeme PayTR güvenli ödeme altyapısı üzerinden onaylandığı anda dijital ürünler alıcının ${info.domain} hesabına <b>anında ve otomatik</b> olarak tanımlanır. Fiziki kargo gönderimi bulunmamaktadır.</p><br>
          <p><b>4. Ödeme Güvenliği:</b> Kart bilgileri 256-Bit SSL sertifikası ile doğrudan <b>PayTR</b> güvencesinde işlenir; ${info.companyName} sunucularında kart bilgisi saklanmaz.</p>
        `
      },
      refund: {
        title: `🔄 İptal ve İade Şartları`,
        html: `
          <p><b>1. Dijital Ürünlerde Cayma Hakkı:</b> 6502 sayılı Kanun ve Mesafeli Sözleşmeler Yönetmeliği'nin 15. maddesinin (ğ) bendi uyarınca <i>"Elektronik ortamda anında ifa edilen hizmetler veya tüketiciye anında teslim edilen gayrimaddi mallara ilişkin sözleşmelerde"</i> cayma hakkı kullanılamaz.</p><br>
          <p><b>2. Teslimat Sonrası İade:</b> Satın alınan dijital çip, elmas, hediye paketi ve kozmetik ürünler ödeme onayı ile birlikte hesaba anında teslim edildiğinden, teslimat tamamlandıktan sonra iade/iptal yapılamamaktadır.</p><br>
          <p><b>3. Teknik Hata / Mükerrer Ödeme:</b> Teknik bir aksaklık sonucu hesabına yansımayan veya mükerrer tahsil edilen ödemeler için sipariş numaranızla <b>${info.contactEmail}</b> adresine başvurduğunuzda en geç 3 iş günü içinde inceleme yapılarak iade veya bakiye tanımlaması gerçekleştirilir.</p>
        `
      },
      privacy: {
        title: `🔒 Gizlilik Politikası ve 6698 Sayılı KVKK Aydınlatma Metni`,
        html: `
          <p><b>Veri Sorumlusu:</b> ${info.companyName} (https://${info.domain} — ${info.contactEmail})</p><br>
          <p><b>1. İşlenen Kişisel Veriler:</b> Üyelik ve hizmet kullanımı kapsamında kullanıcı adı, görünen isim, e-posta adresi, IP adresi, oturum/güvenlik kayıtları, oyun içi işlem geçmişi ve ödeme yapılması halinde PayTR ödeme kuruluşu tarafından işlenen fatura/iletişim verileri işlenmektedir.</p><br>
          <p><b>2. İşleme Amaçları ve Hukuki Sebepler:</b> Kişisel verileriniz; 6698 sayılı KVKK'nın 5. maddesi uyarınca sözleşmenin kurulması ve ifası (üyelik, şifre sıfırlama, oyun hizmeti, destek talepleri), hukuki yükümlülüklerin yerine getirilmesi (5651 sayılı Kanun erişim kayıtları), hile/suistimal önleme ve bilgi güvenliğinin sağlanması amaçlarıyla işlenir.</p><br>
          <p><b>3. Veri Güvenliği ve Saklama:</b> Şifreleriniz tek yönlü kriptografik özetleme (PBKDF2-SHA512) ile korunur ve personelimiz dahil kimse tarafından görüntülenemez. Kredi/banka kartı bilgileriniz kesinlikle sunucularımızda saklanmaz.</p><br>
          <p><b>4. Üçüncü Taraflara Aktarım:</b> Verileriniz yalnızca yasal zorunluluk halinde yetkili kamu kurumlarına ve ödeme işlemleri için lisanslı ödeme kuruluşuna (PayTR) aktarılabilir; izinsiz üçüncü kişilere satılmaz.</p><br>
          <p><b>5. KVKK Madde 11 Haklarınız:</b> Verilerinizin işlenip işlenmediğini öğrenme, düzeltme, silme/yok edilmesini isteme ve itiraz haklarınızı <b>${info.contactEmail}</b> adresine e-posta göndererek kullanabilirsiniz.</p>
        `
      },
      contact: {
        title: `📞 İletişim Bilgileri (${info.companyName})`,
        html: `
          <p><b>Platform / Marka:</b> ${info.companyName}</p>
          <p><b>Web Adresi:</b> https://${info.domain}</p>
          <p><b>Destek & İletişim E-posta:</b> <a href="mailto:${info.contactEmail}" style="color:#ffd54f;">${info.contactEmail}</a></p>
          <p><b>Adres:</b> ${info.address}</p>
          ${info.phone ? `<p><b>Telefon:</b> ${info.phone}</p>` : ''}
          <br>
          <p style="color:#94a3b8;">Oyun içi sorunlarınız ve ödeme destek talepleriniz için ayrıca lobi içindeki <b>🎫 Destek</b> bölümünden 7/24 talep oluşturabilirsiniz.</p>
        `
      }
    };

    const doc = docs[type] || docs.terms;
    titleEl.textContent = doc.title;
    bodyEl.innerHTML = doc.html;
    modal.classList.add('open');
  }

  initDisplayNamePaytrAndLegal() {
    // 1. Benzersiz Görünen İsim Formu
    document.getElementById('form-display-name')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('display-name-error');
      const dn = document.getElementById('input-display-name')?.value?.trim() || '';
      if (errEl) errEl.style.display = 'none';
      try {
        const res = await fetch('/api/user/display-name', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({ displayName: dn })
        });
        const d = await res.json();
        if (res.ok && d.success && d.user) {
          this.setUser(d.user);
          document.getElementById('modal-display-name')?.classList.remove('open');
          this.showToast(`✅ Hoş geldin ${d.user.display_name}! İsmin başarıyla kaydedildi.`);
        } else if (errEl) {
          errEl.textContent = d.reason || 'Bu isim kullanılamıyor.';
          errEl.style.display = 'block';
        }
      } catch (err) {
        if (errEl) { errEl.textContent = 'Sunucuya bağlanılamadı.'; errEl.style.display = 'block'; }
      }
    });

    // 2. PayTR Ödeme Modalı & iFrame Başlatma
    document.getElementById('btn-close-paytr')?.addEventListener('click', () => {
      document.getElementById('modal-paytr-checkout')?.classList.remove('open');
      const frame = document.getElementById('paytriframe');
      if (frame) frame.src = 'about:blank';
    });

    document.getElementById('form-paytr-billing')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!this.pendingPaytrItem) return;
      const errEl = document.getElementById('paytr-error-box');
      const btn = document.getElementById('btn-paytr-start');
      if (errEl) errEl.style.display = 'none';
      if (btn) { btn.disabled = true; btn.textContent = 'PayTR Güvenli Bağlantı Kuruluyor...'; }

      try {
        const res = await fetch('/api/paytr/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({
            itemId: this.pendingPaytrItem.id,
            userName: document.getElementById('paytr-user-name')?.value?.trim(),
            email: document.getElementById('paytr-user-email')?.value?.trim(),
            userPhone: document.getElementById('paytr-user-phone')?.value?.trim(),
            userAddress: document.getElementById('paytr-user-address')?.value?.trim()
          })
        });
        const d = await res.json();
        if (res.ok && d.success && d.token) {
          document.getElementById('paytr-step-form').style.display = 'none';
          document.getElementById('paytr-step-iframe').style.display = 'block';
          const frame = document.getElementById('paytriframe');
          if (frame) {
            frame.src = `https://www.paytr.com/odeme/guvenli/${encodeURIComponent(d.token)}`;
            if (typeof window.iFrameResize === 'function') {
              try { window.iFrameResize({}, '#paytriframe'); } catch (e) {}
            }
          }
        } else if (errEl) {
          errEl.textContent = d.reason || 'PayTR başlatılamadı.';
          errEl.style.display = 'block';
        }
      } catch (err) {
        if (errEl) { errEl.textContent = 'Ödeme sunucusuna bağlanılamadı.'; errEl.style.display = 'block'; }
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '🔒 PayTR Güvenli Ödeme Ekranına Geç'; }
      }
    });

    // 3. Yasal Sözleşme Linkleri & Kapatma
    document.addEventListener('click', (e) => {
      const link = e.target.closest('.legal-open-link');
      if (!link) return;
      e.preventDefault();
      this.openLegalModal(link.dataset.legal || 'terms');
    });
    document.getElementById('btn-close-legal')?.addEventListener('click', () => {
      document.getElementById('modal-legal')?.classList.remove('open');
    });

    // PayTR geri dönüş URL kontrolü (?payment=success / ?payment=fail)
    const pStatus = new URLSearchParams(window.location.search).get('payment');
    if (pStatus === 'success') {
      this.showToast('✅ Ödemeniz alındı! PayTR onayından sonra ürününüz hesabınıza otomatik yansıyacaktır.');
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (pStatus === 'fail') {
      this.showToast('❌ Ödeme işlemi tamamlanamadı veya iptal edildi.', true);
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }

  // ========================================================
  // LOBİ GENEL SOHBET + AKILLI CANLI TV / MAÇ YAYINI
  // ========================================================
  initLobbyChatAndTv() {
    this.lobbyChatCooldownUntil = 0;
    this.lobbyChatSettings = { enabled: true, adminOnly: false, cooldownSec: 15 };
    this.activeTvState = null;
    this.tvHlsInstance = null;

    this.refreshLobbyChat = async () => {
      try {
        const tvRes = await fetch('/api/tv/status');
        const tvD = await tvRes.json();
        if (tvD.success && tvD.tv) this.applyTvBroadcast(tvD.tv);
      } catch (e) {}
    };
    this.refreshLobbyChat();

    document.getElementById('form-lobby-chat')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!this.authToken || !this.currentUser) return this.showToast('Lobi sohbeti için giriş yapmalısınız.', true);
      const inp = document.getElementById('lobby-chat-input');
      const btn = document.getElementById('btn-lobby-chat-send');
      const text = inp?.value?.trim();
      if (!text) return;
      const isAdmin = this.currentUser.role === 'admin';
      if (!isAdmin && Date.now() < this.lobbyChatCooldownUntil) {
        const rem = Math.ceil((this.lobbyChatCooldownUntil - Date.now()) / 1000);
        return this.showToast(`⏳ Yeni mesaj için ${rem} saniye bekleyin.`, true);
      }
      if (btn) btn.disabled = true;
      try {
        const res = await fetch('/api/lobby-chat/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({ message: text })
        });
        const d = await res.json();
        if (res.ok && d.success && d.item) {
          if (inp) inp.value = '';
          this.appendLobbyChatMessage(d.item);
          this._lastLobbyChatSig = '';
          const box = document.getElementById('lobby-chat-messages');
          if (box) box.scrollTop = box.scrollHeight;
          if (!isAdmin) {
            const cd = (this.lobbyChatSettings?.cooldownSec || 15) * 1000;
            this.lobbyChatCooldownUntil = Date.now() + cd;
          }
        } else {
          this.showToast(d.reason || 'Mesaj gönderilemedi.', true);
        }
      } catch (err) {
        this.showToast('Sunucuya bağlanılamadı, tekrar deneyin.', true);
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Mobilde üstteki "💬 Sohbet" butonuyla tam ekran Lobi Sohbeti aç/kapa (Masaüstünde odaklan)
    this.notifCounts = { lobby_chat: 0, table_chat: 0, friends: 0, support: 0 };
    this.setNotifBadge = (key, count) => {
      this.notifCounts[key] = Math.max(0, count || 0);
      const idMap = {
        lobby_chat: 'badge-lobby-chat',
        table_chat: 'badge-table-chat',
        friends: 'badge-friends',
        support: 'badge-support'
      };
      const el = document.getElementById(idMap[key]);
      if (!el) return;
      if (this.notifCounts[key] > 0) {
        el.textContent = this.notifCounts[key] > 99 ? '99+' : String(this.notifCounts[key]);
        el.style.display = 'inline-flex';
      } else {
        el.style.display = 'none';
      }
    };
    this.incNotifBadge = (key, delta = 1) => {
      this.setNotifBadge(key, (this.notifCounts[key] || 0) + delta);
    };
    this.checkUnreadSupportTickets = async () => {
      if (!this.authToken) return;
      try {
        const res = await fetch('/api/support/tickets', { headers: { 'Authorization': `Bearer ${this.authToken}` } });
        const d = await res.json();
        if (d.success && Array.isArray(d.tickets)) {
          const lastSeen = localStorage.getItem('last_support_seen_ts') || '';
          const unread = d.tickets.filter(t => t.status === 'answered' && (!lastSeen || (t.updated_at || '') > lastSeen)).length;
          if (unread > 0) this.setNotifBadge('support', unread);
        }
      } catch (e) {}
    };

    // İlgili paneller açılınca bildirim sayaçlarını sıfırla
    document.getElementById('btn-open-friends')?.addEventListener('click', () => this.setNotifBadge('friends', 0));
    document.getElementById('btn-open-support')?.addEventListener('click', () => {
      this.setNotifBadge('support', 0);
      try { localStorage.setItem('last_support_seen_ts', new Date().toISOString().replace('T', ' ').slice(0, 19)); } catch (e) {}
    });
    document.getElementById('btn-top-chat')?.addEventListener('click', () => this.setNotifBadge('table_chat', 0));
    document.getElementById('table-chat-trigger')?.addEventListener('click', () => this.setNotifBadge('table_chat', 0));
    document.getElementById('lobby-chat-input')?.addEventListener('focus', () => this.setNotifBadge('lobby_chat', 0));

    document.getElementById('btn-open-lobby-chat')?.addEventListener('click', () => {
      this.setNotifBadge('lobby_chat', 0);
      const chatEl = document.getElementById('lobby-general-chat');
      if (!chatEl) return;
      if (window.innerWidth <= 1024) {
        chatEl.classList.add('mobile-chat-open');
        const box = document.getElementById('lobby-chat-messages');
        if (box) box.scrollTop = box.scrollHeight;
      } else {
        chatEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      document.getElementById('lobby-chat-input')?.focus();
    });
    document.getElementById('btn-close-mobile-lobby-chat')?.addEventListener('click', () => {
      document.getElementById('lobby-general-chat')?.classList.remove('mobile-chat-open');
    });

    document.getElementById('btn-lobby-chat-clear-all')?.addEventListener('click', async () => {
      if (this.currentUser?.role !== 'admin' || !this.authToken) return;
      if (!confirm('Lobi sohbetindeki TÜM mesajlar silinsin mi?')) return;
      try {
        const res = await fetch('/api/admin/lobby-chat/clear', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${this.authToken}` }
        });
        if (res.ok) this.showToast('🧹 Lobi sohbeti temizlendi.');
      } catch (e) {}
    });

    // Canlı TV Penceresi Kontrolleri: Masa Üst Bar "📺 TV" & Lobi Hızlı Bar "📺 Canlı TV"
    const toggleLiveTvWidget = async () => {
      sound.playClick();
      const w = document.getElementById('tv-broadcast-widget');
      if (w && w.style.display !== 'none') {
        this.destroyTvPlayer();
        w.style.display = 'none';
        return;
      }
      try {
        const res = await fetch('/api/tv/status');
        const data = await res.json();
        if (data.success && data.tv && (data.tv.active || data.tv.enabled) && data.tv.url) {
          this.applyTvBroadcast({ ...data.tv, active: true });
          const b = document.getElementById('tv-widget-body');
          if (b) b.style.display = 'block';
          return;
        }
      } catch (e) {}
      if (this.activeTvState && (this.activeTvState.active || this.activeTvState.enabled) && this.activeTvState.url) {
        this.applyTvBroadcast({ ...this.activeTvState, active: true });
        const b = document.getElementById('tv-widget-body');
        if (b) b.style.display = 'block';
      } else {
        this.showToast('📺 Şu an aktif canlı TV yayını yok. Yönetici yayın başlattığında buradan izleyebilirsiniz.');
      }
    };
    document.getElementById('btn-top-tv')?.addEventListener('click', toggleLiveTvWidget);
    document.getElementById('btn-lobby-tv')?.addEventListener('click', toggleLiveTvWidget);

    document.getElementById('btn-tv-close')?.addEventListener('click', () => {
      this.destroyTvPlayer();
      const w = document.getElementById('tv-broadcast-widget');
      const dock = document.getElementById('lobby-tv-dock');
      if (w) w.style.display = 'none';
      if (dock) dock.style.display = 'none';
    });
    document.getElementById('btn-tv-minimize')?.addEventListener('click', () => {
      const b = document.getElementById('tv-widget-body');
      if (b) b.style.display = b.style.display === 'none' ? 'block' : 'none';
    });
    document.getElementById('btn-tv-popout')?.addEventListener('click', () => {
      if (this.activeTvState && this.activeTvState.url) {
        window.open(this.activeTvState.url, 'HanciOkeyTV', 'width=720,height=440,noopener,noreferrer');
      }
    });
  }

  applyLobbyChatSettings(st) {
    this.lobbyChatSettings = st;
    const badge = document.getElementById('lobby-chat-status-badge');
    const inp = document.getElementById('lobby-chat-input');
    const clearBtn = document.getElementById('btn-lobby-chat-clear-all');
    const isAdmin = this.currentUser?.role === 'admin';
    if (clearBtn) clearBtn.style.display = isAdmin ? 'inline-block' : 'none';
    if (badge) {
      if (!st.enabled) {
        badge.textContent = '🔒 Kapalı';
        badge.style.background = 'rgba(239,68,68,0.18)';
        badge.style.color = '#f87171';
      } else if (st.adminOnly) {
        badge.textContent = '🛡️ Sadece Admin';
        badge.style.background = 'rgba(251,191,36,0.18)';
        badge.style.color = '#fbbf24';
      } else {
        badge.textContent = `${st.cooldownSec || 15}s Yavaş Mod`;
        badge.style.background = 'rgba(16,185,129,0.16)';
        badge.style.color = '#34d399';
      }
    }
    if (inp) {
      inp.disabled = (!st.enabled || st.adminOnly) && !isAdmin;
      inp.placeholder = (!st.enabled && !isAdmin) ? 'Sohbet kapalı' : (st.adminOnly && !isAdmin ? 'Sadece yöneticiler yazabilir' : 'Lobiye mesaj yaz...');
    }
  }

  appendLobbyChatMessage(item) {
    const box = document.getElementById('lobby-chat-messages');
    if (!box || !item) return;
    // Aynı mesaj WS + HTTP üzerinden iki kez gelirse mükerrer ekleme
    if (item.id && box.querySelector(`[data-lobby-msg-id="${item.id}"]`)) return;
    if (box.children.length === 1 && !box.firstElementChild?.dataset?.lobbyMsgId) {
      box.innerHTML = '';
    }
    // RAM koruması: DOM'da en fazla 50 mesaj tut
    while (box.children.length >= 50) {
      box.removeChild(box.firstElementChild);
    }
    const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const isAdminMsg = item.role === 'admin';
    const canDelete = this.currentUser?.role === 'admin';
    const row = document.createElement('div');
    row.dataset.lobbyMsgId = item.id;
    row.style.cssText = 'display:flex; justify-content:space-between; align-items:flex-start; gap:6px; padding:5px 7px; border-radius:7px; background:' + (isAdminMsg ? 'rgba(255,213,79,0.1)' : 'rgba(255,255,255,0.03)') + '; border-left:2px solid ' + (isAdminMsg ? '#ffd54f' : 'transparent') + ';';
    row.innerHTML = `
      <div style="min-width:0; flex:1; word-break:break-word; line-height:1.35;">
        <strong style="color:${isAdminMsg ? '#ffd54f' : '#38bdf8'};">${isAdminMsg ? '🛡️ ' : ''}${esc(item.username)}:</strong>
        <span style="color:#e2e8f0;">${esc(item.message)}</span>
      </div>
      ${canDelete ? `<button type="button" class="btn-del-lobby-msg" title="Mesajı Sil" style="background:none; border:none; color:#ef5350; cursor:pointer; font-size:11px; padding:0 2px;">🗑️</button>` : ''}
    `;
    if (canDelete) {
      row.querySelector('.btn-del-lobby-msg')?.addEventListener('click', () => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ action: 'lobby_chat_delete', id: item.id }));
        }
      });
    }
    box.appendChild(row);
    box.scrollTop = box.scrollHeight;
  }

  destroyTvPlayer() {
    if (this.tvHlsInstance) {
      try { this.tvHlsInstance.destroy(); } catch (e) {}
      this.tvHlsInstance = null;
    }
    const container = document.getElementById('tv-player-container');
    if (container) container.innerHTML = '';
  }

  resolveSmartTvEmbed(rawUrl) {
    const u = String(rawUrl || '').trim();
    if (!u) return null;
    if (/\.m3u8(\?.*)?$/i.test(u)) return { kind: 'hls', src: u };
    if (/\.mp4(\?.*)?$/i.test(u)) return { kind: 'mp4', src: u };
    const ytMatch = u.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:embed\/|v\/|watch\?.*v=|shorts\/|live\/))([a-zA-Z0-9_-]{11})/);
    if (ytMatch) return { kind: 'iframe', src: `https://www.youtube.com/embed/${ytMatch[1]}?autoplay=1&mute=1` };
    const twitchMatch = u.match(/twitch\.tv\/([a-zA-Z0-9_]+)/i);
    if (twitchMatch && !u.includes('player.twitch.tv')) {
      return { kind: 'iframe', src: `https://player.twitch.tv/?channel=${twitchMatch[1]}&parent=${window.location.hostname}&muted=true` };
    }
    const kickMatch = u.match(/kick\.com\/([a-zA-Z0-9_-]+)/i);
    if (kickMatch && !u.includes('player.kick.com')) {
      return { kind: 'iframe', src: `https://player.kick.com/${kickMatch[1]}` };
    }
    const dmMatch = u.match(/dailymotion\.com\/video\/([a-zA-Z0-9]+)/i);
    if (dmMatch) return { kind: 'iframe', src: `https://www.dailymotion.com/embed/video/${dmMatch[1]}?autoplay=1&mute=1` };
    return { kind: 'iframe', src: u };
  }

  syncTvDockPlacement() {
    const widget = document.getElementById('tv-broadcast-widget');
    const dock = document.getElementById('lobby-tv-dock');
    if (!widget) return;
    const isActive = !!(this.activeTvState && (this.activeTvState.active || this.activeTvState.enabled) && this.activeTvState.url);
    const inTable = document.body.classList.contains('in-table-mode');
    if (!isActive || widget.style.display === 'none') {
      if (dock) dock.style.display = 'none';
      widget.classList.remove('tv-docked-in-lobby');
      return;
    }
    if (!inTable && dock) {
      if (widget.parentElement !== dock) dock.appendChild(widget);
      widget.classList.add('tv-docked-in-lobby');
      dock.style.display = 'flex';
    } else {
      if (widget.parentElement !== document.body) document.body.appendChild(widget);
      widget.classList.remove('tv-docked-in-lobby');
      if (dock) dock.style.display = 'none';
    }
  }

  applyTvBroadcast(tv) {
    this.activeTvState = tv;
    const widget = document.getElementById('tv-broadcast-widget');
    const titleEl = document.getElementById('tv-widget-title');
    const container = document.getElementById('tv-player-container');
    const dock = document.getElementById('lobby-tv-dock');
    if (!widget || !container) return;

    this.destroyTvPlayer();
    if (!tv || !(tv.active || tv.enabled) || !tv.url) {
      widget.style.display = 'none';
      widget.classList.remove('tv-docked-in-lobby');
      if (dock) dock.style.display = 'none';
      return;
    }

    if (titleEl) titleEl.textContent = `📡 ${tv.title || 'Canlı TV Yayını'}`;
    widget.style.display = 'block';
    const body = document.getElementById('tv-widget-body');
    if (body) body.style.display = 'block';
    this.syncTvDockPlacement();

    const resolved = this.resolveSmartTvEmbed(tv.url);
    if (!resolved) return;

    if (resolved.kind === 'mp4') {
      container.innerHTML = `<video src="${resolved.src}" controls autoplay muted playsinline style="width:100%; height:100%; background:#000;"></video>`;
    } else if (resolved.kind === 'hls') {
      const video = document.createElement('video');
      video.controls = true;
      video.autoplay = true;
      video.muted = true;
      video.playsInline = true;
      video.style.cssText = 'width:100%; height:100%; background:#000;';
      container.appendChild(video);
      const startHls = () => {
        if (window.Hls && window.Hls.isSupported()) {
          this.tvHlsInstance = new window.Hls({ maxBufferLength: 10, maxMaxBufferLength: 20 });
          this.tvHlsInstance.loadSource(resolved.src);
          this.tvHlsInstance.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = resolved.src;
        }
      };
      if (window.Hls) {
        startHls();
      } else {
        const sc = document.createElement('script');
        sc.src = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
        sc.onload = startHls;
        document.head.appendChild(sc);
      }
    } else {
      const ifr = document.createElement('iframe');
      ifr.src = resolved.src;
      ifr.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
      ifr.allowFullscreen = true;
      ifr.referrerPolicy = 'no-referrer-when-downgrade';
      ifr.style.cssText = 'width:100%; height:100%; border:0;';
      container.appendChild(ifr);
    }
  }

  // ========================================================
  // DİSCORD TARZI ODA İÇİ SESLİ SOHBET (WEBRTC P2P - HOSTİNG UYUMLU)
  // ========================================================
  initRoomVoiceChat() {
    this.voiceJoined = false;
    this.voiceMuted = false;
    this.voicePttMode = false;
    this.voicePttPressed = false;
    this.voiceStream = null;
    this.voicePeers = new Map(); // remoteUserId -> { pc, audioEl, username, seatIndex }
    this.voiceAudioCtx = null;
    this.voiceAnalyser = null;
    this.voiceMonitorTimer = null;
    this.voiceLastSpeaking = false;
    this.voiceIceServers = [{ urls: 'stun:stun.l.google.com:19302' }];

    const pop = document.getElementById('voice-control-popover');
    document.getElementById('btn-voice-panel-toggle')?.addEventListener('click', () => {
      if (!pop) return;
      pop.style.display = pop.style.display === 'none' ? 'block' : 'none';
    });
    document.getElementById('btn-voice-popover-close')?.addEventListener('click', () => {
      if (pop) pop.style.display = 'none';
    });

    document.getElementById('btn-voice-join')?.addEventListener('click', () => this.joinVoiceChat());
    document.getElementById('btn-voice-retry-perm')?.addEventListener('click', () => this.joinVoiceChat());
    document.getElementById('btn-voice-leave')?.addEventListener('click', () => this.leaveVoiceChat());

    document.getElementById('btn-voice-mute')?.addEventListener('click', () => {
      this.voiceMuted = !this.voiceMuted;
      this.applyVoiceTrackEnabled();
      this.updateVoiceButtonsUI();
    });

    document.getElementById('btn-voice-ptt-mode')?.addEventListener('click', () => {
      this.voicePttMode = !this.voicePttMode;
      this.voicePttPressed = false;
      this.applyVoiceTrackEnabled();
      this.updateVoiceButtonsUI();
      this.showToast(this.voicePttMode ? '📻 Bas-Konuş modu açıldı (Space tuşuna veya butona basılı tutun).' : '🎤 Serbest konuşma modu açıldı.');
    });

    const pttBtn = document.getElementById('btn-voice-ptt-hold');
    const setPtt = (down) => {
      if (!this.voiceJoined || !this.voicePttMode) return;
      this.voicePttPressed = down;
      this.applyVoiceTrackEnabled();
      if (pttBtn) pttBtn.style.filter = down ? 'brightness(1.25)' : '';
    };
    pttBtn?.addEventListener('pointerdown', () => setPtt(true));
    pttBtn?.addEventListener('pointerup', () => setPtt(false));
    pttBtn?.addEventListener('pointerleave', () => setPtt(false));

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && this.voiceJoined && this.voicePttMode && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        if (!this.voicePttPressed) setPtt(true);
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space' && this.voiceJoined && this.voicePttMode && this.voicePttPressed) {
        setPtt(false);
      }
    });

    document.getElementById('voice-mic-select')?.addEventListener('change', async (e) => {
      const deviceId = e.target.value;
      if (this.voiceJoined && deviceId) {
        await this.switchVoiceMicrophone(deviceId);
      }
    });

    document.getElementById('voice-speaker-select')?.addEventListener('change', async (e) => {
      this.selectedSpeakerId = e.target.value || '';
      await this.applySpeakerOutputToAllPeers();
      this.showToast('🎧 Ses çıkış cihazı (kulaklık/hoparlör) değiştirildi.');
    });
  }

  async applySpeakerOutputToAllPeers() {
    if (!this.selectedSpeakerId) return;
    if (this.voicePlaybackEl && typeof this.voicePlaybackEl.setSinkId === 'function') {
      try {
        await this.voicePlaybackEl.setSinkId(this.selectedSpeakerId);
        await this.voicePlaybackEl.play().catch(() => {});
      } catch (e) {}
    }
    if (this.voicePlaybackCtx && typeof this.voicePlaybackCtx.setSinkId === 'function') {
      try { await this.voicePlaybackCtx.setSinkId(this.selectedSpeakerId); } catch (e) {}
    }
  }

  applyVoiceTrackEnabled() {
    if (!this.voiceStream) return;
    const shouldSend = !this.voiceMuted && (!this.voicePttMode || this.voicePttPressed);
    this.voiceStream.getAudioTracks().forEach(t => { t.enabled = shouldSend; });
  }

  updateVoiceButtonsUI() {
    const muteBtn = document.getElementById('btn-voice-mute');
    const pttModeBtn = document.getElementById('btn-voice-ptt-mode');
    const pttHoldBtn = document.getElementById('btn-voice-ptt-hold');
    const navBtn = document.getElementById('btn-voice-panel-toggle');
    if (muteBtn) {
      muteBtn.textContent = this.voiceMuted ? '🔇 Susturuldu' : '🎤 Mikrofon Açık';
      muteBtn.style.background = this.voiceMuted ? 'rgba(239,68,68,0.28)' : '';
    }
    if (pttModeBtn) pttModeBtn.textContent = this.voicePttMode ? '📻 Bas-Konuş' : '🎤 Serbest';
    if (pttHoldBtn) pttHoldBtn.style.display = (this.voiceJoined && this.voicePttMode) ? 'block' : 'none';
    if (navBtn) {
      navBtn.style.borderColor = this.voiceJoined ? '#34d399' : '';
      navBtn.style.color = this.voiceJoined ? '#34d399' : '';
    }
  }

  async populateMicDevices() {
    const micSel = document.getElementById('voice-mic-select');
    const spkSel = document.getElementById('voice-speaker-select');
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const mics = devs.filter(d => d.kind === 'audioinput');
      const spks = devs.filter(d => d.kind === 'audiooutput');
      if (micSel) {
        micSel.innerHTML = mics.map((m, i) => `<option value="${m.deviceId}">${m.label || `Mikrofon ${i + 1}`}</option>`).join('') || '<option value="">Varsayılan Mikrofon</option>';
      }
      if (spkSel) {
        spkSel.innerHTML = spks.map((s, i) => `<option value="${s.deviceId}">${s.label || `Hoparlör / Kulaklık ${i + 1}`}</option>`).join('') || '<option value="">Varsayılan Çıkış</option>';
        if (this.selectedSpeakerId && spks.some(s => s.deviceId === this.selectedSpeakerId)) {
          spkSel.value = this.selectedSpeakerId;
        }
      }
    } catch (e) {}
  }

  async switchVoiceMicrophone(deviceId) {
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      if (this.voiceStream) this.voiceStream.getTracks().forEach(t => t.stop());
      this.voiceStream = newStream;
      this.applyVoiceTrackEnabled();
      this.startLocalVoiceMeter();
      this.showToast('🎙️ Mikrofon değiştirildi.');
    } catch (err) {
      this.showToast('Mikrofon değiştirilemedi: ' + err.message, true);
    }
  }

  async joinVoiceChat() {
    if (!this.currentRoom?.id) return this.showToast('Sesli sohbet için bir masada olmalısınız.', true);
    if (!navigator.mediaDevices?.getUserMedia) {
      return this.showToast('Tarayıcınız sesli sohbeti desteklemiyor (HTTPS bağlantısı gereklidir).', true);
    }
    const statusEl = document.getElementById('voice-status-text');
    const retryBtn = document.getElementById('btn-voice-retry-perm');
    try {
      const cfgRes = await fetch('/api/voice/config');
      const cfg = await cfgRes.json();
      if (cfg.enabled === false) return this.showToast('Sesli sohbet şu an yönetici tarafından kapalı.', true);
      if (Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0) this.voiceIceServers = cfg.iceServers;
    } catch (e) {}

    try {
      if (statusEl) statusEl.textContent = 'Mikrofon izni isteniyor...';
      this.voiceStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      if (retryBtn) retryBtn.style.display = 'none';
      this.voiceJoined = true;
      this.voiceMuted = false;
      this.applyVoiceTrackEnabled();
      await this.populateMicDevices();
      this.startLocalVoiceMeter();

      document.getElementById('btn-voice-join').style.display = 'none';
      document.getElementById('btn-voice-leave').style.display = 'inline-flex';
      document.getElementById('voice-active-controls').style.display = 'flex';
      if (statusEl) statusEl.textContent = '🟢 Sesli sohbete bağlandınız!';
      this.updateVoiceButtonsUI();

      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ action: 'voice_join', roomId: this.currentRoom.id }));
      }
      // HTTP Ses Yedeğini de başlat (WS kopuksa veya Plesk/Cloudflare engelliyse %100 ses gider/gelir!)
      this.startHttpVoiceRelay();
    } catch (err) {
      if (statusEl) statusEl.textContent = '⚠️ Mikrofon izni verilmedi veya cihaz bulunamadı. Tarayıcı adres çubuğundan izin verip tekrar deneyin.';
      if (retryBtn) retryBtn.style.display = 'block';
      this.showToast('Mikrofon izni alınamadı! Adres çubuğundan izin verip "Tekrar İste" butonuna basın.', true);
    }
  }

  ensureVoicePlaybackOutput() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!this.voicePlaybackCtx) {
      this.voicePlaybackCtx = new AC();
    }
    if (this.voicePlaybackCtx.state === 'suspended') {
      this.voicePlaybackCtx.resume().catch(() => {});
    }
    // Kulaklık / Hoparlör seçimi (setSinkId) için MediaStreamDestination -> <audio> yönlendirmesi
    if (!this.voicePlaybackDest && typeof this.voicePlaybackCtx.createMediaStreamDestination === 'function') {
      this.voicePlaybackDest = this.voicePlaybackCtx.createMediaStreamDestination();
      const el = document.createElement('audio');
      el.autoplay = true;
      el.playsInline = true;
      el.setAttribute('playsinline', '');
      el.muted = false;
      el.volume = 1.0;
      el.srcObject = this.voicePlaybackDest.stream;
      el.style.cssText = 'position:fixed; width:1px; height:1px; opacity:0; pointer-events:none; bottom:0; left:0;';
      document.body.appendChild(el);
      this.voicePlaybackEl = el;
      if (this.selectedSpeakerId && typeof el.setSinkId === 'function') {
        el.setSinkId(this.selectedSpeakerId).catch(() => {});
      }
      el.play().catch(() => {});
    }
  }

  startLocalVoiceMeter() {
    if (this.voiceProcessor) { try { this.voiceProcessor.disconnect(); } catch (e) {} this.voiceProcessor = null; }
    if (this.voiceCaptureSource) { try { this.voiceCaptureSource.disconnect(); } catch (e) {} this.voiceCaptureSource = null; }
    if (this.voiceAudioCtx) { try { this.voiceAudioCtx.close(); } catch (e) {} this.voiceAudioCtx = null; }

    this.ensureVoicePlaybackOutput();

    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.voiceAudioCtx = new AC();
      if (this.voiceAudioCtx.state === 'suspended') {
        this.voiceAudioCtx.resume().catch(() => {});
      }
      const inRate = this.voiceAudioCtx.sampleRate || 48000;
      const targetRate = 16000;
      const src = this.voiceAudioCtx.createMediaStreamSource(this.voiceStream);
      const proc = this.voiceAudioCtx.createScriptProcessor(2048, 1, 1);
      const silentGain = this.voiceAudioCtx.createGain();
      silentGain.gain.value = 0;

      this.voiceCaptureSource = src;
      this.voiceProcessor = proc;
      let hangoverUntil = 0;

      proc.onaudioprocess = (ev) => {
        if (!this.voiceJoined) return;
        const canSend = !this.voiceMuted && (!this.voicePttMode || this.voicePttPressed);
        const input = ev.inputBuffer.getChannelData(0);

        let sumSq = 0;
        for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
        const rms = Math.sqrt(sumSq / input.length);
        const now = Date.now();
        if (canSend && rms > 0.006) {
          hangoverUntil = now + 400;
        }
        const speaking = canSend && (now < hangoverUntil);

        if (speaking !== this.voiceLastSpeaking) {
          this.voiceLastSpeaking = speaking;
          this.setSeatSpeakingGlow(0, speaking);
          if (this.ws && this.ws.readyState === WebSocket.OPEN && this.currentRoom?.id) {
            this.ws.send(JSON.stringify({ action: 'voice_speaking', roomId: this.currentRoom.id, speaking }));
          }
        }

        if (!speaking || !this.currentRoom?.id) return;

        // 48kHz/44.1kHz -> 16kHz Int16 downsample + Base64 (Hem WS hem HTTP Yedek ile %100 çalışır!)
        const ratio = inRate / targetRate;
        const outLen = Math.max(1, Math.floor(input.length / ratio));
        const pcm16 = new Int16Array(outLen);
        for (let i = 0; i < outLen; i++) {
          const s = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)] || 0));
          pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }
        const bytes = new Uint8Array(pcm16.buffer);
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        const b64 = btoa(bin);

        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({
            action: 'voice_audio',
            roomId: this.currentRoom.id,
            sr: targetRate,
            pcm: b64
          }));
        } else if (this.authToken) {
          // HTTP Ses Yedeği: ~320ms paket biriktirip POST /api/voice/chunk ile ilet
          if (!this._httpVoiceBuf) this._httpVoiceBuf = [];
          this._httpVoiceBuf.push(pcm16);
          if (this._httpVoiceBuf.length >= 3) {
            const chunksToSend = this._httpVoiceBuf.splice(0, this._httpVoiceBuf.length);
            const totalLen = chunksToSend.reduce((acc, a) => acc + a.length, 0);
            const merged = new Int16Array(totalLen);
            let off = 0;
            for (const c of chunksToSend) { merged.set(c, off); off += c.length; }
            const mBytes = new Uint8Array(merged.buffer);
            let mBin = '';
            for (let i = 0; i < mBytes.length; i++) mBin += String.fromCharCode(mBytes[i]);
            fetch('/api/voice/chunk', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
              body: JSON.stringify({ roomId: this.currentRoom.id, sr: targetRate, pcm: btoa(mBin) })
            }).catch(() => {});
          }
        }
      };

      src.connect(proc);
      proc.connect(silentGain);
      silentGain.connect(this.voiceAudioCtx.destination);
    } catch (e) {
      console.warn('Voice capture error:', e);
    }
  }

  playIncomingVoiceChunk(fromUserId, fromUsername, fromSeat, sampleRate, base64Pcm) {
    if (!this.voiceJoined || !base64Pcm) return;
    this.ensureVoicePlaybackOutput();
    const ctx = this.voicePlaybackCtx;
    if (!ctx) return;

    let peer = this.voicePeers.get(fromUserId);
    if (!peer) {
      peer = { username: fromUsername || 'Oyuncu', seatIndex: fromSeat, connState: 'connected', nextPlayTime: 0 };
      this.voicePeers.set(fromUserId, peer);
      this.renderVoicePeersList();
    } else if (peer.connState !== 'connected') {
      peer.connState = 'connected';
      this.renderVoicePeersList();
    }

    try {
      const bin = atob(base64Pcm);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const pcm16 = new Int16Array(bytes.buffer);
      const float32 = new Float32Array(pcm16.length);
      for (let i = 0; i < pcm16.length; i++) {
        float32[i] = pcm16[i] / 32768;
      }

      const buf = ctx.createBuffer(1, float32.length, sampleRate || 16000);
      buf.copyToChannel(float32, 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      // Çıkış cihazı (kulaklık/hoparlör) seçiliyse MediaStreamDestination -> <audio> üzerinden, yoksa direkt destination'dan çal
      if (this.voicePlaybackDest && this.voicePlaybackEl && !this.voicePlaybackEl.paused) {
        src.connect(this.voicePlaybackDest);
      } else {
        src.connect(ctx.destination);
      }

      const now = ctx.currentTime;
      if (!peer.nextPlayTime || peer.nextPlayTime < now || peer.nextPlayTime > now + 0.45) {
        peer.nextPlayTime = now + 0.03;
      }
      src.start(peer.nextPlayTime);
      peer.nextPlayTime += buf.duration;
    } catch (e) {}
  }

  setSeatSpeakingGlow(visualSeatIndex, speaking) {
    const el = visualSeatIndex === 0
      ? document.getElementById('player-self-card')
      : document.getElementById(`seat-${visualSeatIndex}`);
    if (el) el.classList.toggle('voice-speaking', !!speaking);
  }

  async handleVoiceWsMessage(msg) {
    if (msg.type === 'voice_speaking') {
      const mySeat = this.isServerAuthoritative ? (this.serverSeatIndex || 0) : 0;
      const visualSeat = (typeof msg.seatIndex === 'number' && msg.seatIndex >= 0) ? ((msg.seatIndex - mySeat + 4) % 4) : -1;
      if (visualSeat > 0) this.setSeatSpeakingGlow(visualSeat, !!msg.speaking);
      return;
    }
    if (!this.voiceJoined) return;

    if (msg.type === 'voice_audio') {
      this.playIncomingVoiceChunk(msg.fromUserId, msg.fromUsername, msg.fromSeat, msg.sr, msg.pcm);
      return;
    }

    if (msg.type === 'voice_peers') {
      for (const p of (msg.peers || [])) {
        this.voicePeers.set(p.userId, { username: p.username, seatIndex: p.seatIndex, connState: 'connected', nextPlayTime: 0 });
      }
      this.renderVoicePeersList();
    } else if (msg.type === 'voice_peer_joined' && msg.peer) {
      this.voicePeers.set(msg.peer.userId, { username: msg.peer.username, seatIndex: msg.peer.seatIndex, connState: 'connected', nextPlayTime: 0 });
      this.showToast(`🎙️ ${msg.peer.username} sesli sohbete katıldı.`);
      this.renderVoicePeersList();
    } else if (msg.type === 'voice_peer_left') {
      this.voicePeers.delete(msg.userId);
      this.renderVoicePeersList();
    }
  }

  renderVoicePeersList() {
    const el = document.getElementById('voice-peers-list');
    if (!el) return;
    if (this.voicePeers.size === 0) {
      el.innerHTML = '<span style="color:#64748b;">Odada sese katılan diğer oyuncular burada görünür.</span>';
      return;
    }
    el.innerHTML = Array.from(this.voicePeers.values()).map(p =>
      `<div style="display:flex; justify-content:space-between; align-items:center; padding:3px 0; color:#e2e8f0;">
        <span>🟢 ${p.username} <small style="color:#34d399;">(Bağlı)</small></span>
      </div>`
    ).join('');
  }

  startHttpVoiceRelay() {
    this.stopHttpVoiceRelay();
    if (!this.authToken || !this.currentRoom?.id) return;
    this._httpVoiceSeq = 0;
    this._httpVoiceBuf = [];
    const roomId = this.currentRoom.id;
    fetch('/api/voice/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
      body: JSON.stringify({ roomId })
    }).then(r => r.json()).then(d => {
      if (d && d.success) {
        this._httpVoiceSeq = d.seq || 0;
        if (Array.isArray(d.peers)) {
          for (const p of d.peers) {
            if (!this.voicePeers.has(p.userId)) {
              this.voicePeers.set(p.userId, { username: p.username, seatIndex: p.seatIndex, connState: 'connected', nextPlayTime: 0 });
            }
          }
          this.renderVoicePeersList();
        }
      }
    }).catch(() => {});

    this._httpVoicePollTimer = setInterval(async () => {
      if (!this.voiceJoined || !this.currentRoom?.id || !this.authToken) return;
      if (this.ws && this.ws.readyState === WebSocket.OPEN) return; // WS açıksa HTTP poll gereksiz
      if (this._httpVoiceBusy) return;
      this._httpVoiceBusy = true;
      try {
        const res = await fetch(`/api/voice/poll?roomId=${encodeURIComponent(this.currentRoom.id)}&since=${this._httpVoiceSeq || 0}`, {
          headers: { 'Authorization': `Bearer ${this.authToken}` }
        });
        const d = await res.json();
        if (d && d.success) {
          if (typeof d.seq === 'number' && d.seq > (this._httpVoiceSeq || 0)) {
            this._httpVoiceSeq = d.seq;
          }
          if (Array.isArray(d.peers)) {
            const activeIds = new Set(d.peers.map(p => p.userId));
            for (const p of d.peers) {
              if (!this.voicePeers.has(p.userId)) {
                this.voicePeers.set(p.userId, { username: p.username, seatIndex: p.seatIndex, connState: 'connected', nextPlayTime: 0 });
              }
            }
            for (const uid of Array.from(this.voicePeers.keys())) {
              if (!activeIds.has(uid)) this.voicePeers.delete(uid);
            }
            this.renderVoicePeersList();
          }
          if (Array.isArray(d.chunks)) {
            for (const c of d.chunks) {
              this.playIncomingVoiceChunk(c.fromUserId, c.fromUsername, c.fromSeat, c.sr || 16000, c.pcm);
            }
          }
        }
      } catch (e) {} finally {
        this._httpVoiceBusy = false;
      }
    }, 320);
  }

  stopHttpVoiceRelay() {
    if (this._httpVoicePollTimer) {
      clearInterval(this._httpVoicePollTimer);
      this._httpVoicePollTimer = null;
    }
    this._httpVoiceBuf = [];
    this._httpVoiceBusy = false;
  }

  // 2.5 Saniyede Bir Otomatik Canlı Lobi Senkronu (Odalar + Online Sayacı + Lobi Sohbet + Duyurular — F5'SİZ!)
  startLiveLobbySync() {
    if (this._liveLobbySyncTimer) return;
    this._lastLobbyChatSig = '';
    this._lastAnnouncementsSig = '';
    this._liveLobbySyncTimer = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      if (document.body.classList.contains('in-table-mode')) return;
      if (!this.currentUser) return;
      if (this._liveLobbySyncBusy) return;
      this._liveLobbySyncBusy = true;
      try {
        const headers = this.authToken ? { 'Authorization': `Bearer ${this.authToken}` } : {};
        const res = await fetch(`/api/live/lobby-sync?_t=${Date.now()}`, { headers, cache: 'no-store' });
        if (!res.ok) return;
        const d = await res.json();
        if (!d || !d.success) return;

        // 1. Online sayacı anlık güncelle
        if (typeof d.onlineCount === 'number') {
          const cntEl = document.getElementById('lobby-online-count');
          if (cntEl) cntEl.textContent = Math.max(1, d.onlineCount);
        }

        // 2. Aktif odalar (giriş/çıkış/kişi sayısı anlık güncelle!)
        if (Array.isArray(d.rooms)) {
          this.renderRoomsGrid(d.rooms);
        }

        // 4. Duyuru & Haber Tahtası (F5'siz anlık güncelleme!)
        if (Array.isArray(d.announcements)) {
          const aSig = d.announcements.map(a => `${a.id}:${a.title}`).join('|');
          if (aSig !== this._lastAnnouncementsSig) {
            this._lastAnnouncementsSig = aSig;
            const newsBox = document.getElementById('lobby-news-list');
            if (newsBox) {
              if (d.announcements.length === 0) {
                newsBox.innerHTML = '<div class="news-empty-state">Henüz yeni bir haber veya duyuru bulunmuyor.</div>';
              } else {
                newsBox.innerHTML = d.announcements.map(a => `
                  <div class="news-item-card">
                    <div class="news-item-title">${this.escapeHtml(a.title || 'Duyuru')}</div>
                    <div class="news-item-body">${this.escapeHtml(a.message || a.content || '')}</div>
                  </div>
                `).join('');
              }
            }
          }
        }
        // 5. Özel Mesajlar (DM) — WS kopuk olsa bile F5'siz anlık düşer!
        if (typeof d.unreadDmCount === 'number' || d.latestUnreadDm) {
          this.handleLiveDmSync(d.unreadDmCount || 0, d.latestUnreadDm || null);
        }
      } catch (e) {} finally {
        this._liveLobbySyncBusy = false;
      }
    }, 2500);
  }

  leaveVoiceChat() {
    const leavingVoiceRoomId = this.currentRoom?.id || null;
    if (this.voiceJoined && this.ws && this.ws.readyState === WebSocket.OPEN && leavingVoiceRoomId) {
      try { this.ws.send(JSON.stringify({ action: 'voice_leave', roomId: leavingVoiceRoomId })); } catch (e) {}
    }
    if (this.voiceJoined && this.authToken && leavingVoiceRoomId) {
      fetch('/api/voice/leave', {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
        body: JSON.stringify({ roomId: leavingVoiceRoomId })
      }).catch(() => {});
    }
    this.stopHttpVoiceRelay();
    this.voiceJoined = false;
    this.voiceLastSpeaking = false;
    if (this.voiceMonitorTimer) { clearInterval(this.voiceMonitorTimer); this.voiceMonitorTimer = null; }
    if (this.voiceProcessor) { try { this.voiceProcessor.disconnect(); } catch (e) {} this.voiceProcessor = null; }
    if (this.voiceCaptureSource) { try { this.voiceCaptureSource.disconnect(); } catch (e) {} this.voiceCaptureSource = null; }
    if (this.voiceAudioCtx) { try { this.voiceAudioCtx.close(); } catch (e) {} this.voiceAudioCtx = null; }
    if (this.voicePlaybackEl) { try { this.voicePlaybackEl.pause(); this.voicePlaybackEl.srcObject = null; this.voicePlaybackEl.remove(); } catch (e) {} this.voicePlaybackEl = null; }
    this.voicePlaybackDest = null;
    if (this.voicePlaybackCtx) { try { this.voicePlaybackCtx.close(); } catch (e) {} this.voicePlaybackCtx = null; }
    if (this.voiceStream) { this.voiceStream.getTracks().forEach(t => t.stop()); this.voiceStream = null; }
    this.voicePeers.clear();
    for (let i = 0; i < 4; i++) this.setSeatSpeakingGlow(i, false);

    const btnJoin = document.getElementById('btn-voice-join');
    const btnLeave = document.getElementById('btn-voice-leave');
    const ctrl = document.getElementById('voice-active-controls');
    const st = document.getElementById('voice-status-text');
    if (btnJoin) btnJoin.style.display = 'inline-flex';
    if (btnLeave) btnLeave.style.display = 'none';
    if (ctrl) ctrl.style.display = 'none';
    if (st) st.textContent = 'Sesli sohbetten ayrıldınız.';
    this.updateVoiceButtonsUI();
  }

  // ==================== YENİ SİSTEMLER: ÇERÇEVE, TEMA, ANKET, DM, REHBER, ODA GRUPLAMA ====================
  escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  bindNewEngagementFeatures() {
    this._roomGroupMode = 'all';
    this._frozenFrameCache = this._frozenFrameCache || {};
    this._activeLivePoll = null;
    this._activeDmFriend = null;
    this._tourStep = 0;

    // Lobi Aktif Masalar hızlı kaydırma butonu
    document.getElementById('btn-scroll-active-rooms')?.addEventListener('click', () => {
      sound.playClick();
      const target = document.getElementById('lobby-active-rooms-section') || document.getElementById('rooms-grid');
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Oda gruplama sekmeleri (Tümü / Çipe Göre / Rütbeye Göre)
    document.querySelectorAll('#room-group-tabs .room-group-btn, #room-group-tabs .room-group-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        sound.playClick();
        this._roomGroupMode = btn.dataset.group || btn.dataset.groupMode || 'all';
        document.querySelectorAll('#room-group-tabs .room-group-btn, #room-group-tabs .room-group-tab').forEach(b => {
          const active = b === btn;
          b.classList.toggle('active', active);
          if (b.classList.contains('room-group-btn')) {
            b.classList.toggle('btn-gold', active);
            b.classList.toggle('btn-secondary', !active);
          }
        });
        this.renderRoomsGrid(this._lastRoomsList || []);
      });
    });

    // Canlı Anket kapatma
    document.getElementById('btn-close-live-poll')?.addEventListener('click', () => this.closeLivePoll());

    // E-posta ile Şifremi Unuttum (Şifre Sıfırlama)
    const fpModal = document.getElementById('modal-forgot-password');
    const fpStep1 = document.getElementById('form-forgot-step1');
    const fpStep2 = document.getElementById('form-forgot-step2');
    const fpErr = document.getElementById('forgot-pass-error');
    const fpOk = document.getElementById('forgot-pass-success');
    const fpShowErr = (msg) => {
      if (fpOk) fpOk.style.display = 'none';
      if (fpErr) { fpErr.textContent = msg; fpErr.style.display = 'block'; }
    };
    const fpShowOk = (msg) => {
      if (fpErr) fpErr.style.display = 'none';
      if (fpOk) { fpOk.textContent = msg; fpOk.style.display = 'block'; }
    };

    document.getElementById('btn-open-forgot-password')?.addEventListener('click', (e) => {
      e.preventDefault();
      if (fpErr) fpErr.style.display = 'none';
      if (fpOk) fpOk.style.display = 'none';
      if (fpStep1) fpStep1.style.display = 'block';
      if (fpStep2) fpStep2.style.display = 'none';
      fpModal?.classList.add('open');
      setTimeout(() => document.getElementById('forgot-email-input')?.focus(), 80);
    });
    document.getElementById('btn-close-forgot-password')?.addEventListener('click', () => {
      fpModal?.classList.remove('open');
    });
    document.getElementById('btn-forgot-back')?.addEventListener('click', () => {
      if (fpErr) fpErr.style.display = 'none';
      if (fpStep1) fpStep1.style.display = 'block';
      if (fpStep2) fpStep2.style.display = 'none';
    });

    fpStep1?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('forgot-email-input')?.value?.trim() || '';
      const btn = document.getElementById('btn-send-reset-code');
      if (!email) return fpShowErr('Lütfen e-posta adresinizi girin.');
      if (btn) { btn.disabled = true; btn.textContent = '⏳ Gönderiliyor...'; }
      try {
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email })
        });
        const d = await res.json();
        if (res.ok && d.success) {
          this._forgotPassEmail = email;
          fpShowOk(d.message || 'Doğrulama kodu e-posta adresinize gönderildi.');
          if (fpStep1) fpStep1.style.display = 'none';
          if (fpStep2) fpStep2.style.display = 'block';
          setTimeout(() => document.getElementById('forgot-code-input')?.focus(), 80);
        } else {
          fpShowErr(d.reason || d.error || 'Kod gönderilemedi.');
        }
      } catch (err) {
        fpShowErr('Sunucuya bağlanılamadı.');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '📧 Doğrulama Kodu Gönder'; }
      }
    });

    fpStep2?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = this._forgotPassEmail || document.getElementById('forgot-email-input')?.value?.trim() || '';
      const code = document.getElementById('forgot-code-input')?.value?.trim() || '';
      const p1 = document.getElementById('forgot-newpass-input')?.value || '';
      const p2 = document.getElementById('forgot-newpass2-input')?.value || '';
      if (p1 !== p2) return fpShowErr('Girilen şifreler birbiriyle eşleşmiyor.');
      if (p1.length < 5) return fpShowErr('Yeni şifre en az 5 karakter olmalıdır.');
      const btn = document.getElementById('btn-confirm-reset-pass');
      if (btn) { btn.disabled = true; btn.textContent = '⏳ Güncelleniyor...'; }
      try {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, code, newPassword: p1 })
        });
        const d = await res.json();
        if (res.ok && d.success) {
          fpShowOk(d.message || 'Şifreniz güncellendi!');
          this.showToast('✅ Şifreniz güncellendi! Yeni şifrenizle giriş yapabilirsiniz.');
          setTimeout(() => {
            fpModal?.classList.remove('open');
            fpStep1?.reset();
            fpStep2?.reset();
          }, 1800);
        } else {
          fpShowErr(d.reason || d.error || 'Şifre güncellenemedi.');
        }
      } catch (err) {
        fpShowErr('Sunucuya bağlanılamadı.');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '🔐 Şifremi Güncelle'; }
      }
    });

    // Özel Mesajlaşma (DM) modalı
    document.getElementById('btn-close-dm')?.addEventListener('click', () => {
      document.getElementById('modal-dm')?.classList.remove('open');
      this._activeDmFriend = null;
    });
    document.getElementById('form-dm-send')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!this._activeDmFriend || !this.authToken) return;
      const input = document.getElementById('dm-message-input');
      const text = (input?.value || '').trim();
      if (!text) return;
      input.value = '';
      try {
        const res = await fetch('/api/messages/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({ receiverId: this._activeDmFriend.id, message: text })
        });
        const d = await res.json();
        if (d.success && d.message) {
          this.appendDmBubble(d.message);
        } else if (d.error) {
          this.showToast(d.error, true);
        }
      } catch (err) {
        this.showToast('Mesaj gönderilemedi.', true);
      }
    });

    // Oyun Rehberi (Onboarding) butonları
    document.getElementById('btn-open-onboarding')?.addEventListener('click', () => {
      sound.playClick();
      this.openOnboardingTour();
    });
    const finishTour = () => {
      document.getElementById('modal-onboarding-tour')?.classList.remove('open');
      if (this.currentUser?.id) {
        localStorage.setItem(`okey_tour_done_${this.currentUser.id}`, '1');
      }
    };
    document.getElementById('btn-skip-tour')?.addEventListener('click', finishTour);
    document.getElementById('btn-tour-skip-btn')?.addEventListener('click', finishTour);
    document.getElementById('btn-close-onboarding')?.addEventListener('click', finishTour);
    document.getElementById('btn-tour-skip')?.addEventListener('click', finishTour);

    // Çerçeve önizleme modalı kapatma
    document.getElementById('btn-close-frame-preview')?.addEventListener('click', () => {
      document.getElementById('modal-frame-preview')?.classList.remove('open');
    });
    document.getElementById('btn-frame-preview-cancel')?.addEventListener('click', () => {
      document.getElementById('modal-frame-preview')?.classList.remove('open');
    });

    // Bildirimler Merkezi & Özel Gün Hediyesi kutlama modalı
    this._dismissedPollIds = new Set();
    this._shownGiftNotifIds = new Set();
    document.getElementById('btn-open-notifications')?.addEventListener('click', () => {
      sound.playClick();
      this.openNotificationsModal();
    });
    document.getElementById('btn-close-notifications')?.addEventListener('click', () => {
      document.getElementById('modal-notifications')?.classList.remove('open');
    });
    document.getElementById('btn-mark-all-notifs-read')?.addEventListener('click', async () => {
      if (!this.authToken) return;
      try {
        await fetch('/api/notifications/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({})
        });
        this.updateNotificationsBadge(0);
        this.openNotificationsModal();
      } catch (e) {}
    });
    document.getElementById('btn-close-special-gift')?.addEventListener('click', () => {
      document.getElementById('modal-special-gift')?.classList.remove('open');
    });
    document.getElementById('btn-tour-prev')?.addEventListener('click', () => {
      if (this._tourStep > 0) {
        this._tourStep--;
        this.renderOnboardingStep(this._tourStep);
      }
    });
    document.getElementById('btn-tour-next')?.addEventListener('click', () => {
      const slides = this.getOnboardingSlides();
      if (this._tourStep < slides.length - 1) {
        this._tourStep++;
        this.renderOnboardingStep(this._tourStep);
      } else {
        finishTour();
        this.showToast('🎉 Rehberi tamamladınız! İyi oyunlar dileriz!');
      }
    });
  }

  getFrameImageUrl(frameId) {
    if (!frameId || frameId === 'none') return '';
    if (this.frameCatalog && this.frameCatalog[frameId]) return this.frameCatalog[frameId];
    const fallbackMap = {
      frame_dolukalpler: './public/gfx/frames/dolukalpler.webp',
      frame_hayaletcik: './public/gfx/frames/hayaletcik.webp',
      frame_kedikulaklari: './public/gfx/frames/kedikulaklari.webp',
      frame_kedisapkasi: './public/gfx/frames/kedisapkasi.webp',
      frame_kopekbaligi: './public/gfx/frames/kopekbaligi.webp',
      frame_venom: './public/gfx/frames/venom.webp',
      frame_yalnizkurt: './public/gfx/frames/yalnizkurt.webp',
      frame_yitikmelek: './public/gfx/frames/yitikmelek.webp',
      frame_altin_tac: './public/gfx/frames/altin_tac.png',
      frame_kraliyet: './public/gfx/frames/kraliyet.png',
      frame_yilbasi: './public/gfx/frames/yilbasi.png',
      frame_mucevher: './public/gfx/frames/mucevher.png'
    };
    return fallbackMap[frameId] || '';
  }

  applyRealAvatarFrame(target, frameId, freezeAnimated = false) {
    const imgEl = typeof target === 'string' ? document.querySelector(target) : target;
    if (!imgEl || !imgEl.parentElement) return;
    const parent = imgEl.parentElement;
    if (!parent.classList.contains('has-real-frame-host')) {
      parent.classList.add('has-real-frame-host');
    }
    let overlay = parent.querySelector(':scope > .avatar-frame-overlay');
    const url = this.getFrameImageUrl(frameId);
    if (!url) {
      if (overlay) overlay.remove();
      return;
    }
    if (!overlay) {
      overlay = document.createElement('img');
      overlay.className = 'avatar-frame-overlay';
      overlay.alt = '';
      overlay.decoding = 'async';
      overlay.draggable = false;
      parent.appendChild(overlay);
    }

    // Oyun masası koltuklarında (.webp hareketli çerçeveler) 1. kareyi canvas ile dondur -> mobilde 0 kasma!
    if (freezeAnimated && /\.webp(\?|$)/i.test(url)) {
      if (this._frozenFrameCache && this._frozenFrameCache[url]) {
        overlay.src = this._frozenFrameCache[url];
        return;
      }
      const tmp = new Image();
      tmp.crossOrigin = 'anonymous';
      tmp.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = tmp.naturalWidth || 128;
          c.height = tmp.naturalHeight || 128;
          const ctx = c.getContext('2d');
          ctx.drawImage(tmp, 0, 0, c.width, c.height);
          const staticUrl = c.toDataURL('image/png');
          this._frozenFrameCache[url] = staticUrl;
          if (overlay && overlay.isConnected) overlay.src = staticUrl;
        } catch (e) {
          if (overlay && overlay.isConnected) overlay.src = url;
        }
      };
      tmp.onerror = () => { if (overlay && overlay.isConnected) overlay.src = url; };
      tmp.src = url;
    } else {
      overlay.src = url;
    }
  }

  applySeasonalTheme(theme = 'none', snowEnabled = false, density = 'light') {
    document.body.classList.remove('seasonal-newyear', 'seasonal-ramadan', 'seasonal-kurban');
    const layer = document.getElementById('seasonal-fx-layer');
    if (layer) layer.innerHTML = '';

    const greetBar = document.getElementById('seasonal-greeting-banner');
    const greetText = document.getElementById('seasonal-greeting-text');
    if (greetBar) greetBar.style.display = 'none';

    const snowCountMap = { off: 0, light: 18, medium: 34 };
    const resolvedCount = (typeof density === 'string')
      ? (snowCountMap[density] ?? 18)
      : Number(density || 18);

    // Mevcut kar animasyonunu durdur
    if (this._snowRafId) {
      cancelAnimationFrame(this._snowRafId);
      this._snowRafId = null;
    }
    if (this._snowResizeHandler) {
      window.removeEventListener('resize', this._snowResizeHandler);
      this._snowResizeHandler = null;
    }

    if (theme === 'newyear') {
      document.body.classList.add('seasonal-newyear');
      if (greetBar && greetText) {
        greetText.textContent = '❄️ Mutlu Yıllar! Sağlıklı, huzurlu ve bol galibiyetli bir yeni yıl dileriz ✨';
        greetBar.style.display = 'flex';
      }
      if (snowEnabled && resolvedCount > 0 && layer) {
        const isMobile = window.innerWidth <= 900;
        const count = Math.max(24, Math.min(isMobile ? 42 : 95, Math.round(resolvedCount * (isMobile ? 1.8 : 2.8))));
        const canvas = document.createElement('canvas');
        canvas.className = 'seasonal-snow-canvas';
        canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:950;';
        layer.appendChild(canvas);
        const ctx = canvas.getContext('2d');
        const resize = () => {
          const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
          canvas.width = Math.floor(window.innerWidth * dpr);
          canvas.height = Math.floor(window.innerHeight * dpr);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        resize();
        this._snowResizeHandler = resize;
        window.addEventListener('resize', resize, { passive: true });

        // Gerçekçi yumuşak radial bokeh kar taneleri (sıfır keskin emoji, ultra hafif!)
        const flakes = Array.from({ length: count }, () => {
          const r = 1.0 + Math.pow(Math.random(), 1.8) * (isMobile ? 3.2 : 4.6);
          return {
            x: Math.random() * window.innerWidth,
            y: Math.random() * window.innerHeight,
            r,
            vy: 0.45 + r * 0.38 + Math.random() * 0.35,
            vx: (Math.random() - 0.5) * 0.35,
            sway: Math.random() * Math.PI * 2,
            swaySpeed: 0.006 + Math.random() * 0.012,
            swayAmp: 0.25 + r * 0.14,
            alpha: Math.min(0.92, 0.28 + (r / 5.2) * 0.62)
          };
        });

        let lastTs = 0;
        const tick = (ts) => {
          if (!document.body.classList.contains('seasonal-newyear')) {
            this._snowRafId = null;
            return;
          }
          // 30-45 fps sınırı — mobilde pil ve GPU dostu
          if (ts - lastTs >= 24) {
            lastTs = ts;
            const w = window.innerWidth;
            const h = window.innerHeight;
            ctx.clearRect(0, 0, w, h);
            for (let i = 0; i < flakes.length; i++) {
              const f = flakes[i];
              f.sway += f.swaySpeed;
              f.x += f.vx + Math.sin(f.sway) * f.swayAmp;
              f.y += f.vy;
              if (f.y > h + 8) { f.y = -8; f.x = Math.random() * w; }
              if (f.x > w + 8) f.x = -8;
              if (f.x < -8) f.x = w + 8;

              const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * 1.45);
              g.addColorStop(0, `rgba(255, 255, 255, ${f.alpha.toFixed(2)})`);
              g.addColorStop(0.5, `rgba(220, 242, 255, ${(f.alpha * 0.55).toFixed(2)})`);
              g.addColorStop(1, 'rgba(186, 230, 253, 0)');
              ctx.fillStyle = g;
              ctx.beginPath();
              ctx.arc(f.x, f.y, f.r * 1.45, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          this._snowRafId = requestAnimationFrame(tick);
        };
        this._snowRafId = requestAnimationFrame(tick);
      }
    } else if (theme === 'ramadan') {
      document.body.classList.add('seasonal-ramadan');
      if (greetBar && greetText) {
        greetText.textContent = '🌙 Hayırlı Ramazanlar! Hoş geldin On Bir Ayın Sultanı ✨';
        greetBar.style.display = 'flex';
      }
      if (layer) {
        const isMobile = window.innerWidth <= 900;
        const count = isMobile ? 6 : 12;
        const frag = document.createDocumentFragment();
        const symbols = ['✨', '⭐', '✦'];
        for (let i = 0; i < count; i++) {
          const sp = document.createElement('span');
          sp.className = 'seasonal-ramadan-star';
          sp.textContent = symbols[i % symbols.length];
          sp.style.left = `${(4 + Math.random() * 92).toFixed(1)}%`;
          sp.style.top = `${(2 + Math.random() * 24).toFixed(1)}%`;
          sp.style.fontSize = `${10 + Math.random() * 8}px`;
          sp.style.animationDelay = `${(Math.random() * 4).toFixed(2)}s`;
          frag.appendChild(sp);
        }
        layer.appendChild(frag);
      }
    } else if (theme === 'kurban') {
      document.body.classList.add('seasonal-kurban');
      if (greetBar && greetText) {
        greetText.textContent = '🐑 Kurban Bayramınız Mübarek Olsun! Huzur, bereket ve keyifli oyunlar dileriz ✨';
        greetBar.style.display = 'flex';
      }
      if (layer) {
        const isMobile = window.innerWidth <= 900;
        const count = isMobile ? 6 : 10;
        const frag = document.createDocumentFragment();
        const symbols = ['✨', '✦', '⭐'];
        for (let i = 0; i < count; i++) {
          const sp = document.createElement('span');
          sp.className = 'seasonal-ramadan-star';
          sp.textContent = symbols[i % symbols.length];
          sp.style.left = `${(5 + Math.random() * 90).toFixed(1)}%`;
          sp.style.top = `${(3 + Math.random() * 24).toFixed(1)}%`;
          sp.style.fontSize = `${10 + Math.random() * 7}px`;
          sp.style.animationDelay = `${(Math.random() * 4).toFixed(2)}s`;
          frag.appendChild(sp);
        }
        layer.appendChild(frag);
      }
    }
  }

  showLivePoll(poll, silentUpdate = false) {
    if (!poll) return;
    const popup = document.getElementById('live-poll-popup');
    const qEl = document.getElementById('live-poll-question');
    const optsEl = document.getElementById('live-poll-options');
    const footerEl = document.getElementById('live-poll-footer');
    if (!popup || !qEl || !optsEl) return;

    this._activeLivePoll = poll;
    qEl.textContent = poll.question || 'Anket';
    const total = Number(poll.totalVotes || 0);
    const myVote = poll.myVote !== null && poll.myVote !== undefined ? Number(poll.myVote) : null;
    const counts = Array.isArray(poll.counts) ? poll.counts : [];
    const options = Array.isArray(poll.options) ? poll.options : [];

    optsEl.innerHTML = options.map((opt, idx) => {
      const cnt = Number(counts[idx] || 0);
      const pct = total > 0 ? Math.round((cnt / total) * 100) : 0;
      const isMine = myVote === idx;
      if (myVote !== null) {
        return `
          <div class="live-poll-result-row ${isMine ? 'mine' : ''}">
            <div class="live-poll-bar" style="width:${pct}%;"></div>
            <span class="live-poll-opt-text">${isMine ? '✅ ' : ''}${this.escapeHtml(opt)}</span>
            <span class="live-poll-opt-pct">%${pct} (${cnt})</span>
          </div>
        `;
      }
      return `<button type="button" class="live-poll-vote-btn" data-opt-idx="${idx}">${this.escapeHtml(opt)}</button>`;
    }).join('');

    if (footerEl) {
      footerEl.textContent = myVote !== null
        ? `Oyunuz kaydedildi • Toplam ${total} oy`
        : `Katılım: ${total} oy • Bir seçenek belirleyin`;
    }

    optsEl.querySelectorAll('.live-poll-vote-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!this.authToken) {
          this.showToast('Oy vermek için giriş yapmalısınız.', true);
          return;
        }
        const optIdx = Number(btn.dataset.optIdx);
        btn.disabled = true;
        try {
          const res = await fetch('/api/polls/vote', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
            body: JSON.stringify({ pollId: poll.id, optionIndex: optIdx })
          });
          const d = await res.json();
          if (d.success && d.poll) {
            this.showLivePoll(d.poll, true);
            this.showToast('✅ Anket oyun kaydedildi!');
          } else {
            this.showToast(d.error || 'Oy verilemedi.', true);
          }
        } catch (e) {
          this.showToast('Bağlantı hatası.', true);
        }
      });
    });

    popup.style.display = 'block';
    if (!silentUpdate) sound.playTurnAlert();
  }

  closeLivePoll() {
    if (this._activeLivePoll?.id) {
      if (!this._dismissedPollIds) this._dismissedPollIds = new Set();
      this._dismissedPollIds.add(Number(this._activeLivePoll.id));
    }
    const popup = document.getElementById('live-poll-popup');
    if (popup) popup.style.display = 'none';
    this._activeLivePoll = null;
  }

  updateNotificationsBadge(count = 0) {
    const badge = document.getElementById('badge-notifications');
    if (!badge) return;
    const n = Math.max(0, Number(count || 0));
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.style.display = n > 0 ? 'inline-block' : 'none';
  }

  showSpecialGiftPopup({ notifId = null, title = '🎁 Özel Gün Hediyesi!', message = '', chips = 0, diamonds = 0 } = {}) {
    if (notifId) {
      if (!this._shownGiftNotifIds) this._shownGiftNotifIds = new Set();
      if (this._shownGiftNotifIds.has(Number(notifId))) return;
      this._shownGiftNotifIds.add(Number(notifId));
    }
    const modal = document.getElementById('modal-special-gift');
    const tEl = document.getElementById('special-gift-title');
    const mEl = document.getElementById('special-gift-message');
    const rEl = document.getElementById('special-gift-rewards');
    if (tEl) tEl.textContent = title;
    if (mEl) mEl.textContent = message;
    if (rEl) {
      const chipsHtml = Number(chips) > 0
        ? `<span style="background:rgba(250,204,21,0.18); border:1px solid #facc15; color:#fde047; padding:7px 14px; border-radius:999px; font-weight:900; font-size:14px;">🪙 +${Number(chips).toLocaleString('tr-TR')} Çip</span>`
        : '';
      const diaHtml = Number(diamonds) > 0
        ? `<span style="background:rgba(56,189,248,0.18); border:1px solid #38bdf8; color:#7dd3fc; padding:7px 14px; border-radius:999px; font-weight:900; font-size:14px;">💎 +${Number(diamonds).toLocaleString('tr-TR')} Elmas</span>`
        : '';
      rEl.innerHTML = chipsHtml + diaHtml;
    }
    if (modal) modal.classList.add('open');
    sound.playWin();
  }

  startNotificationsSync() {
    if (!this.authToken) return;
    this.syncNotificationsAndPolls(true);
    if (this._notifSyncTimer) return;
    this._notifSyncTimer = setInterval(() => {
      if (this.authToken && this.currentUser) {
        this.syncNotificationsAndPolls(true);
      }
      // Lobideyken WS kopuk olsa bile online sayacı & aktif oda listesini güncel tut!
      if (!document.body.classList.contains('in-table-mode') && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) {
        this.loadLobbyData?.();
      }
    }, 5000);
  }

  applyEquippedRackTheme(rackId = 'default') {
    const rackClasses = [
      'rack-theme-rack_walnut_gold',
      'rack-theme-rack_mahogany_vip',
      'rack-theme-rack_emerald_inlay',
      'rack-theme-rack_royal_marble',
      'rack-theme-rack_obsidian_neon',
      'rack-theme-rack_sakura_pearl'
    ];
    document.querySelectorAll('.rack').forEach(el => {
      el.classList.remove(...rackClasses);
      if (rackId && rackId !== 'default') {
        el.classList.add(`rack-theme-${rackId}`);
      }
    });
  }

  showDmNotificationBar({ notifId = null, senderId, senderName = 'Arkadaşın', senderAvatar = 'ali.webp', text = '', count = 1 } = {}) {
    if (notifId) {
      if (!this._shownDmNotifIds) this._shownDmNotifIds = new Set();
      if (this._shownDmNotifIds.has(Number(notifId))) return;
      this._shownDmNotifIds.add(Number(notifId));
    }
    const bar = document.getElementById('dm-notif-bar');
    if (!bar) return;
    const av = document.getElementById('dm-notif-avatar');
    const snd = document.getElementById('dm-notif-sender');
    const txt = document.getElementById('dm-notif-text');
    const cnt = document.getElementById('dm-notif-count');
    const btnReply = document.getElementById('btn-dm-notif-reply');
    const btnClose = document.getElementById('btn-dm-notif-close');

    if (av) av.src = this.getAvatarUrl(senderAvatar);
    if (snd) snd.textContent = senderName;
    if (txt) txt.textContent = text || 'Yeni özel mesajınız var!';
    if (cnt) {
      cnt.textContent = count > 99 ? '99+' : String(count);
      cnt.style.display = count > 1 ? 'inline-block' : 'none';
    }

    if (btnReply) {
      btnReply.onclick = () => {
        bar.style.display = 'none';
        if (notifId && this.authToken) {
          fetch('/api/notifications/read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
            body: JSON.stringify({ id: notifId })
          }).catch(() => {});
        }
        if (senderId) {
          this.openDmModal({ id: senderId, username: senderName, display_name: senderName, avatar: senderAvatar, isOnline: true });
        }
      };
    }
    if (btnClose) {
      btnClose.onclick = () => { bar.style.display = 'none'; };
    }
    bar.style.display = 'flex';
    if (this._dmNotifHideTimer) clearTimeout(this._dmNotifHideTimer);
    this._dmNotifHideTimer = setTimeout(() => {
      bar.style.display = 'none';
    }, 10000);
  }

  clearIdleTimers() {
    if (this._idleWarnTimer) {
      clearTimeout(this._idleWarnTimer);
      this._idleWarnTimer = null;
    }
    if (this._idleLogoutTimer) {
      clearTimeout(this._idleLogoutTimer);
      this._idleLogoutTimer = null;
    }
    this._idleWarningShown = false;
  }

  triggerIdleLogout() {
    this.clearIdleTimers();
    if (!this.currentUser || !this.authToken) return;
    const tok = this.authToken;
    if (tok) {
      fetch('/api/auth/logout', { method: 'POST', headers: { 'Authorization': `Bearer ${tok}` } }).catch(() => {});
    }
    if (this.currentRoom) this.leaveTableToLobby?.();
    this.authToken = null;
    this.currentUser = null;
    localStorage.removeItem('token');
    localStorage.removeItem('okey_auth_token');
    try { this.ws?.close(); } catch (e) {}
    this.ws = null;
    this.stopHttpGameSyncFallback?.();
    if (this._notifSyncTimer) { clearInterval(this._notifSyncTimer); this._notifSyncTimer = null; }
    this.showIdleLogoutModal('5 dakika boyunca herhangi bir işlem yapmadığınız için güvenliğiniz amacıyla oturumunuz otomatik olarak kapatıldı. Devam etmek için lütfen tekrar giriş yapınız.');
  }

  scheduleIdleTimers(elapsedMs = 0) {
    this.clearIdleTimers();
    if (!this.currentUser || !this.authToken) return;
    // Mobil uygulama / eşleşmiş telefon bağlıysa 5 dakika hareketsizlikte oturum kapatmayı iptal et!
    if (this.isMobileAppClient()) return;

    const WARN_MS = 270000;   // Tam 4 dk 30 sn
    const LOGOUT_MS = 300000; // Tam 5 dk 00 sn

    const remainingLogout = LOGOUT_MS - elapsedMs;
    if (remainingLogout <= 0) {
      this.triggerIdleLogout();
      return;
    }

    const remainingWarn = WARN_MS - elapsedMs;
    if (remainingWarn > 0) {
      this._idleWarnTimer = setTimeout(() => {
        if (!this.currentUser || !this.authToken) return;
        const realIdle = Date.now() - (this._lastActivityAt || Date.now());
        if (realIdle >= WARN_MS - 1500 && !this._idleWarningShown) {
          this._idleWarningShown = true;
          this.showToast('⏱️ 30 saniye içinde işlem yapmazsanız otomatik çıkış yapılacaktır!');
        }
      }, remainingWarn);
    }

    this._idleLogoutTimer = setTimeout(() => {
      if (!this.currentUser || !this.authToken) return;
      const realIdle = Date.now() - (this._lastActivityAt || Date.now());
      if (realIdle >= LOGOUT_MS - 1500) {
        this.triggerIdleLogout();
      } else {
        // Arada aktivite olmuşsa tam kalan süre kadar tekrar kur (asla erken patlama!)
        this.scheduleIdleTimers(realIdle);
      }
    }, remainingLogout);
  }

  bumpIdleActivity() {
    this._lastActivityAt = Date.now();
    this._idleWarningShown = false;
    if (this.isMobileAppClient()) {
      this.clearIdleTimers();
      return;
    }
    if (this.currentUser && this.authToken) {
      this.scheduleIdleTimers(0);
    } else {
      this.clearIdleTimers();
    }
  }

  // ========================================================
  // MOBİL UYGULAMA KÖPRÜSÜ (ONESIGNAL CİHAZ EŞLEŞTİRME, TİTREŞİM, ANLIK DM)
  // ========================================================
  isMobileAppClient() {
    try {
      if (window.HanciApp && typeof window.HanciApp.isMobileApp === 'function' && window.HanciApp.isMobileApp()) {
        return true;
      }
    } catch (e) {}
    if (/HanciOkeyAndroidApp/i.test(navigator.userAgent || '')) return true;
    if (localStorage.getItem('hanci_onesignal_id')) return true;
    if (this.currentUser && this.currentUser.has_mobile_device) return true;
    return false;
  }

  initMobileBridge() {
    this.hapticsEnabled = localStorage.getItem('hanci_haptics_enabled') !== 'false';
    this._lastNotifiedDmId = 0;

    const saveSubId = (rawId) => {
      const clean = String(rawId || '').trim();
      if (!clean || clean.length < 6 || clean === 'null' || clean === 'undefined') return false;
      const prev = localStorage.getItem('hanci_onesignal_id');
      localStorage.setItem('hanci_onesignal_id', clean);
      // Mobil uygulama algılandıysa aktif 5dk idle timer'ı derhal durdur
      this.clearIdleTimers?.();
      if (this.authToken && this.currentUser && (prev !== clean || !this._mobileDeviceSyncedForUser || this._mobileDeviceSyncedForUser !== this.currentUser.id)) {
        this.syncMobileDeviceWithAccount();
      }
      return true;
    };

    // 1. URL'den gelen ?onesignal_push_id=... parametresini yakala
    try {
      const sp = new URLSearchParams(window.location.search);
      const urlSub = sp.get('onesignal_push_id');
      if (urlSub) {
        saveSubId(urlSub);
        sp.delete('onesignal_push_id');
        const cleanQs = sp.toString();
        const nextUrl = window.location.pathname + (cleanQs ? '?' + cleanQs : '') + window.location.hash;
        window.history.replaceState({}, document.title, nextUrl);
      }
    } catch (e) {}

    // 2. Android Native Köprüsü (window.HanciApp) ve WebViewGold enjekte değişkenlerini oku
    const probeNativeId = () => {
      try {
        if (window.HanciApp && typeof window.HanciApp.getPushId === 'function') {
          const nid = window.HanciApp.getPushId();
          if (saveSubId(nid)) return true;
        }
      } catch (e) {}
      if (window.onesignalplayerid && saveSubId(window.onesignalplayerid)) return true;
      return false;
    };
    probeNativeId();

    // 3. Android OneSignal Observer'dan geç gelen ID callback'ini dinle
    window.onHanciOneSignalId = (id) => {
      saveSubId(id);
    };

    // 4. İlk kurulumda OneSignal ID 2-10 sn geç oluşursa yakalamak için kısa yoklama
    let attempts = 0;
    const probeTimer = setInterval(() => {
      attempts += 1;
      if (probeNativeId() || attempts >= 8) {
        clearInterval(probeTimer);
      }
    }, 2000);

    // 5. Titreşim Aç / Kapa butonlarını bağla (Hem Lobi hem Masa Menüsü)
    this.updateHapticsToggleUI();
    document.getElementById('btn-toggle-haptics-lobby')?.addEventListener('click', () => this.toggleHaptics());
    document.getElementById('btn-menu-haptics')?.addEventListener('click', () => this.toggleHaptics());
  }

  updateHapticsToggleUI() {
    const on = this.hapticsEnabled !== false;
    const lobbyBtn = document.getElementById('btn-toggle-haptics-lobby');
    if (lobbyBtn) {
      lobbyBtn.textContent = on ? '📳' : '📴';
      lobbyBtn.title = on ? 'Titreşim Açık (Kapatmak için tıkla)' : 'Titreşim Kapalı (Açmak için tıkla)';
      lobbyBtn.style.opacity = on ? '1' : '0.55';
    }
    const menuBtn = document.getElementById('btn-menu-haptics');
    if (menuBtn) {
      menuBtn.innerHTML = on ? '<span>📳</span> Titreşim: Açık' : '<span>📴</span> Titreşim: Kapalı';
    }
  }

  toggleHaptics() {
    this.hapticsEnabled = !(this.hapticsEnabled !== false);
    localStorage.setItem('hanci_haptics_enabled', this.hapticsEnabled ? 'true' : 'false');
    this.updateHapticsToggleUI();
    if (this.hapticsEnabled) {
      this.triggerHaptic('medium');
      this.showToast('📳 Oyun içi titreşim açıldı.');
    } else {
      this.showToast('📴 Oyun içi titreşim kapatıldı.');
    }
  }

  triggerHaptic(pattern = 'light') {
    if (this.hapticsEnabled === false) return;
    try {
      if (window.HanciApp && typeof window.HanciApp.vibrate === 'function') {
        window.HanciApp.vibrate(String(pattern || 'light'));
        return;
      }
    } catch (e) {}
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        const map = {
          light: 18,
          medium: 42,
          heavy: [65, 50, 90],
          success: [35, 45, 75],
          error: [80, 45, 80, 45, 110]
        };
        navigator.vibrate(map[pattern] || 20);
      }
    } catch (e) {}
  }

  async syncMobileDeviceWithAccount() {
    if (!this.authToken || !this.currentUser) return;
    try {
      if (window.HanciApp && typeof window.HanciApp.onUserLogin === 'function') {
        window.HanciApp.onUserLogin(String(this.currentUser.id));
      }
    } catch (e) {}

    let subId = localStorage.getItem('hanci_onesignal_id') || '';
    if (!subId) {
      try {
        if (window.HanciApp && typeof window.HanciApp.getPushId === 'function') {
          subId = String(window.HanciApp.getPushId() || '').trim();
          if (subId) localStorage.setItem('hanci_onesignal_id', subId);
        }
      } catch (e) {}
    }
    if (!subId) return;

    const appVer = (() => {
      try { return window.HanciApp?.getAppVersion?.() || '1.0.0'; } catch (e) { return '1.0.0'; }
    })();
    try {
      const res = await fetch('/api/user/register-device', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
        body: JSON.stringify({
          subscriptionId: subId,
          platform: 'android',
          appVersion: appVer
        })
      });
      const d = await res.json();
      if (d && d.success) {
        this._mobileDeviceSyncedForUser = this.currentUser.id;
        this.currentUser.has_mobile_device = true;
        this.clearIdleTimers?.();
      }
    } catch (e) {}
  }

  handleLiveDmSync(unreadCount, latestDm) {
    const friendsBadge = document.getElementById('badge-friends');
    if (friendsBadge) {
      if (unreadCount > 0) {
        friendsBadge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
        friendsBadge.style.display = 'inline-flex';
      }
    }
    if (!latestDm || !latestDm.id) return;
    const dmId = Number(latestDm.id);
    if (dmId <= (this._lastNotifiedDmId || 0)) return;
    this._lastNotifiedDmId = dmId;

    const dmModal = document.getElementById('modal-dm');
    const isViewingThis = dmModal && dmModal.classList.contains('open') && this._activeDmFriend &&
      Number(this._activeDmFriend.id) === Number(latestDm.sender_id);
    if (isViewingThis) {
      this.appendDmBubble(latestDm);
      fetch(`/api/messages/${latestDm.sender_id}`, { headers: { 'Authorization': `Bearer ${this.authToken}` } }).catch(() => {});
      this.triggerHaptic('light');
    } else if (this.currentUser && Number(latestDm.sender_id) !== Number(this.currentUser.id)) {
      this.showDmNotificationBar({
        senderId: latestDm.sender_id,
        senderName: latestDm.sender_name || latestDm.sender_username || 'Arkadaşın',
        senderAvatar: latestDm.sender_avatar || 'ali.webp',
        text: String(latestDm.message || '')
      });
      sound.playTurnAlert();
      this.triggerHaptic('medium');
    }
  }

  startIdleAutoLogout() {
    if (this._idleTrackerStarted) {
      this.bumpIdleActivity();
      return;
    }
    this._idleTrackerStarted = true;
    this._lastActivityAt = Date.now();
    this._idleWarningShown = false;

    const onActive = () => this.bumpIdleActivity();
    // capture: true sayesinde stopPropagation() yapan butonlar ve taş sürükleme hareketleri de dahil HİÇBİR aktivite kaçmaz!
    ['pointerdown', 'mousedown', 'click', 'keydown', 'touchstart', 'touchmove', 'dragstart', 'wheel', 'input', 'scroll'].forEach(ev => {
      document.addEventListener(ev, onActive, { capture: true, passive: true });
    });

    let lastMoveTs = 0;
    const onMove = () => {
      const now = Date.now();
      if (now - lastMoveTs > 2000) {
        lastMoveTs = now;
        this.bumpIdleActivity();
      }
    };
    document.addEventListener('pointermove', onMove, { capture: true, passive: true });
    document.addEventListener('mousemove', onMove, { capture: true, passive: true });

    // Sekme arka plandan öne gelince gerçek geçen süreyi doğrula (tarayıcı timer throttling koruması)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.currentUser && this.authToken) {
        const elapsed = Date.now() - (this._lastActivityAt || Date.now());
        if (elapsed >= 300000) {
          this.triggerIdleLogout();
        } else {
          this.scheduleIdleTimers(elapsed);
        }
      }
    });

    this.bumpIdleActivity();
  }

  showIdleLogoutModal(messageText) {
    const modal = document.getElementById('modal-idle-logout');
    const msgEl = document.getElementById('idle-logout-message');
    const okBtn = document.getElementById('btn-idle-logout-ok');
    if (msgEl && messageText) msgEl.textContent = messageText;
    if (modal) {
      modal.classList.add('open');
      modal.style.display = 'flex';
      if (okBtn && !okBtn._boundIdleOk) {
        okBtn._boundIdleOk = true;
        okBtn.addEventListener('click', () => {
          modal.classList.remove('open');
          modal.style.display = '';
          this.promptAuthGateway?.();
        });
      }
    } else {
      this.promptAuthGateway?.();
      this.showToast(messageText || '⏱️ 5 dakika işlem yapmadığınız için oturumunuz otomatik olarak kapatıldı.', true);
    }
  }

  async syncNotificationsAndPolls(autoPopup = true) {
    if (!this.authToken) return;
    try {
      const res = await fetch('/api/notifications', {
        headers: { 'Authorization': `Bearer ${this.authToken}` }
      });
      if (!res.ok) return;
      const d = await res.json();
      if (!d.success) return;

      this.updateNotificationsBadge(d.unreadCount || 0);
      this._cachedNotifications = d.notifications || [];

      if (autoPopup) {
        // 1. Aktif ve henüz oy verilmemiş anket varsa (ve kullanıcı kapatmadıysa) anında ekrana getir
        if (d.activePoll && d.activePoll.myVote === null) {
          const pid = Number(d.activePoll.id);
          const alreadyOpen = this._activeLivePoll && Number(this._activeLivePoll.id) === pid;
          const dismissed = this._dismissedPollIds && this._dismissedPollIds.has(pid);
          if (!alreadyOpen && !dismissed) {
            this.showLivePoll(d.activePoll);
          }
        }

        // 2. Okunmamış özel gün hediyesi varsa (WS kaçırılsa bile) anında kutlama popup'ını aç
        const unreadGift = (d.notifications || []).find(n => n.type === 'gift' && !n.is_read && !(this._shownGiftNotifIds && this._shownGiftNotifIds.has(Number(n.id))));
        if (unreadGift) {
          const p = unreadGift.payload || {};
          this.showSpecialGiftPopup({
            notifId: unreadGift.id,
            title: p.title || unreadGift.title,
            message: p.rawMessage || unreadGift.message,
            chips: p.chips || 0,
            diamonds: p.diamonds || 0
          });
        }

        // 3. Okunmamış masa daveti varsa (WS kaçırılsa bile) anında davet kartını aç!
        if (!this._shownInviteNotifIds) this._shownInviteNotifIds = new Set();
        const unreadInvite = (d.notifications || []).find(n => n.type === 'invite' && !n.is_read && !this._shownInviteNotifIds.has(Number(n.id)));
        if (unreadInvite && unreadInvite.payload?.room) {
          this._shownInviteNotifIds.add(Number(unreadInvite.id));
          this.showIncomingInvite({
            fromUser: unreadInvite.payload.fromUser || {},
            room: unreadInvite.payload.room,
            asPartner: !!unreadInvite.payload.asPartner
          });
        }

        // 4. Okunmamış özel mesaj (DM) varsa (WS kaçırılsa bile) özel bildirim çubuğunu aç!
        const unreadDm = (d.notifications || []).find(n => n.type === 'dm' && !n.is_read && !(this._shownDmNotifIds && this._shownDmNotifIds.has(Number(n.id))));
        if (unreadDm) {
          const p = unreadDm.payload || {};
          this.showDmNotificationBar({
            notifId: unreadDm.id,
            senderId: p.senderId,
            senderName: p.senderName || 'Arkadaşın',
            senderAvatar: p.senderAvatar || 'ali.webp',
            text: unreadDm.message,
            count: d.unreadDmTotal || 1
          });
        }
      }
    } catch (e) {}
  }

  async openNotificationsModal() {
    const modal = document.getElementById('modal-notifications');
    const body = document.getElementById('notifications-list-body');
    if (!modal || !body) return;
    modal.classList.add('open');
    body.innerHTML = '<div style="text-align:center; color:#94a3b8; padding:20px; font-size:12.5px;">Bildirimler yükleniyor...</div>';
    if (!this.authToken) {
      body.innerHTML = '<div style="text-align:center; color:#94a3b8; padding:20px;">Bildirimleri görmek için giriş yapmalısınız.</div>';
      return;
    }
    try {
      const res = await fetch('/api/notifications', {
        headers: { 'Authorization': `Bearer ${this.authToken}` }
      });
      const d = await res.json();
      const list = d.notifications || [];
      this.updateNotificationsBadge(d.unreadCount || 0);

      if (!list.length) {
        body.innerHTML = '<div style="text-align:center; color:#64748b; padding:28px; font-size:13px;">🔔 Henüz bildiriminiz bulunmuyor.</div>';
        return;
      }

      body.innerHTML = list.map((n, idx) => {
        const dt = n.created_at ? new Date(n.created_at).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
        const pollBtn = (n.type === 'poll' && d.activePoll && Number(d.activePoll.id) === Number(n.payload?.pollId))
          ? `<button type="button" class="btn btn-gold btn-sm btn-open-poll-from-notif" style="margin-top:6px; align-self:flex-start;">📊 Ankete Katıl / Sonuçları Gör</button>`
          : '';
        const invBtn = (n.type === 'invite' && n.payload?.room?.id)
          ? `<button type="button" class="btn btn-success btn-sm btn-join-invite-from-notif" data-notif-idx="${idx}" style="margin-top:6px; align-self:flex-start;">🪑 Masaya Katıl</button>`
          : '';
        const dmBtn = (n.type === 'dm' && n.payload?.senderId)
          ? `<button type="button" class="btn btn-secondary btn-sm btn-reply-dm-from-notif" data-notif-idx="${idx}" style="margin-top:6px; align-self:flex-start;">💬 Cevapla</button>`
          : '';
        return `
          <div class="notif-item-card ${n.is_read ? '' : 'unread'}">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <strong style="color:#fde047; font-size:13px;">${this.escapeHtml(n.title)}</strong>
              <span style="font-size:10.5px; color:#94a3b8; white-space:nowrap;">${dt}</span>
            </div>
            <div style="font-size:12.5px; color:#e2e8f0; line-height:1.45;">${this.escapeHtml(n.message)}</div>
            ${pollBtn}${invBtn}${dmBtn}
          </div>
        `;
      }).join('');

      body.querySelectorAll('.btn-open-poll-from-notif').forEach(btn => {
        btn.addEventListener('click', () => {
          modal.classList.remove('open');
          if (d.activePoll) {
            if (this._dismissedPollIds) this._dismissedPollIds.delete(Number(d.activePoll.id));
            this.showLivePoll(d.activePoll);
          }
        });
      });

      body.querySelectorAll('.btn-join-invite-from-notif').forEach(btn => {
        btn.addEventListener('click', () => {
          const item = list[Number(btn.dataset.notifIdx)];
          if (item?.payload?.room) {
            modal.classList.remove('open');
            if (this.currentRoom) this.leaveTableToLobby();
            this.joinTable(item.payload.room, false, !!item.payload.asPartner);
          }
        });
      });

      body.querySelectorAll('.btn-reply-dm-from-notif').forEach(btn => {
        btn.addEventListener('click', () => {
          const item = list[Number(btn.dataset.notifIdx)];
          if (item?.payload?.senderId) {
            modal.classList.remove('open');
            this.openDmModal({
              id: item.payload.senderId,
              username: item.payload.senderName || 'Arkadaşın',
              display_name: item.payload.senderName || 'Arkadaşın',
              avatar: item.payload.senderAvatar || 'ali.webp',
              isOnline: true
            });
          }
        });
      });

      // Açılınca okunmamışları okundu işaretle
      if ((d.unreadCount || 0) > 0) {
        fetch('/api/notifications/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
          body: JSON.stringify({})
        }).then(() => this.updateNotificationsBadge(0)).catch(() => {});
      }
    } catch (e) {
      body.innerHTML = '<div style="text-align:center; color:#f87171; padding:20px;">Bildirimler yüklenemedi.</div>';
    }
  }

  async openDmModal(friend) {
    if (!friend || !this.authToken) return;
    this._activeDmFriend = friend;
    const modal = document.getElementById('modal-dm');
    const av = document.getElementById('dm-partner-avatar') || document.getElementById('dm-friend-avatar');
    const nameEl = document.getElementById('dm-partner-name') || document.getElementById('dm-friend-name');
    const statusEl = document.getElementById('dm-partner-status') || document.getElementById('dm-friend-status');
    const listEl = document.getElementById('dm-messages-body') || document.getElementById('dm-messages-list');
    if (av) av.src = this.getAvatarUrl(friend.avatar);
    if (nameEl) nameEl.textContent = friend.display_name || friend.username;
    if (statusEl) {
      statusEl.textContent = friend.isOnline ? '● Çevrimiçi' : '○ Çevrimdışı';
      statusEl.style.color = friend.isOnline ? '#4ade80' : '#94a3b8';
    }
    if (listEl) listEl.innerHTML = '<div style="text-align:center; color:#94a3b8; padding:20px; font-size:12px;">Mesajlar yükleniyor...</div>';
    modal?.classList.add('open');

    try {
      const res = await fetch(`/api/messages/${friend.id}`, {
        headers: { 'Authorization': `Bearer ${this.authToken}` }
      });
      const d = await res.json();
      if (d.success && listEl) {
        listEl.innerHTML = '';
        if (!d.messages || d.messages.length === 0) {
          listEl.innerHTML = '<div class="dm-empty-hint" style="text-align:center; color:#64748b; padding:24px; font-size:12px;">Henüz mesaj yok. İlk mesajı gönderin! 👋</div>';
        } else {
          d.messages.forEach(m => this.appendDmBubble(m));
        }
        this.loadFriendsList();
      }
    } catch (e) {
      if (listEl) listEl.innerHTML = '<div style="text-align:center; color:#f87171; padding:16px; font-size:12px;">Mesajlar yüklenemedi.</div>';
    }
    setTimeout(() => document.getElementById('dm-message-input')?.focus(), 100);
  }

  appendDmBubble(pm) {
    const listEl = document.getElementById('dm-messages-body') || document.getElementById('dm-messages-list');
    if (!listEl || !pm) return;
    if (listEl.querySelector(`[data-dm-id="${pm.id}"]`)) return;
    listEl.querySelector('.dm-empty-hint')?.remove();
    const isMine = this.currentUser && Number(pm.sender_id) === Number(this.currentUser.id);
    const timeStr = pm.created_at ? new Date(pm.created_at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : '';
    const div = document.createElement('div');
    div.className = `dm-bubble ${isMine ? 'mine' : 'theirs'}`;
    div.dataset.dmId = pm.id;
    div.innerHTML = `
      <div class="dm-bubble-text">${this.escapeHtml(pm.message || '')}</div>
      <div class="dm-bubble-time">${timeStr}</div>
    `;
    listEl.appendChild(div);
    listEl.scrollTop = listEl.scrollHeight;
  }

  getOnboardingSlides() {
    return [
      {
        icon: '🀄',
        title: 'HancıOkey\'e Hoş Geldiniz!',
        body: '<strong>Hemen Oyna</strong> ile saniyeler içinde açık bir masaya oturabilir veya <strong>Oda Kur</strong> ile kendi kurallarınızla 101 / Düz Okey masası açabilirsiniz. Aşağıdaki <strong>Aktif Masalar</strong> bölümünde masaları çip miktarına veya rütbeye göre gruplayabilirsiniz.'
      },
      {
        icon: '🤝',
        title: 'Arkadaş Ekleme & Özel Mesajlaşma',
        body: 'Üst bardaki <strong>Arkadaşlar</strong> menüsünden kullanıcı adı veya oyuncu kodu ile arkadaş ekleyebilir, masada oyuncuların profiline tıklayarak arkadaşlık isteği gönderebilir ve arkadaşlarınızla <strong>💬 Mesaj</strong> butonuyla özel sohbet edebilirsiniz.'
      },
      {
        icon: '☕',
        title: 'Masa İçi Çay, Hediye & Sesli Sohbet',
        body: 'Oyun sırasında masadaki diğer oyunculara <strong>☕ Çay / Hediye</strong> ikram edebilir, <strong>🎤 Sesli Sohbet</strong> ile masadaki arkadaşlarınızla canlı konuşabilir ve davet linkini kopyalayarak arkadaşlarınızı masanıza çağırabilirsiniz.'
      },
      {
        icon: '📺',
        title: 'Canlı TV & YouTube Müzik Keyfi',
        body: 'Oyun oynarken veya lobideyken üst bardaki <strong>📺 TV / Müzik</strong> butonunu kullanarak canlı yayınları ve müzikleri masadan ayrılmadan izleyebilirsiniz.'
      },
      {
        icon: '🏆',
        title: 'Sıralama Ödülleri, Görevler & Çerçeveler',
        body: '<strong>🏆 Sıralama</strong> bölümünde Galibiyet, En Çok Çip, En Yüksek Seviye ve En Çok Aktif kategorilerinde dereceye girip ödüller kazanın! <strong>🛒 Mağaza</strong> bölümünden hareketli ve özel avatar çerçeveleriyle profilinizi özelleştirin.'
      },
      {
        icon: '🎫',
        title: 'Günlük Hediye & Canlı Destek',
        body: 'Her gün <strong>🎁 Hediye (Hazır!)</strong> butonundan ücretsiz çip alın, <strong>🎯 Görevler</strong> ile ekstra ödüller toplayın. Herhangi bir sorunuz olursa <strong>🎫 Destek</strong> bölümünden yönetime anlık talep açabilirsiniz. İyi oyunlar!'
      }
    ];
  }

  renderOnboardingStep(idx) {
    const slides = this.getOnboardingSlides();
    const safeIdx = Math.max(0, Math.min(slides.length - 1, idx));
    this._tourStep = safeIdx;
    const s = slides[safeIdx];

    const badgeEl = document.getElementById('tour-step-badge');
    const iconEl = document.getElementById('tour-slide-icon');
    const titleEl = document.getElementById('tour-slide-title');
    const descEl = document.getElementById('tour-slide-desc');
    const dotsEl = document.getElementById('tour-dots');
    const prevBtn = document.getElementById('btn-tour-prev');
    const nextBtn = document.getElementById('btn-tour-next');

    if (badgeEl) badgeEl.textContent = `🎓 HancıOkey Rehberi (${safeIdx + 1} / ${slides.length})`;
    if (iconEl) iconEl.textContent = s.icon;
    if (titleEl) titleEl.textContent = s.title;
    if (descEl) descEl.innerHTML = s.body;
    if (dotsEl) {
      dotsEl.innerHTML = slides.map((_, i) =>
        `<span style="width:${i === safeIdx ? '20px' : '8px'}; height:8px; border-radius:999px; background:${i === safeIdx ? '#ffd54f' : 'rgba(148,163,184,0.35)'}; transition:all 0.2s; display:inline-block;"></span>`
      ).join('');
    }
    if (prevBtn) prevBtn.disabled = safeIdx === 0;
    if (nextBtn) nextBtn.textContent = safeIdx === slides.length - 1 ? 'Lobiye Geç ▶' : 'İleri →';
  }

  openFramePreviewModal(item, { isOwned, isEquipped, priceStr, onAction } = {}) {
    const modal = document.getElementById('modal-frame-preview');
    if (!modal || !item) return;
    const titleEl = document.getElementById('frame-preview-title');
    const descEl = document.getElementById('frame-preview-desc');
    const priceEl = document.getElementById('frame-preview-price');
    const avLg = document.getElementById('frame-preview-av-lg');
    const imgLg = document.getElementById('frame-preview-img-lg');
    const avSm = document.getElementById('frame-preview-av-sm');
    const actBtn = document.getElementById('btn-frame-preview-action');

    const myAv = this.getAvatarUrl(this.currentUser?.avatar);
    if (titleEl) titleEl.textContent = `🖼️ ${item.name}`;
    if (descEl) descEl.textContent = item.description || item.desc || 'Profilinizde hareketli, oyun masasında performans dostu sabit görünüm.';
    if (priceEl) priceEl.textContent = isOwned ? '✅ Envanterinde' : priceStr;
    if (avLg) avLg.src = myAv;
    if (imgLg) imgLg.src = item.image_url;
    if (avSm) {
      avSm.src = myAv;
      this.applyRealAvatarFrame(avSm, item.id, true);
    }
    if (actBtn) {
      actBtn.textContent = isEquipped ? 'Çıkar ✓' : (isOwned ? 'Kuşan' : 'Satın Al');
      actBtn.onclick = () => {
        modal.classList.remove('open');
        if (typeof onAction === 'function') onAction();
      };
    }
    modal.classList.add('open');
  }

  openOnboardingTour() {
    this._tourStep = 0;
    this.renderOnboardingStep(0);
    document.getElementById('modal-onboarding-tour')?.classList.add('open');
  }

  maybeStartOnboardingTour() {
    if (!this.currentUser?.id) return;
    const key = `okey_tour_done_${this.currentUser.id}`;
    if (localStorage.getItem(key)) return;
    // Sadece yeni/az oyun oynamış kullanıcılara ilk girişte otomatik göster
    if ((this.currentUser.games_played || 0) <= 1) {
      setTimeout(() => {
        if (!document.getElementById('table-view')?.classList.contains('active')) {
          this.openOnboardingTour();
        }
      }, 900);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.app = new AppController();
  window.app.initDisplayNamePaytrAndLegal();
});
