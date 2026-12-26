import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db, storeSettingsTable } from "@workspace/db";
import {
  generateBackupCodes,
  generateTotpSecret,
  normalizeBackupCode,
  otpauthUrl,
  verifyTotpCode,
} from "./totp";

// Two-factor state is stored in the existing key/value store_settings table.
const KEYS = {
  enabled: "admin_totp_enabled",
  secret: "admin_totp_secret",
  lastStep: "admin_totp_last_step",
  backupCodes: "admin_backup_codes",
  pendingSecret: "admin_totp_pending_secret",
  pendingCreatedAt: "admin_totp_pending_created_at",
} as const;

const PENDING_TTL_MS = 10 * 60_000;
const BACKUP_CODE_COUNT = 10;

export class TwoFactorConfigurationError extends Error {}

/** Encryption/HMAC key: dedicated TOTP_ENCRYPTION_KEY when set, otherwise derived from SESSION_SECRET. */
const getKeyMaterial = (): Buffer => {
  const secret = process.env.TOTP_ENCRYPTION_KEY || process.env.SESSION_SECRET || "";
  if (!secret) throw new TwoFactorConfigurationError("Two-factor encryption key is not configured");
  return createHash("sha256").update(`buydo-admin-2fa:${secret}`).digest();
};

// Secret is stored encrypted with AES-256-GCM: v1.<iv>.<authTag>.<ciphertext>
const encryptValue = (plain: string): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKeyMaterial(), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}`;
};

const decryptValue = (value: string): string => {
  const [version, ivRaw, tagRaw, dataRaw] = value.split(".");
  if (version !== "v1" || !ivRaw || !tagRaw || !dataRaw) {
    throw new TwoFactorConfigurationError("Stored two-factor secret is invalid");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", getKeyMaterial(), Buffer.from(ivRaw, "base64url"));
    decipher.setAuthTag(Buffer.from(tagRaw, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(dataRaw, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new TwoFactorConfigurationError("Stored two-factor secret could not be decrypted");
  }
};

const hashBackupCode = (code: string): string =>
  createHmac("sha256", getKeyMaterial()).update(`backup:${normalizeBackupCode(code)}`).digest("hex");

const readSettings = async (keys: string[]): Promise<Map<string, string>> => {
  if (!keys.length) return new Map();
  const rows = await db.select().from(storeSettingsTable).where(inArray(storeSettingsTable.key, keys));
  return new Map(rows.map((row) => [row.key, row.value]));
};

const writeSettings = async (entries: Record<string, string>): Promise<void> => {
  for (const [key, value] of Object.entries(entries)) {
    await db
      .insert(storeSettingsTable)
      .values({ key, value })
      .onConflictDoUpdate({ target: storeSettingsTable.key, set: { value } });
  }
};

const deleteSettings = async (keys: string[]): Promise<void> => {
  if (keys.length) await db.delete(storeSettingsTable).where(inArray(storeSettingsTable.key, keys));
};

export type TwoFactorState = {
  enabled: boolean;
  secret: string | null;
  lastUsedStep: number | null;
  backupHashes: string[];
};

/** Loads and validates the stored 2FA state. When enabled, a broken/missing secret throws (fails closed). */
export const loadTwoFactorState = async (): Promise<TwoFactorState> => {
  const settings = await readSettings([KEYS.enabled, KEYS.secret, KEYS.lastStep, KEYS.backupCodes]);
  const enabled = settings.get(KEYS.enabled) === "true";
  if (!enabled) return { enabled: false, secret: null, lastUsedStep: null, backupHashes: [] };

  const encryptedSecret = settings.get(KEYS.secret);
  if (!encryptedSecret) throw new TwoFactorConfigurationError("Two-factor is enabled but the secret is missing");
  const secret = decryptValue(encryptedSecret);

  const stepRaw = Number(settings.get(KEYS.lastStep));
  const lastUsedStep = Number.isInteger(stepRaw) && stepRaw > 0 ? stepRaw : null;

  let backupHashes: string[] = [];
  const backupRaw = settings.get(KEYS.backupCodes);
  if (backupRaw) {
    try {
      const parsed: unknown = JSON.parse(backupRaw);
      if (Array.isArray(parsed)) backupHashes = parsed.filter((item): item is string => typeof item === "string");
    } catch {
      backupHashes = [];
    }
  }
  return { enabled: true, secret, lastUsedStep, backupHashes };
};

/** Clears every two-factor key (used by the ADMIN_2FA_RESET recovery flag). */
export const resetTwoFactor = async (): Promise<void> => {
  await deleteSettings(Object.values(KEYS));
};

export type SetupStart = { secret: string; otpauthUrl: string; account: string };

/** Generates a fresh secret/QR for enrollment and stores it as a short-lived pending secret. */
export const startTwoFactorSetup = async (account: string): Promise<SetupStart> => {
  const secret = generateTotpSecret();
  await writeSettings({
    [KEYS.pendingSecret]: encryptValue(secret),
    [KEYS.pendingCreatedAt]: String(Date.now()),
  });
  return { secret, otpauthUrl: otpauthUrl(account, secret), account };
};

export type SetupVerifyResult =
  | { ok: true; backupCodes: string[] }
  | { ok: false; reason: "not-started" | "expired" | "already-enabled" | "invalid-code" };

/** Verifies the first authenticator code and activates 2FA with fresh backup codes. */
export const verifyTwoFactorSetup = async (code: string): Promise<SetupVerifyResult> => {
  const settings = await readSettings([KEYS.enabled, KEYS.pendingSecret, KEYS.pendingCreatedAt]);
  if (settings.get(KEYS.enabled) === "true") return { ok: false, reason: "already-enabled" };

  const pendingSecret = settings.get(KEYS.pendingSecret);
  const createdAt = Number(settings.get(KEYS.pendingCreatedAt));
  if (!pendingSecret || !Number.isFinite(createdAt)) return { ok: false, reason: "not-started" };
  if (Date.now() - createdAt > PENDING_TTL_MS) return { ok: false, reason: "expired" };

  const secret = decryptValue(pendingSecret);
  const matched = verifyTotpCode(secret, code, null);
  if (!matched) return { ok: false, reason: "invalid-code" };

  const backupCodes = generateBackupCodes(BACKUP_CODE_COUNT);
  const backupHashes = backupCodes.map(hashBackupCode);
  await writeSettings({
    [KEYS.enabled]: "true",
    [KEYS.secret]: pendingSecret,
    [KEYS.lastStep]: String(matched.step),
    [KEYS.backupCodes]: JSON.stringify(backupHashes),
  });
  await deleteSettings([KEYS.pendingSecret, KEYS.pendingCreatedAt]);
  return { ok: true, backupCodes };
};

export type SecondFactorResult =
  | { ok: true; method: "totp" | "backup" }
  | { ok: false; reason: "invalid" | "not-enabled" };

/** Verifies a login code: 6-digit TOTP (with replay protection) or a one-time backup code. */
export const verifySecondFactor = async (input: string, state: TwoFactorState): Promise<SecondFactorResult> => {
  if (!state.enabled || !state.secret) return { ok: false, reason: "not-enabled" };

  const normalized = normalizeBackupCode(input);
  if (/^\d{6}$/.test(normalized)) {
    const matched = verifyTotpCode(state.secret, normalized, state.lastUsedStep);
    if (!matched) return { ok: false, reason: "invalid" };
    await writeSettings({ [KEYS.lastStep]: String(matched.step) });
    return { ok: true, method: "totp" };
  }

  if (normalized.length !== 8) return { ok: false, reason: "invalid" };
  const candidate = Buffer.from(hashBackupCode(normalized), "utf8");
  const matchIndex = state.backupHashes.findIndex((hash) => {
    const stored = Buffer.from(hash, "utf8");
    return stored.length === candidate.length && timingSafeEqual(stored, candidate);
  });
  if (matchIndex === -1) return { ok: false, reason: "invalid" };

  const remaining = state.backupHashes.filter((_, index) => index !== matchIndex);
  await writeSettings({ [KEYS.backupCodes]: JSON.stringify(remaining) });
  return { ok: true, method: "backup" };
};
