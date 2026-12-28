/**
 * 101 Okey Core Engine - Scoreboard & Penalty Manager (Çetele)
 * El sonu skorları, cezalar, katlamalar, çarpanlar ve çoklu el çetelesi.
 */

export class Scoreboard {
  /**
   * @param {Object} options
   * @param {Array<string>} options.playerNames - 4 oyuncunun isimleri
   * @param {boolean} [options.isEsli=false] - Eşli oyun modu (1-3 ve 2-4)
   * @param {number} [options.totalRounds=5] - Toplam oynanacak el sayısı
   * @param {'101'|'duz'} [options.gameType='101'] - Oyun türü
   */
  constructor({ playerNames = ['Oyuncu', 'Adam', 'Denise', 'Yasmin'], isEsli = false, totalRounds = 5, gameType = '101' } = {}) {
    this.playerNames = playerNames;
    this.isEsli = isEsli;
    this.totalRounds = totalRounds;
    this.gameType = gameType;
    this.currentRound = 1;

    // Her elin sonuçları
    // roundHistory: [{ round: 1, scores: [p1, p2, p3, p4], penalties: [..], notes: '...' }]
    this.roundHistory = [];

    // Kümülatif puanlar:
    // 101 Okey'de 0'dan başlar (amaç en az ceza puanı almak)
    // Düz Okey'de 20 puandan başlar (puanlar düşer, 0'a inen kaybeder)
    this.totalScores = this.gameType === 'duz' ? [20, 20, 20, 20] : [0, 0, 0, 0];

    // Bu el içindeki anlık cezalar
    this.currentRoundPenalties = [0, 0, 0, 0];
  }

  /**
   * Ceza ekler (işlek taş atma, yana okey atma vb.)
   * @param {number} playerIndex - 0..3
   * @param {number} points - Ceza puanı (genelde 101)
   * @param {string} reason - Ceza sebebi
   */
  addPenalty(playerIndex, points = 101, reason = 'Ceza') {
    if (playerIndex < 0 || playerIndex > 3) return;
    this.currentRoundPenalties[playerIndex] += points;
    return {
      playerIndex,
      playerName: this.playerNames[playerIndex],
      points,
      reason,
      currentTotalPenalty: this.currentRoundPenalties[playerIndex]
    };
  }

  /**
   * Gösterge puanını işler
   */
  recordIndicator(playerIndex) {
    if (this.gameType === 'duz') {
      // Düz Okey Kuralı: Gösterge yapıldığında diğer tüm oyunculardan anında 1 puan düşülür
      for (let p = 0; p < 4; p++) {
        if (p !== playerIndex) {
          this.currentRoundPenalties[p] -= 1;
        }
      }
      return {
        playerIndex,
        playerName: this.playerNames[playerIndex],
        points: -1,
        reason: 'Gösterge Yaptı (Rakiplerden 1 puan düştü)'
      };
    }

    // 101 Okey: Gösterge yapan oyuncudan 101 ceza düşülür (-101)
    this.currentRoundPenalties[playerIndex] -= 101;
    return {
      playerIndex,
      playerName: this.playerNames[playerIndex],
      points: -101,
      reason: 'Gösterge Yaptı'
    };
  }

  /**
   * El bittiğinde tur puanlarını hesaplar
   * @param {Object} finishData
   * @param {number} finishData.winnerIndex - Kazanan oyuncu (0..3)
   * @param {'normal'|'okey'|'double'|'hand'|'draw'} finishData.finishType - Bitiş türü
   * @param {Array<boolean>} finishData.hasOpenedSeries - Seri açtı mı?
   * @param {Array<boolean>} finishData.hasOpenedDouble - Çift açtı mı?
   * @param {Array<Array<Tile>>} finishData.remainingHands - Her oyuncunun elinde kalan taşlar
   * @param {Object} finishData.okeyInfo - Okey taş bilgisi
   */
  calculateRoundEnd({
    winnerIndex,
    finishType = 'normal',
    hasOpenedSeries = [false, false, false, false],
    hasOpenedDouble = [false, false, false, false],
    remainingHands = [[], [], [], []],
    okeyInfo = null
  }) {
    const roundScores = [0, 0, 0, 0];

    // ==========================================
    // KLASİK (DÜZ) OKEY PUANLAMA SİSTEMİ
    // ==========================================
    if (this.gameType === 'duz') {
      const isDraw = finishType === 'draw' || winnerIndex < 0;
      if (!isDraw) {
        // Düz Okey Puan Düşüşleri:
        // Normal Bitiş (Sıradan taşla bitme): Her rakipten 2 puan düşer.
        // Okey Atarak Bitiş (Yere okey atma): Her rakipten 4 puan düşer.
        // Çift Bitiş (7 çift ile bitme): Her rakipten 4 puan düşer.
        // Çift ve Okey Bitiş (Hem çift gidip hem okey atma): Her rakipten 8 puan düşer.
        let deduction = 2;
        if (finishType === 'okey' || finishType === 'double') {
          deduction = 4;
        } else if (finishType === 'double_okey') {
          deduction = 8;
        }

        const partnerIndex = (winnerIndex + 2) % 4;
        for (let p = 0; p < 4; p++) {
          if (p === winnerIndex || (this.isEsli && p === partnerIndex)) {
            roundScores[p] = this.currentRoundPenalties[p]; // Kazanan ve eşi puan kaybetmez
          } else {
            roundScores[p] = -deduction + this.currentRoundPenalties[p]; // Rakiplerden puan düşer
          }
        }
      } else {
        for (let p = 0; p < 4; p++) {
          roundScores[p] = this.currentRoundPenalties[p];
        }
      }

      // Kümülatif puanları güncelle (20'den aşağı düşer)
      for (let p = 0; p < 4; p++) {
        this.totalScores[p] = Math.max(0, this.totalScores[p] + roundScores[p]);
      }

      // Ortada taş bittiyse (draw) yine de en yüksek puanlı oyuncuyu kazanan belirle!
      let finalWinnerIndex = winnerIndex;
      const deckEmpty = finishType === 'draw';
      if (deckEmpty || finalWinnerIndex < 0) {
        let bestIdx = 0;
        for (let p = 1; p < 4; p++) {
          if (this.totalScores[p] > this.totalScores[bestIdx]) bestIdx = p;
        }
        finalWinnerIndex = bestIdx;
      }

      const roundResult = {
        round: this.currentRound,
        winnerIndex: finalWinnerIndex,
        winnerName: this.playerNames[finalWinnerIndex],
        isDraw: false,
        deckEmpty,
        finishType,
        multiplier: 1,
        roundScores,
        penalties: [...this.currentRoundPenalties],
        totalScores: [...this.totalScores],
        teamScores: this.isEsli ? [
          this.totalScores[0] + this.totalScores[2], // Takım 1 (P1 + P3)
          this.totalScores[1] + this.totalScores[3]  // Takım 2 (P2 + P4)
        ] : null
      };

      this.roundHistory.push(roundResult);
      this.currentRound++;
      this.currentRoundPenalties = [0, 0, 0, 0];
      return roundResult;
    }

    // ==========================================
    // 101 OKEY PUANLAMA SİSTEMİ
    // ==========================================
    let multiplier = 1;
    if (finishType === 'okey' || finishType === 'double' || finishType === 'hand') {
      multiplier = 2;
    }

    const handBreakdown = [0, 1, 2, 3].map(p => ({
      playerIndex: p,
      playerName: this.playerNames[p] || `Oyuncu ${p + 1}`,
      tileCount: (remainingHands[p] || []).length,
      rawHandPoints: 0,
      effectiveHandPoints: 0,
      hasOpenedSeries: !!hasOpenedSeries[p],
      hasOpenedDouble: !!hasOpenedDouble[p],
      neverOpened: !(hasOpenedSeries[p] || hasOpenedDouble[p]),
      inRoundPenalty: this.currentRoundPenalties[p] || 0,
      roundScore: 0,
      totalScore: 0
    }));

    if (finishType === 'draw') {
      // Ortada taş bitti: 101 Okey kuralına göre herkesin eli hesaplanır, en düşük puanlı oyuncu eli ve ödülü kazanır!
      for (let p = 0; p < 4; p++) {
        const hasOpened = hasOpenedSeries[p] || hasOpenedDouble[p];
        const tiles = remainingHands[p] || [];
        let rawSum = 0;
        let okeyPen = 0;
        for (const tile of tiles) {
          rawSum += typeof tile.getPoints === 'function' ? tile.getPoints(okeyInfo) : (tile.value || 0);
          if (tile.isOkey) okeyPen += 101;
        }
        if (!hasOpened) {
          // Elini hiç açamayan oyuncu: 202 ceza + elindeki okey cezası
          handBreakdown[p].rawHandPoints = rawSum;
          handBreakdown[p].effectiveHandPoints = 202 + okeyPen;
          roundScores[p] = 202 + okeyPen + this.currentRoundPenalties[p];
        } else {
          const basePoints = rawSum + okeyPen;
          const effPoints = hasOpenedDouble[p] ? (basePoints * 2) : basePoints;
          handBreakdown[p].rawHandPoints = basePoints;
          handBreakdown[p].effectiveHandPoints = effPoints;
          roundScores[p] = effPoints + this.currentRoundPenalties[p];
        }
      }
    } else {
      // Kazanan oyuncunun puanı
      let winnerBonus = -101 * multiplier;
      roundScores[winnerIndex] = winnerBonus + this.currentRoundPenalties[winnerIndex];
      handBreakdown[winnerIndex].rawHandPoints = 0;
      handBreakdown[winnerIndex].effectiveHandPoints = winnerBonus;

      // Kaybedenlerin puanı
      for (let p = 0; p < 4; p++) {
        if (p === winnerIndex) continue;

        const hasOpened = hasOpenedSeries[p] || hasOpenedDouble[p];
        const tiles = remainingHands[p] || [];
        let rawSum = 0;
        let okeyPen = 0;
        for (const tile of tiles) {
          rawSum += typeof tile.getPoints === 'function' ? tile.getPoints(okeyInfo) : (tile.value || 0);
          if (tile.isOkey) okeyPen += 101; // Okey saklayan ek 101 ceza
        }

        if (!hasOpened) {
          // Elini hiç açamayan oyuncu: 202 ceza (çarpanla 404)
          handBreakdown[p].rawHandPoints = rawSum;
          handBreakdown[p].effectiveHandPoints = 202 * multiplier;
          roundScores[p] = (202 * multiplier) + this.currentRoundPenalties[p];
        } else {
          // El açmış oyuncu: Kalan taşların toplamı (Çift açmışsa 2 katı!)
          const baseSum = rawSum + okeyPen;
          const doubleApplied = hasOpenedDouble[p] ? (baseSum * 2) : baseSum;
          const effSum = doubleApplied * multiplier;
          handBreakdown[p].rawHandPoints = baseSum;
          handBreakdown[p].effectiveHandPoints = effSum;
          roundScores[p] = effSum + this.currentRoundPenalties[p];
        }
      }
    }

    // Toplam puana ekle ve handBreakdown'ı güncelle
    for (let p = 0; p < 4; p++) {
      this.totalScores[p] += roundScores[p];
      handBreakdown[p].roundScore = roundScores[p];
      handBreakdown[p].totalScore = this.totalScores[p];
    }

    // Ortada taş bittiyse en düşük puanı alan (en az ceza yiyen) oyuncu kazanan ilan edilir ve ödülü alır!
    const deckEmpty = finishType === 'draw';
    let finalWinnerIndex = winnerIndex;
    if (deckEmpty || finalWinnerIndex < 0) {
      let bestIdx = 0;
      for (let p = 1; p < 4; p++) {
        if (
          roundScores[p] < roundScores[bestIdx] ||
          (roundScores[p] === roundScores[bestIdx] && this.totalScores[p] < this.totalScores[bestIdx]) ||
          (roundScores[p] === roundScores[bestIdx] && this.totalScores[p] === this.totalScores[bestIdx] && (remainingHands[p]?.length || 0) < (remainingHands[bestIdx]?.length || 0))
        ) {
          bestIdx = p;
        }
      }
      finalWinnerIndex = bestIdx;
    }

    const roundResult = {
      round: this.currentRound,
      winnerIndex: finalWinnerIndex,
      winnerName: this.playerNames[finalWinnerIndex],
      isDraw: false,
      deckEmpty,
      finishType,
      multiplier,
      roundScores,
      handBreakdown,
      penalties: [...this.currentRoundPenalties],
      totalScores: [...this.totalScores],
      teamScores: this.isEsli ? [
        this.totalScores[0] + this.totalScores[2], // Takım 1 (P1 + P3)
        this.totalScores[1] + this.totalScores[3]  // Takım 2 (P2 + P4)
      ] : null
    };

    this.roundHistory.push(roundResult);

    // Yeni tur hazırlığı
    this.currentRound++;
    this.currentRoundPenalties = [0, 0, 0, 0];

    return roundResult;
  }

  isGameOver() {
    if (this.gameType === 'duz') {
      // Düz Okeyde bir oyuncunun puanı 0'a inerse veya turlar biterse oyun biter
      return this.currentRound > this.totalRounds || this.totalScores.some(s => s <= 0);
    }
    return this.currentRound > this.totalRounds;
  }

  getOverallWinner() {
    if (this.gameType === 'duz') {
      if (this.isEsli) {
        const team1 = this.totalScores[0] + this.totalScores[2];
        const team2 = this.totalScores[1] + this.totalScores[3];
        const winnerTeam = team1 >= team2 ? `Takım 1 (${this.playerNames[0]} & ${this.playerNames[2]})` : `Takım 2 (${this.playerNames[1]} & ${this.playerNames[3]})`;
        return {
          winnerTeam,
          winnerIndex: team1 >= team2 ? 0 : 1,
          scores: [team1, team2],
          totalScores: [...this.totalScores]
        };
      }

      // Düz Okeyde en yüksek kalan puana sahip olan kazanır
      let maxScore = -Infinity;
      let winnerIndex = 0;
      for (let i = 0; i < 4; i++) {
        if (this.totalScores[i] > maxScore) {
          maxScore = this.totalScores[i];
          winnerIndex = i;
        }
      }
      return {
        winnerIndex,
        winnerName: this.playerNames[winnerIndex],
        score: maxScore,
        totalScores: [...this.totalScores]
      };
    }

    if (this.isEsli) {
      const team1 = this.totalScores[0] + this.totalScores[2];
      const team2 = this.totalScores[1] + this.totalScores[3];
      return {
        winnerTeam: team1 <= team2 ? `Takım 1 (${this.playerNames[0]} & ${this.playerNames[2]})` : `Takım 2 (${this.playerNames[1]} & ${this.playerNames[3]})`,
        scores: [team1, team2]
      };
    }

    let minScore = Infinity;
    let winnerIndex = 0;
    for (let i = 0; i < 4; i++) {
      if (this.totalScores[i] < minScore) {
        minScore = this.totalScores[i];
        winnerIndex = i;
      }
    }

    return {
      winnerIndex,
      winnerName: this.playerNames[winnerIndex],
      minScore,
      totalScores: [...this.totalScores]
    };
  }
}
