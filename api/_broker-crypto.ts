// Encryption of the broker credentials a user leaves with us for the daily sync.
//
// AES-256-GCM, with a key that lives only in the server's environment, so a copy
// of the database alone doesn't open them. The owner and the broker are bound in
// as associated data: a value moved to somebody else's row fails to decrypt.

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

const VERSION = "v1";

/**
 * BROKER_KEY, or a key derived from SNAPSHOT_SECRET when there is none. Null when
 * neither is set: connections are then not offered at all. Changing the secret
 * makes stored credentials unreadable, and users have to connect again.
 */
export function brokerKey(): Buffer | null {
  const secret = [process.env.BROKER_KEY, process.env.SNAPSHOT_SECRET]
    .map((s) => s?.trim() ?? "")
    .find((s) => s.length >= 16);
  if (!secret) return null;
  return Buffer.from(hkdfSync("sha256", secret, "trimmtrack", "broker-credentials/v1", 32));
}

const owner = (userId: string, broker: string) => Buffer.from(JSON.stringify([userId, broker]));

export function seal(key: Buffer, userId: string, broker: string, credentials: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(owner(userId, broker));
  const body = Buffer.concat([cipher.update(JSON.stringify(credentials), "utf8"), cipher.final()]);
  return [VERSION, ...[iv, cipher.getAuthTag(), body].map((b) => b.toString("base64url"))].join(".");
}

/** Throws when the value was changed, moved, or sealed with another key. */
export function open<T>(key: Buffer, userId: string, broker: string, sealed: string): T {
  const [version, iv, tag, body] = sealed.split(".");
  if (version !== VERSION || !iv || !tag || !body) throw new Error("Unknown credential format");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), { authTagLength: 16 });
  decipher.setAAD(owner(userId, broker));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  const text = Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]);
  return JSON.parse(text.toString("utf8")) as T;
}

/** Recognises an account that connects again, without storing its number. */
export function accountRef(key: Buffer, account: string): string {
  return createHmac("sha256", key).update(`account:${account}`).digest("base64url").slice(0, 22);
}
