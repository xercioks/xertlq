import crypto from 'crypto';
import { Resvg } from '@resvg/resvg-js';
import fs from 'fs';
import path from 'path';

const CATALOG = {
  'liquide-mix-10': { name: 'Liquide Mix', size: '10 ml', price: 20 },
  'liquide-mix-30': { name: 'Liquide Mix', size: '30 ml', price: 55 },
  'liquide-mix-50': { name: 'Liquide Mix', size: '50 ml', price: 90 },
  'liquide-mix-100': { name: 'Liquide Mix', size: '100 ml', price: 160 }
};

const SHIPPING_METHODS = {
  inpost: { label: 'InPost Paczkomat', cost: 15 },
  dpd: { label: 'Kurier DPD', cost: 20 },
  pickup: { label: 'Odbiór osobisty', cost: 0 }
};

const FREE_SHIPPING_THRESHOLD = 100;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 6;
const rateLimitMap = new Map();

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(key) {
  const now = Date.now();
  const entry = rateLimitMap.get(key);
  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    rateLimitMap.set(key, { windowStart: now, count: 1 });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }
  entry.count += 1;
  return true;
}

function clampText(value, maxLen) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeOrderId(raw) {
  const cleaned = String(raw ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  if (cleaned.length >= 4) return cleaned;
  return `LJD-${Date.now().toString(36).toUpperCase()}`;
}

function isSnowflake(value) {
  return /^\d{17,20}$/.test(String(value ?? '').trim());
}

function verifyTicketSignature(channelId, exp, sig, secret) {
  if (!secret || !isSnowflake(channelId) || !sig) return false;
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || Date.now() > expNum) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${channelId}.${expNum}`)
    .digest('hex');

  const sigBuf = Buffer.from(String(sig), 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

function loadProjectFontBuffers() {
  const fontDirs = [
    path.join(process.cwd(), 'fonts'),
    path.join(process.cwd(), 'api', 'fonts')
  ];
  const buffers = [];
  const seen = new Set();

  for (const dir of fontDirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const files = fs.readdirSync(dir);
      for (const file of files) {
        if (!/\.(ttf|otf)$/i.test(file)) continue;
        const fullPath = path.join(dir, file);
        if (seen.has(fullPath)) continue;
        seen.add(fullPath);
        buffers.push(fs.readFileSync(fullPath));
      }
    } catch {
      // ignore missing directory
    }
  }
  return buffers;
}

const FONT_BUFFERS = loadProjectFontBuffers();

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 25) {
    return null;
  }

  const normalized = [];
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') return null;

    const qty = Number(item.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) return null;

    const catalogEntry =
      (typeof item.id === 'string' && CATALOG[item.id]) ||
      Object.values(CATALOG).find(
        (c) => c.name === item.name && c.size === item.size
      );

    if (!catalogEntry) return null;

    const strength = clampText(item.strength || '0 mg/ml', 24);
    const lineTotal = catalogEntry.price * qty;

    normalized.push({
      id: item.id || `${catalogEntry.name}-${catalogEntry.size}`,
      name: catalogEntry.name,
      size: catalogEntry.size,
      strength,
      qty,
      unitPrice: catalogEntry.price,
      lineTotal
    });
  }

  return normalized;
}

function buildOrderPng({
  orderId,
  discordUsername,
  shippingMethod,
  shippingLabel,
  address,
  notes,
  items,
  subtotal,
  shippingCost,
  total,
  matchedBy
}) {
  const safeItems = Array.isArray(items) && items.length ? items : [];
  const rowHeight = 64;
  const baseHeight = 470;
  const height = baseHeight + safeItems.length * rowHeight;

  const isFreeDelivery = shippingMethod !== 'pickup' && shippingCost === 0 && subtotal > 0;
  const shippingText = isFreeDelivery
    ? 'GRATIS (0.00 zł)'
    : shippingMethod === 'pickup'
      ? 'ODBIÓR OSOBISTY (0.00 zł)'
      : `${shippingCost.toFixed(2)} zł`;

  const routeBadge =
    matchedBy === 'channel_id'
      ? 'TICKET (ID)'
      : matchedBy === 'nick'
        ? 'TICKET (NICK)'
        : 'KANAŁ OGÓLNY';

  const itemsSvg = safeItems
    .map((item, idx) => {
      const y = 310 + idx * rowHeight;
      const qty = Math.max(1, Number(item.qty) || 1);
      const unitPrice = (Number(item.lineTotal) / qty).toFixed(2);
      return `
        <g transform="translate(0, ${y})">
          <rect x="44" y="0" width="712" height="52" rx="12" fill="#141418" stroke="#26262f" stroke-width="1"/>
          <text x="64" y="23" fill="#f5f5f7" font-size="16" font-weight="700" font-family="DejaVu Sans, Arial, sans-serif">${escapeXml(item.name)} · ${escapeXml(item.size)}</text>
          <text x="64" y="42" fill="#9a9aa6" font-size="13" font-family="DejaVu Sans, Arial, sans-serif">Moc: ${escapeXml(item.strength || '0 mg/ml')} · ${qty} szt. × ${unitPrice} zł</text>
          <text x="736" y="32" text-anchor="end" fill="#e5c158" font-size="17" font-weight="700" font-family="DejaVu Sans, Arial, sans-serif">${Number(item.lineTotal).toFixed(2)} zł</text>
        </g>
      `;
    })
    .join('');

  const summaryY = 330 + safeItems.length * rowHeight;
  const notesLine = notes ? `Uwagi: ${notes}` : 'Uwagi: brak';
  const addressLine = address ? `Adres / Paczkomat: ${address}` : 'Adres / Paczkomat: brak';

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="800" height="${height}" viewBox="0 0 800 ${height}">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0b0b0e"/>
          <stop offset="100%" stop-color="#15151b"/>
        </linearGradient>
        <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#b8892a"/>
          <stop offset="50%" stop-color="#f0d27a"/>
          <stop offset="100%" stop-color="#b8892a"/>
        </linearGradient>
      </defs>

      <rect x="0" y="0" width="800" height="${height}" rx="24" fill="url(#bg)"/>
      <rect x="16" y="16" width="768" height="${height - 32}" rx="20" fill="none" stroke="url(#gold)" stroke-width="1.5" opacity="0.75"/>

      <text x="44" y="68" fill="url(#gold)" font-size="14" font-weight="700" letter-spacing="4" font-family="DejaVu Sans, Arial, sans-serif">LE JARDIN DES DÉLICES</text>
      <text x="44" y="106" fill="#ffffff" font-size="30" font-weight="800" font-family="DejaVu Sans, Arial, sans-serif">POTWIERDZENIE ZAMÓWIENIA</text>
      <rect x="576" y="46" width="180" height="36" rx="18" fill="#1e1a10" stroke="#d4af37" stroke-width="1"/>
      <text x="666" y="70" text-anchor="middle" fill="#f0d27a" font-size="13" font-weight="700" font-family="DejaVu Sans, Arial, sans-serif">${escapeXml(orderId)}</text>

      <rect x="44" y="132" width="346" height="124" rx="14" fill="#121216" stroke="#25252e"/>
      <text x="62" y="162" fill="#9a9aa6" font-size="12" font-weight="700" letter-spacing="1.5" font-family="DejaVu Sans, Arial, sans-serif">KLIENT DISCORD (${escapeXml(routeBadge)})</text>
      <text x="62" y="194" fill="#ffffff" font-size="20" font-weight="700" font-family="DejaVu Sans, Arial, sans-serif">${escapeXml(discordUsername || 'brak')}</text>
      <text x="62" y="228" fill="#c7c7d1" font-size="14" font-family="DejaVu Sans, Arial, sans-serif">Dostawa: ${escapeXml(shippingLabel || shippingMethod || '-')}</text>

      <rect x="410" y="132" width="346" height="124" rx="14" fill="#121216" stroke="#25252e"/>
      <text x="428" y="162" fill="#9a9aa6" font-size="12" font-weight="700" letter-spacing="1.5" font-family="DejaVu Sans, Arial, sans-serif">SZCZEGÓŁY WYSYŁKI</text>
      <text x="428" y="192" fill="#ececf2" font-size="14" font-family="DejaVu Sans, Arial, sans-serif">${escapeXml(addressLine.slice(0, 44))}</text>
      <text x="428" y="224" fill="#9a9aa6" font-size="13" font-family="DejaVu Sans, Arial, sans-serif">${escapeXml(notesLine.slice(0, 48))}</text>

      <text x="44" y="294" fill="#d4af37" font-size="13" font-weight="700" letter-spacing="2" font-family="DejaVu Sans, Arial, sans-serif">POZYCJE ZAMÓWIENIA</text>
      ${itemsSvg}

      <rect x="44" y="${summaryY}" width="712" height="106" rx="14" fill="#131318" stroke="#2b2b36"/>
      <text x="66" y="${summaryY + 34}" fill="#b5b5c2" font-size="15" font-family="DejaVu Sans, Arial, sans-serif">Produkty: ${Number(subtotal).toFixed(2)} zł</text>
      <text x="66" y="${summaryY + 62}" fill="#b5b5c2" font-size="15" font-family="DejaVu Sans, Arial, sans-serif">Dostawa: ${escapeXml(shippingText)}</text>
      <text x="66" y="${summaryY + 90}" fill="#8e8e9b" font-size="12" font-family="DejaVu Sans, Arial, sans-serif">Darmowa dostawa od ${FREE_SHIPPING_THRESHOLD.toFixed(2)} zł</text>
      <text x="734" y="${summaryY + 42}" text-anchor="end" fill="#9a9aa6" font-size="13" font-weight="700" font-family="DejaVu Sans, Arial, sans-serif">DO ZAPŁATY</text>
      <text x="734" y="${summaryY + 82}" text-anchor="end" fill="url(#gold)" font-size="32" font-weight="800" font-family="DejaVu Sans, Arial, sans-serif">${Number(total).toFixed(2)} zł</text>
    </svg>
  `;

  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 800 },
    font: {
      fontBuffers: FONT_BUFFERS,
      loadSystemFonts: true,
      defaultFontFamily: 'DejaVu Sans'
    }
  });

  return Buffer.from(resvg.render().asPng());
}

async function discordRequest(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bot ${token}`,
      ...(options.headers || {})
    }
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok, status: res.status, json };
}

async function resolveTargetChannel({
  botToken,
  guildId,
  fallbackChannelId,
  ticketChannelId,
  ticketExp,
  ticketSig,
  discordUsername
}) {
  const linkSecret = process.env.ORDER_LINK_SECRET;

  if (isSnowflake(ticketChannelId)) {
    const signatureOk = !linkSecret
      ? true
      : verifyTicketSignature(ticketChannelId, ticketExp, ticketSig, linkSecret);

    if (signatureOk) {
      const check = await discordRequest(
        `https://discord.com/api/v10/channels/${ticketChannelId}`,
        botToken
      );
      if (check.ok) {
        return { channelId: ticketChannelId, matchedBy: 'channel_id' };
      }
    }
  }

  const rawNick = String(discordUsername || '').trim().toLowerCase();
  const cleanNick = rawNick.replace(/[^a-z0-9_-]/g, '');

  if (guildId && (rawNick || cleanNick)) {
    const channelsRes = await discordRequest(
      `https://discord.com/api/v10/guilds/${guildId}/channels`,
      botToken
    );

    if (channelsRes.ok && Array.isArray(channelsRes.json)) {
      const textChannels = channelsRes.json.filter((c) => c && c.type === 0);

      const exactMatch = textChannels.find((ch) => {
        const name = String(ch.name || '').toLowerCase();
        const topic = String(ch.topic || '').toLowerCase();
        return (
          (cleanNick && (name === `ticket-${cleanNick}` || name === cleanNick)) ||
          (rawNick && topic.includes(`user:${rawNick}`))
        );
      });

      if (exactMatch) {
        return { channelId: exactMatch.id, matchedBy: 'nick' };
      }

      if (cleanNick.length >= 3) {
        const partialMatch = textChannels.find((ch) => {
          const name = String(ch.name || '').toLowerCase();
          const topic = String(ch.topic || '').toLowerCase();
          return name.includes(cleanNick) || topic.includes(cleanNick);
        });

        if (partialMatch) {
          return { channelId: partialMatch.id, matchedBy: 'nick' };
        }
      }
    }
  }

  if (fallbackChannelId) {
    return { channelId: fallbackChannelId, matchedBy: 'fallback' };
  }

  return { channelId: null, matchedBy: 'none' };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    return res.status(429).json({ error: 'Za dużo zamówień w krótkim czasie. Spróbuj za chwilę.' });
  }

  const botToken = process.env.DISCORD_BOT_TOKEN;
  const guildId = process.env.DISCORD_GUILD_ID;
  const fallbackChannelId = process.env.DISCORD_ORDERS_CHANNEL_ID;

  if (!botToken) {
    return res.status(500).json({ error: 'Brak DISCORD_BOT_TOKEN w zmiennych środowiskowych' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const discordUsername = clampText(body.discordUsername, 64);
  if (!discordUsername) {
    return res.status(400).json({ error: 'Podaj nick z Discorda' });
  }

  const shippingMethod = SHIPPING_METHODS[body.shippingMethod] ? body.shippingMethod : 'inpost';
  const shippingMeta = SHIPPING_METHODS[shippingMethod];
  const address = clampText(body.address, 180);
  const notes = clampText(body.notes, 300);

  if (shippingMethod !== 'pickup' && !address) {
    return res.status(400).json({ error: 'Podaj adres lub numer Paczkomatu' });
  }

  const items = normalizeItems(body.items);
  if (!items) {
    return res.status(400).json({ error: 'Nieprawidłowe pozycje koszyka' });
  }

  const subtotal = items.reduce((sum, it) => sum + it.lineTotal, 0);
  const shippingCost =
    shippingMethod === 'pickup'
      ? 0
      : subtotal >= FREE_SHIPPING_THRESHOLD
        ? 0
        : shippingMeta.cost;
  const total = subtotal + shippingCost;
  const orderId = sanitizeOrderId(body.orderId);

  try {
    const { channelId, matchedBy } = await resolveTargetChannel({
      botToken,
      guildId,
      fallbackChannelId,
      ticketChannelId: body.ticketChannelId,
      ticketExp: body.ticketExp,
      ticketSig: body.ticketSig,
      discordUsername
    });

    if (!channelId) {
      return res.status(400).json({
        error: 'Nie znaleziono kanału ticketu ani DISCORD_ORDERS_CHANNEL_ID'
      });
    }

    const pngBuffer = buildOrderPng({
      orderId,
      discordUsername,
      shippingMethod,
      shippingLabel: shippingMeta.label,
      address,
      notes,
      items,
      subtotal,
      shippingCost,
      total,
      matchedBy
    });

    const summaryLines = [
      `🧾 **Nowe zamówienie \`${orderId}\`**`,
      `👤 Klient: **${discordUsername}**`,
      `📦 Dostawa: **${shippingMeta.label}**${address ? ` (${address})` : ''}`,
      `💰 Razem: **${total.toFixed(2)} zł**`,
      matchedBy === 'fallback'
        ? '⚠️ Wysłano na kanał ogólny (nie dopasowano ticketu po ID/nicku).'
        : `✅ Kanał docelowy: \`${channelId}\` (${matchedBy})`
    ];

    const formData = new FormData();
    formData.append('payload_json', JSON.stringify({ content: summaryLines.join('\n') }));
    formData.append(
      'files[0]',
      new File([pngBuffer], `zamowienie-${orderId}.png`, { type: 'image/png' })
    );

    const discordRes = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`
      },
      body: formData
    });

    const discordText = await discordRes.text();
    let discordJson = null;
    try {
      discordJson = discordText ? JSON.parse(discordText) : null;
    } catch {
      discordJson = { raw: discordText };
    }

    if (!discordRes.ok) {
      return res.status(502).json({
        error: 'Błąd wysyłki na Discorda',
        discordStatus: discordRes.status,
        discordError: discordJson
      });
    }

    return res.status(200).json({
      ok: true,
      orderId,
      channelId,
      matchedBy,
      subtotal,
      shippingCost,
      total,
      messageId: discordJson?.id || null
    });
  } catch (err) {
    return res.status(500).json({
      error: 'Wewnętrzny błąd serwera',
      details: err instanceof Error ? err.message : String(err)
    });
  }
}
