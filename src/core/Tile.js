/**
 * 101 Okey Core Engine - Tile Model
 * Her bir taşın renk, değer ve Okey/Sahte Okey durumunu modeller.
 */

export const COLORS = ['red', 'blue', 'black', 'yellow'];
export const COLOR_NAMES_TR = {
  red: 'Kırmızı',
  blue: 'Mavi',
  black: 'Siyah',
  yellow: 'Sarı',
  special: 'Sahte'
};

export class Tile {
  /**
   * @param {Object} options
   * @param {string} options.id - Benzersiz ID (örn: 'red-7-1', 'fake-1')
   * @param {string} options.color - 'red' | 'blue' | 'black' | 'yellow' | 'special'
   * @param {number} options.value - 1..13 (Sahte okey için 0)
   * @param {boolean} [options.isFakeJoker=false] - Sahte okey mi?
   */
  constructor({ id, color, value, isFakeJoker = false }) {
    this.id = id;
    this.color = color;
    this.value = value;
    this.isFakeJoker = isFakeJoker;
    this.isOkey = false; // Gösterge belirlendikten sonra güncellenir
  }

  /**
   * Okey taşının temsil ettiği asıl renk ve değeri sahte okeye aktarır
   */
  getEffectiveColor(okeyTile) {
    if (this.isFakeJoker && okeyTile) {
      return okeyTile.color;
    }
    return this.color;
  }

  getEffectiveValue(okeyTile) {
    if (this.isFakeJoker && okeyTile) {
      return okeyTile.value;
    }
    return this.value;
  }

  /**
   * 101 Okey el açma puanı
   */
  getPoints(okeyTile) {
    if (this.isOkey && okeyTile) {
      return okeyTile.value;
    }
    if (this.isFakeJoker && okeyTile) {
      return okeyTile.value;
    }
    return this.value;
  }

  /**
   * Başka bir taşla aynı değer ve renkte mi?
   */
  matches(other, okeyTile = null) {
    if (!other) return false;
    const c1 = this.getEffectiveColor(okeyTile);
    const v1 = this.getEffectiveValue(okeyTile);
    const c2 = other.getEffectiveColor(okeyTile);
    const v2 = other.getEffectiveValue(okeyTile);
    return c1 === c2 && v1 === v2;
  }

  clone() {
    const t = new Tile({
      id: this.id,
      color: this.color,
      value: this.value,
      isFakeJoker: this.isFakeJoker
    });
    t.isOkey = this.isOkey;
    return t;
  }

  toJSON() {
    return {
      id: this.id,
      color: this.color,
      value: this.value,
      isFakeJoker: this.isFakeJoker,
      isOkey: this.isOkey
    };
  }
}
