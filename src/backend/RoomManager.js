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
    this.turnPushCb = null;
    this.initDefaultRooms();
  }

  setLobbyBroadcastCallback(cb) {
    this.lobbyBroadcastCb = cb;
  }

  setTurnPushCallback(cb) {
    this.turnPushCb = cb;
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
      createdAt: Date.now(),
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
      const isRecentlyCreated = !r.isGameRunning && (Date.now() - (r.createdAt || 0) < 90000);

      // Yeni kurulmuş bekleyen oda veya içinde insan bulunan oda lobide listelenir!
      if (humanCount === 0 && !isRecentlyCreated) continue;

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
        seats: r.seats.map(s => s ? { name: s.name, isBot: s.isBot, avatar: s.avatar, level: s.level, equipped_frame: s.equipped_frame || 'default', rankInfo: s.rankInfo || null } : null)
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

    // 0. Oyuncu başka bir odada takılı kaldıysa önce oradan temizce çıkar
    for (const [otherId, otherRoom] of this.rooms.entries()) {
      if (otherId === roomId) continue;
      if ((ws && (otherRoom.clients.has(ws) || otherRoom.spectators.has(ws))) ||
          (user?.id && otherRoom.seats.some(s => s && !s.isBot && Number(s.dbId) === Number(user.id)))) {
        try { this.leaveRoom(ws, user.id, otherId); } catch (e) {}
      }
    }

    // 1. İzleyici (Seyirci / Spectator) Olarak Katılma
    if (asSpectator) {
      for (const [sWs, sInfo] of room.spectators.entries()) {
        if (sWs === ws || (user?.id && Number(sInfo.userId) === Number(user.id))) {
          room.spectators.delete(sWs);
        }
      }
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
        gameState: room.game ? this.serializeGameStateForSeat(room, -1) : null,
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

    // 1.5. Oyuncu zaten bu masada oturuyorsa çift koltuk açma, bağlantısını mevcut koltuğa yenile!
    const existingSeatIdx = room.seats.findIndex(s => s && !s.isBot && Number(s.dbId) === Number(user.id));
    if (existingSeatIdx >= 0) {
      for (const [oldWs, info] of room.clients.entries()) {
        if (Number(info.userId) === Number(user.id) && oldWs !== ws) {
          room.clients.delete(oldWs);
        }
      }
      room.lastActivityAt = Date.now();
      if (ws) room.clients.set(ws, { userId: user.id, username: user.username, seatIndex: existingSeatIdx, isSpectator: false });
      return {
        success: true,
        seatIndex: existingSeatIdx,
        isSpectator: false,
        isHost: room.createdBy === user.id,
        gameState: room.game ? this.serializeGameStateForSeat(room, existingSeatIdx) : null,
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
      display_name: user.display_name || user.username,
      avatar: user.avatar || 'ali.webp',
      equipped_frame: user.equipped_frame || 'default',
      level: user.level || 1,
      isBot: false,
      isPartner: !!asPartner,
      seat: seatIndex
    };

    room.seats[seatIndex] = playerObj;
    room.clients.set(ws, { userId: user.id, username: user.username, seatIndex, isSpectator: false });

    // Masadaki oyuncu sayısı 4'e ulaştıysa HEMEN değil, 10 sn geri sayım + Hazırım ile başlat!
    const currentOccupied = room.seats.filter(Boolean).length;
    if (currentOccupied === 4 && !room.isGameRunning) {
      this.startPreGameCountdown(room, 10);
    }
    this.broadcastToRoom(room, {
      type: 'player_joined',
      seatIndex,
      player: playerObj,
      seats: room.seats,
      isHost: room.createdBy === user.id,
      countdownEndAt: room.countdownEndAt || null,
      readySeats: room.readySeats ? Array.from(room.readySeats) : [],
      roomInfo: {
        id: room.id,
        name: room.name,
        stake: room.stake,
        rules: room.rules,
        playersCount: currentOccupied
      }
    });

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
      return {
        success: true,
        alreadyRunning: true,
        seats: room.seats,
        roomInfo: { id: room.id, name: room.name, stake: room.stake, rules: room.rules }
      };
    }

    // Oda sahibi mi veya masadaki ilk oyuncu mu kontrol et
    const firstHuman = room.seats.find(s => s && !s.isBot);
    const isOwner = (requesterUserId && (room.createdBy === requesterUserId || (firstHuman && firstHuman.dbId === requesterUserId)))
      || (!room.createdBy)
      || (!firstHuman);

    if (!isOwner && requesterUserId) {
      return { success: false, reason: 'Sadece oda sahibi masadaki boşlukları botla doldurabilir.' };
    }

    // Güvenlik: İstek yapan kullanıcı WS gecikmesi yüzünden henüz koltuğa oturmamışsa önce onu oturt!
    if (requesterUserId && !room.seats.some(s => s && s.dbId === requesterUserId)) {
      const dbUser = dbManager.getUserById(requesterUserId);
      if (dbUser) {
        const emptyIdx = room.seats.findIndex(s => s === null);
        if (emptyIdx >= 0) {
          room.seats[emptyIdx] = {
            id: `u_${dbUser.id}`,
            dbId: dbUser.id,
            name: dbUser.username,
            display_name: dbUser.display_name || dbUser.username,
            avatar: dbUser.avatar || 'ali.webp',
            equipped_frame: dbUser.equipped_frame || 'default',
            level: dbUser.level || 1,
            isBot: false,
            seat: emptyIdx
          };
        }
      }
    }

    const botNames = ['Doğan Yıldız', 'Nur Kaya', 'Ebru Uçar', 'Ahmet Demir'];
    const botAvatars = ['adam.webp', 'denise.webp', 'yasmin.webp', 'ali.webp'];

    for (let i = 0; i < 4; i++) {
      if (!room.seats[i]) {
        room.seats[i] = {
          id: `bot_${i}`,
          name: botNames[i % botNames.length],
          display_name: botNames[i % botNames.length],
          avatar: botAvatars[i % botAvatars.length],
          level: 2,
          isBot: true,
          seat: i
        };
      }
    }

    this.startRoomGame(room);
    this.notifyLobby();
    const requesterSeat = requesterUserId ? room.seats.findIndex(s => s && s.dbId === requesterUserId) : 0;
    return {
      success: true,
      seats: room.seats,
      roomInfo: { id: room.id, name: room.name, stake: room.stake, rules: room.rules },
      gameState: (room.game && requesterSeat >= 0) ? this.serializeGameStateForSeat(room, requesterSeat) : null
    };
  }

  // 4 Kişi Dolunca 10 Saniye Geri Sayım + Herkes Hazır Çekerse Erken Başlatma
  startPreGameCountdown(room, seconds = 10) {
    if (!room || room.isGameRunning) return;
    if (room._preGameTimer) {
      clearTimeout(room._preGameTimer);
      room._preGameTimer = null;
    }
    room.countdownEndAt = Date.now() + (seconds * 1000);
    room.readySeats = new Set();
    room.seats.forEach((s, idx) => {
      if (s && s.isBot) room.readySeats.add(idx);
    });

    this.broadcastToRoom(room, {
      type: 'pregame_countdown',
      countdownEndAt: room.countdownEndAt,
      countdownSec: seconds,
      readySeats: Array.from(room.readySeats),
      seats: room.seats
    });

    room._preGameTimer = setTimeout(() => {
      room._preGameTimer = null;
      if (!this.rooms.has(room.id) || room.isGameRunning) return;
      if (room.seats.filter(Boolean).length < 4) {
        room.countdownEndAt = null;
        room.readySeats = null;
        return;
      }
      room.countdownEndAt = null;
      room.readySeats = null;
      this.startRoomGame(room);
    }, seconds * 1000);
  }

  cancelPreGameCountdown(room) {
    if (!room) return;
    if (room._preGameTimer) {
      clearTimeout(room._preGameTimer);
      room._preGameTimer = null;
    }
    room.countdownEndAt = null;
    room.readySeats = null;
  }

  markPlayerReady(roomId, userId) {
    const room = this.rooms.get(roomId);
    if (!room) return { success: false, reason: 'Masa bulunamadı.' };
    if (room.isGameRunning) return { success: true, alreadyRunning: true };
    const seatIdx = room.seats.findIndex(s => s && !s.isBot && (Number(s.dbId) === Number(userId) || s.id === `u_${userId}`));
    if (seatIdx < 0) return { success: false, reason: 'Masada oturan koltuğunuz bulunamadı.' };
    if (!room.readySeats) room.readySeats = new Set();
    room.readySeats.add(seatIdx);
    room.lastActivityAt = Date.now();

    const readyArr = Array.from(room.readySeats);
    const allFourReady = room.seats.filter(Boolean).length === 4 && [0, 1, 2, 3].every(i => room.readySeats.has(i));
    if (allFourReady) {
      this.cancelPreGameCountdown(room);
      this.startRoomGame(room);
      return {
        success: true,
        started: true,
        readySeats: [0, 1, 2, 3],
        seats: room.seats,
        gameState: room.game ? this.serializeGameStateForSeat(room, seatIdx) : null
      };
    }

    this.broadcastToRoom(room, {
      type: 'pregame_countdown',
      countdownEndAt: room.countdownEndAt || null,
      countdownSec: room.countdownEndAt ? Math.max(0, Math.ceil((room.countdownEndAt - Date.now()) / 1000)) : 0,
      readySeats: readyArr,
      seats: room.seats
    });
    return {
      success: true,
      started: false,
      countdownEndAt: room.countdownEndAt || null,
      countdownSec: room.countdownEndAt ? Math.max(0, Math.ceil((room.countdownEndAt - Date.now()) / 1000)) : 0,
      readySeats: readyArr,
      seats: room.seats
    };
  }

  // Masadaki Oyunu Başlat
  startRoomGame(room) {
    if (room.isGameRunning && room.game) return;
    this.cancelPreGameCountdown(room);
    room.lastActivityAt = Date.now();
    room.lastRoundSummary = null;
    room.lastGameAborted = null;
    room.stakePaidUsers = new Set();

    // Gerçek oyuncuların çip bahsini düş ve ödeyenleri kaydet (iade/yanma takibi)
    for (const seat of room.seats) {
      if (seat && !seat.isBot && seat.dbId) {
        if (room.stake > 0) {
          dbManager.updateUserChips(seat.dbId, -room.stake);
          room.stakePaidUsers.add(Number(seat.dbId));
        }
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
    room.lastRoundSummary = null;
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
    this.broadcastGameState(room, 'game_started');
    this.notifyLobby();
  }

  // Oda Sahibinin veya 7sn Otomatik Zamanlayıcının Sonraki Eli Başlatması
  startNextRound(room) {
    if (!room) return { round: 1, indicator: null, activePlayer: 0 };
    if (room._autoNextRoundTimer) {
      clearTimeout(room._autoNextRoundTimer);
      room._autoNextRoundTimer = null;
    }
    if (!room.game) {
      this.startRoomGame(room);
      return {
        round: 1,
        indicator: room.game ? room.game.deck.indicatorTile : null,
        activePlayer: room.game ? room.game.activePlayer : 0
      };
    }

    // Eğer tüm eller bittiyse (örn. 1/1 veya 5/5 tamamlandıysa) çeteleyi sıfırlayıp yeni maç başlat!
    if (room.game.scoreboard?.isGameOver?.()) {
      const isDuz = room.game.rules?.gameType === 'duz';
      room.game.scoreboard.currentRound = 1;
      room.game.scoreboard.totalScores = isDuz ? [20, 20, 20, 20] : [0, 0, 0, 0];
      room.game.scoreboard.roundHistory = [];
      room.game.scoreboard.currentRoundPenalties = [0, 0, 0, 0];
    }

    room.lastRoundSummary = null;
    room.lastActivityAt = Date.now();
    room.game.startRound();
    room.isGameRunning = true;
    this.broadcastGameState(room, 'round_start');
    this.notifyLobby();

    return {
      round: room.game.scoreboard.currentRound,
      indicator: room.game.deck.indicatorTile,
      activePlayer: room.game.activePlayer
    };
  }

  // ==========================================
  // SUNUCU OTORİTELİ OYUN DURUMU SERİLEŞTİRME & HAMLE YÖNETİMİ
  // ==========================================
  serializeTile(t) {
    if (!t) return null;
    return {
      id: t.id,
      color: t.color,
      value: t.value,
      isFakeJoker: !!t.isFakeJoker,
      isOkey: !!t.isOkey
    };
  }

  serializeGameStateForSeat(room, viewerSeatIndex = -1) {
    if (!room || !room.game) return null;
    const game = room.game;
    const isPlayer = viewerSeatIndex >= 0 && viewerSeatIndex <= 3;

    return {
      roomId: room.id,
      roomName: room.name,
      stake: room.stake,
      rules: room.rules || {},
      mySeatIndex: isPlayer ? viewerSeatIndex : -1,
      isSpectator: !isPlayer,
      myHand: isPlayer ? (game.hands[viewerSeatIndex] || []).map(t => this.serializeTile(t)) : [],
      handCounts: [0, 1, 2, 3].map(i => (game.hands[i] || []).length),
      activePlayer: game.activePlayer,
      activePlayerName: game.players[game.activePlayer]?.name || 'Oyuncu',
      hasDrawn: !!game.hasDrawn,
      turnPhase: game.turnPhase || 'draw',
      takenDiscardTile: (isPlayer && viewerSeatIndex === game.activePlayer && game.takenDiscardTile)
        ? this.serializeTile(game.takenDiscardTile)
        : null,
      indicator: game.deck?.indicatorTile ? this.serializeTile(game.deck.indicatorTile) : null,
      okeyInfo: game.deck?.okeyInfo || null,
      remainingTiles: game.deck ? game.deck.remainingCount : 0,
      tableMelds: (game.tableMelds || []).map((m, idx) => ({
        index: idx,
        playerIndex: typeof m.playerIndex === 'number' ? m.playerIndex : 0,
        tiles: m.map(t => this.serializeTile(t))
      })),
      tableDoubles: (game.tableDoubles || []).map((p, idx) => ({
        index: idx,
        playerIndex: typeof p.playerIndex === 'number' ? p.playerIndex : 0,
        tiles: p.map(t => this.serializeTile(t))
      })),
      playerMelds: [0, 1, 2, 3].map(seat =>
        (game.playerMelds?.[seat] || []).map(m => m.map(t => this.serializeTile(t)))
      ),
      playerDoubles: [0, 1, 2, 3].map(seat =>
        (game.playerDoubles?.[seat] || []).map(p => p.map(t => this.serializeTile(t)))
      ),
      discardPiles: [0, 1, 2, 3].map(seat =>
        (game.discardPiles?.[seat] || []).map(t => this.serializeTile(t))
      ),
      hasOpenedSeries: [...(game.hasOpenedSeries || [false, false, false, false])],
      hasOpenedDouble: [...(game.hasOpenedDouble || [false, false, false, false])],
      openedScores: [...(game.openedScores || [0, 0, 0, 0])],
      currentMinScore: game.currentMinScore || 101,
      currentMinPairs: game.currentMinPairs || 5,
      totalScores: [...(game.scoreboard?.totalScores || [0, 0, 0, 0])],
      roundHistory: Array.isArray(game.scoreboard?.roundHistory) ? game.scoreboard.roundHistory : [],
      currentRoundPenalties: [...(game.scoreboard?.currentRoundPenalties || [0, 0, 0, 0])],
      currentRound: game.scoreboard?.currentRound || 1,
      totalRounds: game.rules?.totalRounds || 5,
      isRoundOver: !!game.isRoundOver,
      lastRoundSummary: room.lastRoundSummary || null,
      recentGifts: Array.isArray(room.recentGifts) ? room.recentGifts.filter(g => Date.now() - g.ts < 20000) : [],
      recentChats: Array.isArray(room.recentChats) ? room.recentChats.slice(-40) : [],
      gostergeClaimed: !!game.gostergeClaimed,
      rules: game.rules || room.rules || {},
      seats: room.seats.map((s, idx) => s ? {
        id: s.id,
        dbId: s.dbId || null,
        name: s.name,
        avatar: s.avatar || 'ali.webp',
        level: s.level || 1,
        isBot: !!s.isBot,
        seat: idx
      } : null)
    };
  }

  broadcastGameState(room, eventName = 'sync', extra = {}) {
    if (!room || !room.game) return;
    for (const [clientWs, info] of room.clients.entries()) {
      try {
        const state = this.serializeGameStateForSeat(room, info.seatIndex);
        clientWs.send(JSON.stringify({
          type: 'game_state_sync',
          event: eventName,
          state,
          ...extra
        }));
      } catch (e) {}
    }
    for (const [specWs] of room.spectators.entries()) {
      try {
        const state = this.serializeGameStateForSeat(room, -1);
        specWs.send(JSON.stringify({
          type: 'game_state_sync',
          event: eventName,
          state,
          ...extra
        }));
      } catch (e) {}
    }
  }

  sendGameStateToClient(ws, room, viewerSeatIndex = -1, eventName = 'sync') {
    if (!ws || !room || !room.game) return;
    try {
      const state = this.serializeGameStateForSeat(room, viewerSeatIndex);
      ws.send(JSON.stringify({
        type: 'game_state_sync',
        event: eventName,
        state
      }));
    } catch (e) {}
  }

  handlePlayerGameAction(ws, roomId, data = {}) {
    let room = roomId ? this.rooms.get(roomId) : null;
    if (!room) {
      for (const r of this.rooms.values()) {
        if (r.clients.has(ws)) {
          room = r;
          break;
        }
      }
    }
    if (!room || !room.game) {
      return { success: false, reason: 'Aktif oyun oturumu bulunamadı.' };
    }
    room.lastActivityAt = Date.now();
    try { room.game.ensureBotProgress?.(); } catch (e) {}

    const clientInfo = room.clients.get(ws);
    if (!clientInfo || clientInfo.isSpectator || clientInfo.seatIndex < 0) {
      return { success: false, reason: 'İzleyiciler hamle yapamaz.' };
    }

    const move = data.move || data.moveType;
    if (move === 'request_sync') {
      this.sendGameStateToClient(ws, room, clientInfo.seatIndex, 'sync');
      return { success: true };
    }
    return this.executeGameMoveForSeat(room, clientInfo.seatIndex, data);
  }

  // HTTP Yedek (Plesk/Cloudflare WS kesintilerinde %100 kesintisiz oyun ve bot hamleleri!)
  handlePlayerGameActionByUserId(userId, roomId, data = {}) {
    const matchesUser = (s) => s && !s.isBot && (Number(s.dbId) === Number(userId) || s.id === `u_${userId}`);
    let room = roomId ? this.rooms.get(roomId) : null;
    if (!room && userId) {
      for (const r of this.rooms.values()) {
        if (r.seats.some(matchesUser)) {
          room = r;
          break;
        }
      }
    }
    if (!room) {
      return { success: false, reason: 'Masa bulunamadı.' };
    }
    room.lastActivityAt = Date.now();
    const seat = room.seats.findIndex(matchesUser);
    const move = data.move || data.moveType;

    // Bekleme odasındayken de (oyun henüz başlamadıysa) koltuk giriş/çıkışlarını canlı senkronla!
    if (!room.game) {
      if (move === 'request_sync') {
        return {
          success: true,
          event: 'http_lobby_seat_sync',
          isGameRunning: false,
          isSpectator: seat < 0 || !!data.spectate,
          seats: room.seats,
          countdownEndAt: room.countdownEndAt || null,
          countdownSec: room.countdownEndAt ? Math.max(0, Math.ceil((room.countdownEndAt - Date.now()) / 1000)) : 0,
          readySeats: room.readySeats ? Array.from(room.readySeats) : [],
          recentGifts: Array.isArray(room.recentGifts) ? room.recentGifts.filter(g => Date.now() - g.ts < 20000) : [],
          recentChats: Array.isArray(room.recentChats) ? room.recentChats.slice(-40) : [],
          lastGameAborted: room.lastGameAborted || null,
          roomInfo: { id: room.id, name: room.name, stake: room.stake, rules: room.rules },
          gameState: null
        };
      }
      return { success: false, reason: 'Aktif oyun oturumu bulunamadı.' };
    }
    try { room.game.ensureBotProgress?.(); } catch (e) {}

    // İzleyici olarak senkronizasyon desteği (WS kopsa bile canlı izlemeye devam et!)
    if (move === 'request_sync') {
      const isSpec = seat < 0 || !!data.spectate;
      return {
        success: true,
        event: 'http_sync',
        isSpectator: isSpec,
        seats: room.seats,
        roomInfo: { id: room.id, name: room.name, stake: room.stake, rules: room.rules },
        gameState: this.serializeGameStateForSeat(room, isSpec ? -1 : seat)
      };
    }

    if (seat < 0) {
      return { success: false, reason: 'Bu masada oturan aktif koltuğunuz bulunamadı.' };
    }

    const res = this.executeGameMoveForSeat(room, seat, data);
    return {
      ...res,
      event: res.event || move,
      seats: room.seats,
      gameState: room.game ? this.serializeGameStateForSeat(room, seat) : null
    };
  }

  executeGameMoveForSeat(room, seat, data = {}) {
    const game = room.game;
    const move = data.move || data.moveType;

    if (game.isRoundOver && move !== 'request_sync') {
      return { success: false, reason: 'Bu el sona erdi.' };
    }

    if (move === 'draw_deck') {
      return game.drawFromDeck(seat);
    }

    if (move === 'draw_discard') {
      return game.drawFromDiscard(seat);
    }

    if (move === 'return_discard') {
      return game.returnTakenDiscard(seat);
    }

    if (move === 'claim_gosterge') {
      return game.claimIndicator(seat);
    }

    if (move === 'open_series') {
      const rawGroups = Array.isArray(data.meldTileIds) ? data.meldTileIds : [];
      if (rawGroups.length === 0) return { success: false, reason: 'Açılacak per bulunamadı.' };
      const hand = game.hands[seat] || [];
      const usedIds = new Set();
      const melds = [];
      for (const idGroup of rawGroups) {
        if (!Array.isArray(idGroup) || idGroup.length < 3) continue;
        const meldTiles = [];
        for (const tid of idGroup) {
          if (usedIds.has(tid)) return { success: false, reason: 'Aynı taş birden fazla perde kullanılamaz.' };
          const found = hand.find(t => t.id === tid);
          if (!found) return { success: false, reason: 'Seçilen taşlardan biri elinizde bulunamadı.' };
          usedIds.add(tid);
          meldTiles.push(found);
        }
        melds.push(meldTiles);
      }
      if (melds.length === 0) return { success: false, reason: 'Geçerli per seçilemedi.' };
      return game.openSeries(seat, melds);
    }

    if (move === 'open_doubles') {
      const rawPairs = Array.isArray(data.pairTileIds) ? data.pairTileIds : [];
      if (rawPairs.length === 0) return { success: false, reason: 'Açılacak çift bulunamadı.' };
      const hand = game.hands[seat] || [];
      const usedIds = new Set();
      const pairs = [];
      for (const idPair of rawPairs) {
        if (!Array.isArray(idPair) || idPair.length !== 2) continue;
        const pairTiles = [];
        for (const tid of idPair) {
          if (usedIds.has(tid)) return { success: false, reason: 'Aynı taş birden fazla çiftte kullanılamaz.' };
          const found = hand.find(t => t.id === tid);
          if (!found) return { success: false, reason: 'Seçilen taşlardan biri elinizde bulunamadı.' };
          usedIds.add(tid);
          pairTiles.push(found);
        }
        pairs.push(pairTiles);
      }
      if (pairs.length === 0) return { success: false, reason: 'Geçerli çift seçilemedi.' };
      return game.openDoubles(seat, pairs);
    }

    if (move === 'lay_off') {
      return game.layOffTile(seat, data.tileId, parseInt(data.tableMeldIndex, 10));
    }

    if (move === 'auto_lay_off') {
      if (seat !== game.activePlayer) return { success: false, reason: 'Sıra sizde değil.' };
      if (!game.hasOpenedSeries[seat] && !game.hasOpenedDouble[seat]) {
        return { success: false, reason: 'Taş işleyebilmek için önce elinizi açmalısınız!' };
      }
      let laidCount = 0;
      let progress = true;
      while (progress && game.hands[seat].length > 1) {
        progress = false;
        const currentHand = [...game.hands[seat]];
        for (const tile of currentHand) {
          if (game.hands[seat].length <= 1) break;
          for (let mIdx = 0; mIdx < game.tableMelds.length; mIdx++) {
            const res = game.layOffTile(seat, tile.id, mIdx);
            if (res.success) {
              laidCount++;
              progress = true;
              break;
            }
          }
          if (progress) break;
        }
      }
      // Çift açan oyuncu varsa eldeki çiftleri de otomatik işle
      const anyPairOpener = game.hasOpenedDouble.some(Boolean);
      if (anyPairOpener && game.hands[seat].length > 2) {
        const hand = [...game.hands[seat]];
        const matchedIds = new Set();
        for (let i = 0; i < hand.length; i++) {
          if (matchedIds.has(hand[i].id) || hand[i].isOkey) continue;
          for (let j = i + 1; j < hand.length; j++) {
            if (matchedIds.has(hand[j].id) || hand[j].isOkey) continue;
            if (hand[i].color === hand[j].color && hand[i].value === hand[j].value && game.hands[seat].length > 2) {
              const pRes = game.openDoubles(seat, [[hand[i], hand[j]]]);
              if (pRes.success) {
                matchedIds.add(hand[i].id);
                matchedIds.add(hand[j].id);
                laidCount += 2;
                break;
              }
            }
          }
        }
      }
      if (laidCount === 0) {
        return { success: false, reason: 'Masaya işlenebilecek uygun taş bulunamadı.' };
      }
      return { success: true, count: laidCount };
    }

    if (move === 'steal_okey') {
      return game.stealOkey(seat, data.tileId, parseInt(data.tableMeldIndex, 10));
    }

    if (move === 'discard') {
      return game.discardTile(seat, data.tileId);
    }

    if (move === 'finish_duz') {
      return game.finishHand(seat, data.tileId || null);
    }

    return { success: false, reason: 'Bilinmeyen oyun hamlesi.' };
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
      currentTime: Math.max(0, currentPos),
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
      const rawPos = (typeof data.positionSeconds === 'number') ? data.positionSeconds
        : (typeof data.time === 'number') ? data.time
        : (typeof data.position === 'number') ? data.position
        : (typeof innerData.positionSeconds === 'number') ? innerData.positionSeconds
        : (typeof innerData.time === 'number') ? innerData.time
        : innerData.position;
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

    // 4.5. Önceki Parçaya Geç (Previous)
    if (action === 'yt_prev') {
      if (m.playlist.length > 0) {
        let targetIdx = m.currentIndex - 1;
        if (targetIdx < 0) targetIdx = m.playlist.length - 1;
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
        message: `${username} önceki videoya geçti.`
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
        const leftSeatObj = room.seats[leftSeatIndex];
        leftPlayerName = leftSeatObj?.display_name || leftSeatObj?.name || clientInfo?.username || 'Bir oyuncu';
        const leftUserId = leftSeatObj?.dbId || clientInfo?.userId || userId;
        const sysSettings = dbManager.getSettings() || {};
        const leaveBehavior = (sysSettings.room_leave_behavior === 'continue_with_bot') ? 'continue_with_bot' : 'cancel_refund';

        if (room.isGameRunning) {
          // Çıkan oyuncunun bahsi her iki modda da YANAR (iade edilmez)
          if (room.stakePaidUsers && leftUserId) {
            room.stakePaidUsers.delete(Number(leftUserId));
          }

          if (leaveBehavior === 'cancel_refund' && !(room.game && room.game.isRoundOver)) {
            // MASA BOZULSUN: Çıkanın parası yanar, masada kalan gerçek oyuncuların parası İADE edilir!
            const refundedUserIds = [];
            for (const s of room.seats) {
              if (s && !s.isBot && s.dbId && Number(s.dbId) !== Number(leftUserId)) {
                const shouldRefund = room.stake > 0 && (!room.stakePaidUsers || room.stakePaidUsers.has(Number(s.dbId)));
                if (shouldRefund) {
                  dbManager.updateUserChips(s.dbId, room.stake);
                  refundedUserIds.push(Number(s.dbId));
                }
              }
            }
            if (room.stakePaidUsers) room.stakePaidUsers.clear();

            if (room._autoNextRoundTimer) {
              clearTimeout(room._autoNextRoundTimer);
              room._autoNextRoundTimer = null;
            }
            if (room.game) {
              try { room.game.destroy(); } catch (e) {}
              room.game = null;
            }
            room.isGameRunning = false;
            room.lastRoundSummary = null;
            this.cancelPreGameCountdown(room);

            // Ayrılan koltuğu ve bot koltuklarını temizleyip bekleme moduna al
            room.seats[leftSeatIndex] = null;
            for (let i = 0; i < 4; i++) {
              if (room.seats[i] && room.seats[i].isBot) {
                room.seats[i] = null;
              }
            }

            const stakeTxt = Number(room.stake || 0).toLocaleString('tr-TR');
            const abortMsg = `${leftPlayerName} masadan kalktığı için oyun bozuldu! Ayrılan oyuncunun ${stakeTxt} çipi yandı, kalan oyuncuların bahsi iade edildi.`;
            const abortPayload = {
              id: Date.now(),
              leftUsername: leftPlayerName,
              leftUserId: leftUserId ? Number(leftUserId) : null,
              stake: room.stake,
              refundedUserIds,
              message: abortMsg,
              timestamp: Date.now()
            };
            room.lastGameAborted = abortPayload;

            if (!Array.isArray(room.recentChats)) room.recentChats = [];
            room.recentChats.push({
              id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              sender: 'Sistem',
              message: abortMsg,
              isSystem: true,
              ts: Date.now()
            });
            if (room.recentChats.length > 50) room.recentChats.splice(0, room.recentChats.length - 50);

            this.broadcastToRoom(room, {
              type: 'game_aborted',
              ...abortPayload,
              seats: room.seats,
              isGameRunning: false
            });
          } else {
            // BOTLA DEVAM EDİLSİN: Çıkanın parası yanar, yerine bot geçip kalanlarla oyun devam eder
            room.seats[leftSeatIndex] = {
              id: `bot_${leftSeatIndex}`,
              name: `${leftPlayerName} (Bot)`,
              display_name: `${leftPlayerName} (Bot)`,
              avatar: 'ali.webp',
              level: 1,
              isBot: true,
              seat: leftSeatIndex
            };
            if (room.game) {
              room.game.replacePlayerWithBot(leftSeatIndex, leftPlayerName);
            }
            const botMsg = `${leftPlayerName} masadan ayrıldı (bahsi yandı). Yerine bot geçti, oyun devam ediyor.`;
            if (!Array.isArray(room.recentChats)) room.recentChats = [];
            room.recentChats.push({
              id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              sender: 'Sistem',
              message: botMsg,
              isSystem: true,
              ts: Date.now()
            });
            if (room.recentChats.length > 50) room.recentChats.splice(0, room.recentChats.length - 50);

            this.broadcastToRoom(room, {
              type: 'player_left',
              seatIndex: leftSeatIndex,
              username: leftPlayerName,
              replacedWithBot: true,
              message: botMsg,
              seats: room.seats,
              isGameRunning: room.isGameRunning
            });
            this.broadcastGameState(room, 'player_left');
          }
        } else {
          // Henüz başlamadıysa koltuğu boşa çıkar ve 10sn geri sayım varsa iptal et
          room.seats[leftSeatIndex] = null;
          this.cancelPreGameCountdown(room);
          this.broadcastToRoom(room, {
            type: 'player_left',
            seatIndex: leftSeatIndex,
            username: leftPlayerName,
            seats: room.seats,
            isGameRunning: room.isGameRunning
          });
        }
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

  // Bağlantı koptuğunda (WS yeniden bağlanma / Cloudflare kesintisi) OYUNU ASLA SİLME!
  // Sadece kopan soketi temizle; oyuncu HTTP yedek veya yeni WS ile kesintisiz devam eder.
  handleDisconnect(ws, userId = null) {
    for (const room of this.rooms.values()) {
      if (ws && room.clients.has(ws)) {
        room.clients.delete(ws);
      }
      if (ws && room.spectators.has(ws)) {
        room.spectators.delete(ws);
      }
    }
  }

  // Periyodik RAM Temizliği: Yalnızca hem açık soketi olmayan HEM 10 dk boyunca hiç HTTP/WS aktivitesi olmayan odaları temizle
  cleanupIdleRooms() {
    let cleaned = 0;
    const now = Date.now();
    const IDLE_GRACE_MS = 10 * 60 * 1000; // 10 dakika tam hareketsizlik
    for (const [id, room] of Array.from(this.rooms.entries())) {
      const hasOpenClient = Array.from(room.clients.keys()).some(w => w && (!w.socket || !w.socket.destroyed));
      const hasOpenSpec = Array.from(room.spectators.keys()).some(w => w && (!w.socket || !w.socket.destroyed));
      const lastAct = room.lastActivityAt || room.createdAt || 0;
      const isTrulyIdle = (now - lastAct) > IDLE_GRACE_MS;
      if (!hasOpenClient && !hasOpenSpec && isTrulyIdle) {
        if (room.game) {
          try { room.game.destroy(); } catch (e) {}
          room.game = null;
        }
        room.clients.clear();
        room.spectators.clear();
        if (room.voicePeers) room.voicePeers.clear();
        this.rooms.delete(id);
        try { dbManager.deleteRoom(id); } catch (e) {}
        cleaned++;
      }
    }
    if (cleaned > 0) this.notifyLobby();
    return cleaned;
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

  // Oyun Motoru Olaylarını Masadaki Gerçek Kullanıcılara Yayınla (100% Sunucu Otoriteli)
  bindRoomGameEvents(room) {
    const game = room.game;

    game.on('roundStart', data => {
      // Her oyuncuya kendi elini gizli gönder (Anti-Cheat) + Tam Durum Senkronizasyonu
      for (const [clientWs, info] of room.clients.entries()) {
        const hand = (game.hands[info.seatIndex] || []).map(t => this.serializeTile(t));
        try {
          clientWs.send(JSON.stringify({
            type: 'round_start',
            round: data.round,
            indicator: this.serializeTile(data.indicator),
            okeyInfo: data.okeyInfo,
            activePlayer: data.activePlayer,
            activePlayerName: data.activePlayerName,
            hand,
            remainingTiles: data.remainingTiles
          }));
        } catch (e) {}
      }
      this.broadcastGameState(room, 'round_start');
    });

    game.on('turnChange', data => {
      this.broadcastToRoom(room, {
        type: 'turn_change',
        activePlayer: data.activePlayer,
        activePlayerName: data.activePlayerName
      });
      this.broadcastGameState(room, 'turn_change', {
        actorSeat: data.activePlayer,
        actorName: data.activePlayerName
      });
      if (typeof this.turnPushCb === 'function') {
        const activeSeat = room.seats[data.activePlayer];
        if (activeSeat && !activeSeat.isBot && activeSeat.dbId) {
          try {
            this.turnPushCb({
              userId: activeSeat.dbId,
              roomId: room.id,
              roomName: room.name,
              stake: room.stake
            });
          } catch (e) {}
        }
      }
    });

    game.on('tileDrawn', data => {
      this.broadcastGameState(room, 'tile_drawn', {
        actorSeat: data.playerIndex,
        actorName: data.playerName,
        source: data.source,
        leftPlayerIndex: data.leftPlayerIndex
      });
    });

    game.on('sideTileReturned', data => {
      this.broadcastGameState(room, 'side_tile_returned', {
        actorSeat: data.playerIndex,
        actorName: data.playerName,
        leftPlayerIndex: data.leftPlayerIndex
      });
    });

    game.on('meldOpened', data => {
      const opener = room.seats[data.playerIndex];
      if (opener && !opener.isBot && opener.dbId) {
        const dStr = new Date().toISOString().slice(0, 10);
        try { dbManager.incrementQuestProgress(opener.dbId, 'open_2_melds', dStr, 1); } catch (e) {}
      }
      this.broadcastGameState(room, 'meld_opened', {
        actorSeat: data.playerIndex,
        actorName: data.playerName,
        meldType: data.type,
        points: data.points,
        count: data.count,
        laidOffOnPairOpener: !!data.laidOffOnPairOpener,
        targetOwnerName: data.targetOwnerName || null
      });
    });

    game.on('tileLaidOff', data => {
      this.broadcastGameState(room, 'tile_laid_off', {
        actorSeat: data.playerIndex,
        actorName: data.playerName
      });
    });

    game.on('okeyStolen', data => {
      this.broadcastGameState(room, 'okey_stolen', {
        actorSeat: data.playerIndex,
        actorName: data.playerName
      });
    });

    game.on('indicatorClaimed', data => {
      this.broadcastGameState(room, 'indicator_claimed', {
        actorSeat: data.playerIndex,
        actorName: data.playerName,
        points: data.points
      });
    });

    game.on('tileDiscarded', data => {
      this.broadcastGameState(room, 'tile_discarded', {
        actorSeat: data.playerIndex,
        actorName: data.playerName,
        discardedTile: this.serializeTile(data.tile)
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
      this.broadcastGameState(room, 'penalty', {
        actorSeat: data.playerIndex,
        actorName: data.playerName,
        penaltyPoints: data.points,
        penaltyReason: data.reason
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
      // Kazanan oyuncuya %3 masa komisyonu (rake_percent) düşülmüş çip ödülünü ver!
      const grossPot = room.stake * 4;
      let rakePercent = 3;
      try {
        const s = dbManager.getSettings();
        const parsed = parseFloat(s.rake_percent ?? '3');
        if (!Number.isNaN(parsed)) rakePercent = Math.max(0, Math.min(20, parsed));
      } catch (e) {}
      const commission = Math.round(grossPot * (rakePercent / 100));
      const potPrize = Math.max(0, grossPot - commission);
      const isDraw = !!(data.isDraw || data.winnerIndex < 0);
      const winnerSeat = isDraw ? -1 : data.winnerIndex;
      const winnerPlayer = (winnerSeat >= 0) ? room.seats[winnerSeat] : null;

      if (!isDraw && commission > 0) {
        try {
          const prevComm = parseInt(dbManager.getSettings().total_commission_chips || '0', 10) || 0;
          dbManager.updateSetting('total_commission_chips', String(prevComm + commission));
        } catch (e) {}
      }

      const dStr = new Date().toISOString().slice(0, 10);
      if (!isDraw && winnerPlayer && !winnerPlayer.isBot && winnerPlayer.dbId) {
        dbManager.updateUserChips(winnerPlayer.dbId, potPrize);
        dbManager.updateUserLevelAndXp(winnerPlayer.dbId, 250);
        dbManager.incrementUserStats(winnerPlayer.dbId, { wins: 1, games: 1 });
        const fType = String(data.finishType || 'normal').toLowerCase();
        const rpGain = (fType.includes('okey') || fType.includes('double') || fType.includes('cift')) ? 50 : 35;
        dbManager.addRankPoints(winnerPlayer.dbId, rpGain);
        try {
          dbManager.incrementQuestProgress(winnerPlayer.dbId, 'play_3_hands', dStr, 1);
          dbManager.incrementQuestProgress(winnerPlayer.dbId, 'win_1_hand', dStr, 1);
        } catch (e) {}
      }
      // Diğer insan oyuncuların oynanan oyun sayısını ve görev ilerlemesini artır
      for (const s of room.seats) {
        if (s && !s.isBot && s.dbId && (!winnerPlayer || s.dbId !== winnerPlayer.dbId)) {
          dbManager.incrementUserStats(s.dbId, { games: 1 });
          dbManager.updateUserLevelAndXp(s.dbId, 50);
          dbManager.addRankPoints(s.dbId, 10);
          try { dbManager.incrementQuestProgress(s.dbId, 'play_3_hands', dStr, 1); } catch (e) {}
        }
      }

      const roundSummary = {
        result: data,
        grossPot: isDraw ? 0 : grossPot,
        commission: isDraw ? 0 : commission,
        rakePercent,
        potPrize: isDraw ? 0 : potPrize,
        isDraw,
        deckEmpty: !!data.deckEmpty,
        winnerSeat,
        winnerName: isDraw ? null : (winnerPlayer ? winnerPlayer.name : (data.winnerName || null))
      };
      room.lastRoundSummary = roundSummary;
      if (room.stakePaidUsers) room.stakePaidUsers.clear();

      this.broadcastGameState(room, 'round_end');
      this.broadcastToRoom(room, {
        type: 'round_end',
        ...roundSummary
      });

      // 7 Saniye Sonra Otomatik Yeni El Başlat (Kimsenin basmasına gerek kalmadan oyun akıcı devam eder!)
      if (room._autoNextRoundTimer) {
        clearTimeout(room._autoNextRoundTimer);
        room._autoNextRoundTimer = null;
      }
      room._autoNextRoundTimer = setTimeout(() => {
        room._autoNextRoundTimer = null;
        if (!this.rooms.has(room.id) || !room.game || !room.game.isRoundOver) return;
        const hasAnyHuman = room.seats.some(s => s && !s.isBot);
        if (!hasAnyHuman) return;
        const resNext = this.startNextRound(room);
        this.broadcastToRoom(room, {
          type: 'next_round_started',
          autoStarted: true,
          round: resNext.round,
          seats: room.seats,
          indicator: resNext.indicator,
          activePlayer: resNext.activePlayer
        });
      }, 7000);
    });
  }
}

export const roomManager = new RoomManager();
