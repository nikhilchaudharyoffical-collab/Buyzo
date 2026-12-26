import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BACKUP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;

/** RFC 4648 base32 (no padding), the format authenticator apps expect for TOTP secrets. */
export const base32Encode = (buffer: Buffer): string => {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
};

export const base32Decode = (input: string): Buffer => {
  const cleaned = input.toUpperCase().replace(/=+$/g, "").replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
};

/** 160-bit random secret, standard for TOTP. */
export const generateTotpSecret = (): string => base32Encode(randomBytes(20));

/** RFC 4226 HOTP with HMAC-SHA1, truncated to 6 digits. */
export const hotp = (secret: string, counter: number): string => {
  const key = base32Decode(secret);
  const message = Buffer.alloc(8);
  message.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  message.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac("sha1", key).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
};

export const totpStepAt = (date = new Date()): number => Math.floor(date.getTime() / 1000 / TOTP_PERIOD_SECONDS);

/**
 * Verifies a 6-digit TOTP code within +/-1 step (30s) for clock drift.
 * Rejects any step at or before the last step already used, so a code cannot be replayed.
 */
export const verifyTotpCode = (
  secret: string,
  token: string,
  lastUsedStep: number | null,
  now = new Date(),
): { step: number } | null => {
  const code = token.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const currentStep = totpStepAt(now);
  for (const offset of [0, -1, 1]) {
    const step = currentStep + offset;
    if (step < 0) continue;
    if (lastUsedStep !== null && step <= lastUsedStep) continue;
    const expected = hotp(secret, step);
    if (expected.length === code.length && timingSafeEqual(Buffer.from(expected), Buffer.from(code))) {
      return { step };
    }
  }
  return null;
};

/** otpauth:// URI consumed by Google Authenticator / Authy. */
export const otpauthUrl = (account: string, secret: string, issuer = "BuyDo"): string => {
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?${params.toString()}`;
};

/** One-time recovery codes formatted XXXX-XXXX, avoiding ambiguous characters (I, O, 0, 1). */
export const generateBackupCodes = (count = 10): string[] => {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    let body = "";
    for (let j = 0; j < 8; j += 1) body += BACKUP_ALPHABET[randomInt(BACKUP_ALPHABET.length)];
    codes.push(`${body.slice(0, 4)}-${body.slice(4)}`);
  }
  return codes;
};

export const normalizeBackupCode = (code: string): string => code.toUpperCase().replace(/[^A-Z0-9]/g, "");
