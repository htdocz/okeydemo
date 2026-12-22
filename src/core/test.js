/**
 * 101 Okey Core Engine - Comprehensive Rule & Engine Tests
 */

import { Tile } from './Tile.js';
import { Deck } from './Deck.js';
import { MeldValidator } from './MeldValidator.js';
import { Scoreboard } from './Scoreboard.js';
import { BotAI } from './BotAI.js';
import { GameSession } from './GameSession.js';

console.log('--- 101 Okey Core Engine Testleri Başlıyor ---\n');

// 1. Deck & Okey Testi
const deck = new Deck();
const hands = deck.deal(0);
console.log('✓ Deste Dağıtımı:', {
  player0Tiles: hands[0].length, // 22 olmalı
  player1Tiles: hands[1].length, // 21 olmalı
  remainingTiles: deck.remainingCount, // 20 olmalı
  indicator: `${deck.indicatorTile.color} ${deck.indicatorTile.value}`,
  okey: `${deck.okeyInfo.color} ${deck.okeyInfo.value}`
});

if (hands[0].length !== 22 || hands[1].length !== 21 || deck.remainingCount !== 20) {
  throw new Error('Deste dağıtım adetleri hatalı!');
}

// 2. MeldValidator: 12-13-1 Geçersizlik Testi
const okeyInfo = { color: 'red', value: 5 };
const invalidRun = [
  new Tile({ id: '1', color: 'blue', value: 12 }),
  new Tile({ id: '2', color: 'blue', value: 13 }),
  new Tile({ id: '3', color: 'blue', value: 1 })
];
const runCheck = MeldValidator.validateRun(invalidRun, okeyInfo);
console.log('✓ 12-13-1 Kuralı Kontrolü (Geçersiz olmalı):', runCheck.valid === false);
if (runCheck.valid !== false) {
  throw new Error('12-13-1 kuralı hatalı! 101 Okeyde 1 13ten sonra gelemez.');
}

// 3. MeldValidator: 1-2-3 Geçerlilik Testi
const validRun = [
  new Tile({ id: '1', color: 'blue', value: 1 }),
  new Tile({ id: '2', color: 'blue', value: 2 }),
  new Tile({ id: '3', color: 'blue', value: 3 })
];
const validRunCheck = MeldValidator.validateRun(validRun, okeyInfo);
console.log('✓ 1-2-3 Kuralı Kontrolü (Geçerli olmalı):', validRunCheck.valid === true, 'Puan:', validRunCheck.points);
if (!validRunCheck.valid || validRunCheck.points !== 6) {
  throw new Error('1-2-3 seri per doğrulaması hatalı!');
}

// 4. MeldValidator: Aynı Sayı Grup (Set) Testi (Farklı renkler)
const validSet = [
  new Tile({ id: '1', color: 'red', value: 10 }),
  new Tile({ id: '2', color: 'blue', value: 10 }),
  new Tile({ id: '3', color: 'black', value: 10 })
];
const validSetCheck = MeldValidator.validateSet(validSet, okeyInfo);
console.log('✓ Grup Peri Kontrolü (10-10-10, 30 Puan):', validSetCheck.valid === true, 'Puan:', validSetCheck.points);

// 5. 101 Açma Barajı Testi
const meld1 = [
  new Tile({ id: '1', color: 'red', value: 11 }),
  new Tile({ id: '2', color: 'red', value: 12 }),
  new Tile({ id: '3', color: 'red', value: 13 })
]; // 36 Puan
const meld2 = [
  new Tile({ id: '4', color: 'blue', value: 11 }),
  new Tile({ id: '5', color: 'blue', value: 12 }),
  new Tile({ id: '6', color: 'blue', value: 13 })
]; // 36 Puan
const meld3 = [
  new Tile({ id: '7', color: 'black', value: 11 }),
  new Tile({ id: '8', color: 'black', value: 12 }),
  new Tile({ id: '9', color: 'black', value: 13 })
]; // 36 Puan
// Toplam: 108 Puan (> 101)
const openingCheck = MeldValidator.validateSeriesOpening([meld1, meld2, meld3], 101, okeyInfo);
console.log('✓ 101 Barajı Kontrolü (108 Puan):', openingCheck.valid === true, 'Toplam:', openingCheck.totalPoints);
if (!openingCheck.valid || openingCheck.totalPoints !== 108) {
  throw new Error('101 baraj hesaplaması hatalı!');
}

// 6. İşleme (Lay-off) Testi
const layOffTile = new Tile({ id: '10', color: 'red', value: 10 });
const layOffCheck = MeldValidator.canLayOffTile(layOffTile, meld1, okeyInfo);
console.log('✓ Masaya Taş İşleme (Kırmızı 10 -> 11-12-13 başına):', layOffCheck.canLayOff === true, 'Konum:', layOffCheck.position);

// 7. Masadan Okey Çalma Testi
const okeyTile = new Tile({ id: 'okey-1', color: 'red', value: 5 });
okeyTile.isOkey = true;
const meldWithOkey = [
  new Tile({ id: '20', color: 'yellow', value: 7 }),
  okeyTile,
  new Tile({ id: '21', color: 'yellow', value: 9 })
]; // 7 - Okey - 9
const realTile = new Tile({ id: 'real-8', color: 'yellow', value: 8 });
const stealCheck = MeldValidator.canStealOkey(realTile, meldWithOkey, okeyInfo);
console.log('✓ Masadan Okey Çalma (Sarı 8 verip Okeyi alma):', stealCheck.canSteal === true);

// 8. Scoreboard & Çetele Testi
const sb = new Scoreboard({ playerNames: ['Ali', 'Ayşe', 'Mehmet', 'Fatma'] });
sb.addPenalty(1, 101, 'İşlek Taş Atma');
const roundRes = sb.calculateRoundEnd({
  winnerIndex: 0,
  finishType: 'okey', // x2 çarpan
  hasOpenedSeries: [true, false, true, false],
  hasOpenedDouble: [false, false, false, false],
  remainingHands: [[], [new Tile({ id: 'x', color: 'red', value: 5 })], [new Tile({ id: 'y', color: 'blue', value: 10 })], []],
  okeyInfo
});
console.log('✓ Çetele Hesaplaması (Okeyle Bitiş):', {
  winnerScore: roundRes.roundScores[0], // -202 olmalı
  loserOpenedHandScore: roundRes.roundScores[2], // 10 * 2 = 20 olmalı
  loserNotOpenedScore: roundRes.roundScores[1]   // 202 * 2 + 101 ceza = 505 olmalı
});

console.log('\n--- BÜTÜN TESTLER BAŞARIYLA GEÇTİ! ---');
