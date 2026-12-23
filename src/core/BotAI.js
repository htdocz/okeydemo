/**
 * 101 Okey Core Engine - Bot AI & Social Simulation
 * 101 Okey yapay zekâsı: Per arama, puan hesaplama, el açma, işleme,
 * masadan okey çalma, güvenli taş atma ve masa sohbet tepkileri.
 */

import { MeldValidator } from './MeldValidator.js';

export class BotAI {
  /**
   * @param {Object} options
   * @param {string} options.name
   * @param {number} options.seat - 0..3
   * @param {'easy'|'medium'|'hard'} [options.difficulty='medium']
   */
  constructor({ name, seat, difficulty = 'medium' }) {
    this.name = name;
    this.seat = seat;
    this.difficulty = difficulty;
  }

  /**
   * Eldeki tüm taşları tarayıp en iyi olası per kombinasyonlarını bulur
   * @param {Array<Tile>} hand
   * @param {Object} okeyInfo
   * @returns {{ melds: Array<Array<Tile>>, totalPoints: number, unusedTiles: Array<Tile> }}
   */
  findBestMelds(hand, okeyInfo) {
    if (!hand || hand.length === 0) return { melds: [], totalPoints: 0, unusedTiles: [] };

    // 1. Olası tüm geçerli 3'lü ve 4'lü serileri ve grupları bul
    const candidates = [];
    const n = hand.length;

    // 3'lü kombinasyonlar
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        for (let k = j + 1; k < n; k++) {
          const combo3 = [hand[i], hand[j], hand[k]];
          // Sıralı permütasyonları dene
          const permutations3 = [
            [combo3[0], combo3[1], combo3[2]],
            [combo3[0], combo3[2], combo3[1]],
            [combo3[1], combo3[0], combo3[2]],
            [combo3[1], combo3[2], combo3[0]],
            [combo3[2], combo3[0], combo3[1]],
            [combo3[2], combo3[1], combo3[0]]
          ];
          for (const perm of permutations3) {
            const res = MeldValidator.validateMeld(perm, okeyInfo);
            if (res.valid) {
              candidates.push({ tiles: perm, points: res.points, type: res.type });
              break;
            }
          }
        }
      }
    }

    // 4'lü kombinasyonlar (Seriler ve Gruplar)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        for (let k = j + 1; k < n; k++) {
          for (let l = k + 1; l < n; l++) {
            const combo4 = [hand[i], hand[j], hand[k], hand[l]];
            // 1. Önce doğrudan dene
            let res = MeldValidator.validateMeld(combo4, okeyInfo, true);
            if (res.valid) {
              candidates.push({ tiles: combo4, points: res.points, type: res.type });
              continue;
            }

            // 2. Sayısal değere göre sıralı dene
            const sorted4 = [...combo4].sort((a, b) => a.getEffectiveValue(okeyInfo) - b.getEffectiveValue(okeyInfo));
            res = MeldValidator.validateMeld(sorted4, okeyInfo, true);
            if (res.valid) {
              candidates.push({ tiles: sorted4, points: res.points, type: res.type });
              continue;
            }

            // 3. Okey içeriyorsa, Okey'i 4 farklı pozisyona yerleştirerek dene
            const hasOkey = combo4.some(t => t.isOkey);
            if (hasOkey) {
              const okeyTile = combo4.find(t => t.isOkey);
              const others = combo4.filter(t => t.id !== okeyTile.id).sort((a, b) => a.getEffectiveValue(okeyInfo) - b.getEffectiveValue(okeyInfo));
              for (let pos = 0; pos <= others.length; pos++) {
                const permOkey = [...others.slice(0, pos), okeyTile, ...others.slice(pos)];
                const okeyRes = MeldValidator.validateMeld(permOkey, okeyInfo, true);
                if (okeyRes.valid) {
                  candidates.push({ tiles: permOkey, points: okeyRes.points, type: okeyRes.type });
                  break;
                }
              }
            }
          }
        }
      }
    }

    // Aday perlerden çakışmayan (aynı taşı iki kez kullanmayan) en yüksek puanlı kümeyi seç (Greedy)
    candidates.sort((a, b) => b.points - a.points || b.tiles.length - a.tiles.length);

    const selectedMelds = [];
    const usedTileIds = new Set();
    let totalPoints = 0;

    for (const cand of candidates) {
      const hasOverlap = cand.tiles.some(t => usedTileIds.has(t.id));
      if (!hasOverlap) {
        selectedMelds.push(cand.tiles);
        cand.tiles.forEach(t => usedTileIds.add(t.id));
        totalPoints += cand.points;
      }
    }

    // Perlere girmeyen boşta kalan taşları renge ve değere göre düzgünce sırala
    const unusedTiles = hand
      .filter(t => !usedTileIds.has(t.id))
      .sort((a, b) => a.color.localeCompare(b.color) || a.value - b.value);

    return {
      melds: selectedMelds,
      totalPoints,
      unusedTiles
    };
  }

  /**
   * Eldeki çiftleri bulur
   */
  findPairs(hand, okeyInfo) {
    const pairs = [];
    const used = new Set();
    for (let i = 0; i < hand.length; i++) {
      if (used.has(hand[i].id)) continue;
      for (let j = i + 1; j < hand.length; j++) {
        if (used.has(hand[j].id)) continue;
        const res = MeldValidator.validatePair([hand[i], hand[j]], okeyInfo);
        if (res.valid) {
          pairs.push([hand[i], hand[j]]);
          used.add(hand[i].id);
          used.add(hand[j].id);
          break;
        }
      }
    }
    return pairs;
  }

  /**
   * 101 Okey Stratejik Seri El Açma Kararı (Gerçekçi ve Dengeli Yapay Zekâ)
   * İlk turlarda hemen yere açmak yerine, oyunun ilerleyişine ve masa durumuna göre karar verir.
   * @param {Object} context
   * @param {number} context.totalPoints - Eldeki per puanı
   * @param {number} context.minScore - Açma barajı (101 veya katlamalı)
   * @param {number} context.unusedCount - Perlere girmemiş kalan taş sayısı
   * @param {number} context.playerTurn - Bu botun kaçıncı eli/turu
   * @param {number} context.roundTurn - Masadaki genel tur sayısı
   * @param {boolean} context.anyPlayerOpened - Masada başka biri el açtı mı?
   * @param {number} context.remainingDrawCount - Destedeki kalan taş sayısı
   * @returns {boolean}
   */
  shouldOpenSeries({ totalPoints, minScore, unusedCount, playerTurn = 1, roundTurn = 1, anyPlayerOpened = false, remainingDrawCount = 60 }) {
    if (totalPoints < minScore) return false;

    // 1. ELDEN BİTME DURUMU: Eğer bot elindeki perleri açıp son taşını atarak oyunu bitirebiliyorsa, kaçıncı tur olursa olsun AÇAR!
    if (unusedCount <= 1) {
      return true;
    }

    // 2. İLK TURLAR (1. ve 2. Turlar):
    // Masada hiç kimse el açmamışsa ilk 2 turda hemen açılmaz! 
    // Erken açmak rakiplerin işlek taşları masaya bırakıp cezalardan kurtulmasına yol açar.
    if (!anyPlayerOpened && playerTurn <= 2) {
      return false;
    }

    // 3. Masada başka bir oyuncu el açmışsa:
    // 202 ceza yememek ve masadaki perlere taş işleyebilmek için açma isteği artar.
    if (anyPlayerOpened) {
      if (playerTurn >= 3) return true;
      if (totalPoints >= minScore + 10) return true;
      return false;
    }

    // 4. Masada henüz kimse açmamışsa (3. - 5. Turlar):
    if (playerTurn === 3) {
      // 3. turda sadece çok güçlü el (125+ puan ve az çöp taş) varsa açar
      return totalPoints >= 125 && unusedCount <= 4;
    }

    if (playerTurn === 4) {
      // 4. turda 115+ puan veya az çöp taş
      return totalPoints >= 115 || unusedCount <= 5;
    }

    if (playerTurn >= 5) {
      // 5. turdan itibaren masada kimse açmasa bile perlerini açarak baskı kurar
      return true;
    }

    // Destedeki taş azaldıysa ceza yememek için mutlaka aç
    if (remainingDrawCount <= 30) {
      return true;
    }

    return false;
  }

  /**
   * Çift Açma Stratejik Kararı
   * Çift açan oyuncu seri açamaz ve elden bitemezse cezası 2 katına katlanır.
   * Bu yüzden botlar ilk turlarda 5 çifti var diye hemen açmaz!
   */
  shouldOpenDoubles({ pairCount, playerTurn = 1, anyPlayerOpenedDoubles = false, unusedCount = 11, remainingDrawCount = 60 }) {
    if (pairCount < 5) return false;

    // 1. Çiftten Bitme: Elindeki tüm taşlar çiftse ve bitiyorsa anında açar
    if (pairCount >= 9 || unusedCount <= 1) {
      return true;
    }

    // 2. İlk 3 turda kimse çift açmamışsa 5 çiftle hemen açılmaz!
    if (!anyPlayerOpenedDoubles && playerTurn <= 3) {
      return false;
    }

    // 3. Eğer 6 veya daha fazla çifti varsa eli çok güçlüdür (4. turdan itibaren açar)
    if (pairCount >= 6 && playerTurn >= 4) {
      return true;
    }

    // 4. Masada başka biri çift açmışsa çift yarışına girmek için açabilir
    if (anyPlayerOpenedDoubles && playerTurn >= 3) {
      return true;
    }

    // 5. Oyun sonu yaklaştıysa (6. tur sonrası veya deste azaldıysa) açar
    if (playerTurn >= 6 || remainingDrawCount <= 25) {
      return true;
    }

    return false;
  }

  /**
   * Soldaki oyuncunun attığı taşı almalı mı yoksa desteden mi çekmeli?
   */
  decideDrawSource(leftDiscardTile, currentHand, hasOpened, minScore, okeyInfo, tableMelds, context = {}) {
    if (!leftDiscardTile) return 'deck';

    // Düz Okey: Soldaki oyuncunun attığı taş cezasız ve serbestçe alınabilir
    if (context.isDuz) {
      const simulatedHand = [...currentHand, leftDiscardTile];
      const winCheck = MeldValidator.checkDuzOkeyWinningHand(simulatedHand, okeyInfo);
      if (winCheck.canFinish) return 'discard';

      const curMelds = this.findBestMelds(currentHand, okeyInfo);
      const newMelds = this.findBestMelds(simulatedHand, okeyInfo);
      if (newMelds.totalPoints > curMelds.totalPoints || newMelds.melds.length > curMelds.melds.length) {
        return 'discard';
      }

      const curPairs = this.findPairs(currentHand, okeyInfo);
      const newPairs = this.findPairs(simulatedHand, okeyInfo);
      if (newPairs.length > curPairs.length && newPairs.length >= 3) {
        return 'discard';
      }

      return 'deck';
    }

    // 101 Kuralı: Soldaki taş ancak o tur el açılıyorsa veya masaya işleniyorsa alınabilir!
    if (hasOpened) {
      // Masaya işlenebiliyor mu?
      for (const meld of tableMelds) {
        if (MeldValidator.canLayOffTile(leftDiscardTile, meld, okeyInfo).canLayOff) {
          return 'discard';
        }
      }
    } else {
      // Henüz açmamış: Soldan taşı ancak BU TUR STRATEJİK OLARAK AÇMAK İSTİYORSA ve AÇABİLİYORSA alabilir!
      const simulatedHand = [...currentHand, leftDiscardTile];
      const { totalPoints, unusedTiles } = this.findBestMelds(simulatedHand, okeyInfo);

      if (totalPoints >= minScore) {
        const wantsToOpen = this.shouldOpenSeries({
          totalPoints,
          minScore,
          unusedCount: unusedTiles.length,
          playerTurn: context.playerTurn || 1,
          roundTurn: context.roundTurn || 1,
          anyPlayerOpened: !!context.anyPlayerOpened,
          remainingDrawCount: context.remainingDrawCount || 60
        });

        if (wantsToOpen) {
          return 'discard';
        }
      }

      const pairs = this.findPairs(simulatedHand, okeyInfo);
      if (pairs.length >= 5) {
        const wantsToOpenDbl = this.shouldOpenDoubles({
          pairCount: pairs.length,
          playerTurn: context.playerTurn || 1,
          anyPlayerOpenedDoubles: !!context.anyPlayerOpenedDoubles,
          unusedCount: simulatedHand.length - (pairs.length * 2),
          remainingDrawCount: context.remainingDrawCount || 60
        });

        if (wantsToOpenDbl) {
          return 'discard';
        }
      }
    }

    return 'deck';
  }

  /**
   * Atılacak en güvenli ve gereksiz taşı seçer (OkeyBot sinerji + En Düşük Taş stratejisi)
   * Yüksek taşları (11-12-13) 101'e ulaşmak için elde tutar, komşusu/eşi olmayan en düşük taşları (1-2-3...) atar.
   * @param {Array<Tile>} hand
   * @param {Array<Tile>} unusedTiles - Perlere girmemiş boşta kalan taşlar
   * @param {Array<Array<Tile>>} tableMelds - Masadaki perler
   * @param {Object} okeyInfo
   */
  selectTileToDiscard(hand, unusedTiles, tableMelds, okeyInfo) {
    if (!hand || hand.length === 0) return null;
    if (hand.length === 1) return hand[0];

    const unusedIds = new Set((unusedTiles && unusedTiles.length > 0 ? unusedTiles : hand).map(t => t.id));
    let bestTile = hand[0];
    let bestDiscardScore = -Infinity;

    for (const tile of hand) {
      const val = tile.getEffectiveValue ? tile.getEffectiveValue(okeyInfo) : (tile.value || 1);
      const col = tile.getEffectiveColor ? tile.getEffectiveColor(okeyInfo) : tile.color;

      // 1. Güçlü düşük taş tercihi: 1 -> +52, 2 -> +48, 3 -> +44 ... 11 -> +12, 12 -> +8, 13 -> +4
      // Böylece botlar yüksek taşları (10-11-12-13) elinde korur, en düşük mantıklı taşı (1-2-3-4) atar!
      let score = (14 - val) * 4;
      if (val >= 10) score -= 12; // Yüksek taşları 101 barajı için ekstra koru

      // 2. Asla Okey atma
      if (tile.isOkey) score -= 10000;

      // 3. İşlek taş atma (+101 ceza yer!)
      if (tableMelds && tableMelds.length > 0 && !tile.isOkey && MeldValidator.isTilePlayableOnTable(tile, tableMelds, okeyInfo)) {
        score -= 5000;
      }

      // 4. Mevcut geçerli perleri bozma (unusedTiles dışındaysa koru)
      if (!unusedIds.has(tile.id)) {
        score -= 1000;
      }

      // 5. OkeyBot sinerji puanı: Aynı renkten ±1/±2 komşusu veya farklı renkten aynı sayısı varsa elinde tut
      for (const other of hand) {
        if (other.id === tile.id || other.isOkey) continue;
        const oVal = other.getEffectiveValue ? other.getEffectiveValue(okeyInfo) : (other.value || 1);
        const oCol = other.getEffectiveColor ? other.getEffectiveColor(okeyInfo) : other.color;
        const diff = Math.abs(oVal - val);

        if (oCol === col && diff === 1) score -= 18;      // Ardışık komşu (örn. 11-12)
        else if (oCol === col && diff === 2) score -= 8;  // 1 boşluklu komşu (örn. 10-12)
        else if (oCol !== col && diff === 0) score -= 14; // Aynı sayı farklı renk (grup adayı)
        else if (oCol === col && diff === 0) score -= 10; // Çift adayı
      }

      if (score > bestDiscardScore) {
        bestDiscardScore = score;
        bestTile = tile;
      }
    }

    return bestTile;
  }

  /**
   * Masadaki perlere taş işleme fırsatlarını arar
   */
  findLayOffMoves(hand, tableMelds, okeyInfo) {
    const moves = [];
    for (const tile of hand) {
      if (tile.isOkey) continue; // Okey'i sakla
      for (let mIdx = 0; mIdx < tableMelds.length; mIdx++) {
        const meld = tableMelds[mIdx];
        const res = MeldValidator.canLayOffTile(tile, meld, okeyInfo);
        if (res.canLayOff) {
          moves.push({ tile, meldIndex: mIdx, position: res.position });
          break; // Bir taş bir kere işlenir
        }
      }
    }
    return moves;
  }

  /**
   * Masadaki Okey'i çalma fırsatını kontrol eder
   */
  findOkeyStealMoves(hand, tableMelds, okeyInfo) {
    for (const tile of hand) {
      for (let mIdx = 0; mIdx < tableMelds.length; mIdx++) {
        const meld = tableMelds[mIdx];
        const res = MeldValidator.canStealOkey(tile, meld, okeyInfo);
        if (res.canSteal) {
          return { playerTile: tile, meldIndex: mIdx, okeyTile: res.okeyTile };
        }
      }
    }
    return null;
  }

  /**
   * Duruma göre masa sohbeti üretir
   */
  generateChat(event, data = {}) {
    const chats = {
      openSeries: [
        `Açtım arkadaşlar, ${data.points} puan!`,
        `Nihayet perler tamamlandı (${data.points} puan).`,
        `Açılışı ben yaptım, hadi bakalım!`
      ],
      openDouble: [
        `5 çiftle açıyorum, dikkat edin!`,
        `Çift açtım, çift bitmeye gidiyorum.`
      ],
      layOff: [
        `Şu taşı şuraya işleyelim...`,
        `Masaya bir taş daha hediye!`,
        `İşliyorum, elim azalıyor.`
      ],
      stealOkey: [
        `O Okey benim hakkımdı, aldım masadan!`,
        `Masadaki Okey'i aldım, geçmiş olsun :)`
      ],
      penalty: [
        `Hata yaptık, ceza yazdık haneye...`,
        `Neyse nazar çıktı diyelim.`
      ],
      win: [
        `Ve bitti! Elinize sağlık arkadaşlar.`,
        `Son taşı da attım, masa bende!`,
        `Güzel oyundu, bir sonraki ele beklerim.`
      ]
    };

    const list = chats[event];
    if (!list || list.length === 0) return null;
    return list[Math.floor(Math.random() * list.length)];
  }
}
