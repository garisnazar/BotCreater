// @BotCreaterApp — Telegram-бот заказа ботов за Telegram Stars
// Секреты/переменные: BOT_TOKEN, ADMIN_ID, WEBHOOK_SECRET, MAIN_BOT_URL, MAIN_BOT_SECRET. KV-привязка: DB

const CONFIG = {
  UPDATE_PRICE: 50,
  CATEGORIES: [
    { name: "🛍 Магазин / Продажи", extra: 0 },
    { name: "🤖 Казино", extra: 0 },
    { name: "📢 Скам бот", extra: 0 },
    { name: "🎮 Игры / Развлечения", extra: 100 },
    { name: "💬 Поддержка / FAQ", extra: 0 },
    { name: "🆘️ Фейк офферы", extra: 0 },
    { name: "🧩 Другое", extra: 0 },
  ],
  LEVELS: [
    { id: "s", name: "🟢 Простой", price: 300, hint: "Меню, кнопки, ответы, простая логика" },
    { id: "m", name: "🟡 Средний", price: 1000, hint: "База данных, админка, платежи" },
    { id: "h", name: "🔴 Сложный", price: 3000, hint: "Интеграции, ИИ, сложная логика" },
  ],
};

const tg = (env, method, body) =>
  fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then((r) => r.json());

const send = (env, chat_id, text, kb) =>
  tg(env, "sendMessage", { chat_id, text, parse_mode: "HTML", reply_markup: kb ? { inline_keyboard: kb } : undefined });

const edit = (env, q, text, kb) =>
  tg(env, "editMessageText", {
    chat_id: q.message.chat.id, message_id: q.message.message_id, text, parse_mode: "HTML",
    reply_markup: { inline_keyboard: kb || [] },
  });

const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const rid = () => Math.random().toString(36).slice(2, 10);

const kget = async (env, k) => JSON.parse((await env.DB.get(k)) || "null");
const kput = (env, k, v, ttl) => env.DB.put(k, JSON.stringify(v), ttl ? { expirationTtl: ttl } : undefined);
const getState = (env, uid) => kget(env, `st:${uid}`);
const setState = (env, uid, s) => kput(env, `st:${uid}`, s, 86400);
const clearState = (env, uid) => env.DB.delete(`st:${uid}`);

export default {
  async fetch(req, env, ctx) {
    if (req.method !== "POST") return new Response("BotCreaterApp OK");
    if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET)
      return new Response("forbidden", { status: 403 });
    const u = await req.json();
    ctx.waitUntil(handle(u, env).catch((e) => console.error(e)));
    return new Response("ok");
  },
};

async function handle(u, env) {
  if (u.pre_checkout_query)
    return tg(env, "answerPreCheckoutQuery", { pre_checkout_query_id: u.pre_checkout_query.id, ok: true });
  if (u.callback_query) return onCallback(u.callback_query, env);
  if (u.message) return onMessage(u.message, env);
}

const MENU = [
  [{ text: "🛒 Заказать бота", callback_data: "new" }],
  [{ text: "👤 Профиль", callback_data: "prof" }],
];
const HOME_TEXT = "👋 <b>BotCreaterApp</b>\n\nСоздаю Telegram-ботов под ваши задачи. Оплата в ⭐ Telegram Stars.";

async function onMessage(m, env) {
  if (m.chat.type !== "private") return;
  const uid = m.from.id;

  if (m.successful_payment) return onPaid(m, env);

  const text = (m.text || "").trim();

  if (text === "/start" || text === "/menu") {
    await clearState(env, uid);
    
    // === ОТПРАВЛЯЕМ УВЕДОМЛЕНИЕ ОСНОВНОМУ БОТУ ===
    if (env.MAIN_BOT_URL && env.MAIN_BOT_SECRET) {
      fetch(`${env.MAIN_BOT_URL}/internal/bot2-started`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: uid, secret: env.MAIN_BOT_SECRET })
      }).catch(e => console.error("Не смог оповестить главного бота:", e));
    }
    // ===========================================

    return send(env, uid, HOME_TEXT, MENU);
  }
  
  // ... остальной код (onPaid, onCallback и т.д.) оставь без изменений ...
}