import { Scoreboard } from './Scoreboard.js';
import assert from 'assert';

console.log('=== TEST 1: Draw (Berabere) Skorboard Kontrolü ===');
const sb = new Scoreboard({
  totalRounds: 5,
  gameType: 'duz',
  isEsli: false,
  players: [
    { name: 'Ahmet' },
    { name: 'Mehmet' },
    { name: 'Ayşe' },
    { name: 'Fatma' }
  ]
});

const drawRes = sb.calculateRoundEnd({
  winnerIndex: -1,
  finishType: 'draw'
});

assert.strictEqual(drawRes.isDraw, true, 'isDraw true olmalı');
assert.strictEqual(drawRes.winnerIndex, -1, 'winnerIndex -1 olmalı');
assert.strictEqual(drawRes.winnerName, null, 'winnerName null olmalı');
assert.deepStrictEqual(drawRes.roundScores, [0, 0, 0, 0], 'Beraberlikte puan kaybı 0 olmalı');
console.log('✓ Berabere durumu başarıyla test edildi:', drawRes);

console.log('\n=== TEST 2: Eşli Düz Okey Puanlama Kontrolü ===');
const sbEsli = new Scoreboard({
  totalRounds: 5,
  gameType: 'duz',
  isEsli: true,
  playerNames: ['Siz', 'Rakip 1', 'Eşiniz', 'Rakip 2']
});

// Oyuncu 0 (Siz) normal bitiyor. Eşi (Oyuncu 2) ve kendisi puan kaybetmemeli.
// Rakipler (1 ve 3) 2'şer puan kaybetmeli.
const winRes = sbEsli.calculateRoundEnd({
  winnerIndex: 0,
  finishType: 'normal'
});

assert.strictEqual(winRes.isDraw, false);
assert.strictEqual(winRes.winnerIndex, 0);
assert.strictEqual(winRes.winnerName, 'Siz');
assert.strictEqual(winRes.roundScores[0], 0, 'Kazanan puan kaybetmez');
assert.strictEqual(winRes.roundScores[2], 0, 'Kazananın eşi puan kaybetmez');
assert.strictEqual(winRes.roundScores[1], -2, 'Rakip 1 2 puan kaybeder');
assert.strictEqual(winRes.roundScores[3], -2, 'Rakip 2 2 puan kaybeder');
assert(Array.isArray(winRes.teamScores), 'teamScores mevcut olmalı');
console.log('✓ Eşli Düz Okey puanlaması ve takım skorları başarıyla test edildi:', winRes);

console.log('\n=== TÜM TESTLER BAŞARIYLA GEÇTİ! ===');
