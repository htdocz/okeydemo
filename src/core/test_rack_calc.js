import { MeldValidator } from './MeldValidator.js';
import { Tile } from './Tile.js';
import { BotAI } from './BotAI.js';
import assert from 'assert';

console.log('=== TEST 1: Okey Konumuna Göre Per Puanı Değişimi ===');
// Okey taşı: Kırmızı 11 olsun (Gösterge Kırmızı 10)
const okeyInfo = {
  indicator: new Tile({ id: 'ind', color: 'red', value: 10 }),
  color: 'red',
  value: 11
};

// Durum A: Kırmızı 9, Kırmızı 10, Okey (Okey 11 yerine geçiyor)
// Puan: 9 + 10 + 11 = 30
const okeyTile = new Tile({ id: 'okey', color: 'red', value: 11 });
okeyTile.isOkey = true;
const red9 = new Tile({ id: 'r9', color: 'red', value: 9 });
const red10 = new Tile({ id: 'r10', color: 'red', value: 10 });

const runA = [red9, red10, okeyTile];
const resA = MeldValidator.validateMeld(runA, okeyInfo, true);
assert.strictEqual(resA.valid, true);
assert.strictEqual(resA.points, 30, 'Okey sonda iken puan 30 olmalı');
console.log('✓ Durum A (9-10-Okey[11]):', resA.points, 'Puan');

// Durum B: Okey, Kırmızı 12, Kırmızı 13 (Okey 11 yerine başta)
// Puan: 11 + 12 + 13 = 36
const red12 = new Tile({ id: 'r12', color: 'red', value: 12 });
const red13 = new Tile({ id: 'r13', color: 'red', value: 13 });
const runB = [okeyTile, red12, red13];
const resB = MeldValidator.validateMeld(runB, okeyInfo, true);
assert.strictEqual(resB.valid, true);
assert.strictEqual(resB.points, 36, 'Okey başta iken puan 36 olmalı');
console.log('✓ Durum B (Okey[11]-12-13):', resB.points, 'Puan');

// Durum C: Kırmızı 10, Okey, Kırmızı 12 (Okey ortada)
// Puan: 10 + 11 + 12 = 33
const runC = [red10, okeyTile, red12];
const resC = MeldValidator.validateMeld(runC, okeyInfo, true);
assert.strictEqual(resC.valid, true);
assert.strictEqual(resC.points, 33, 'Okey ortada iken puan 33 olmalı');
console.log('✓ Durum C (10-Okey[11]-12):', resC.points, 'Puan');

console.log('\n=== TEST 2: BotAI findBestMelds Sıralama Kontrolü ===');
const bot = new BotAI(1, 'TestBot');
const hand = [
  new Tile({ id: 'b5', color: 'blue', value: 5 }),
  new Tile({ id: 'b6', color: 'blue', value: 6 }),
  new Tile({ id: 'b7', color: 'blue', value: 7 }),
  new Tile({ id: 'k10', color: 'black', value: 10 }),
  new Tile({ id: 'y10', color: 'yellow', value: 10 }),
  new Tile({ id: 'r10', color: 'red', value: 10 }),
  new Tile({ id: 'r2', color: 'red', value: 2 }),
  new Tile({ id: 'b1', color: 'blue', value: 1 })
];

const best = bot.findBestMelds(hand, okeyInfo);
assert.strictEqual(best.melds.length, 2, '2 per bulunmalı');
assert.strictEqual(best.totalPoints, 48, 'Mavi 5-6-7 (18) + 10-10-10 (30) = 48 Puan olmalı');
assert.strictEqual(best.unusedTiles.length, 2, '2 kullanılmayan taş olmalı');
console.log('✓ findBestMelds test sonucu: Toplam Puan:', best.totalPoints, 'Per Sayısı:', best.melds.length);

console.log('\n=== TÜM TESTLER BAŞARIYLA GEÇTİ! ===');
