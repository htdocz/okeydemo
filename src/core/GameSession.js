/**
 * 101 Okey Core Engine - GameSession State Machine
 * Merkezi oyun oturumu: Sıra takibi, taş çekme, el açma, işleme,
 * okey çalma, taş atma, gösterge, cezalar, bot yapay zekâsı ve olay sistemi.
 */

import { Deck } from './Deck.js';
import { MeldValidator } from './MeldValidator.js';
import { Scoreboard } from './Scoreboard.js';
import { BotAI } from './BotAI.js';

export class GameSession {
  /**
   * @param {Object} config
   * @param {Array<Object>} [config.players] - 4 oyuncu [{ id, name, isBot }]
   * @param {Object} [config.rules] - Kural seçenekleri
   * @param {boolean} [config.rules.isKatlamali=false] - Katlamalı oyun
   * @param {boolean} [config.rules.hasPenalties=true] - Cezalı oyun (işlek atma, yana okey vb.)
   * @param {boolean} [config.rules.isEsli=false] - Eşli oyun (1-3 ve 2-4)
   * @param {boolean} [config.rules.hasGosterge=true] - Göstergeli oyun
   * @param {number} [config.rules.totalRounds=5] - Toplam el sayısı
   */
  constructor({
    players = [
      { id: 'p0', name: 'Siz', isBot: false },
      { id: 'p1', name: 'Adam', isBot: true },
      { id: 'p2', name: 'Denise', isBot: true },
      { id: 'p3', name: 'Yasmin', isBot: true }
    ],
    rules = {}
  } = {}) {
    this.players = players;
    this.rules = {
      gameType: rules.gameType || '101',
      isKatlamali: rules.gameType === 'duz' ? false : (rules.isKatlamali ?? false),
      hasPenalties: rules.gameType === 'duz' ? false : (rules.hasPenalties ?? true),
      isEsli: rules.gameType === 'duz' ? false : (rules.isEsli ?? false),
      hasGosterge: rules.hasGosterge ?? true,
      totalRounds: rules.totalRounds ?? 5
    };

    this.scoreboard = new Scoreboard({
      playerNames: this.players.map(p => p.name),
      isEsli: this.rules.isEsli,
      totalRounds: this.rules.totalRounds,
      gameType: this.rules.gameType
    });

    this.bots = [
      players[0].isBot ? new BotAI({ name: players[0].name, seat: 0 }) : null,
      players[1].isBot ? new BotAI({ name: players[1].name, seat: 1 }) : null,
      players[2].isBot ? new BotAI({ name: players[2].name, seat: 2 }) : null,
      players[3].isBot ? new BotAI({ name: players[3].name, seat: 3 }) : null
    ];

    this.deck = new Deck();
    this.listeners = new Map();
    this.activeTimeouts = [];
    this.isDestroyed = false;

    // Oyun durumu
    this.hands = [[], [], [], []];
    this.activePlayer = 0; // 0..3
    this.dealerIndex = 2;  // İlk elde startRound() +1 yapınca dealer=3, firstPlayer=0 (Oda sahibi) olur
    this.turnPhase = 'draw'; // 'draw' | 'play'
    this.hasDrawn = false;
    this.takenDiscardTile = null; // Soldan alınan taş (bu tur kullanılmak zorunda)

    this.hasOpenedSeries = [false, false, false, false];
    this.hasOpenedDouble = [false, false, false, false];
    this.openedScores = [0, 0, 0, 0];
    this.openTurn = [-1, -1, -1, -1];

    this.currentMinScore = 101;
    this.currentMinPairs = 5;

    this.tableMelds = [];   // Array<Array<Tile>> (Masadaki seriler)
    this.tableDoubles = []; // Array<Array<Tile>> (Masadaki çiftler)
    this.discardPiles = [[], [], [], []]; // Her koltuğun attığı taşlar

    this.gostergeClaimed = false;
    this.isRoundOver = false;
  }

  // --- Olay Dinleme Sistemi (Event Bus) ---
  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event).push(callback);
  }

  emit(event, data) {
    if (this.listeners.has(event)) {
      for (const cb of this.listeners.get(event)) {
        try { cb(data); } catch (e) { console.error('Event listener error:', e); }
      }
    }
  }

  // --- Tur Başlatma ---
  startRound() {
    // Önceki elden kalan herhangi bir zamanlayıcı varsa temizle
    for (const t of this.activeTimeouts) {
      clearTimeout(t);
    }
    this.activeTimeouts = [];

    this.isRoundOver = false;
    this.gostergeClaimed = false;
    this.hasOpenedSeries = [false, false, false, false];
    this.hasOpenedDouble = [false, false, false, false];
    this.openedScores = [0, 0, 0, 0];
    this.openTurn = [-1, -1, -1, -1];
    this.currentMinScore = 101;
    this.currentMinPairs = 5;
    this.tableMelds = [];
    this.tableDoubles = [];
    this.playerMelds = [[], [], [], []];
    this.playerDoubles = [[], [], [], []];
    this.discardPiles = [[], [], [], []];
    this.takenDiscardTile = null;
    this.turnCount = 1;
    this.playerTurns = [0, 0, 0, 0];

    // Dağıtıcıyı kaydır
    this.dealerIndex = (this.dealerIndex + 1) % 4;
    const firstPlayerIndex = (this.dealerIndex + 1) % 4;
    this.activePlayer = firstPlayerIndex;
    this.playerTurns[firstPlayerIndex] = 1;

    // Taşları dağıt (Düz okeyde 15/14, 101 Okeyde 22/21)
    const isDuz = this.rules?.gameType === 'duz';
    this.hands = this.deck.deal(firstPlayerIndex, isDuz);

    // İlk oyuncunun eli dağıtımda bir fazla olduğu için zaten taş çekmiş durumdadır
    this.hasDrawn = true;
    this.turnPhase = 'play';

    this.emit('roundStart', {
      round: this.scoreboard.currentRound,
      indicator: this.deck.indicatorTile,
      okeyInfo: this.deck.okeyInfo,
      activePlayer: this.activePlayer,
      activePlayerName: this.players[this.activePlayer].name,
      remainingTiles: this.deck.remainingCount
    });

    this._lastTurnActionAt = Date.now();
    // İlk oyuncu bot ise oyna (dağıtım animasyonundan sonra başlasın)
    if (this.players[this.activePlayer].isBot) {
      this.safeTimeout(() => this.runBotTurn(), 900);
      this.scheduleBotWatchdog(this.turnCount || 1, this.activePlayer);
    }
  }

  // --- Gösterge Yapma ---
  claimIndicator(playerIndex) {
    if (this.gostergeClaimed || !this.rules.hasGosterge) {
      return { success: false, reason: 'Gösterge zaten yapıldı veya kapalı.' };
    }
    const indicator = this.deck.indicatorTile;
    const hand = this.hands[playerIndex];

    const hasInd = hand.some(t => t.color === indicator.color && t.value === indicator.value);
    if (!hasInd) {
      return { success: false, reason: 'Elinizde gösterge taşı bulunmuyor.' };
    }

    this.gostergeClaimed = true;
    const pen = this.scoreboard.recordIndicator(playerIndex);

    this.emit('indicatorClaimed', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      points: pen.points,
      indicator
    });

    return { success: true };
  }

  // --- Taş Çekme: Desteden ---
  drawFromDeck(playerIndex) {
    if (this.isRoundOver) return { success: false, reason: 'Bu el sona erdi.' };
    if (playerIndex !== this.activePlayer) return { success: false, reason: 'Sıra sizde değil.' };
    if (this.hasDrawn) return { success: false, reason: 'Zaten taş çektiniz.' };

    // Kesin taş sayısı koruması: 101'de 22, Düz Okey'de 15 taştan fazla asla çekilemez!
    const maxHandSize = this.rules?.gameType === 'duz' ? 15 : 22;
    if (!this.hasOpenedSeries[playerIndex] && !this.hasOpenedDouble[playerIndex] && this.hands[playerIndex].length >= maxHandSize) {
      this.hasDrawn = true;
      this.turnPhase = 'play';
      return { success: false, reason: 'Elinizde zaten taş çekilmiş durumda, lütfen bir taş atın.' };
    }

    const tile = this.deck.draw();
    if (!tile) {
      // Deste bitti, oyun berabere sonlanır
      return this.endRoundWithDraw();
    }

    this.hands[playerIndex].push(tile);
    this.hasDrawn = true;
    this.turnPhase = 'play';
    this.takenDiscardTile = null;

    this.emit('tileDrawn', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      source: 'deck',
      tile, // RoomManager / istemci görünürlüğü koltuk bazlı filtreler
      remainingCount: this.deck.remainingCount
    });

    return { success: true, tile };
  }

  // --- Taş Çekme: Soldan (Discard) ---
  drawFromDiscard(playerIndex) {
    if (this.isRoundOver) return { success: false, reason: 'Bu el sona erdi.' };
    if (playerIndex !== this.activePlayer) return { success: false, reason: 'Sıra sizde değil.' };
    if (this.hasDrawn) return { success: false, reason: 'Zaten taş çektiniz.' };

    const maxHandSize = this.rules?.gameType === 'duz' ? 15 : 22;
    if (!this.hasOpenedSeries[playerIndex] && !this.hasOpenedDouble[playerIndex] && this.hands[playerIndex].length >= maxHandSize) {
      this.hasDrawn = true;
      this.turnPhase = 'play';
      return { success: false, reason: 'Elinizde zaten taş çekilmiş durumda, lütfen bir taş atın.' };
    }

    const leftPlayerIndex = (playerIndex + 3) % 4;
    const leftPile = this.discardPiles[leftPlayerIndex];
    if (leftPile.length === 0) return { success: false, reason: 'Solda atılmış taş yok.' };

    const tile = leftPile.pop();
    this.hands[playerIndex].push(tile);
    this.hasDrawn = true;
    this.turnPhase = 'play';
    // Düz Okeyde soldan taş serbestçe alınır, 101 Okeyde bu tur el açma şartı vardır
    this.takenDiscardTile = this.rules?.gameType === 'duz' ? null : tile;

    this.emit('tileDrawn', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      source: 'discard',
      tile,
      leftPlayerIndex
    });

    return { success: true, tile };
  }

  // --- El Açma: Seri (Runs / Sets >= 101) ---
  openSeries(playerIndex, melds) {
    if (playerIndex !== this.activePlayer) return { success: false, reason: 'Sıra sizde değil.' };
    if (this.hasOpenedDouble[playerIndex]) {
      return { success: false, reason: 'Çift açtığınız için seri açamazsınız!' };
    }

    const minScore = this.hasOpenedSeries[playerIndex] ? 0 : this.currentMinScore;
    const res = MeldValidator.validateSeriesOpening(melds, minScore, this.deck.okeyInfo);

    if (!res.valid) {
      return { success: false, reason: res.reason };
    }

    const totalTilesToOpen = melds.reduce((sum, m) => sum + m.length, 0);
    if (this.hands[playerIndex].length - totalTilesToOpen < 1) {
      return { success: false, reason: 'Elinizde yere atacak en az 1 taş kalmalıdır.' };
    }

    // Taşları elden çıkar ve masaya ekle (sahip bilgisiyle)
    for (const meld of melds) {
      for (const t of meld) {
        const idx = this.hands[playerIndex].findIndex(item => item.id === t.id);
        if (idx !== -1) this.hands[playerIndex].splice(idx, 1);
      }
      meld.playerIndex = playerIndex;
      this.tableMelds.push(meld);
      if (this.playerMelds && this.playerMelds[playerIndex]) {
        this.playerMelds[playerIndex].push(meld);
      }
    }

    if (!this.hasOpenedSeries[playerIndex] && this.openTurn) {
      this.openTurn[playerIndex] = this.turnCount;
    }
    this.hasOpenedSeries[playerIndex] = true;
    this.openedScores[playerIndex] += res.totalPoints;

    // Katlamalı modda barajı yükselt
    if (this.rules.isKatlamali && res.totalPoints >= this.currentMinScore) {
      this.currentMinScore = res.totalPoints + 1;
    }

    // Soldan taş çekilmişse ve perlerin içindeyse kural sağlanmıştır
    if (this.takenDiscardTile) {
      const usedDiscard = melds.some(m => m.some(t => t.id === this.takenDiscardTile.id));
      if (usedDiscard) this.takenDiscardTile = null;
    }

    this.emit('meldOpened', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      type: 'series',
      points: res.totalPoints,
      currentMinScore: this.currentMinScore,
      melds
    });

    return { success: true, points: res.totalPoints };
  }

  // --- Yandan Alınan Taşı Geri Verme (101 Okey: Açamıyorsa Cezasız Geri Verip Desteden Çeker) ---
  returnTakenDiscard(playerIndex) {
    if (playerIndex !== this.activePlayer) return { success: false, reason: 'Sıra sizde değil.' };
    if (this.rules?.gameType === 'duz') {
      this.takenDiscardTile = null;
      return { success: false, reason: 'Düz Okeyde yandan alınan taş serbesttir; doğrudan sağa taş atabilirsiniz.' };
    }
    if (!this.takenDiscardTile) return { success: false, reason: 'Geri verilecek yandan alınmış taş yok.' };

    const leftPlayerIndex = (playerIndex + 3) % 4;
    if (!Array.isArray(this.discardPiles[leftPlayerIndex])) {
      this.discardPiles[leftPlayerIndex] = [];
    }
    const takenId = this.takenDiscardTile.id;
    const hand = Array.isArray(this.hands[playerIndex]) ? this.hands[playerIndex] : [];
    const handIdx = hand.findIndex(t => t && t.id === takenId);
    if (handIdx === -1) {
      // Desync koruması: taş zaten kullanılmışsa takılı kalan kilidi temizle
      this.takenDiscardTile = null;
      if (hand.length < 22 && !this.hasOpenedSeries[playerIndex] && !this.hasOpenedDouble[playerIndex]) {
        this.hasDrawn = false;
        this.turnPhase = 'draw';
      }
      this.emit('sideTileReturned', {
        playerIndex,
        playerName: this.players[playerIndex]?.name || 'Oyuncu',
        tile: null,
        leftPlayerIndex,
        cleaned: true
      });
      return { success: false, reason: 'Yandan alınan taş zaten kullanılmış veya geri verilmiş; durum temizlendi.' };
    }

    const tile = hand.splice(handIdx, 1)[0];
    this.discardPiles[leftPlayerIndex].push(tile);
    this.takenDiscardTile = null;
    this.hasDrawn = false;
    this.turnPhase = 'draw';

    this.emit('sideTileReturned', {
      playerIndex,
      playerName: this.players[playerIndex]?.name || 'Oyuncu',
      tile,
      leftPlayerIndex
    });

    return { success: true, tile };
  }

  // --- El Açma: Çift (>= 5 Pairs) veya Çift Açan Oyuncuya Çift İşleme ---
  openDoubles(playerIndex, pairs) {
    if (playerIndex !== this.activePlayer) return { success: false, reason: 'Sıra sizde değil.' };

    // Masada çift açmış başka bir oyuncu var mı? (Varsa seri açan oyuncu da ona çift işleyebilir!)
    const pairOpenerIdx = this.hasOpenedDouble.findIndex((opened, idx) => opened && idx !== playerIndex);
    const isLayingOffOnPairOpener = this.hasOpenedSeries[playerIndex] && pairOpenerIdx !== -1;

    if (this.hasOpenedSeries[playerIndex] && !isLayingOffOnPairOpener) {
      return { success: false, reason: 'Seri açtınız: Masada çift açan başka bir oyuncu olmadığı için çift işleyemezsiniz!' };
    }

    const minPairs = (this.hasOpenedDouble[playerIndex] || isLayingOffOnPairOpener) ? 1 : this.currentMinPairs;
    const res = MeldValidator.validateDoubleOpening(pairs, minPairs, this.deck.okeyInfo);

    if (!res.valid) {
      return { success: false, reason: res.reason };
    }

    const totalTilesToOpen = pairs.reduce((sum, p) => sum + p.length, 0);
    if (this.hands[playerIndex].length - totalTilesToOpen < 1) {
      return { success: false, reason: 'Elinizde yere atacak en az 1 taş kalmalıdır.' };
    }

    const targetOwnerIdx = isLayingOffOnPairOpener ? pairOpenerIdx : playerIndex;

    for (const pair of pairs) {
      for (const t of pair) {
        const idx = this.hands[playerIndex].findIndex(item => item.id === t.id);
        if (idx !== -1) this.hands[playerIndex].splice(idx, 1);
      }
      pair.playerIndex = targetOwnerIdx;
      this.tableDoubles.push(pair);
      if (this.playerDoubles && this.playerDoubles[targetOwnerIdx]) {
        this.playerDoubles[targetOwnerIdx].push(pair);
      }
    }

    if (!isLayingOffOnPairOpener) {
      if (!this.hasOpenedDouble[playerIndex] && this.openTurn) {
        this.openTurn[playerIndex] = this.turnCount;
      }
      this.hasOpenedDouble[playerIndex] = true;

      if (this.rules.isKatlamali && pairs.length >= this.currentMinPairs) {
        this.currentMinPairs = pairs.length + 1;
      }
    }

    if (this.takenDiscardTile) {
      const usedDiscard = pairs.some(p => p.some(t => t.id === this.takenDiscardTile.id));
      if (usedDiscard) this.takenDiscardTile = null;
    }

    this.emit('meldOpened', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      type: 'double',
      laidOffOnPairOpener: isLayingOffOnPairOpener,
      targetOwnerName: isLayingOffOnPairOpener ? this.players[targetOwnerIdx]?.name : null,
      count: pairs.length,
      currentMinPairs: this.currentMinPairs,
      pairs
    });

    return { success: true, count: pairs.length, laidOffOnPairOpener: isLayingOffOnPairOpener };
  }

  // --- Taş İşleme (Lay-off) ---
  layOffTile(playerIndex, tileId, tableMeldIndex) {
    if (playerIndex !== this.activePlayer) return { success: false, reason: 'Sıra sizde değil.' };
    if (!this.hasOpenedSeries[playerIndex] && !this.hasOpenedDouble[playerIndex]) {
      return { success: false, reason: 'Taş işleyebilmeniz için önce elinizi açmalısınız!' };
    }

    const tile = this.hands[playerIndex].find(t => t.id === tileId);
    const meld = this.tableMelds[tableMeldIndex];
    if (!tile || !meld) return { success: false, reason: 'Taş veya per bulunamadı.' };

    const res = MeldValidator.canLayOffTile(tile, meld, this.deck.okeyInfo);
    if (!res.canLayOff) {
      return { success: false, reason: 'Bu taş seçilen pere işlenemez.' };
    }

    // Taşı elden çıkar ve pere ekle
    const handIdx = this.hands[playerIndex].findIndex(t => t.id === tileId);
    this.hands[playerIndex].splice(handIdx, 1);
    res.newMeld.playerIndex = meld.playerIndex;
    this.tableMelds[tableMeldIndex] = res.newMeld;
    if (this.playerMelds && typeof meld.playerIndex === 'number' && this.playerMelds[meld.playerIndex]) {
      const pmIdx = this.playerMelds[meld.playerIndex].indexOf(meld);
      if (pmIdx !== -1) {
        this.playerMelds[meld.playerIndex][pmIdx] = res.newMeld;
      }
    }

    if (this.takenDiscardTile && this.takenDiscardTile.id === tileId) {
      this.takenDiscardTile = null;
    }

    this.emit('tileLaidOff', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      tile,
      tableMeldIndex,
      position: res.position,
      newMeld: res.newMeld
    });

    return { success: true, newMeld: res.newMeld };
  }

  // --- Masadan Okey Çalma ---
  stealOkey(playerIndex, playerTileId, tableMeldIndex) {
    if (playerIndex !== this.activePlayer) return { success: false, reason: 'Sıra sizde değil.' };
    if (!this.hasOpenedSeries[playerIndex] && !this.hasOpenedDouble[playerIndex]) {
      return { success: false, reason: 'Okey alabilmek için önce elinizi açmış olmalısınız.' };
    }

    const tile = this.hands[playerIndex].find(t => t.id === playerTileId);
    const meld = this.tableMelds[tableMeldIndex];
    if (!tile || !meld) return { success: false, reason: 'Taş veya per bulunamadı.' };

    const res = MeldValidator.canStealOkey(tile, meld, this.deck.okeyInfo);
    if (!res.canSteal) {
      return { success: false, reason: 'Bu taş masadaki Okey ile takas edilemez.' };
    }

    // Oyuncunun taşını pere koy, Okey'i oyuncunun eline ver
    const handIdx = this.hands[playerIndex].findIndex(t => t.id === playerTileId);
    this.hands[playerIndex].splice(handIdx, 1, res.okeyTile);
    const targetTileIdx = Number(res.tileIndex);
    if (Number.isInteger(targetTileIdx) && targetTileIdx >= 0 && targetTileIdx < meld.length) {
      meld.splice(targetTileIdx, 1, tile);
    }

    this.emit('okeyStolen', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      stolenOkey: res.okeyTile,
      givenTile: tile,
      tableMeldIndex
    });

    return { success: true, okeyTile: res.okeyTile };
  }

  // --- Düz Okey: Eli Bitirme (Hand Finish) ---
  finishHand(playerIndex, discardTileId = null) {
    if (playerIndex !== this.activePlayer) return { success: false, reason: 'Sıra sizde değil.' };
    if (!this.hasDrawn) return { success: false, reason: 'Önce taş çekmelisiniz.' };

    const isDuz = this.rules?.gameType === 'duz';
    if (!isDuz) return { success: false, reason: 'Bu işlem sadece Düz Okey içindir.' };

    const winCheck = MeldValidator.checkDuzOkeyWinningHand(this.hands[playerIndex], this.deck.okeyInfo, discardTileId);
    if (!winCheck.canFinish) {
      return { success: false, reason: 'Eliniz henüz bitiş kuralına uygun değil! 14 taşınızı tam per veya 7 çift yapmalısınız.' };
    }

    const tileToDiscard = winCheck.discardTile || this.hands[playerIndex].find(t => t.id === discardTileId) || this.hands[playerIndex][this.hands[playerIndex].length - 1];
    const tileIdx = this.hands[playerIndex].findIndex(t => t.id === tileToDiscard.id);
    if (tileIdx !== -1) {
      this.hands[playerIndex].splice(tileIdx, 1);
    }
    this.discardPiles[playerIndex].push(tileToDiscard);
    this.takenDiscardTile = null;

    this.emit('tileDiscarded', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      tile: tileToDiscard,
      remainingCount: this.hands[playerIndex].length
    });

    return this.endRoundWithWinner(playerIndex, winCheck.finishType, winCheck.melds, tileToDiscard);
  }

  // --- Taş Atma (Discard & Turn End) ---
  discardTile(playerIndex, tileId) {
    if (playerIndex !== this.activePlayer) return { success: false, reason: 'Sıra sizde değil.' };
    if (!this.hasDrawn) return { success: false, reason: 'Önce taş çekmelisiniz.' };

    const isDuz = this.rules?.gameType === 'duz';

    // Düz Okey Bitiş Denetimi: Oyuncu taşını atarak bitiyor mu?
    if (isDuz) {
      this.takenDiscardTile = null;
      const winCheck = MeldValidator.checkDuzOkeyWinningHand(this.hands[playerIndex], this.deck.okeyInfo, tileId);
      if (winCheck.canFinish && winCheck.discardTile && winCheck.discardTile.id === tileId) {
        const tileIdx = this.hands[playerIndex].findIndex(t => t.id === tileId);
        const discarded = this.hands[playerIndex].splice(tileIdx, 1)[0];
        this.discardPiles[playerIndex].push(discarded);

        this.emit('tileDiscarded', {
          playerIndex,
          playerName: this.players[playerIndex].name,
          tile: discarded,
          remainingCount: this.hands[playerIndex].length
        });

        return this.endRoundWithWinner(playerIndex, winCheck.finishType, winCheck.melds, discarded);
      }
    }

    // 101 Okey Kuralı: Yandan alınan taş el açılmadan/işlenmeden taş atılıp devam EDİLEMEZ!
    if (this.takenDiscardTile && !isDuz) {
      return {
        success: false,
        reason: 'Yandan aldığınız taşı açmadan veya işlemeden taş atıp devam edemezsiniz! Elinizi açın ya da "Yandan Taşı Geri Ver" butonunu kullanın.'
      };
    }

    const tileIdx = this.hands[playerIndex].findIndex(t => t.id === tileId);
    if (tileIdx === -1) return { success: false, reason: 'Taş elinizde yok.' };

    const tile = this.hands[playerIndex].splice(tileIdx, 1)[0];
    this.discardPiles[playerIndex].push(tile);

    const isWin = this.hands[playerIndex].length === 0;

    // Kural Kontrolleri: (Sadece 101 Okey, cezalı modda [varsayılan AÇIK] ve oyun bitişi değilse!)
    if (!isDuz && this.rules?.hasPenalties !== false && !isWin) {
      const canStealAny = Array.isArray(this.tableMelds) && this.tableMelds.some(m => MeldValidator.canStealOkey(tile, m, this.deck.okeyInfo).canSteal);
      if (tile.isOkey) {
        // 1. Yana Okey atma kontrolü
        this.applyPenalty(playerIndex, 101, 'Yana Okey Atma');
      } else if (MeldValidator.isTilePlayableOnTable(tile, this.tableMelds, this.deck.okeyInfo) || canStealAny) {
        // 2. İşlek taş atma kontrolü (+101 Ceza!)
        this.applyPenalty(playerIndex, 101, 'İşlek Taş Atma');
      }
    }

    this.emit('tileDiscarded', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      tile,
      remainingCount: this.hands[playerIndex].length
    });

    // 101 Okey Bitiş kontrolü: Oyuncunun elinde taş kalmadıysa kazanır!
    if (!isDuz && isWin) {
      let finishType = 'normal';
      if (tile.isOkey) finishType = 'okey';
      else if (this.hasOpenedDouble[playerIndex]) finishType = 'double';
      else if (this.openTurn && this.openTurn[playerIndex] === this.turnCount) finishType = 'hand';

      return this.endRoundWithWinner(playerIndex, finishType);
    }

    // Sırayı bir sonraki oyuncuya geçir
    return this.advanceTurn();
  }

  // --- Sırayı Sonraki Oyuncuya Güvenli Aktarma ---
  advanceTurn() {
    this.activePlayer = (this.activePlayer + 1) % 4;
    this.hasDrawn = false;
    this.turnPhase = 'draw';
    this.takenDiscardTile = null;
    this.turnCount = (this.turnCount || 1) + 1;
    this.playerTurns = this.playerTurns || [0, 0, 0, 0];
    this.playerTurns[this.activePlayer] = (this.playerTurns[this.activePlayer] || 0) + 1;

    this._lastTurnActionAt = Date.now();
    this.emit('turnChange', {
      activePlayer: this.activePlayer,
      activePlayerName: this.players[this.activePlayer].name,
      turnCount: this.turnCount,
      playerTurn: this.playerTurns[this.activePlayer]
    });

    if (this.players[this.activePlayer].isBot && !this.isRoundOver && !this.isDestroyed) {
      this.safeTimeout(() => this.runBotTurn(), 700);
      this.scheduleBotWatchdog(this.turnCount, this.activePlayer);
    }

    return { success: true };
  }

  // --- Ceza Uygulama ---
  applyPenalty(playerIndex, points, reason) {
    const pen = this.scoreboard.addPenalty(playerIndex, points, reason);
    this.emit('penalty', pen);
  }

  // --- Tur Sonu: Bitiş ---
  endRoundWithWinner(winnerIndex, finishType, winningMelds = [], discardTile = null) {
    this.isRoundOver = true;
    const res = this.scoreboard.calculateRoundEnd({
      winnerIndex,
      finishType,
      hasOpenedSeries: this.hasOpenedSeries,
      hasOpenedDouble: this.hasOpenedDouble,
      remainingHands: this.hands,
      okeyInfo: this.deck.okeyInfo
    });

    res.winningMelds = winningMelds;
    res.discardTile = discardTile;
    res.winnerHand = this.hands[winnerIndex] ? [...this.hands[winnerIndex]] : [];

    this.emit('roundEnd', res);

    if (this.scoreboard.isGameOver()) {
      const overall = this.scoreboard.getOverallWinner();
      this.emit('gameOver', overall);
    }

    return { success: true, roundResult: res };
  }

  // --- Tur Sonu: Berabere (Taş kalmadı) ---
  endRoundWithDraw() {
    this.isRoundOver = true;
    const res = this.scoreboard.calculateRoundEnd({
      winnerIndex: -1,
      finishType: 'draw',
      hasOpenedSeries: this.hasOpenedSeries,
      hasOpenedDouble: this.hasOpenedDouble,
      remainingHands: this.hands,
      okeyInfo: this.deck.okeyInfo
    });

    this.emit('roundEnd', res);

    if (this.scoreboard.isGameOver()) {
      const overall = this.scoreboard.getOverallWinner();
      this.emit('gameOver', overall);
    }

    return { success: true, roundResult: res };
  }

  // --- Oyuncunun Yerine Bot Geçmesi (Tarayıcı Kapanması veya Ayrılma) ---
  replacePlayerWithBot(seatIndex, playerName = 'Oyuncu') {
    if (seatIndex < 0 || seatIndex > 3 || !this.players[seatIndex]) return;
    this.players[seatIndex].isBot = true;
    this.players[seatIndex].name = playerName.includes('(Bot)') ? playerName : `${playerName} (Bot)`;

    if (!this.bots[seatIndex]) {
      this.bots[seatIndex] = new BotAI({ name: this.players[seatIndex].name, seat: seatIndex });
    }

    this.emit('playerReplacedByBot', {
      seatIndex,
      name: this.players[seatIndex].name,
      activePlayer: this.activePlayer
    });

    // Eğer sıra bu oyuncudaysa bot hamlesini tetikle
    if (this.activePlayer === seatIndex && !this.isRoundOver && !this.isDestroyed) {
      this.safeTimeout(() => this.runBotTurn(), 600);
    }
  }

  // --- Bot Donma Koruması (Watchdog): Bot hangi sebeple olursa olsun 7.5sn içinde oynamazsa zorla ilerlet ---
  scheduleBotWatchdog(expectedTurnCount, expectedSeat) {
    if (this._botWatchdogTimer) {
      clearTimeout(this._botWatchdogTimer);
      this._botWatchdogTimer = null;
    }
    if (this.isRoundOver || this.isDestroyed) return;
    this._botWatchdogTimer = setTimeout(() => {
      this._botWatchdogTimer = null;
      if (this.isRoundOver || this.isDestroyed) return;
      if (this.activePlayer === expectedSeat && (this.turnCount || 1) === expectedTurnCount && this.players[expectedSeat]?.isBot) {
        this.forceCompleteBotTurn(expectedSeat);
      }
    }, 7500);
  }

  ensureBotProgress() {
    if (this.isRoundOver || this.isDestroyed) return;
    const p = this.activePlayer;
    if (!this.players[p]?.isBot) return;
    const idleMs = Date.now() - (this._lastTurnActionAt || 0);
    if (idleMs > 7500) {
      this.forceCompleteBotTurn(p);
    }
  }

  forceCompleteBotTurn(p) {
    if (this.isRoundOver || this.isDestroyed || this.activePlayer !== p) return;
    this._lastTurnActionAt = Date.now();
    try {
      if (!this.hasDrawn) {
        const dRes = this.drawFromDeck(p);
        if (this.isRoundOver) return;
        if (!dRes || !dRes.success) {
          this.hasDrawn = true;
          this.turnPhase = 'play';
        }
      }
      this.takenDiscardTile = null;
      const hand = this.hands[p] || [];
      if (hand.length > 0) {
        const res = this.discardTile(p, hand[hand.length - 1].id);
        if (!res || !res.success) {
          if (!this.isRoundOver && this.activePlayer === p) this.advanceTurn();
        }
      } else {
        this.advanceTurn();
      }
    } catch (e) {
      if (!this.isRoundOver && this.activePlayer === p) {
        this.takenDiscardTile = null;
        this.advanceTurn();
      }
    }
  }

  // --- Bot Yapay Zekâ Hamlesi ---
  runBotTurn() {
    if (this.isRoundOver || this.isDestroyed) return;
    const p = this.activePlayer;
    if (!this.players[p]?.isBot) return;
    if (!this.bots[p]) {
      this.bots[p] = new BotAI({ name: this.players[p].name || `Bot ${p}`, seat: p });
    }
    const bot = this.bots[p];
    const myTurnCount = this.turnCount || 1;
    if (this._runningBotTurnKey === `${myTurnCount}_${p}`) return;
    this._runningBotTurnKey = `${myTurnCount}_${p}`;
    this._lastTurnActionAt = Date.now();
    this.scheduleBotWatchdog(myTurnCount, p);

    // 1. Düşünme & Taş Çekme (~950ms)
    this.safeTimeout(() => {
      if (this.isRoundOver || this.isDestroyed || this.activePlayer !== p) return;

      try {
        if (!this.hasDrawn) {
          const leftPlayer = (p + 3) % 4;
          const leftDiscard = this.discardPiles[leftPlayer].slice(-1)[0] || null;

          const decision = bot.decideDrawSource(
            leftDiscard,
            this.hands[p],
            this.hasOpenedSeries[p] || this.hasOpenedDouble[p],
            this.currentMinScore,
            this.deck.okeyInfo,
            this.tableMelds,
            {
              isDuz: this.rules?.gameType === 'duz',
              playerTurn: (this.playerTurns && this.playerTurns[p]) || 1,
              roundTurn: this.turnCount || 1,
              anyPlayerOpened: this.hasOpenedSeries.some(Boolean) || this.hasOpenedDouble.some(Boolean),
              anyPlayerOpenedDoubles: this.hasOpenedDouble.some(Boolean),
              remainingDrawCount: this.deck.remainingCount
            }
          );

          if (decision === 'discard') {
            const dRes = this.drawFromDiscard(p);
            if (!dRes || !dRes.success) this.drawFromDeck(p);
          } else {
            this.drawFromDeck(p);
          }
        }
      } catch (err) {
        if (!this.hasDrawn) this.drawFromDeck(p);
      }

      // 2. Eli İnceleme & El Açma / İşleme (~950ms)
      this.safeTimeout(() => {
        if (this.isRoundOver || this.isDestroyed || this.activePlayer !== p) return;

        try {
          if (this.rules?.gameType !== 'duz') {
            // El açılmamışsa stratejik olarak açmayı dene
            if (!this.hasOpenedSeries[p] && !this.hasOpenedDouble[p]) {
              const { melds, totalPoints, unusedTiles } = bot.findBestMelds(this.hands[p], this.deck.okeyInfo);
              const anyPlayerOpened = this.hasOpenedSeries.some(Boolean);
              const anyPlayerOpenedDoubles = this.hasOpenedDouble.some(Boolean);
              const drewFromDiscard = this.takenDiscardTile !== null;
              const curPlayerTurn = (this.playerTurns && this.playerTurns[p]) || 1;

              const shouldOpen = drewFromDiscard || bot.shouldOpenSeries({
                totalPoints,
                minScore: this.currentMinScore,
                unusedCount: unusedTiles ? unusedTiles.length : this.hands[p].length,
                playerTurn: curPlayerTurn,
                roundTurn: this.turnCount || 1,
                anyPlayerOpened,
                remainingDrawCount: this.deck.remainingCount
              });

              if (totalPoints >= this.currentMinScore && shouldOpen) {
                this.openSeries(p, melds);
                const msg = bot.generateChat('openSeries', { points: totalPoints });
                if (msg) this.emit('chat', { sender: bot.name, message: msg });
              } else {
                const pairs = bot.findPairs(this.hands[p], this.deck.okeyInfo);
                const shouldOpenDbl = drewFromDiscard || bot.shouldOpenDoubles({
                  pairCount: pairs.length,
                  playerTurn: curPlayerTurn,
                  anyPlayerOpenedDoubles,
                  unusedCount: this.hands[p].length - (pairs.length * 2),
                  remainingDrawCount: this.deck.remainingCount
                });

                if (pairs.length >= this.currentMinPairs && shouldOpenDbl) {
                  this.openDoubles(p, pairs);
                  const msg = bot.generateChat('openDouble');
                  if (msg) this.emit('chat', { sender: bot.name, message: msg });
                }
              }
            }

            // Masadan Okey Çalmayı Dene
            if (this.hasOpenedSeries[p] || this.hasOpenedDouble[p]) {
              const stealMove = bot.findOkeyStealMoves(this.hands[p], this.tableMelds, this.deck.okeyInfo);
              if (stealMove) {
                this.stealOkey(p, stealMove.playerTile.id, stealMove.meldIndex);
                const msg = bot.generateChat('stealOkey');
                if (msg) this.emit('chat', { sender: bot.name, message: msg });
              }

              // Masadaki perlere taş işlemeyi dene
              const layOffMoves = bot.findLayOffMoves(this.hands[p], this.tableMelds, this.deck.okeyInfo);
              for (const move of layOffMoves) {
                if (this.hands[p].length > 1) {
                  this.layOffTile(p, move.tile.id, move.meldIndex);
                }
              }
            }
          }
        } catch (err) {
          console.warn('Bot meld check warning:', err);
        }

        // 3. Taşı Seç ve Sağa At / Eli Bitir (~950ms)
        this.safeTimeout(() => {
          if (this.isRoundOver || this.isDestroyed || this.activePlayer !== p) return;

          // Düz Okey: Bot eli bittiyse 15. taşı atarak bitirir
          if (this.rules?.gameType === 'duz') {
            try {
              const winCheck = MeldValidator.checkDuzOkeyWinningHand(this.hands[p], this.deck.okeyInfo);
              if (winCheck.canFinish && winCheck.discardTile) {
                const res = this.finishHand(p, winCheck.discardTile.id);
                if (res && res.success) {
                  const msg = winCheck.finishType === 'okey' || winCheck.finishType === 'double_okey'
                    ? 'Okey attım! Tebrikler.'
                    : 'Bitti! Herkese iyi oyunlar.';
                  this.emit('chat', { sender: bot.name, message: msg });
                  return;
                }
              }
            } catch (err) {
              console.warn('Bot finish check error:', err);
            }
          }

          let discardSuccess = false;
          try {
            const { unusedTiles } = bot.findBestMelds(this.hands[p], this.deck.okeyInfo);
            let tileToDiscard = bot.selectTileToDiscard(
              this.hands[p],
              unusedTiles,
              this.tableMelds,
              this.deck.okeyInfo
            );

            if (!tileToDiscard && this.hands[p].length > 0) {
              tileToDiscard = this.hands[p][this.hands[p].length - 1];
            }

            if (tileToDiscard) {
              const res = this.discardTile(p, tileToDiscard.id);
              discardSuccess = res && res.success;
            }
          } catch (err) {
            console.warn('Bot discard error:', err);
          }

          if (!discardSuccess && this.activePlayer === p && !this.isRoundOver) {
            // Acil durum garantisi: En sağdaki taşı zorunlu at
            if (this.hands[p] && this.hands[p].length > 0) {
              this.takenDiscardTile = null;
              const res2 = this.discardTile(p, this.hands[p][this.hands[p].length - 1].id);
              if (!res2 || !res2.success) {
                this.advanceTurn();
              }
            } else {
              this.advanceTurn();
            }
          }
        }, 950);

      }, 950);

    }, 950);
  }

  safeTimeout(fn, delay) {
    if (this.isDestroyed || this.isRoundOver) return null;
    const tid = setTimeout(() => {
      this.activeTimeouts = this.activeTimeouts.filter(t => t !== tid);
      if (!this.isDestroyed && !this.isRoundOver) {
        fn();
      }
    }, delay);
    this.activeTimeouts.push(tid);
    return tid;
  }

  destroy() {
    this.isRoundOver = true;
    this.isDestroyed = true;
    if (this._botWatchdogTimer) {
      clearTimeout(this._botWatchdogTimer);
      this._botWatchdogTimer = null;
    }
    for (const t of this.activeTimeouts) {
      clearTimeout(t);
    }
    this.activeTimeouts = [];
    this.listeners.clear();
  }
}
