interface CryptoProvider {
  readonly randomUUID?: (() => string) | undefined;
  readonly getRandomValues?: ((array: Uint8Array) => Uint8Array) | undefined;
}

const MAX_ID_LENGTH = 100;
let fallbackCounter = 0;

function getCryptoProvider(): CryptoProvider | undefined {
  const root: { readonly crypto?: CryptoProvider | undefined } = globalThis;
  return root.crypto;
}

function fillFallbackBytes(bytes: Uint8Array): void {
  const crypto = getCryptoProvider();
  if (crypto?.getRandomValues !== undefined) {
    crypto.getRandomValues(bytes);
    return;
  }

  fallbackCounter = (fallbackCounter + 1) & 0xffff;
  const now = Date.now();
  for (let i = 0; i < bytes.length; i += 1) {
    const randByte = Math.floor(Math.random() * 256);
    const timeByte = Math.floor(now / Math.pow(256, i % 6)) & 0xff;
    const countByte =
      i === 0 ? fallbackCounter & 0xff : i === 1 ? (fallbackCounter >> 8) & 0xff : 0;
    bytes[i] = (randByte ^ timeByte ^ countByte) & 0xff;
  }
}

function generateUuidFallback(): string {
  const bytes = new Uint8Array(16);
  fillFallbackBytes(bytes);

  const b6 = bytes[6] ?? 0;
  const b8 = bytes[8] ?? 0;
  bytes[6] = (b6 & 0x0f) | 0x40;
  bytes[8] = (b8 & 0x3f) | 0x80;

  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    hex += byte.toString(16).padStart(2, '0');
    if (i === 3 || i === 5 || i === 7 || i === 9) {
      hex += '-';
    }
  }
  return hex;
}

/**
 * Generates an ID matching `[A-Za-z0-9_.-]` with length <= 100.
 * Uses `globalThis.crypto.randomUUID` when available, with a pure JS fallback.
 */
export function newId(prefix?: string): string {
  const crypto = getCryptoProvider();
  const rawUuid = crypto?.randomUUID !== undefined ? crypto.randomUUID() : generateUuidFallback();

  if (prefix === undefined || prefix.length === 0) {
    return rawUuid.slice(0, MAX_ID_LENGTH);
  }

  const sanitizedPrefix = prefix.replace(/[^A-Za-z0-9_.-]/g, '');
  if (sanitizedPrefix.length === 0) {
    return rawUuid.slice(0, MAX_ID_LENGTH);
  }

  const maxPrefixLen = Math.max(1, MAX_ID_LENGTH - rawUuid.length - 1);
  const boundedPrefix = sanitizedPrefix.slice(0, maxPrefixLen);
  return `${boundedPrefix}-${rawUuid}`.slice(0, MAX_ID_LENGTH);
}
