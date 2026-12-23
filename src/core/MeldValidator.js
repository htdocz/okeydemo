/**
 * 101 Okey Core Engine - Meld Validator & Calculator
 * Seri, aynı sayı (grup) ve çift perlerini doğrular, puanları hesaplar,
 * işleme ve masadan okey alma kurallarını yönetir.
 */

export class MeldValidator {
  /**
   * Bir per serisinin (Run - Aynı renk ardışık) geçerliliğini ve Okey kullanımını denetler
   * 101 Okey kuralı: 1-2-3 geçerlidir, 12-13-1 GEÇERSİZDİR (1 13'ten sonra gelemez).
   * Düz Okey kuralı (allow13to1=true): 11-12-13-1 ve 12-13-1 GEÇERLİDİR. 13-1-2 KESİNLİKLE GEÇERSİZDİR.
   * @param {Array<Tile>} tiles
   * @param {Object} okeyInfo - { color, value }
   * @param {boolean} [allow13to1=false] - Düz okeyde 13'ten sonra 1 gelebilme kuralı
   * @returns {{ valid: boolean, type: string, points: number, okeyTileReplaced: Tile|null }}
   */
  static validateRun(tiles, okeyInfo, allow13to1 = false) {
    if (!tiles || tiles.length < 3) return { valid: false, points: 0 };

    // Renk kontrolü: Okey olmayan tüm taşların rengi aynı olmalı
    let targetColor = null;
    for (const t of tiles) {
      if (!t.isOkey) {
        const c = t.getEffectiveColor(okeyInfo);
        if (targetColor === null) targetColor = c;
        else if (targetColor !== c) return { valid: false, points: 0 };
      }
    }

    // Tüm taşlar Okey ise (nadir ama mümkün)
    if (targetColor === null && okeyInfo) {
      targetColor = okeyInfo.color;
    }

    const n = tiles.length;
    // 1. Standart ardışık dizilim: 1..13 arasında
    for (let startVal = 1; startVal <= 14 - n; startVal++) {
      let isMatch = true;
      let points = 0;
      let okeyReplaced = null;

      for (let i = 0; i < n; i++) {
        const expectedVal = startVal + i;
        const currentTile = tiles[i];

        if (currentTile.isOkey) {
          points += expectedVal;
          if (!okeyReplaced) {
            okeyReplaced = {
              color: targetColor,
              value: expectedVal
            };
          }
        } else {
          const val = currentTile.getEffectiveValue(okeyInfo);
          const col = currentTile.getEffectiveColor(okeyInfo);
          if (val !== expectedVal || col !== targetColor) {
            isMatch = false;
            break;
          }
          points += val;
        }
      }

      if (isMatch) {
        return {
          valid: true,
          type: 'run',
          points,
          okeyTileReplaced: okeyReplaced,
          color: targetColor,
          startValue: startVal,
          endValue: startVal + n - 1
        };
      }
    }

    // 2. Düz Okey için 13'ten sonra 1 ile biten özel seri: örn. 11-12-13-1 veya 12-13-1
    // Kritik Kural: 13 sayısından sonra sadece 1 gelebilir. Ancak 13-1-2 şeklinde bir per yapılamaz. Seri 1'de bitmek zorundadır.
    if (allow13to1 && n >= 3 && n <= 13) {
      const startVal = 15 - n;
      if (startVal >= 1) {
        let isMatch = true;
        let points = 0;
        let okeyReplaced = null;

        for (let i = 0; i < n; i++) {
          const expectedVal = (i === n - 1) ? 1 : (startVal + i);
          const currentTile = tiles[i];

          if (currentTile.isOkey) {
            points += expectedVal;
            if (!okeyReplaced) {
              okeyReplaced = {
                color: targetColor,
                value: expectedVal
              };
            }
          } else {
            const val = currentTile.getEffectiveValue(okeyInfo);
            const col = currentTile.getEffectiveColor(okeyInfo);
            if (val !== expectedVal || col !== targetColor) {
              isMatch = false;
              break;
            }
            points += val;
          }
        }

        if (isMatch) {
          return {
            valid: true,
            type: 'run',
            points,
            okeyTileReplaced: okeyReplaced,
            color: targetColor,
            startValue: startVal,
            endValue: 1
          };
        }
      }
    }

    // 3. Oyuncu seriyi ters veya karışık sırada dizdiyse (OkeyRules.java tarzı sıradan bağımsız seri doğrulama)
    if (!tiles._unorderedCheck) {
      const reals = [];
      const jokers = [];
      for (const t of tiles) {
        if (t.isOkey) jokers.push(t);
        else reals.push(t);
      }
      if (reals.length > 0) {
        // Tüm gerçek taşlar aynı renk ve benzersiz değerde olmalı
        const col = reals[0].getEffectiveColor(okeyInfo);
        const vals = new Set();
        let ok = true;
        for (const r of reals) {
          if (r.getEffectiveColor(okeyInfo) !== col) { ok = false; break; }
          const v = r.getEffectiveValue(okeyInfo);
          if (vals.has(v)) { ok = false; break; }
          vals.add(v);
        }
        if (ok) {
          const sortedVals = Array.from(vals).sort((a, b) => a - b);
          const lo = sortedVals[0];
          const hi = sortedVals[sortedVals.length - 1];
          const span = hi - lo + 1;
          if (span <= n) {
            const spare = n - span;
            const up = Math.min(spare, 13 - hi);
            const down = spare - up;
            if (lo - down >= 1) {
              const startVal = lo - down;
              const endVal = hi + up;
              let pts = 0;
              let okeyReplaced = null;
              for (let v = startVal; v <= endVal; v++) {
                pts += v;
                if (!vals.has(v) && !okeyReplaced) {
                  okeyReplaced = { color: col, value: v };
                }
              }
              return {
                valid: true,
                type: 'run',
                points: pts,
                okeyTileReplaced: okeyReplaced,
                color: col,
                startValue: startVal,
                endValue: endVal
              };
            }
          }
        }
      }
    }

    return { valid: false, points: 0 };
  }

  /**
   * Bir grup perinin (Set - Aynı sayı farklı renk) geçerliliğini denetler
   * En az 3, en fazla 4 taş. Her renk farklı olmalıdır.
   * @param {Array<Tile>} tiles
   * @param {Object} okeyInfo
   */
  static validateSet(tiles, okeyInfo) {
    if (!tiles || tiles.length < 3 || tiles.length > 4) return { valid: false, points: 0 };

    let targetValue = null;
    const usedColors = new Set();
    let okeyCount = 0;

    for (const t of tiles) {
      if (t.isOkey) {
        okeyCount++;
      } else {
        const v = t.getEffectiveValue(okeyInfo);
        const c = t.getEffectiveColor(okeyInfo);

        if (targetValue === null) targetValue = v;
        else if (targetValue !== v) return { valid: false, points: 0 };

        if (usedColors.has(c)) return { valid: false, points: 0 }; // Aynı renk tekrarlanamaz
        usedColors.add(c);
      }
    }

    if (targetValue === null && okeyInfo) {
      targetValue = okeyInfo.value;
    }

    // Toplam kullanılan renk + okey sayısı <= 4
    if (usedColors.size + okeyCount > 4) return { valid: false, points: 0 };

    const points = targetValue * tiles.length;
    return {
      valid: true,
      type: 'set',
      points,
      targetValue,
      usedColors: Array.from(usedColors)
    };
  }

  /**
   * Çift kontrolü (aynı renk ve değerde 2 taş veya 1 taş + Okey)
   */
  static validatePair(tiles, okeyInfo) {
    if (!tiles || tiles.length !== 2) return { valid: false, points: 0 };
    const [t1, t2] = tiles;

    if (t1.isOkey && t2.isOkey) {
      return { valid: true, type: 'pair', points: (okeyInfo?.value || 0) * 2 };
    }
    if (t1.isOkey) {
      const v = t2.getEffectiveValue(okeyInfo);
      return { valid: true, type: 'pair', points: v * 2 };
    }
    if (t2.isOkey) {
      const v = t1.getEffectiveValue(okeyInfo);
      return { valid: true, type: 'pair', points: v * 2 };
    }

    const c1 = t1.getEffectiveColor(okeyInfo);
    const v1 = t1.getEffectiveValue(okeyInfo);
    const c2 = t2.getEffectiveColor(okeyInfo);
    const v2 = t2.getEffectiveValue(okeyInfo);

    if (c1 === c2 && v1 === v2) {
      return { valid: true, type: 'pair', points: v1 * 2 };
    }

    return { valid: false, points: 0 };
  }

  /**
   * Herhangi bir perin (seri veya set) geçerliliğini kontrol eder
   * @param {Array<Tile>} tiles
   * @param {Object} okeyInfo
   * @param {boolean} [allow13to1=false]
   */
  static validateMeld(tiles, okeyInfo, allow13to1 = false) {
    const runRes = this.validateRun(tiles, okeyInfo, allow13to1);
    const setRes = this.validateSet(tiles, okeyInfo);
    if (runRes.valid && setRes.valid) {
      return runRes.points >= setRes.points ? runRes : setRes;
    }
    if (runRes.valid) return runRes;
    if (setRes.valid) return setRes;
    return { valid: false, points: 0 };
  }

  /**
   * Oyuncunun el açma hamlesini (birden fazla per toplamını) doğrular
   * @param {Array<Array<Tile>>} melds - Açılmak istenen per listesi
   * @param {number} minScore - Açma barajı (Normal: 101, Katlamalı: bir önceki el + 1)
   * @param {Object} okeyInfo
   * @returns {{ valid: boolean, totalPoints: number, reason?: string }}
   */
  static validateSeriesOpening(melds, minScore = 101, okeyInfo = null) {
    if (!melds || melds.length === 0) {
      return { valid: false, totalPoints: 0, reason: 'Hiç per seçilmedi.' };
    }

    let totalPoints = 0;
    for (let i = 0; i < melds.length; i++) {
      const meldRes = this.validateMeld(melds[i], okeyInfo);
      if (!meldRes.valid) {
        return { valid: false, totalPoints: 0, reason: `${i + 1}. per kurala uygun değil!` };
      }
      totalPoints += meldRes.points;
    }

    if (totalPoints < minScore) {
      return {
        valid: false,
        totalPoints,
        reason: `Per toplamı ${totalPoints} puan. Açabilmek için en az ${minScore} puan gerekiyor!`
      };
    }

    return { valid: true, totalPoints };
  }

  /**
   * Çift açma hamlesini doğrular (En az 5 çift)
   * @param {Array<Array<Tile>>} pairs
   * @param {number} minPairs - Minimum çift sayısı (varsayılan 5)
   * @param {Object} okeyInfo
   */
  static validateDoubleOpening(pairs, minPairs = 5, okeyInfo = null) {
    if (!pairs || pairs.length < minPairs) {
      return {
        valid: false,
        reason: `En az ${minPairs} çift açmalısınız. Şu an: ${pairs ? pairs.length : 0} çift.`
      };
    }

    for (let i = 0; i < pairs.length; i++) {
      const pRes = this.validatePair(pairs[i], okeyInfo);
      if (!pRes.valid) {
        return { valid: false, reason: `${i + 1}. çift kurala uygun değil!` };
      }
    }

    return { valid: true, count: pairs.length };
  }

  /**
   * Bir taşın masadaki mevcut bir pere işlenip işlenemeyeceğini (Lay-off) kontrol eder
   * @param {Tile} tile - İşlenmek istenen taş
   * @param {Array<Tile>} tableMeld - Masada açılmış olan per
   * @param {Object} okeyInfo
   * @returns {{ canLayOff: boolean, position: 'start'|'end'|'set', newMeld?: Array<Tile> }}
   */
  static canLayOffTile(tile, tableMeld, okeyInfo) {
    if (!tile || !tableMeld || tableMeld.length < 3) return { canLayOff: false };

    // 1. Başına eklemeyi dene (Run için)
    const atStart = [tile, ...tableMeld];
    if (this.validateRun(atStart, okeyInfo).valid) {
      return { canLayOff: true, position: 'start', newMeld: atStart };
    }

    // 2. Sonuna eklemeyi dene (Run için)
    const atEnd = [...tableMeld, tile];
    if (this.validateRun(atEnd, okeyInfo).valid) {
      return { canLayOff: true, position: 'end', newMeld: atEnd };
    }

    // 3. Kümeye eklemeyi dene (Set için, 3 taştan 4 taşa çıkarma)
    if (tableMeld.length === 3) {
      const setCandidate = [...tableMeld, tile];
      if (this.validateSet(setCandidate, okeyInfo).valid) {
        return { canLayOff: true, position: 'set', newMeld: setCandidate };
      }
    }

    return { canLayOff: false };
  }

  /**
   * Masadaki bir perde Okey kullanılmışsa ve oyuncu o Okey'in yerine geçen
   * asıl taşa sahipse Okey'i çalabilir mi?
   * @param {Tile} playerTile
   * @param {Array<Tile>} tableMeld
   * @param {Object} okeyInfo
   * @returns {{ canSteal: boolean, okeyTile?: Tile, meldIndex?: number, tileIndex?: number }}
   */
  static canStealOkey(playerTile, tableMeld, okeyInfo) {
    if (!playerTile || playerTile.isOkey) return { canSteal: false };

    for (let i = 0; i < tableMeld.length; i++) {
      const t = tableMeld[i];
      if (t.isOkey) {
        // Bu okeyin yerine playerTile koyulduğunda per hâlâ geçerli mi?
        const testMeld = [...tableMeld];
        testMeld[i] = playerTile;
        if (this.validateMeld(testMeld, okeyInfo).valid) {
          return { canSteal: true, okeyTile: t, tileIndex: i };
        }
      }
    }

    return { canSteal: false };
  }

  /**
   * Atılan bir taş "işlek" mi? (Masadaki herhangi bir pere işlenebiliyor mu?)
   * İşlek taş atan oyuncu cezalı modda ceza puanı yer.
   * @param {Tile} discardedTile
   * @param {Array<Array<Tile>>} allTableMelds
   * @param {Object} okeyInfo
   */
  static isTilePlayableOnTable(discardedTile, allTableMelds, okeyInfo) {
    if (!discardedTile || !allTableMelds) return false;
    for (const meld of allTableMelds) {
      if (this.canLayOffTile(discardedTile, meld, okeyInfo).canLayOff) {
        return true;
      }
    }
    return false;
  }

  /**
   * Düz Okey için 14 taşın tamamen kurala uygun perlere (seri veya set) ayrılıp ayrılamadığını denetler.
   * Kurallar: Her per en az 3 taş olmalı, 14 taşın tamamı perlere dahil olmalı (hiç boşta taş kalamaz).
   * 11-12-13-1 ve 12-13-1 serileri geçerlidir, 13-1-2 geçersizdir.
   * @param {Array<Tile>} tiles14 - 14 adet taş
   * @param {Object} okeyInfo
   * @returns {Array<Array<Tile>>|null} Başarılıysa oluşan perler listesi, değilse null
   */
  static canPartitionIntoMelds(tiles14, okeyInfo) {
    if (!tiles14 || tiles14.length !== 14) return null;
    const n = 14;
    const melds = [];

    // 1. Aday Gruplar (Set - Aynı sayı farklı renk)
    for (let v = 1; v <= 13; v++) {
      const matchIdxs = [];
      const okeyIdxs = [];
      for (let i = 0; i < n; i++) {
        if (tiles14[i].isOkey) okeyIdxs.push(i);
        else if (tiles14[i].getEffectiveValue(okeyInfo) === v) matchIdxs.push(i);
      }
      const pool = [...matchIdxs, ...okeyIdxs];
      if (pool.length >= 3) {
        const checkSetSize = (len) => {
          const recurse = (start, curr) => {
            if (curr.length === len) {
              const colors = new Set();
              let valid = true;
              for (const idx of curr) {
                const t = tiles14[idx];
                if (!t.isOkey) {
                  const c = t.getEffectiveColor(okeyInfo);
                  if (colors.has(c)) { valid = false; break; }
                  colors.add(c);
                }
              }
              if (valid) {
                melds.push({
                  type: 'set',
                  indices: [...curr],
                  tiles: curr.map(idx => tiles14[idx]),
                  mask: curr.reduce((m, idx) => m | (1 << idx), 0)
                });
              }
              return;
            }
            for (let i = start; i < pool.length; i++) {
              curr.push(pool[i]);
              recurse(i + 1, curr);
              curr.pop();
            }
          };
          recurse(0, []);
        };
        checkSetSize(3);
        if (pool.length >= 4) checkSetSize(4);
      }
    }

    // 2. Aday Seriler (Run - Aynı renk ardışık, 11-12-13-1 dahil, 13-1-2 hariç)
    const colors = ['red', 'blue', 'black', 'yellow'];
    for (const color of colors) {
      const colorIdxs = [];
      const okeyIdxs = [];
      for (let i = 0; i < n; i++) {
        if (tiles14[i].isOkey) okeyIdxs.push(i);
        else if (tiles14[i].getEffectiveColor(okeyInfo) === color) colorIdxs.push(i);
      }
      const pool = [...colorIdxs, ...okeyIdxs];
      if (pool.length >= 3) {
        const matchRun = (requiredValues) => {
          const len = requiredValues.length;
          const findCombo = (step, usedMask, combo) => {
            if (step === len) {
              melds.push({
                type: 'run',
                indices: [...combo],
                tiles: combo.map(idx => tiles14[idx]),
                mask: usedMask
              });
              return;
            }
            const neededVal = requiredValues[step];
            // Öncelik gerçek renkli taşa
            for (const idx of colorIdxs) {
              if (!(usedMask & (1 << idx)) && tiles14[idx].getEffectiveValue(okeyInfo) === neededVal) {
                combo.push(idx);
                findCombo(step + 1, usedMask | (1 << idx), combo);
                combo.pop();
              }
            }
            // Okey wildcard
            for (const idx of okeyIdxs) {
              if (!(usedMask & (1 << idx))) {
                combo.push(idx);
                findCombo(step + 1, usedMask | (1 << idx), combo);
                combo.pop();
              }
            }
          };
          findCombo(0, 0, []);
        };

        for (let len = 3; len <= Math.min(pool.length, 14); len++) {
          // Normal seriler: 1..14-len
          for (let startVal = 1; startVal <= 14 - len; startVal++) {
            const req = [];
            for (let k = 0; k < len; k++) req.push(startVal + k);
            matchRun(req);
          }
          // 13'ten sonra 1 gelen özel seri (15-len..13, 1)
          if (15 - len >= 1 && 15 - len <= 12) {
            const startVal = 15 - len;
            const req = [];
            for (let k = 0; k < len - 1; k++) req.push(startVal + k);
            req.push(1);
            matchRun(req);
          }
        }
      }
    }

    // Maskelere göre tekilleştir
    const uniqueMelds = [];
    const seenMasks = new Set();
    for (const m of melds) {
      if (!seenMasks.has(m.mask)) {
        seenMasks.add(m.mask);
        uniqueMelds.push(m);
      }
    }

    // Tam 14 taşı kapsayan ayrışımı bul (Exact Cover)
    const targetMask = (1 << 14) - 1;
    const solve = (startMeldIdx, currentMask, chosen) => {
      if (currentMask === targetMask) {
        return chosen.map(m => m.tiles);
      }
      for (let i = startMeldIdx; i < uniqueMelds.length; i++) {
        const m = uniqueMelds[i];
        if ((currentMask & m.mask) === 0) {
          const res = solve(i + 1, currentMask | m.mask, [...chosen, m]);
          if (res) return res;
        }
      }
      return null;
    };

    return solve(0, 0, []);
  }

  /**
   * Düz Okey için 14 taşın tam 7 çift (Double) oluşturup oluşturmadığını denetler.
   * Okey taşları eksik çiftlerin tamamlayıcısı olarak kullanılır.
   * @param {Array<Tile>} tiles14
   * @param {Object} okeyInfo
   * @returns {Array<Array<Tile>>|null}
   */
  static canFormSevenPairs(tiles14, okeyInfo) {
    if (!tiles14 || tiles14.length !== 14) return null;

    const okeys = [];
    const regulars = [];
    for (const t of tiles14) {
      if (t.isOkey) okeys.push(t);
      else regulars.push(t);
    }

    // Normal taşları (color_value) bazında grupla
    const groups = new Map();
    for (const t of regulars) {
      const key = `${t.getEffectiveColor(okeyInfo)}_${t.getEffectiveValue(okeyInfo)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }

    const pairs = [];
    const unmatched = [];

    for (const list of groups.values()) {
      while (list.length >= 2) {
        pairs.push([list.pop(), list.pop()]);
      }
      if (list.length === 1) {
        unmatched.push(list.pop());
      }
    }

    // Tek kalan taşları Okey ile eşle
    const okeyPool = [...okeys];
    while (unmatched.length > 0 && okeyPool.length > 0) {
      pairs.push([unmatched.pop(), okeyPool.pop()]);
    }

    // Kalan Okeyleri kendi aralarında eşle
    while (okeyPool.length >= 2) {
      pairs.push([okeyPool.pop(), okeyPool.pop()]);
    }

    if (unmatched.length === 0 && okeyPool.length === 0 && pairs.length === 7) {
      return pairs;
    }

    return null;
  }

  /**
   * Düz Okey elinin bitip bitemeyeceğini kontrol eder.
   * Oyuncu elinde 15 taş varsa, bir taş yere atılarak kalan 14 taşın per veya çift olup olmadığına bakar.
   * Oyuncu elinde 14 taş varsa, doğrudan o 14 taşın per/çift durumunu değerlendirir.
   * @param {Array<Tile>} hand - 14 veya 15 taş
   * @param {Object} okeyInfo
   * @param {string|null} [candidateDiscardId=null] - Öncelikli atılacak taş ID'si
   * @returns {{ canFinish: boolean, finishType: 'normal'|'okey'|'double'|'double_okey', discardTile: Tile|null, melds: Array, isDouble: boolean }}
   */
  static checkDuzOkeyWinningHand(hand, okeyInfo, candidateDiscardId = null) {
    if (!hand || (hand.length !== 14 && hand.length !== 15)) {
      return { canFinish: false, finishType: 'normal', discardTile: null, melds: [], isDouble: false };
    }

    // 14 taş kontrolü (henüz 15. taş çekilmeden veya çekilme anında durum tespiti için)
    if (hand.length === 14) {
      const pairRes = this.canFormSevenPairs(hand, okeyInfo);
      if (pairRes) {
        return { canFinish: true, finishType: 'double', discardTile: null, melds: pairRes, isDouble: true };
      }
      const meldRes = this.canPartitionIntoMelds(hand, okeyInfo);
      if (meldRes) {
        return { canFinish: true, finishType: 'normal', discardTile: null, melds: meldRes, isDouble: false };
      }
      return { canFinish: false, finishType: 'normal', discardTile: null, melds: [], isDouble: false };
    }

    // 15 taş kontrolü: Bir taşı ortaya atarak kalan 14 taşla bitme
    const candidateIndices = [];
    if (candidateDiscardId) {
      const idx = hand.findIndex(t => t.id === candidateDiscardId);
      if (idx !== -1) candidateIndices.push(idx);
    }
    // Okey atarak bitme daha yüksek ödüllü olduğu için Okeyleri önce dene
    for (let i = 0; i < hand.length; i++) {
      if (hand[i].isOkey && !candidateIndices.includes(i)) candidateIndices.push(i);
    }
    // Geriye kalan diğer tüm taşları dene
    for (let i = 0; i < hand.length; i++) {
      if (!candidateIndices.includes(i)) candidateIndices.push(i);
    }

    for (const discardIdx of candidateIndices) {
      const discardCandidate = hand[discardIdx];
      const remaining14 = hand.filter((_, idx) => idx !== discardIdx);

      // Önce Çift kontrolü
      const pairs = this.canFormSevenPairs(remaining14, okeyInfo);
      if (pairs) {
        const isOkeyDiscard = discardCandidate.isOkey;
        return {
          canFinish: true,
          finishType: isOkeyDiscard ? 'double_okey' : 'double',
          discardTile: discardCandidate,
          melds: pairs,
          isDouble: true
        };
      }

      // Sonra Per kontrolü
      const melds = this.canPartitionIntoMelds(remaining14, okeyInfo);
      if (melds) {
        const isOkeyDiscard = discardCandidate.isOkey;
        return {
          canFinish: true,
          finishType: isOkeyDiscard ? 'okey' : 'normal',
          discardTile: discardCandidate,
          melds,
          isDouble: false
        };
      }
    }

    return { canFinish: false, finishType: 'normal', discardTile: null, melds: [], isDouble: false };
  }
}
