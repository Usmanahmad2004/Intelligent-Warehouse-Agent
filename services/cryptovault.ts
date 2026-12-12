// services/cryptovault.ts
// credential encryption at rest, replaces key vault
// generate CONFIG_MASTER_KEY once and put it in .env (never commit it):
//   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
import crypto from "crypto";

const key = (): Buffer => {
  const k = process.env.CONFIG_MASTER_KEY ?? "";
  if (k.length !== 64) throw new Error("CONFIG_MASTER_KEY must be 64 hex chars, see cryptovault.ts header");
  return Buffer.from(k, "hex");
};

// output: base64( iv(12) + authtag(16) + ciphertext )
export const encrypt = (plain: string): string => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
};

export const decrypt = (blob: string): string => {
  const b = Buffer.from(blob, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
};