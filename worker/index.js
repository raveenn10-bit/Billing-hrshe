// Harsh Apex WhatsApp linked-device worker for Android Termux.
// UNOFFICIAL: uses WhatsApp Web protocol via Baileys. Replies are only sent after human approval in the dashboard.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import QRCode from "qrcode";
import makeWASocket, { Browsers, DisconnectReason, downloadMediaMessage, fetchLatestBaileysVersion, makeCacheableSignalKeyStore } from "@whiskeysockets/baileys";
import { useEncryptedAuthState } from "./auth-store.js";
import { createApi } from "./api.js";

const here = dirname(fileURLToPath(import.meta.url));
const envFile = join(here, ".env");
if (existsSync(envFile)) for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const log = (...a) => console.log(new Date().toISOString(), ...a);
const POLL_MS = Math.max(5000, Number(process.env.POLL_INTERVAL_MS || 10000));
const MAX_MEDIA = 3 * 1024 * 1024;
const MAX_HISTORY_MESSAGES = Math.max(100, Math.min(5000, Number(process.env.MAX_HISTORY_MESSAGES || 2500)));
const SESSION_DIR = process.env.SESSION_DIR || join(here, "session");
const api = createApi(process.env.API_BASE_URL, process.env.WA_WORKER_SECRET);
const quiet = pino({ level: process.env.BAILEYS_LOG_LEVEL || "silent" });

let sock = null, auth = null, status = "idle", qrDataUrl = null, pairingCode = null, pairPhone = null, lastError = null, me = null;
let backoff = 2000, syncing = false, starting = false;
let historyImported = 0, historyReceived = 0, historyProgress = 0, historyStatus = "waiting";
let historyChain = Promise.resolve();
const cli = process.argv.slice(2);

async function sync() {
  if (syncing) return; syncing = true;
  try {
    const res = await api("sync", { status, qr: qrDataUrl, pairingCode, phone: me, error: lastError, worker: { node: process.version, pid: process.pid, historyStatus, historyImported, historyReceived, historyProgress } });
    if (res.command) await handleCommand(res.command, res.commandPhone);
    for (const item of res.outbox || []) await deliver(item);
  } catch (e) { log("[sync]", e.message); }
  finally { syncing = false; }
}

async function handleCommand(command, phone) {
  log("[command]", command);
  if (command === "connect") { pairPhone = null; await start(true); }
  else if (command === "pair") { pairPhone = String(phone || "").replace(/\D/g, ""); if (pairPhone.length < 9) { lastError = "Invalid phone for pairing code"; return; } await start(true); }
  else if (command === "logout") await logout();
  else if (command === "restart") process.exit(0); // wa.sh supervisor restarts the worker
}

async function deliver(item) {
  try {
    if (!sock || status !== "connected") throw new Error("WhatsApp not connected");
    const jid = item.jid || `${item.wa_id}@s.whatsapp.net`;
    let content = { text: item.body };
    if (item.attachmentName) {
      const att = await api("attachment", { id: item.id });
      if (!att.base64) throw new Error("attachment missing");
      content = { document: Buffer.from(att.base64, "base64"), mimetype: "application/pdf", fileName: att.filename, caption: item.body };
    }
    const sent = await sock.sendMessage(jid, content);
    await api("ack", { id: item.id, ok: true, externalId: sent?.key?.id || null });
    log("[send] delivered", item.id);
  } catch (e) {
    log("[send] failed", item.id, e.message);
    await api("ack", { id: item.id, ok: false, error: e.message.slice(0, 200) }).catch(() => {});
  }
}

const textOf = (m) => m?.conversation || m?.extendedTextMessage?.text || m?.imageMessage?.caption || m?.videoMessage?.caption || m?.documentMessage?.caption || "";
const typeOf = (m) => m?.audioMessage ? "audio" : m?.imageMessage ? "image" : m?.videoMessage ? "video" : m?.documentMessage ? "document" : m?.stickerMessage ? "sticker" : "text";
const isPersonal = (jid) => /@(s\.whatsapp\.net|lid)$/.test(jid || "");

function historyRow(msg, names) {
  const key = msg?.key || {};
  if (!isPersonal(key.remoteJid) || !msg?.message || msg.message.protocolMessage || msg.message.reactionMessage) return null;
  const pnJid = [key.remoteJid, key.remoteJidAlt, key.senderPn].find((j) => j?.endsWith("@s.whatsapp.net"));
  const phone = (pnJid || key.remoteJid).split("@")[0].split(":")[0].replace(/\D/g, "");
  const content = msg.message.ephemeralMessage?.message || msg.message.viewOnceMessageV2?.message || msg.message;
  const text = textOf(content).slice(0, 4000).trim();
  if (!phone || !text) return null; // historical media is intentionally not uploaded
  const timestamp = Number(msg.messageTimestamp || 0);
  return { id: key.id, jid: pnJid || key.remoteJid, phone, name: msg.pushName || names.get(key.remoteJid) || null, fromMe: Boolean(key.fromMe), type: typeOf(content), text, timestamp };
}

async function importHistory(messages, contacts, progress, isLatest) {
  const names = new Map((contacts || []).map(c => [c.id, c.notify || c.name || c.verifiedName || null]));
  const rows = (messages || []).map(m => historyRow(m, names)).filter(Boolean)
    .sort((a, b) => a.timestamp - b.timestamp).slice(-MAX_HISTORY_MESSAGES);
  historyReceived += rows.length;
  historyProgress = Math.max(historyProgress, Number(progress) || 0);
  historyStatus = "importing"; sync();
  for (let i = 0; i < rows.length; i += 50) {
    const result = await api("history", { messages: rows.slice(i, i + 50) });
    historyImported += Number(result.imported || 0);
  }
  if (isLatest || historyProgress >= 100) historyStatus = "ready";
  log(`[history] received ${rows.length}, stored ${historyImported}, progress ${historyProgress}%`); sync();
}

async function onMessage(msg) {
  const key = msg.key || {};
  if (!isPersonal(key.remoteJid) || !msg.message || msg.message.protocolMessage || msg.message.reactionMessage) return;
  const pnJid = [key.remoteJid, key.remoteJidAlt, key.senderPn].find((j) => j?.endsWith("@s.whatsapp.net"));
  const phone = (pnJid || key.remoteJid).split("@")[0].split(":")[0].replace(/\D/g, "");
  const content = msg.message.ephemeralMessage?.message || msg.message.viewOnceMessageV2?.message || msg.message;
  const type = typeOf(content);
  const text = textOf(content).slice(0, 4000);
  let media = null;
  if (!key.fromMe && (type === "audio" || type === "image")) {
    const size = Number(content[`${type}Message`]?.fileLength || 0);
    if (size && size <= MAX_MEDIA) {
      try {
        const buf = await downloadMediaMessage({ ...msg, message: content }, "buffer", {}, { logger: quiet, reuploadRequest: sock.updateMediaMessage });
        if (buf.length <= MAX_MEDIA) media = { mimeType: (content[`${type}Message`].mimetype || "").split(";")[0], data: buf.toString("base64") };
      } catch (e) { log("[media] download failed", e.message); }
    }
  }
  if (!text && !media && type === "text") return;
  try {
    await api("inbound", { id: key.id, jid: pnJid || key.remoteJid, phone, name: msg.pushName || null, fromMe: Boolean(key.fromMe), type, text, media, timestamp: Number(msg.messageTimestamp || 0) });
    log("[inbound]", key.fromMe ? "outgoing-from-phone" : "incoming", type);
  } catch (e) { log("[inbound] failed", e.message); }
}

async function start(fresh = false) {
  if (starting) return; starting = true;
  try {
    if (sock) { try { sock.end(undefined); } catch {} sock = null; }
    auth = await useEncryptedAuthState(SESSION_DIR, process.env.SESSION_ENCRYPTION_KEY);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
    status = "connecting"; qrDataUrl = null; pairingCode = null; lastError = null;
    let pairingRequested = false;
    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: { creds: auth.state.creds, keys: makeCacheableSignalKeyStore(auth.state.keys, quiet) },
      logger: quiet, browser: Browsers.macOS("Harsh Apex CRM Desktop"), printQRInTerminal: false,
      syncFullHistory: true, markOnlineOnConnect: false, generateHighQualityLinkPreview: false,
      shouldSyncHistoryMessage: () => true,
    });
    sock.ev.on("creds.update", auth.saveCreds);
    sock.ev.on("connection.update", async (u) => {
      if (u.qr && !auth.state.creds.registered) {
        if (pairPhone) {
          if (!pairingRequested) {
            pairingRequested = true;
            try { pairingCode = await sock.requestPairingCode(pairPhone); status = "pairing"; log(`[pair] code for +${pairPhone}: ${pairingCode}`); }
            catch (e) { lastError = `Pairing code failed: ${e.message}`; log("[pair]", lastError); }
          }
        } else {
          status = "qr"; qrDataUrl = await QRCode.toDataURL(u.qr, { margin: 1, width: 320 });
          console.log(await QRCode.toString(u.qr, { type: "terminal", small: true }));
          log("[qr] scan with WhatsApp > Linked devices > Link a device");
        }
        sync();
      }
      if (u.connection === "open") {
        status = "connected"; qrDataUrl = null; pairingCode = null; lastError = null; backoff = 2000;
        me = (sock.user?.id || "").split(":")[0].split("@")[0];
        log("[connected] linked as +" + me); sync();
      }
      if (u.connection === "close") {
        const code = u.lastDisconnect?.error?.output?.statusCode;
        log("[closed] code", code);
        qrDataUrl = null;
        if (code === DisconnectReason.loggedOut) { await auth.clear().catch(() => {}); status = "logged_out"; me = null; sync(); return; }
        if (code === DisconnectReason.restartRequired) { setTimeout(() => start(), 500); return; }
        if (!auth.state.creds.registered && !auth.state.creds.me) { status = "idle"; lastError = `Not linked (code ${code ?? "network"}). Check internet and press Connect again.`; pairPhone = null; sync(); return; }
        status = "reconnecting"; sync();
        setTimeout(() => start(), backoff); backoff = Math.min(backoff * 2, 60000);
      }
    });
    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify") return; // history arrives separately through messaging-history.set
      for (const m of messages) await onMessage(m);
    });
    sock.ev.on("messaging-history.set", ({ messages, contacts, progress, isLatest }) => {
      historyChain = historyChain.then(() => importHistory(messages, contacts, progress, isLatest)).catch(e => {
        historyStatus = "error"; lastError = `History import failed: ${e.message}`; log("[history]", e.message); sync();
      });
    });
    sock.ev.on("messaging-history.status", ({ status: historyState, explicit }) => {
      if (historyState === "complete") { historyStatus = "ready"; if (explicit) historyProgress = 100; sync(); }
    });
  } catch (e) { lastError = e.message; status = "error"; log("[start]", e.message); }
  finally { starting = false; }
}

async function logout() {
  try { if (sock) await sock.logout(); } catch (e) { log("[logout]", e.message); }
  if (auth) await auth.clear().catch(() => {});
  sock = null; status = "logged_out"; me = null; qrDataUrl = null; pairingCode = null;
  log("[logout] device unlinked, local session removed (CRM data kept)"); sync();
}

process.on("unhandledRejection", (e) => log("[unhandled]", e?.message || e));
process.on("SIGTERM", () => { log("[stop]"); try { sock?.end(undefined); } catch {} process.exit(0); });

log(`[boot] Harsh Apex WA worker · node ${process.version} · poll ${POLL_MS}ms`);
const pairIdx = cli.indexOf("--pair");
if (pairIdx >= 0) { pairPhone = String(cli[pairIdx + 1] || "").replace(/\D/g, ""); await start(true); }
else if (cli.includes("--qr") || existsSync(join(SESSION_DIR, "creds.enc"))) await start();
else log("[boot] no linked session. Use dashboard Connect, or: ./wa.sh qr");
setInterval(sync, POLL_MS); sync();
