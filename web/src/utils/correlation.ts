/** One UUID per client session, sent on every request as `X-Correlation-ID`. */

import {STORAGE_KEYS} from './constants';
import {getItem, setItem} from './storage';

const UUID_BYTES = 16;
const BYTE_VALUES = 256;
const VERSION_BYTE = 6;
const VARIANT_BYTE = 8;
const VERSION_MASK = 0x0f;
const VERSION_4 = 0x40;
const VARIANT_MASK = 0x3f;
const VARIANT_RFC4122 = 0x80;

const UUID_GROUPING = /^(.{8})(.{4})(.{4})(.{4})(.{12})$/;

/** UUID v4. `crypto.randomUUID` is missing on plain-http LAN origins, hence the fallbacks. */
export function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(UUID_BYTES);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * BYTE_VALUES);
    }
  }

  bytes[VERSION_BYTE] = ((bytes[VERSION_BYTE] ?? 0) & VERSION_MASK) | VERSION_4;
  bytes[VARIANT_BYTE] = ((bytes[VARIANT_BYTE] ?? 0) & VARIANT_MASK) | VARIANT_RFC4122;

  const HEX = 16;
  const PAIR = 2;
  const hex = Array.from(bytes, byte => byte.toString(HEX).padStart(PAIR, '0')).join('');
  return hex.replace(UUID_GROUPING, '$1-$2-$3-$4-$5');
}

let cached: string | null = null;

/** Minted once and persisted, so a reload keeps the same ID. */
export function getCorrelationId(): string {
  if (cached !== null) {
    return cached;
  }

  const stored = getItem(STORAGE_KEYS.CORRELATION_ID);
  if (stored !== null && stored !== '') {
    cached = stored;
    return cached;
  }

  cached = uuid();
  setItem(STORAGE_KEYS.CORRELATION_ID, cached);
  return cached;
}
