// Plik: api/order.js
// Backend Vercel Serverless — generuje grafikę PNG z zamówienia (z polskimi znakami)
// i wysyła ją na ticket Discorda jako załącznik.

import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const FONT_CANDIDATE_FILES = [
  path.join(process.cwd(), 'fonts', 'Inter-Regular.ttf'),
  path.join(process.cwd(), 'fonts', 'Inter-Bold.ttf'),
  path.join(process.cwd(), 'fonts', 'Roboto-Regular.ttf'),
  path.join(process.cwd(), 'fonts', 'Roboto-Bold.ttf'),
  path.join(process.cwd(), 'fonts', 'DejaVuSans.ttf'),
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
];

function escapeXml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapText(text, maxChars, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['—'];

  const lines = [];
  let current = '';

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxChars) {
      current = next;
    } else {
      if (current) lines.push(current);
      current = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word;
      if (lines.length === maxLines) break;
    }
  }

  if (lines.length < maxLines && current) {
    lines.push(current);
  } else if (current && lines.length === maxLines && !lines[maxLines - 1].endsWith('…')) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = `${last.slice(0, Math.max(1, last.length - 1))}…`;
  }

  return lines;
}

function formatMoney(value) {
  return `${Number(value || 0).toFixed(2)} zł`;
}

function formatDatePl(createdAt) {
  const d = new Date(createdAt || Date.now());
  if (Number.isNaN(d.getTime())) return 'Teraz';
  return d.toLocaleString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function loadProjectFontBuffers() {
  const buffers = [];
  const seen = new Set();

  const addFile = filePath => {
    const resolved = path.resolve(filePath);
    if (seen.has(resolved)) return;
    seen.add(resolved);

    try {
      if (fs.existsSync(resolved)) {
        const buf = fs.readFileSync(resolved);
        if (buf.length > 0) {
          buffers.push(buf);
        }
      }
    } catch (err) {
      console.warn('Nie udało się wczytać czcionki:', resolved, err?.message);
    }
  };

  for (const candidate of FONT_CANDIDATE_FILES) {
    addFile(candidate);
  }

  const fontsDir = path.join(process.cwd(), 'fonts');
  try {
    if (fs.existsSync(fontsDir)) {
      const files = fs.readdirSync(fontsDir).filter(f => /\.(ttf|otf)$/i.test(f));
      for (const file of files) {
        addFile(path.join(fontsDir, file));
      }
    }
  } catch (err) {
    console.warn('Błąd odczytu folderu fonts:', err?.message);
  }

  return buffers;
}

function buildOrderPng({ orderId, discordUsername, customer, items, subtotal, shipping, total, createdAt }) {
  const width = 980;
  const maxVisibleItems = 12;
  const visibleItems = items.slice(0, maxVisibleItems);
  const hiddenCount = Math.max(0, items.length - visibleItems.length);

  const rowHeight = 76;
  const itemsSectionHeight =
    (visibleItems.length + (hiddenCount > 0 ? 1 : 0)) * rowHeight;

  const notesLines = wrapText(customer?.notes || 'Brak uwag do zamówienia.', 92, 3);
  const notesBoxHeight = 56 + notesLines.length * 24;

  const itemsStartY = 398;
  const summaryY = itemsStartY + itemsSectionHeight + 22;
  const notesY = summaryY + 132;
  const height = notesY + notesBoxHeight + 68;

  const dateLabel = formatDatePl(createdAt);
  const deliveryMethod = customer?.deliveryMethod || 'Nie podano';
  const addressLines = wrapText(customer?.address || 'Brak adresu / kodu', 34, 2);
  const isFreeShipping = Number(shipping || 0) === 0 && Number(subtotal || 0) > 0;
  const shippingLabel = isFreeShipping ? 'GRATIS (0.00 zł)' : formatMoney(shipping);

  const itemRowsSvg = visibleItems
    .map((item, idx) => {
      const y = itemsStartY + idx * rowHeight;
      const qty = Number(item.qty || 1);
      const unitPrice = formatMoney(item.unitPrice ?? (Number(item.lineTotal || 0) / qty));
      const lineTotal = formatMoney(item.lineTotal);
      const name = escapeXml(item.name || 'Liquidy jak dawniej');
      const variant = escapeXml(`${item.size || '—'}  •  ${item.strength || '20 mg na soli'}`);

      return `
        <g>
          <rect x="52" y="${y}" width="${width - 104}" height="64" rx="16" fill="#0f172a" stroke="#1e293b" stroke-width="1.5" />
          <rect x="52" y="${y + 12}" width="5" height="40" rx="2.5" fill="${idx % 2 === 0 ? '#00f5d4' : '#e879f9'}" />
          <text x="76" y="${y + 28}" fill="#f8fafc" font-size="20" font-weight="700" font-family="sans-serif">${name}</text>
          <text x="76" y="${y + 50}" fill="#94a3b8" font-size="14" font-family="sans-serif">${variant}</text>
          <rect x="650" y="${y + 17}" width="64" height="30" rx="10" fill="#172554" stroke="#38bdf8" stroke-opacity="0.35" />
          <text x="682" y="${y + 37}" text-anchor="middle" fill="#7dd3fc" font-size="15" font-weight="700" font-family="sans-serif">×${qty}</text>
          <text x="904" y="${y + 30}" text-anchor="end" fill="#00f5d4" font-size="21" font-weight="800" font-family="sans-serif">${escapeXml(lineTotal)}</text>
          <text x="904" y="${y + 50}" text-anchor="end" fill="#64748b" font-size="12" font-family="sans-serif">${escapeXml(unitPrice)} / szt.</text>
        </g>
      `;
    })
    .join('\n');

  const overflowRowSvg =
    hiddenCount > 0
      ? `
        <rect x="52" y="${itemsStartY + visibleItems.length * rowHeight}" width="${width - 104}" height="52" rx="14" fill="#0b1220" stroke="#334155" stroke-dasharray="6 6" />
        <text x="${width / 2}" y="${itemsStartY + visibleItems.length * rowHeight + 32}" text-anchor="middle" fill="#94a3b8" font-size="16" font-family="sans-serif">+ jeszcze ${hiddenCount} pozycji w zamówieniu</text>
      `
      : '';

  const notesSvgLines = notesLines
    .map(
      (line, i) =>
        `<text x="76" y="${notesY + 58 + i * 24}" fill="#e2e8f0" font-size="16" font-family="sans-serif">${escapeXml(line)}</text>`
    )
    .join('\n');

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <defs>
        <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#050811" />
          <stop offset="55%" stop-color="#0b1120" />
          <stop offset="100%" stop-color="#120d24" />
        </linearGradient>
        <linearGradient id="neonBar" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#00f5d4" />
          <stop offset="50%" stop-color="#38bdf8" />
          <stop offset="100%" stop-color="#e879f9" />
        </linearGradient>
        <radialGradient id="glowTeal" cx="15%" cy="12%" r="45%">
          <stop offset="0%" stop-color="#00f5d4" stop-opacity="0.18" />
          <stop offset="100%" stop-color="#00f5d4" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="glowPink" cx="88%" cy="16%" r="45%">
          <stop offset="0%" stop-color="#e879f9" stop-opacity="0.18" />
          <stop offset="100%" stop-color="#e879f9" stop-opacity="0" />
        </radialGradient>
      </defs>

      <!-- Tło i poświaty -->
      <rect width="${width}" height="${height}" rx="30" fill="url(#bgGrad)" />
      <rect width="${width}" height="${height}" rx="30" fill="url(#glowTeal)" />
      <rect width="${width}" height="${height}" rx="30" fill="url(#glowPink)" />
      <rect x="1.5" y="1.5" width="${width - 3}" height="${height - 3}" rx="28.5" fill="none" stroke="#ffffff" stroke-opacity="0.12" stroke-width="2" />
      <rect x="0" y="0" width="${width}" height="8" rx="4" fill="url(#neonBar)" />

      <!-- Nagłówek -->
      <rect x="52" y="38" width="232" height="30" rx="15" fill="#00f5d4" fill-opacity="0.12" stroke="#00f5d4" stroke-opacity="0.4" />
      <text x="168" y="58" text-anchor="middle" fill="#5eead4" font-size="13" font-weight="700" letter-spacing="1.5" font-family="sans-serif">LIQUIDY JAK DAWNIEJ</text>

      <text x="${width - 52}" y="58" text-anchor="end" fill="#94a3b8" font-size="15" font-family="sans-serif">${escapeXml(dateLabel)}</text>

      <text x="52" y="116" fill="#ffffff" font-size="42" font-weight="800" font-family="sans-serif">ZAMÓWIENIE #${escapeXml(orderId || '—')}</text>
      <text x="52" y="148" fill="#94a3b8" font-size="17" font-family="sans-serif">Nowe zgłoszenie koszyka przesłane na kanał ticketu Discord</text>

      <!-- Karty informacyjne -->
      <rect x="52" y="176" width="280" height="148" rx="20" fill="#0c1324" stroke="#1e293b" stroke-width="1.5" />
      <text x="76" y="212" fill="#64748b" font-size="12" font-weight="700" letter-spacing="1.4" font-family="sans-serif">KLIENT DISCORD</text>
      <text x="76" y="252" fill="#ffffff" font-size="25" font-weight="800" font-family="sans-serif">@${escapeXml(discordUsername)}</text>
      <rect x="76" y="274" width="144" height="28" rx="10" fill="#10b981" fill-opacity="0.14" stroke="#34d399" stroke-opacity="0.35" />
      <text x="148" y="293" text-anchor="middle" fill="#6ee7b7" font-size="13" font-weight="700" font-family="sans-serif">TICKET DOPASOWANY</text>

      <rect x="350" y="176" width="320" height="148" rx="20" fill="#0c1324" stroke="#1e293b" stroke-width="1.5" />
      <text x="374" y="212" fill="#64748b" font-size="12" font-weight="700" letter-spacing="1.4" font-family="sans-serif">DOSTAWA / ODBIÓR</text>
      <text x="374" y="248" fill="#f8fafc" font-size="21" font-weight="700" font-family="sans-serif">${escapeXml(deliveryMethod)}</text>
      <text x="374" y="278" fill="#cbd5e1" font-size="16" font-family="sans-serif">${escapeXml(addressLines[0])}</text>
      ${addressLines[1] ? `<text x="374" y="302" fill="#94a3b8" font-size="15" font-family="sans-serif">${escapeXml(addressLines[1])}</text>` : ''}

      <rect x="688" y="176" width="240" height="148" rx="20" fill="#0c1324" stroke="#38bdf8" stroke-opacity="0.3" stroke-width="1.5" />
      <text x="712" y="212" fill="#64748b" font-size="12" font-weight="700" letter-spacing="1.4" font-family="sans-serif">WARTOŚĆ KOSZYKA</text>
      <text x="712" y="254" fill="#00f5d4" font-size="30" font-weight="800" font-family="sans-serif">${escapeXml(formatMoney(total))}</text>
      <text x="712" y="284" fill="#94a3b8" font-size="14" font-family="sans-serif">Dostawa: ${escapeXml(shippingLabel)}</text>
      <text x="712" y="306" fill="#64748b" font-size="13" font-family="sans-serif">Pozycji: ${items.length}</text>

      <!-- Sekcja produktów -->
      <text x="52" y="376" fill="#e2e8f0" font-size="16" font-weight="800" letter-spacing="1.4" font-family="sans-serif">WYBRANE LIQUIDY</text>
      <text x="${width - 52}" y="376" text-anchor="end" fill="#64748b" font-size="14" font-family="sans-serif">PODSUMOWANIE POZYCJI</text>
      ${itemRowsSvg}
      ${overflowRowSvg}

      <!-- Podsumowanie kwot -->
      <rect x="52" y="${summaryY}" width="${width - 104}" height="112" rx="20" fill="#0b1222" stroke="#00f5d4" stroke-opacity="0.38" stroke-width="1.5" />
      <text x="78" y="${summaryY + 38}" fill="#94a3b8" font-size="16" font-family="sans-serif">Produkty: ${escapeXml(formatMoney(subtotal))}    •    Dostawa: ${escapeXml(shippingLabel)}</text>
      <text x="78" y="${summaryY + 80}" fill="#ffffff" font-size="24" font-weight="800" font-family="sans-serif">RAZEM DO ZAPŁATY</text>
      <text x="${width - 78}" y="${summaryY + 82}" text-anchor="end" fill="url(#neonBar)" font-size="38" font-weight="800" font-family="sans-serif">${escapeXml(formatMoney(total))}</text>

      <!-- Uwagi klienta -->
      <rect x="52" y="${notesY}" width="${width - 104}" height="${notesBoxHeight}" rx="18" fill="#0c1324" stroke="#1e293b" stroke-width="1.5" />
      <text x="76" y="${notesY + 30}" fill="#64748b" font-size="12" font-weight="700" letter-spacing="1.4" font-family="sans-serif">UWAGI KLIENTA</text>
      ${notesSvgLines}

      <!-- Stopka -->
      <text x="52" y="${height - 26}" fill="#64748b" font-size="13" font-family="sans-serif">Liquidy jak dawniej  •  Leśna Wata Premium  •  Wygenerowano automatycznie</text>
      <text x="${width - 52}" y="${height - 26}" text-anchor="end" fill="#64748b" font-size="13" font-family="sans-serif">18+</text>
    </svg>
  `;

  const fontBuffers = loadProjectFontBuffers();
  if (fontBuffers.length === 0) {
    console.warn('Brak plików .ttf/.otf w folderze fonts/ — na Vercel teksty mogą nie wyrenderować się poprawnie.');
  }

  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    font: {
      fontBuffers,
      loadSystemFonts: true,
      defaultFontFamily: 'sans-serif'
    }
  });

  return Buffer.from(resvg.render().asPng());
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const token = process.env.DISCORD_BOT_TOKEN;
  const guildId = process.env.DISCORD_GUILD_ID;
  const fallbackChannelId = process.env.DISCORD_ORDERS_CHANNEL_ID;

  if (!token || !guildId) {
    return res.status(500).json({ error: 'Brak konfiguracji DISCORD_BOT_TOKEN lub DISCORD_GUILD_ID na serwerze Vercel.' });
  }

  try {
    const { orderId, customer, items, subtotal, shipping, total, createdAt } = req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Koszyk jest pusty.' });
    }

    if (!customer || !customer.discordUsername || !customer.discordUsername.trim()) {
      return res.status(400).json({ error: 'Nazwa użytkownika z Discorda jest wymagana.' });
    }

    const discordUsername = customer.discordUsername.trim();
    let targetChannelId = null;

    if (customer.ticketChannelId && /^\d{17,20}$/.test(String(customer.ticketChannelId))) {
      const checkRes = await fetch(`https://discord.com/api/v10/channels/${customer.ticketChannelId}`, {
        headers: { Authorization: `Bot ${token}` }
      });
      if (checkRes.ok) {
        const channelData = await checkRes.json();
        if (channelData.guild_id === guildId) {
          targetChannelId = channelData.id;
        }
      }
    }

    if (!targetChannelId) {
      const channelsRes = await fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
        headers: { Authorization: `Bot ${token}` }
      });

      if (channelsRes.ok) {
        const channels = await channelsRes.json();
        const cleanNick = discordUsername.toLowerCase().replace(/[^a-z0-9-_]/g, '');
        const rawNick = discordUsername.toLowerCase();

        const match = Array.isArray(channels)
          ? channels.find(ch =>
              ch.type === 0 &&
              (
                (cleanNick && ch.name && ch.name.toLowerCase().includes(cleanNick)) ||
                (ch.topic && ch.topic.toLowerCase().includes(rawNick))
              )
            )
          : null;

        if (match) {
          targetChannelId = match.id;
        }
      }
    }

    if (!targetChannelId) {
      targetChannelId = fallbackChannelId || null;
    }

    if (!targetChannelId) {
      return res.status(404).json({
        error: 'Nie znaleziono otwartego ticketu dla tej nazwy użytkownika. Upewnij się, że masz otwarty ticket na serwerze i wpisałeś dokładny nick.'
      });
    }

    const pngBuffer = buildOrderPng({
      orderId,
      discordUsername,
      customer,
      items,
      subtotal,
      shipping,
      total,
      createdAt
    });

    const formData = new FormData();
    formData.append('content', `🎫 Nowe zamówienie **#${orderId}** od **${discordUsername}**`);
    formData.append(
      'files[0]',
      new Blob([pngBuffer], { type: 'image/png' }),
      `zamowienie-${orderId || 'order'}.png`
    );

    const msgRes = await fetch(`https://discord.com/api/v10/channels/${targetChannelId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${token}`
      },
      body: formData
    });

    if (!msgRes.ok) {
      const errDetail = await msgRes.text();
      console.error('Discord API Error:', msgRes.status, errDetail);
      return res.status(502).json({ error: 'Bot nie mógł wysłać grafiki zamówienia na kanał ticketu (sprawdź uprawnienia bota).' });
    }

    return res.status(200).json({ success: true, orderId, channelId: targetChannelId });
  } catch (error) {
    console.error('Server error:', error);
    return res.status(500).json({ error: 'Wewnętrzny błąd serwera podczas przetwarzania zamówienia.' });
  }
}
