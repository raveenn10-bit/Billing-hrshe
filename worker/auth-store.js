// Encrypted Baileys auth state (AES-256-GCM). Every session file on disk is encrypted
// with SESSION_ENCRYPTION_KEY, so copying the folder alone does not expose the linked device.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, unlink, writeFile, chmod } from "node:fs/promises";
import { join } from "node:path";
import { BufferJSON, initAuthCreds, proto } from "@whiskeysockets/baileys";

const deriveKey = (secret) => {
  if (!secret || secret.length < 32) throw new Error("SESSION_ENCRYPTION_KEY must be at least 32 characters");
  return createHash("sha256").update(secret).digest();
};

export function encrypt(key, text) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export function decrypt(key, payload) {
  const raw = Buffer.from(payload, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

export async function useEncryptedAuthState(folder, secret) {
  const key = deriveKey(secret);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700).catch(() => {});
  const file = (name) => join(folder, `${name.replace(/\//g, "__").replace(/:/g, "-")}.enc`);
  const locks = new Map();
  const lock = (path, fn) => { const prev = locks.get(path) || Promise.resolve(); const next = prev.then(fn, fn); locks.set(path, next.catch(() => {})); return next; };

  const write = (name, data) => lock(file(name), () => writeFile(file(name), encrypt(key, JSON.stringify(data, BufferJSON.replacer)), { mode: 0o600 }));
  const read = (name) => lock(file(name), async () => {
    try { return JSON.parse(decrypt(key, await readFile(file(name), "utf8")), BufferJSON.reviver); }
    catch (error) { if (error.code !== "ENOENT") console.error(`[auth] cannot decrypt ${name} (wrong key or corrupt file)`); return null; }
  });
  const remove = (name) => lock(file(name), () => unlink(file(name)).catch(() => {}));

  const creds = (await read("creds")) || initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const out = {};
          await Promise.all(ids.map(async (id) => {
            let value = await read(`${type}-${id}`);
            if (type === "app-state-sync-key" && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
            out[id] = value;
          }));
          return out;
        },
        set: async (data) => {
          const tasks = [];
          for (const type in data) for (const id in data[type]) {
            const value = data[type][id];
            tasks.push(value ? write(`${type}-${id}`, value) : remove(`${type}-${id}`));
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: () => write("creds", creds),
    clear: () => rm(folder, { recursive: true, force: true }),
  };
}
