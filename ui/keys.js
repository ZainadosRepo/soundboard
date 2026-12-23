// Keys that play tiles. Pure: no DOM, tested with node --test.

/// The top-row digits by position, so they work on layouts where they need Shift (AZERTY).
export function tileKey(e) {
  return /^Digit\d$/.test(e.code) ? e.code.slice(5) : e.key;
}

/// Tile keys that are down, matched by physical key: Shift changes `key` between press and
/// release, and a release must count even with Ctrl held or a dialog open by then.
export class HeldKeys {
  #down = new Map();

  press(e) {
    const key = tileKey(e);
    this.#down.set(e.code || e.key, key);
    return key;
  }

  /// The tile key this release ends, or undefined.
  release(e) {
    const code = e.code || e.key;
    const key = this.#down.get(code);
    this.#down.delete(code);
    return key;
  }

  /// Ends every press, for when releases can no longer be seen.
  releaseAll() {
    const keys = [...this.#down.values()];
    this.#down.clear();
    return keys;
  }
}
