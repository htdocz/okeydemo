/**
 * 101 Okey Pro - Real-Time Room & Table Session Manager
 * Gerçek çok oyunculu (multiplayer) masa senkronizasyonu,
 * çip bahis transferi, bakiye doğrulama ve anti-hile denetleyicisi.
 */

import { GameSession } from '../core/GameSession.js';
import { dbManager } from './Database.js';

class RoomManager {
  constructor() {
    this.rooms = new Map(); // roomId -> { roomData, gameSession, clients, seats, spectatorClients }
    this.lobbyBroadcastCb = null;
    this.initDefaultRooms();
  }

  setLobbyBroadcastCallback(cb) {
    this.lobbyBroadcastCb = cb;
  }

  notifyLobby() {
    if (typeof this.lobbyBroadcastCb === 'function') {
      try {
        this.lobbyBroadcastCb();
      } catch (e) {
        console.warn('Lobby broadcast error:', e);
      }
    }
  }

  initDefaultRooms() {
    // SQLite Veritabanından kayıtlı odaları yükle
    const dbRooms = dbManager.getAllRooms();
    for (const r of dbRooms) {
      // Sunucu yeniden başladığında henüz başlamamış ve boş kalan odaları temizle
      dbManager.deleteRoom(r.id);
    }
  }

  createRoomInstance(roomData, saveToDb = true) {
    if (saveToDb) {
      dbManager.createRoom({
        id: roomData.id,
        name: roomData.name,
        stake: roomData.stake,
        rules_json: roomData.rules,
        created_by: roomData.createdBy || null,
        is_private: roomData.isPrivate ? 1 : 0
      });
    }

    const roomState = {
      id: roomData.id,
      name: roomData.name,
      stake: roomData.stake,
      minRankPoints: Math.max(0, parseInt(roomData.minRankPoints || roomData.rules?.minRankPoints || 0, 10) || 0),
      minChips: Math.max(0, parseInt(roomData.minChips || roomData.stake || 0, 10) || 0),
      rules: roomData.rules,
      badge: roomData.badge || 'Standart',
      isPrivate: !!roomData.isPrivate,
      createdBy: roomData.createdBy || null,
      clients: new Map(), // ws -> { userId, username, seatIndex, isSpectator }
      spectators: new Map(), // ws -> { userId, username, avatar }
      seats: [null, null, null, null], // Her koltuktaki kullanıcı veya bot bilgisi
      game: null,
      isGameRunning: false,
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

    this.rooms.set(roomData.id, roomState);
    this.notifyLobby();
    return roomState;
  }

  getRoomList() {
    const list = [];
    for (const [id, r] of this.rooms.entries()) {
      // Özel masaları ve sadece yapay zeka (tek kişilik bot) masalarını lobide listeleme!
      if (r.isPrivate) continue;
      if (r.rules?.opponentType === 'bots') continue;

      const occupiedCount = r.seats.filter(Boolean).length;
      const humanCount = r.seats.filter(s => s && !s.isBot).length;

      // Masada hiç insan oyuncu yoksa lobide ASLA listeleme!
      if (humanCount === 0) continue;

      const creatorSeat = r.seats.find(s => s && s.dbId === r.createdBy);

      const reqRank = r.minRankPoints > 0 ? dbManager.getRankInfo(r.minRankPoints) : null;
      list.push({
        id: r.id,
        name: r.name,
        stake: r.stake,
        minRankPoints: r.minRankPoints || 0,
        minRankTitle: reqRank ? `${reqRank.icon} ${reqRank.title}` : '',
        minChips: r.minChips || r.stake || 0,
        playersCount: occupiedCount,
        humanCount: humanCount,
        maxPlayers: 4,
        isFull: occupiedCount >= 4,
        rules: r.rules,
        badge: r.badge,
        createdBy: r.createdBy,
        creatorName: creatorSeat ? creatorSeat.name : 'Oda Sahibi',
        isGameRunning: r.isGameRunning,
        seats: r.seats.map(s => s ? { name: s.name, isBot: s.isBot, avatar: s.avatar, level: s.level, rankInfo: s.rankInfo || null } : null)
      });
    }
    return list;
  }

  getRoom(roomId) {
    return this.rooms.get(roomId);
  }

  // Kullanıcıyı Masaya Oturt veya İzleyici Yap
  joinRoom(ws, roomId, user, asSpectator = false, asPartner = false) {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = this.createRoomInstance({
        id: roomId,
        name: `Özel Masa #${roomId}`,
        stake: 25000,
        rules: { isKatlamali: false, hasPenalties: true, isEsli: false, hasGosterge: false, totalRounds: 5, gameType: '101', opponentType: 'humans' },
        badge: 'Canlı Masa',
        createdBy: user.id,
        isPrivate: false
      });
    }

    // 1. İzleyici (Seyirci / Spectator) Olarak Katılma
    if (asSpectator) {
      room.spectators.set(ws, { userId: user.id, username: user.username, avatar: user.avatar || 'ali.webp' });
      this.broadcastToRoom(room, {
        type: 'chat_message',
        sender: 'Sistem',
        message: `${user.username} masaya izleyici (seyirci) olarak katıldı.`,
        isSystem: true
      });

      return {
        success: true,
        isSpectator: true,
        seatIndex: -1,
        roomState: {
          id: room.id,
          name: room.name,
          stake: room.stake,
          rules: room.rules,
          seats: room.seats,
          isGameRunning: room.isGameRunning,
          tableMelds: room.game ? room.game.tableMelds : [],
          tableDoubles: room.game ? room.game.tableDoubles : [],
          discardPiles: room.game ? room.game.discardPiles : [[],[],[],[]],
          activePlayer: room.game ? room.game.activePlayer : 0,
          indicator: room.game ? room.game.deck.indicatorTile : null,
          spectatorCount: room.spectators.size,
          mediaSync: this.getRoomMediaState(room)
        }
      };
    }

    // 2. Oyuncu Olarak Katılma Kontrolleri
    const occupiedCount = room.seats.filter(Boolean).length;

    // Eğer masa 4/4 doluysa doğrudan ret yerine isFull bildir
    if (occupiedCount >= 4) {
      return {
        success: false,
        isFull: true,
        reason: 'Bu masa 4/4 doludur! İzleyici olarak masaya katılmak ister misiniz?'
      };
    }

    // Masa Giriş Şartları Kontrolü (Rütbe Puanı Barajı + Minimum Çip Barajı)
    const dbUser = dbManager.getUserById(user.id);
    if (dbUser) {
      const reqRankPts = room.minRankPoints || 0;
      const userRankPts = dbUser.rank_points || 0;
      if (reqRankPts > 0 && userRankPts < reqRankPts && dbUser.role !== 'admin') {
        const reqRank = dbManager.getRankInfo(reqRankPts);
        return {
          success: false,
          reason: `🔒 Bu özel salona girmek için en az ${reqRankPts} Rütbe Puanı (${reqRank.icon} ${reqRank.title}) gerekiyor! (Sizin: ${userRankPts} Puan)`
        };
      }
      const reqChips = Math.max(room.stake || 0, room.minChips || 0);
      if (dbUser.chips < reqChips) {
        return {
          success: false,
          reason: `🪙 Bu masaya oturmak için en az ${reqChips.toLocaleString('tr-TR')} Çip barajına ulaşmalısınız!`
        };
      }
    }
    if (false && dbUser && dbUser.chips < room.stake) {
      return { success: false, reason: `Bu masaya oturmak için en az ${room.stake.toLocaleString('tr-TR')} çipiniz olmalıdır!` };
    }

    // Koltuk bul (Eşli modda eş olarak katılıyorsa karşı koltuk olan Seat 2'ye öncelik ver)
    let seatIndex = -1;
    if (asPartner) {
      const creatorSeat = room.seats.findIndex(s => s && s.dbId === room.createdBy);
      const targetPartnerSeat = (creatorSeat >= 0) ? (creatorSeat + 2) % 4 : 2;
      if (room.seats[targetPartnerSeat] === null || room.seats[targetPartnerSeat]?.isBot) {
        seatIndex = targetPartnerSeat;
      }
    }

    if (seatIndex === -1) {
      seatIndex = room.seats.findIndex(s => s === null);
    }
    if (seatIndex === -1) {
      seatIndex = room.seats.findIndex(s => s && s.isBot);
    }

    if (seatIndex === -1) {
      return { success: false, isFull: true, reason: 'Masa tamamen dolu.' };
    }

    const playerObj = {
      id: `u_${user.id}`,
      dbId: user.id,
      name: user.username,
      avatar: user.avatar || 'ali.webp',
      level: user.level || 1,
      isBot: false,
      isPartner: !!asPartner,
      seat: seatIndex
    };

    room.seats[seatIndex] = playerObj;
    room.clients.set(ws, { userId: user.id, username: user.username, seatIndex, isSpectator: false });

    // Masadaki oyuncu sayısı 4'e ulaştıysa OYUNU OTOMATİK BAŞLAT!
    const currentOccupied = room.seats.filter(Boolean).length;
    if (currentOccupied === 4 && !room.isGameRunning) {
      this.startRoomGame(room);
    } else {
      // 4 kişi dolmadıysa diğer oyunculara ve lobiye güncelleme gönder
      this.broadcastToRoom(room, {
        type: 'player_joined',
        seatIndex,
        player: playerObj,
        seats: room.seats,
        isHost: room.createdBy === user.id,
        roomInfo: {
          id: room.id,
          name: room.name,
          stake: room.stake,
          rules: room.rules,
          playersCount: currentOccupied
        }
      });
    }

    this.notifyLobby();
    return {
      success: true,
      seatIndex,
      isSpectator: false,
      isHost: room.createdBy === user.id,
      roomState: {
        id: room.id,
        name: room.name,
        stake: room.stake,
        rules: room.rules,
        seats: room.seats,
        isGameRunning: room.isGameRunning,
        mediaSync: this.getRoomMediaState(room)
      }
    };
  }

  // Oda Sahibinin Boşlukları Botla Doldurup Oyunu Başlatması
  fillBotsAndStart(roomId, requesterUserId) {
    const room = this.rooms.get(roomId);
    if (!room) return { success: false, reason: 'Masa bulunamadı.' };

    if (room.isGameRunning) {
      return { success: false, reason: 'Oyun zaten başlamış durumda.' };
    }

    // Oda sahibi mi veya masadaki ilk oyuncu mu kontrol et
    const firstHuman = room.seats.find(s => s && !s.isBot);
    const isOwner = (requesterUserId && (room.createdBy === requesterUserId || (firstHuman && firstHuman.dbId === requesterUserId)))
      || (!room.createdBy)
      || (firstHuman && (!requesterUserId || firstHuman.dbId === requesterUserId));

    if (!isOwner && requesterUserId) {
      return { success: false, reason: 'Sadece oda sahibi masadaki boşlukları botla doldurabilir.' };
    }

    const botNames = ['Doğan Yıldız', 'Nur Kaya', 'Ebru Uçar', 'Ahmet Demir'];
    const botAvatars = ['adam.webp', 'denise.webp', 'yasmin.webp', 'ali.webp'];

    for (let i = 0; i < 4; i++) {
      if (!room.seats[i]) {
        room.seats[i] = {
          id: `bot_${i}`,
          name: botNames[i % botNames.length],
          avatar: botAvatars[i % botAvatars.length],
          level: 2,
          isBot: true,
          seat: i
        };
      }
    }

    this.startRoomGame(room);
    this.notifyLobby();
    return { success: true };
  }

  // Masadaki Oyunu Başlat
  startRoomGame(room) {
    if (room.isGameRunning && room.game) return;

    // Gerçek oyuncuların çip bahsini düş
    for (const seat of room.seats) {
      if (seat && !seat.isBot && seat.dbId) {
        dbManager.updateUserChips(seat.dbId, -room.stake);
      }
    }

    const isDuz = room.rules?.gameType === 'duz';

    room.game = new GameSession({
      players: room.seats.map((s, idx) => ({
        id: s.id,
        name: s.name,
        isBot: s.isBot,
        seat: idx
      })),
      rules: {
        ...(room.rules || {}),
        gameType: isDuz ? 'duz' : '101'
      }
    });

    this.bindRoomGameEvents(room);
    room.game.startRound();
    room.isGameRunning = true;

    this.broadcastToRoom(room, {
      type: 'game_started',
      seats: room.seats,
      roomInfo: {
        id: room.id,
        name: room.name,
        stake: room.stake,
        rules: room.rules
      }
    });
    this.notifyLobby();
  }

  // Oda Sahibinin Yeni / Sonraki Eli Başlatması
  startNextRound(room) {
    if (!room) return { round: 1, indicator: null, activePlayer: 0 };
    if (!room.game) {
      this.startRoomGame(room);
      return {
        round: 1,
        indicator: room.game ? room.game.deck.indicatorTile : null,
        activePlayer: room.game ? room.game.activePlayer : 0
      };
    }

    room.game.startRound();
    room.isGameRunning = true;
    this.notifyLobby();

    return {
      round: room.game.scoreboard.currentRound,
      indicator: room.game.deck.indicatorTile,
      activePlayer: room.game.activePlayer
    };
  }

  // ==========================================
  // EŞZAMANLI YOUTUBE OYNATICI SUNUCU YÖNETİMİ
  // ==========================================
  extractYoutubeId(urlOrId) {
    if (!urlOrId || typeof urlOrId !== 'string') return null;
    const trimmed = urlOrId.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
    const match = trimmed.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:embed\/|v\/|watch\?.*v=|shorts\/|live\/))([a-zA-Z0-9_-]{11})/);
    if (match) return match[1];
    try {
      const url = new URL(trimmed.startsWith('http') ? trimmed : 'https://' + trimmed);
      if (url.searchParams.has('v')) {
        const v = url.searchParams.get('v');
        if (v && v.length === 11) return v;
      }
      const paths = url.pathname.split('/').filter(Boolean);
      for (let p of paths) {
        if (p.length === 11 && /^[a-zA-Z0-9_-]{11}$/.test(p)) return p;
      }
    } catch (e) {}
    return null;
  }

  getRoomMediaState(room) {
    if (!room) return null;
    if (!room.mediaSync) {
      room.mediaSync = {
        playlist: [],
        currentIndex: 0,
        videoId: null,
        title: null,
        isPlaying: false,
        positionSeconds: 0,
        lastStateChangeTime: Date.now()
      };
    }
    const m = room.mediaSync;
    let currentPos = m.positionSeconds || 0;
    if (m.isPlaying) {
      const elapsed = (Date.now() - m.lastStateChangeTime) / 1000;
      currentPos += elapsed;
    }
    return {
      playlist: m.playlist || [],
      currentIndex: m.currentIndex || 0,
      videoId: m.videoId || null,
      title: m.title || (m.videoId ? `YouTube (${m.videoId})` : 'Oynatıcı Boş'),
      isPlaying: !!m.isPlaying,
      positionSeconds: Math.max(0, currentPos),
      lastStateChangeTime: m.lastStateChangeTime,
      serverTime: Date.now()
    };
  }

  async handleMediaAction(room, action, data = {}, user = null) {
    if (!room) return null;
    if (!room.mediaSync) {
      room.mediaSync = {
        playlist: [],
        currentIndex: 0,
        videoId: null,
        title: null,
        isPlaying: false,
        positionSeconds: 0,
        lastStateChangeTime: Date.now()
      };
    }

    const m = room.mediaSync;
    const username = user?.username || 'Oyuncu';
    const innerData = (data && data.data) ? data.data : {};

    // 1. YouTube Link / Video Ekleme
    if (action === 'yt_add') {
      const rawInput = data.urlOrId || data.url || data.videoId || data.link || innerData.urlOrId || innerData.url || innerData.videoId || innerData.link;
      const videoId = this.extractYoutubeId(rawInput);
      if (!videoId) return { success: false, reason: 'Geçersiz YouTube linki veya Video ID.' };

      let videoTitle = data.title || innerData.title;
      if (!videoTitle) {
        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 2500);
          const oembedRes = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`, {
            signal: controller.signal
          });
          clearTimeout(timeoutId);
          if (oembedRes.ok) {
            const oembedData = await oembedRes.json();
            if (oembedData.title) {
              videoTitle = oembedData.title;
            }
          }
        } catch (e) {}
      }

      if (!videoTitle) {
        videoTitle = `YouTube Video (${videoId})`;
      }

      const item = {
        id: 'yt_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        videoId,
        title: videoTitle,
        addedBy: username
      };

      m.playlist.push(item);

      // Eğer şu an video çalmıyorsa veya liste ilk kez doluyorsa otomatik başlat
      if (!m.videoId || !m.isPlaying) {
        m.currentIndex = m.playlist.length - 1;
        m.videoId = videoId;
        m.title = item.title;
        m.isPlaying = true;
        m.positionSeconds = 0;
        m.lastStateChangeTime = Date.now();
      }

      const state = this.getRoomMediaState(room);
      this.broadcastToRoom(room, {
        type: 'yt_sync',
        mediaState: state,
        media: state,
        message: `${username} oynatma listesine ekledi: ${videoTitle}`
      });
      return { success: true, mediaState: state };
    }

    // 2. Oynat (Play)
    if (action === 'yt_play') {
      const rawPos = (typeof data.position === 'number') ? data.position : (typeof data.positionSeconds === 'number' ? data.positionSeconds : (typeof innerData.position === 'number' ? innerData.position : innerData.positionSeconds));
      const pos = (typeof rawPos === 'number') ? rawPos : (m.positionSeconds || 0);
      m.isPlaying = true;
      m.positionSeconds = Math.max(0, pos);
      m.lastStateChangeTime = Date.now();

      const state = this.getRoomMediaState(room);
      this.broadcastToRoom(room, {
        type: 'yt_sync',
        mediaState: state,
        media: state,
        message: `${username} videoyu oynattı.`
      });
      return { success: true, mediaState: state };
    }

    // 3. Duraklat (Pause)
    if (action === 'yt_pause') {
      if (m.isPlaying) {
        const elapsed = (Date.now() - m.lastStateChangeTime) / 1000;
        m.positionSeconds = Math.max(0, m.positionSeconds + elapsed);
      }
      const rawPos = (typeof data.position === 'number') ? data.position : (typeof data.positionSeconds === 'number' ? data.positionSeconds : (typeof innerData.position === 'number' ? innerData.position : innerData.positionSeconds));
      if (typeof rawPos === 'number') {
        m.positionSeconds = Math.max(0, rawPos);
      }
      m.isPlaying = false;
      m.lastStateChangeTime = Date.now();

      const state = this.getRoomMediaState(room);
      this.broadcastToRoom(room, {
        type: 'yt_sync',
        mediaState: state,
        media: state,
        message: `${username} videoyu duraklattı.`
      });
      return { success: true, mediaState: state };
    }

    // 4. İlerlet / Sar (Seek)
    if (action === 'yt_seek') {
      const rawPos = (typeof data.positionSeconds === 'number') ? data.positionSeconds : (typeof data.position === 'number' ? data.position : (typeof innerData.positionSeconds === 'number' ? innerData.positionSeconds : innerData.position));
      const pos = typeof rawPos === 'number' ? rawPos : 0;
      m.positionSeconds = Math.max(0, pos);
      m.lastStateChangeTime = Date.now();

      const state = this.getRoomMediaState(room);
      this.broadcastToRoom(room, {
        type: 'yt_sync',
        mediaState: state,
        media: state,
        message: `${username} videoyu ${Math.round(pos)}s konumuna sardı.`
      });
      return { success: true, mediaState: state };
    }

    // 5. Sıradaki Parçaya Geç (Skip / Next)
    if (action === 'yt_skip') {
      const rawIdx = (typeof data.index === 'number') ? data.index : (typeof innerData.index === 'number' ? innerData.index : null);
      let targetIdx = (rawIdx !== null) ? rawIdx : (m.currentIndex + 1);
      if (targetIdx >= m.playlist.length) {
        targetIdx = 0; // Döngüsel oynatma
      }
      if (m.playlist.length > 0 && targetIdx >= 0 && targetIdx < m.playlist.length) {
        m.currentIndex = targetIdx;
        const item = m.playlist[targetIdx];
        m.videoId = item.videoId;
        m.title = item.title;
        m.positionSeconds = 0;
        m.isPlaying = true;
        m.lastStateChangeTime = Date.now();
      }

      const state = this.getRoomMediaState(room);
      this.broadcastToRoom(room, {
        type: 'yt_sync',
        mediaState: state,
        media: state,
        message: `${username} sıradaki videoya geçti.`
      });
      return { success: true, mediaState: state };
    }

    // 6. Listeden Çıkar (Remove)
    if (action === 'yt_remove') {
      const idx = typeof data.index === 'number' ? data.index : (typeof innerData.index === 'number' ? innerData.index : null);
      if (typeof idx === 'number' && idx >= 0 && idx < m.playlist.length) {
        m.playlist.splice(idx, 1);
        if (m.currentIndex >= m.playlist.length) {
          m.currentIndex = Math.max(0, m.playlist.length - 1);
        }
        if (m.playlist.length === 0) {
          m.videoId = null;
          m.title = null;
          m.isPlaying = false;
          m.positionSeconds = 0;
        } else if (idx === m.currentIndex) {
          const item = m.playlist[m.currentIndex];
          m.videoId = item.videoId;
          m.title = item.title;
          m.positionSeconds = 0;
          m.lastStateChangeTime = Date.now();
        }
      }

      const state = this.getRoomMediaState(room);
      this.broadcastToRoom(room, {
        type: 'yt_sync',
        mediaState: state,
        media: state
      });
      return { success: true, mediaState: state };
    }

    return null;
  }

  // Oyuncunun Masadan Ayrılması
  leaveRoom(ws, userId = null, targetRoomId = null) {
    const roomsToCheck = new Set();
    if (targetRoomId && this.rooms.has(targetRoomId)) {
      roomsToCheck.add(this.rooms.get(targetRoomId));
    }
    for (const room of this.rooms.values()) {
      if ((ws && (room.clients.has(ws) || room.spectators.has(ws))) ||
          (userId && room.seats.some(s => s && (s.dbId === userId || s.id === `u_${userId}`)))) {
        roomsToCheck.add(room);
      }
    }

    for (const room of roomsToCheck) {
      let leftPlayerName = null;
      let leftSeatIndex = -1;

      // 1. İzleyici ayrılıyorsa
      let specUser = null;
      if (ws && room.spectators.has(ws)) {
        specUser = room.spectators.get(ws);
        room.spectators.delete(ws);
      }
      if (userId) {
        for (const [sWs, sInfo] of room.spectators.entries()) {
          if (sInfo.userId === userId || sWs === ws) {
            if (!specUser) specUser = sInfo;
            room.spectators.delete(sWs);
          }
        }
      }

      if (specUser) {
        this.broadcastToRoom(room, {
          type: 'chat_message',
          sender: 'Sistem',
          message: `${specUser.username} izleyici modundan ayrıldı.`,
          isSystem: true
        });
      }

      // 2. Oyuncu koltuğundan ayrılıyorsa
      let clientInfo = null;
      if (ws && room.clients.has(ws)) {
        clientInfo = room.clients.get(ws);
        room.clients.delete(ws);
      }
      if (userId) {
        for (const [cWs, cInfo] of room.clients.entries()) {
          if (cInfo.userId === userId || cWs === ws) {
            if (!clientInfo) clientInfo = cInfo;
            room.clients.delete(cWs);
          }
        }
      }

      // Koltuğu bul
      if (clientInfo && clientInfo.seatIndex !== undefined && clientInfo.seatIndex !== -1) {
        leftSeatIndex = clientInfo.seatIndex;
      }
      if (leftSeatIndex === -1 && userId) {
        leftSeatIndex = room.seats.findIndex(s => s && (s.dbId === userId || s.id === `u_${userId}`));
      }
      if (leftSeatIndex === -1 && clientInfo && clientInfo.username) {
        leftSeatIndex = room.seats.findIndex(s => s && s.name === clientInfo.username);
      }

      if (leftSeatIndex !== -1) {
        leftPlayerName = room.seats[leftSeatIndex]?.name || clientInfo?.username || 'Bir oyuncu';

        if (room.isGameRunning) {
          // Oyun devam ederken çıkarsa veya tarayıcıyı kapatırsa yerine otomatik bot ata
          room.seats[leftSeatIndex] = {
            id: `bot_${leftSeatIndex}`,
            name: `${leftPlayerName} (Bot)`,
            avatar: 'ali.webp',
            level: 1,
            isBot: true,
            seat: leftSeatIndex
          };
          if (room.game) {
            room.game.replacePlayerWithBot(leftSeatIndex, leftPlayerName);
          }
        } else {
          // Henüz başlamadıysa koltuğu boşa çıkar
          room.seats[leftSeatIndex] = null;
        }

        this.broadcastToRoom(room, {
          type: 'player_left',
          seatIndex: leftSeatIndex,
          username: leftPlayerName,
          seats: room.seats,
          isGameRunning: room.isGameRunning
        });
      }

      // 3. Masada hiç gerçek insan kalmadıysa odayı temizle
      const remainingHumans = room.seats.filter(s => s && !s.isBot).length;
      if (remainingHumans === 0) {
        if (!room.isGameRunning || room.spectators.size === 0) {
          for (const [sWs] of room.spectators.entries()) {
            try {
              sWs.send(JSON.stringify({
                type: 'room_closed',
                message: 'Masa tüm oyuncular ayrıldığı için kapatıldı.'
              }));
            } catch (e) {}
          }
          if (room.game) {
            try { room.game.destroy(); } catch (e) {}
          }
          this.rooms.delete(room.id);
          dbManager.deleteRoom(room.id);
        }
      }
    }
    this.notifyLobby();
  }

  // Masaya Mesaj Yayınlama (Hem Oyunculara Hem İzleyicilere)
  broadcastToRoom(room, payload, excludeWs = null) {
    const msg = JSON.stringify(payload);
    for (const [clientWs] of room.clients.entries()) {
      if (excludeWs && clientWs === excludeWs) continue;
      try { clientWs.send(msg); } catch (e) {}
    }
    for (const [specWs] of room.spectators.entries()) {
      if (excludeWs && specWs === excludeWs) continue;
      try { specWs.send(msg); } catch (e) {}
    }
  }

  // Oyun Motoru Olaylarını Masadaki Gerçek Kullanıcılara Yayınla
  bindRoomGameEvents(room) {
    const game = room.game;

    game.on('roundStart', data => {
      // Her oyuncuya kendi elini gizli gönder (Anti-Cheat)
      for (const [clientWs, info] of room.clients.entries()) {
        const hand = game.hands[info.seatIndex] || [];
        clientWs.send(JSON.stringify({
          type: 'round_start',
          round: data.round,
          indicator: data.indicator,
          okeyInfo: data.okeyInfo,
          activePlayer: data.activePlayer,
          activePlayerName: data.activePlayerName,
          hand,
          remainingTiles: data.remainingTiles
        }));
      }
    });

    game.on('turnChange', data => {
      this.broadcastToRoom(room, {
        type: 'turn_change',
        activePlayer: data.activePlayer,
        activePlayerName: data.activePlayerName
      });
    });

    game.on('tileDrawn', data => {
      // Çekilen taş destedense sadece çeken kişiye göster
      for (const [clientWs, info] of room.clients.entries()) {
        const isMe = info.seatIndex === data.playerIndex;
        clientWs.send(JSON.stringify({
          type: 'tile_drawn',
          playerIndex: data.playerIndex,
          playerName: data.playerName,
          source: data.source,
          tile: isMe ? data.tile : (data.source === 'discard' ? data.tile : null),
          leftPlayerIndex: data.leftPlayerIndex
        }));
      }
    });

    game.on('meldOpened', data => {
      this.broadcastToRoom(room, {
        type: 'meld_opened',
        playerIndex: data.playerIndex,
        playerName: data.playerName,
        typeMeld: data.type,
        points: data.points,
        count: data.count,
        tableMelds: game.tableMelds,
        tableDoubles: game.tableDoubles,
        currentMinScore: game.currentMinScore
      });
    });

    game.on('tileLaidOff', data => {
      this.broadcastToRoom(room, {
        type: 'tile_laid_off',
        playerIndex: data.playerIndex,
        playerName: data.playerName,
        tile: data.tile,
        tableMeldIndex: data.tableMeldIndex,
        tableMelds: game.tableMelds
      });
    });

    game.on('okeyStolen', data => {
      this.broadcastToRoom(room, {
        type: 'okey_stolen',
        playerIndex: data.playerIndex,
        playerName: data.playerName,
        stolenOkey: data.stolenOkey,
        givenTile: data.givenTile,
        tableMelds: game.tableMelds
      });
    });

    game.on('tileDiscarded', data => {
      this.broadcastToRoom(room, {
        type: 'tile_discarded',
        playerIndex: data.playerIndex,
        playerName: data.playerName,
        tile: data.tile,
        discardPiles: game.discardPiles
      });
    });

    game.on('penalty', data => {
      this.broadcastToRoom(room, {
        type: 'penalty',
        playerIndex: data.playerIndex,
        playerName: data.playerName,
        points: data.points,
        reason: data.reason
      });
    });

    game.on('chat', data => {
      this.broadcastToRoom(room, {
        type: 'chat_message',
        sender: data.sender,
        message: data.message,
        isSystem: false
      });
    });

    game.on('roundEnd', data => {
      // Kazanan oyuncuya masanın çip ödülünü ver (4 x Stake)
      const potPrize = room.stake * 4;
      const isDraw = !!(data.isDraw || data.finishType === 'draw' || data.winnerIndex < 0);
      const winnerSeat = isDraw ? -1 : data.winnerIndex;
      const winnerPlayer = (winnerSeat >= 0) ? room.seats[winnerSeat] : null;

      if (!isDraw && winnerPlayer && !winnerPlayer.isBot && winnerPlayer.dbId) {
        dbManager.updateUserChips(winnerPlayer.dbId, potPrize);
        dbManager.updateUserLevelAndXp(winnerPlayer.dbId, 250); // XP ödülü
      }

      this.broadcastToRoom(room, {
        type: 'round_end',
        result: data,
        potPrize: isDraw ? 0 : potPrize,
        isDraw,
        winnerName: isDraw ? null : (winnerPlayer ? winnerPlayer.name : (data.winnerName || null))
      });
    });
  }
}

export const roomManager = new RoomManager();
