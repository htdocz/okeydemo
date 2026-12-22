/**
 * 101 Okey Core Engine - Deck & Dealing Manager
 * 106 taşlık deste, kriptografik yüksek kaliteli karıştırma, gösterge ve Okey belirleme,
 * gerçek masa round-robin taş dağıtımı.
 */

import { Tile, COLORS } from './Tile.js';

// Kriptografik Rastgele Sayı Üretici (Modulo Bias Korumalı)
function secureRandomInt(max) {
  if (max <= 0) return 0;
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    const uintArray = new Uint32Array(1);
    const maxUint = 0xffffffff;
    const limit = maxUint - (maxUint % max);
    let rand;
    do {
      globalThis.crypto.getRandomValues(uintArray);
      rand = uintArray[0];
    } while (rand >= limit);
    return rand % max;
  }
  return Math.floor(Math.random() * max);
}

export class Deck {
  constructor() {
    this.tiles = [];
    this.drawPile = [];
    this.indicatorTile = null;
    this.okeyInfo = null; // { color, value }
    this.init();
  }

  /**
   * 106 taşı oluşturur
   */
  init() {
    this.tiles = [];
    // 4 renk x 13 sayı x 2 kopya = 104 taş
    for (const color of COLORS) {
      for (let value = 1; value <= 13; value++) {
        this.tiles.push(new Tile({ id: `${color}-${value}-1`, color, value }));
        this.tiles.push(new Tile({ id: `${color}-${value}-2`, color, value }));
      }
    }
    // 2 Sahte Okey
    this.tiles.push(new Tile({ id: 'fake-1', color: 'special', value: 0, isFakeJoker: true }));
    this.tiles.push(new Tile({ id: 'fake-2', color: 'special', value: 0, isFakeJoker: true }));
  }

  /**
   * Desteyi çok aşamalı Fisher-Yates algoritması ile tamamen rastgele karıştırır
   */
  shuffle() {
    const n = this.tiles.length;
    // Kümelenmeyi ve yapay dizilimleri önlemek için 5 geçişli karıştırma
    for (let pass = 0; pass < 5; pass++) {
      for (let i = n - 1; i > 0; i--) {
        const j = secureRandomInt(i + 1);
        const temp = this.tiles[i];
        this.tiles[i] = this.tiles[j];
        this.tiles[j] = temp;
      }
    }
  }

  /**
   * Deste içerisinden tamamen rastgele bir gösterge açar ve Okey taşını belirler
   */
  determineOkeyAndIndicator() {
    // 106 taş arasından tamamen rastgele gösterge seç (Sahte okey gösterge olamaz)
    const validIndices = [];
    for (let i = 0; i < this.tiles.length; i++) {
      if (!this.tiles[i].isFakeJoker) {
        validIndices.push(i);
      }
    }
    const chosenIndex = validIndices[secureRandomInt(validIndices.length)];
    this.indicatorTile = this.tiles.splice(chosenIndex, 1)[0];

    // Okey: Gösterge ile aynı renk, 1 fazlası (13 ise 1)
    const okeyValue = (this.indicatorTile.value % 13) + 1;
    this.okeyInfo = {
      color: this.indicatorTile.color,
      value: okeyValue
    };

    // Destede okey olan taşları işaretle
    for (const tile of this.tiles) {
      if (!tile.isFakeJoker && tile.color === this.okeyInfo.color && tile.value === this.okeyInfo.value) {
        tile.isOkey = true;
      }
    }
  }

  /**
   * 4 oyuncuya taşları gerçek masa usulü (paketler halinde round-robin) dağıtır
   * @param {number} firstPlayerIndex - İlk başlayacak oyuncu (0..3)
   * @param {boolean} isDuzOkey - Düz okey mi?
   * @returns {Array<Array<Tile>>} 4 oyuncunun elleri
   */
  deal(firstPlayerIndex = 0, isDuzOkey = false) {
    this.init();
    this.shuffle();
    this.determineOkeyAndIndicator();

    const hands = [[], [], [], []];
    const targetCounts = [
      isDuzOkey ? 14 : 21,
      isDuzOkey ? 14 : 21,
      isDuzOkey ? 14 : 21,
      isDuzOkey ? 14 : 21
    ];
    targetCounts[firstPlayerIndex] += 1;

    // Gerçek masadaki gibi 5'erli paketler halinde round-robin dağıtım
    // Böylece tek bir blok kesilmez, her oyuncu destenin farklı noktalarından karışık taşlar alır
    const packetSizes = isDuzOkey ? [5, 5, 4] : [5, 5, 5, 5, 2];

    for (const packet of packetSizes) {
      for (let p = 0; p < 4; p++) {
        const needed = targetCounts[p] - hands[p].length;
        const give = Math.min(packet, needed);
        for (let g = 0; g < give && this.tiles.length > 0; g++) {
          hands[p].push(this.tiles.shift());
        }
      }
    }

    // Tamamlayıcı kontrol
    for (let p = 0; p < 4; p++) {
      while (hands[p].length < targetCounts[p] && this.tiles.length > 0) {
        hands[p].push(this.tiles.shift());
      }
    }

    // Kalan taşlar çekme destesi olur
    this.drawPile = this.tiles;
    this.tiles = [];

    return hands;
  }

  /**
   * Desteden taş çeker
   * @returns {Tile|null}
   */
  draw() {
    if (this.drawPile.length === 0) {
      return null;
    }
    return this.drawPile.shift();
  }

  get remainingCount() {
    return this.drawPile.length;
  }
}
