// @BotCreaterApp — Telegram-бот заказа ботов за Telegram Stars (Cloudflare Workers + KV)
// Секреты/переменные: BOT_TOKEN, ADMIN_ID, WEBHOOK_SECRET. KV-привязка: DB

// ====== НАСТРОЙКИ (меняй под себя) ======
const CONFIG = {
  UPDATE_PRICE: 50, // цена обновления в ⭐
  // Категории: name — название, extra — доплата в ⭐ (0 = без доплаты)
  CATEGORIES: [
    { name: "🛍 Магазин / Продажи", extra: 0 },
    { name: "🤖 ИИ-бот", extra: 200 },
    { name: "📢 Автопостинг / Каналы", extra: 0 },
    { name: "🎮 Игры / Развлечения", extra: 100 },
    { name: "💬 Поддержка / FAQ", extra: 0 },
    { name: "📊 Парсер / Аналитика", extra: 150 },
    { name: "🧩 Другое", extra: 0 },
  ],
  // Сложность: чем сложнее — тем дороже
  LEVELS: [
    { id: "s", name: "🟢 Простой", price: 300, hint: "Меню, кнопки, ответы, простая логика" },
    { id: "m", name: "🟡 Средний", price: 1000, hint: "База данных, админка, платежи" },
    { id: "h", name: "🔴 Сложный", price: 3000, hint: "Интеграции, ИИ, сложная логика" },
  ],
};

// ====== TELEGRAM API ======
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

// ====== KV ======
const kget = async (env, k) => JSON.parse((await env.DB.get(k)) || "null");
const kput = (env, k, v, ttl) => env.DB.put(k, JSON.stringify(v), ttl ? { expirationTtl: ttl } : undefined);
const getState = (env, uid) => kget(env, `st:${uid}`);
const setState = (env, uid, s) => kput(env, `st:${uid}`, s, 86400);
const clearState = (env, uid) => env.DB.delete(`st:${uid}`);

// ====== ВХОД ======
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

// ====== ГЛАВНОЕ МЕНЮ ======
const MENU = [
  [{ text: "🛒 Заказать бота", callback_data: "new" }],
  [{ text: "👤 Профиль", callback_data: "prof" }],
];
const HOME_TEXT = "👋 <b>BotCreaterApp</b>\n\nСоздаю Telegram-ботов под ваши задачи. Оплата в ⭐ Telegram Stars.";

// ====== СООБЩЕНИЯ ======
async function onMessage(m, env) {
  if (m.chat.type !== "private") return;
  const uid = m.from.id;

  if (m.successful_payment) return onPaid(m, env);

  const text = (m.text || "").trim();

  if (text === "/start" || text === "/menu") {
    await clearState(env, uid);
    return send(env, uid, HOME_TEXT, MENU);
  }
  if (text === "/orders" && String(uid) === String(env.ADMIN_ID)) return adminList(env);

  const st = await getState(env, uid);
  if (!st || !text) return send(env, uid, "Выберите действие 👇", MENU);

  // --- Шаг: описание бота ---
  if (st.step === "desc") {
    st.desc = text.slice(0, 1500);
    st.step = "uname";
    await setState(env, uid, st);
    return send(env, uid, "🤖 Какой <b>юзернейм</b> бота вы хотите? (например <code>@my_shop_bot</code>)\nЕсли не важно — напишите «любой».");
  }

  // --- Шаг: юзернейм → счёт ---
  if (st.step === "uname") {
    st.botUsername = text.slice(0, 64);
    await clearState(env, uid);
    const cat = CONFIG.CATEGORIES[st.cat], lvl = CONFIG.LEVELS.find((l) => l.id === st.lvl);
    const price = lvl.price + cat.extra;
    const key = rid();
    await kput(env, `draft:${key}`, { ...st, price, uid, from: m.from }, 86400);
    await send(env, uid,
      `📋 <b>Ваш заказ</b>\n\n📂 ${esc(cat.name)}\n⚙️ ${lvl.name}\n🤖 Юз: ${esc(st.botUsername)}\n📝 ${esc(st.desc)}\n\n💰 <b>К оплате: ${price} ⭐</b>`);
    return tg(env, "sendInvoice", {
      chat_id: uid, title: "Создание бота", description: `${cat.name} · ${lvl.name}`.slice(0, 250),
      payload: `n:${key}`, currency: "XTR", prices: [{ label: "Создание бота", amount: price }],
    });
  }

  // --- Шаг: описание обновления → счёт ---
  if (st.step === "updesc") {
    await clearState(env, uid);
    const key = rid();
    await kput(env, `draft:${key}`, { orderId: st.orderId, desc: text.slice(0, 1500), uid, from: m.from }, 86400);
    await send(env, uid, `🔄 <b>Обновление заказа #${st.orderId}</b>\n\n📝 ${esc(text.slice(0, 1500))}\n\n💰 <b>${CONFIG.UPDATE_PRICE} ⭐</b>`);
    return tg(env, "sendInvoice", {
      chat_id: uid, title: `Обновление бота #${st.orderId}`, description: "Доработка вашего бота",
      payload: `u:${key}`, currency: "XTR", prices: [{ label: "Обновление", amount: CONFIG.UPDATE_PRICE }],
    });
  }
}

// ====== КНОПКИ ======
async function onCallback(q, env) {
  const uid = q.from.id;
  const [a, b, c] = q.data.split(":");
  tg(env, "answerCallbackQuery", { callback_query_id: q.id });

  // ---- Админ ----
  if (a === "adm") {
    if (String(uid) !== String(env.ADMIN_ID)) return;
    return adminAction(env, q, b, c);
  }

  if (a === "menu") { await clearState(env, uid); return edit(env, q, HOME_TEXT, MENU); }

  // ---- Заказ: категория ----
  if (a === "new") {
    const kb = CONFIG.CATEGORIES.map((c, i) => [{ text: c.extra ? `${c.name} (+${c.extra}⭐)` : c.name, callback_data: `cat:${i}` }]);
    kb.push([{ text: "⬅️ Назад", callback_data: "menu" }]);
    return edit(env, q, "📂 <b>Выберите категорию бота:</b>", kb);
  }
  // ---- Сложность ----
  if (a === "cat") {
    const kb = CONFIG.LEVELS.map((l) => [{ text: `${l.name} — от ${l.price}⭐`, callback_data: `lvl:${b}:${l.id}` }]);
    kb.push([{ text: "⬅️ Назад", callback_data: "new" }]);
    const hints = CONFIG.LEVELS.map((l) => `${l.name}: ${l.hint}`).join("\n");
    return edit(env, q, `⚙️ <b>Выберите сложность:</b>\n\n${hints}`, kb);
  }
  // ---- Описание ----
  if (a === "lvl") {
    await setState(env, uid, { step: "desc", cat: Number(b), lvl: c });
    return edit(env, q, "📝 <b>Опишите бота подробно:</b>\nчто он должен уметь, какие кнопки, команды, тексты, интеграции.", [
      [{ text: "❌ Отмена", callback_data: "menu" }],
    ]);
  }

  // ---- Профиль ----
  if (a === "prof") {
    const ids = (await kget(env, `uo:${uid}`)) || [];
    const kb = [];
    for (const id of ids.slice(-20).reverse()) {
      const o = await kget(env, `order:${id}`);
      if (o) kb.push([{ text: `${statusIcon(o.status)} #${o.id} · ${o.botUsername}`, callback_data: `o:${o.id}` }]);
    }
    kb.push([{ text: "⬅️ Назад", callback_data: "menu" }]);
    return edit(env, q, ids.length ? "👤 <b>Мои боты:</b>" : "👤 <b>Профиль</b>\n\nУ вас пока нет заказов.", kb);
  }
  if (a === "o") {
    const o = await kget(env, `order:${b}`);
    if (!o || o.uid !== uid) return;
    return edit(env, q, orderText(o), [
      [{ text: `🔄 Обновить (${CONFIG.UPDATE_PRICE} ⭐)`, callback_data: `upd:${o.id}` }],
      [{ text: "⬅️ Назад", callback_data: "prof" }],
    ]);
  }
  // ---- Обновление ----
  if (a === "upd") {
    const o = await kget(env, `order:${b}`);
    if (!o || o.uid !== uid) return;
    await setState(env, uid, { step: "updesc", orderId: o.id });
    return edit(env, q, `🔄 <b>Обновление бота #${o.id}</b>\n\nОпишите, что нужно изменить или добавить:`, [
      [{ text: "❌ Отмена", callback_data: "menu" }],
    ]);
  }
}

// ====== ОПЛАТА ======
async function onPaid(m, env) {
  const sp = m.successful_payment;
  const [kind, key] = sp.invoice_payload.split(":");
  const d = await kget(env, `draft:${key}`);
  const admin = env.ADMIN_ID;

  if (!d) {
    return send(env, admin, `⚠️ Оплата без черновика!\nUser: ${m.from.id}\nСумма: ${sp.total_amount}⭐\nCharge: <code>${esc(sp.telegram_payment_charge_id)}</code>`);
  }
  await env.DB.delete(`draft:${key}`);
  const who = d.from.username ? `@${d.from.username}` : d.from.first_name;

  if (kind === "n") {
    const id = ((await kget(env, "counter")) || 0) + 1;
    await kput(env, "counter", id);
    const o = {
      id, uid: d.uid, who, cat: CONFIG.CATEGORIES[d.cat].name,
      lvl: CONFIG.LEVELS.find((l) => l.id === d.lvl).name,
      price: d.price, desc: d.desc, botUsername: d.botUsername,
      status: "new", charge: sp.telegram_payment_charge_id, updates: [], created: Date.now(),
    };
    await kput(env, `order:${id}`, o);
    const list = (await kget(env, `uo:${d.uid}`)) || [];
    list.push(id);
    await kput(env, `uo:${d.uid}`, list);

    await send(env, d.uid, `✅ Оплата получена! Заказ <b>#${id}</b> принят.\nСтатус смотрите в 👤 Профиле.`, MENU);
    return send(env, admin, `🆕 <b>НОВЫЙ ЗАКАЗ #${id}</b>\n\n${adminText(o)}`, adminKb(id));
  }

  if (kind === "u") {
    const o = await kget(env, `order:${d.orderId}`);
    if (!o) return;
    o.updates.push({ desc: d.desc, at: Date.now(), charge: sp.telegram_payment_charge_id, done: false });
    await kput(env, `order:${o.id}`, o);
    await send(env, d.uid, `✅ Оплата получена! Заявка на обновление бота <b>#${o.id}</b> отправлена.`, MENU);
    return send(env, admin,
      `🔄 <b>ОБНОВЛЕНИЕ бота #${o.id}</b> (${esc(o.botUsername)})\n👤 ${esc(who)} (<code>${o.uid}</code>)\n💰 ${CONFIG.UPDATE_PRICE}⭐\n\n📝 ${esc(d.desc)}`,
      [[{ text: "✅ Обновление готово", callback_data: `adm:updone:${o.id}` }]]);
  }
}

// ====== АДМИН ======
const adminKb = (id) => [
  [{ text: "🛠 В работу", callback_data: `adm:work:${id}` }, { text: "✅ Готово", callback_data: `adm:done:${id}` }],
  [{ text: "💸 Вернуть ⭐", callback_data: `adm:refund:${id}` }],
];

async function adminAction(env, q, act, id) {
  const o = await kget(env, `order:${id}`);
  if (!o) return;
  if (act === "work") {
    o.status = "work";
    await send(env, o.uid, `🛠 Заказ <b>#${o.id}</b> взят в работу!`);
  } else if (act === "done") {
    o.status = "done";
    await send(env, o.uid, `🎉 Ваш бот <b>#${o.id}</b> готов! Я свяжусь с вами для передачи.`);
  } else if (act === "refund") {
    const r = await tg(env, "refundStarPayment", { user_id: o.uid, telegram_payment_charge_id: o.charge });
    if (!r.ok) return send(env, env.ADMIN_ID, `❌ Возврат не удался: ${esc(r.description)}`);
    o.status = "refunded";
    await send(env, o.uid, `💸 Оплата за заказ #${o.id} возвращена.`);
  } else if (act === "updone") {
    const u = o.updates.find((x) => !x.done);
    if (u) u.done = true;
    await send(env, o.uid, `🔄 Обновление бота <b>#${o.id}</b> выполнено!`);
    await kput(env, `order:${o.id}`, o);
    return tg(env, "editMessageReplyMarkup", { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
  }
  await kput(env, `order:${o.id}`, o);
  return edit(env, q, `${statusIcon(o.status)} <b>ЗАКАЗ #${o.id}</b>\n\n${adminText(o)}`, adminKb(o.id));
}

async function adminList(env) {
  const n = (await kget(env, "counter")) || 0;
  let out = [];
  for (let i = n; i >= 1 && out.length < 15; i--) {
    const o = await kget(env, `order:${i}`);
    if (o && (o.status === "new" || o.status === "work"))
      out.push(`${statusIcon(o.status)} #${o.id} · ${esc(o.botUsername)} · ${o.price}⭐`);
  }
  return send(env, env.ADMIN_ID, out.length ? `📋 <b>Открытые заказы:</b>\n\n${out.join("\n")}` : "Открытых заказов нет 🎉");
}

// ====== ТЕКСТЫ ======
const statusIcon = (s) => ({ new: "🆕", work: "🛠", done: "✅", refunded: "💸" }[s] || "•");
const statusName = (s) => ({ new: "Ожидает", work: "В работе", done: "Готов", refunded: "Возврат" }[s]);

const adminText = (o) =>
  `👤 ${esc(o.who)} (<code>${o.uid}</code>)\n📂 ${esc(o.cat)}\n⚙️ ${esc(o.lvl)}\n💰 ${o.price}⭐\n🤖 Юз: ${esc(o.botUsername)}\n📌 Статус: ${statusName(o.status)}\n\n📝 ${esc(o.desc)}`;

const orderText = (o) =>
  `🤖 <b>Заказ #${o.id}</b>\n\n📂 ${esc(o.cat)}\n⚙️ ${esc(o.lvl)}\n🤖 Юз: ${esc(o.botUsername)}\n💰 ${o.price}⭐\n📌 Статус: ${statusIcon(o.status)} ${statusName(o.status)}\n🔄 Обновлений: ${o.updates.length}\n\n📝 ${esc(o.desc)}`;
