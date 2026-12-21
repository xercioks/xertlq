// Plik: api/order.js
// Backend Vercel Serverless — wysyła zamówienie bezpośrednio na ticket Discorda przy użyciu bota.
// Wymagane zmienne środowiskowe w panelu Vercel (Settings -> Environment Variables):
// - DISCORD_BOT_TOKEN
// - DISCORD_GUILD_ID
// - DISCORD_ORDERS_CHANNEL_ID (opcjonalny kanał zapasowy, gdyby bot nie dopasował ticketu)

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

    // 1. Jeśli przekazano ?ticket=<id> w linku, zweryfikuj czy kanał należy do tego serwera (Guild)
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

    // 2. Jeśli brak parametru ?ticket= lub kanał nie został dopasowany, szukaj ticketu po nazwie użytkownika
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
              ch.type === 0 && // kanał tekstowy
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

    // 3. Kanał awaryjny, jeśli nie znaleziono otwartego ticketu
    if (!targetChannelId) {
      targetChannelId = fallbackChannelId || null;
    }

    if (!targetChannelId) {
      return res.status(404).json({
        error: 'Nie znaleziono otwartego ticketu dla tej nazwy użytkownika. Upewnij się, że masz otwarty ticket na serwerze i wpisałeś dokładny nick.'
      });
    }

    const itemsList = items
      .map(i => `• **${i.name}** \`[${i.size} | ${i.strength}]\` × **${i.qty}** — **${Number(i.lineTotal).toFixed(2)} zł**`)
      .join('\n');

    const msgRes = await fetch(`https://discord.com/api/v10/channels/${targetChannelId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        content: `🎫 Nowe zamówienie od **${discordUsername}**`,
        embeds: [{
          title: `🛍️ ZAMÓWIENIE #${orderId}`,
          description: 'Klient przesłał swój koszyk ze strony **AURA LIQUIDS**.',
          color: 62932, // #00F5D4
          fields: [
            {
              name: '👤 Użytkownik Discord',
              value: `\`${discordUsername}\``,
              inline: true
            },
            {
              name: '📦 Dostawa / Odbiór',
              value: `${customer.deliveryMethod || '—'}\n${customer.address || '—'}`,
              inline: true
            },
            {
              name: '💰 Podsumowanie kwoty',
              value: `Produkty: ${Number(subtotal || 0).toFixed(2)} zł\nDostawa: ${Number(shipping || 0).toFixed(2)} zł\n**Razem: ${Number(total || 0).toFixed(2)} zł**`,
              inline: true
            },
            {
              name: '🧪 Wybrane Liquidy',
              value: itemsList
            },
            {
              name: '📝 Uwagi klienta',
              value: customer.notes ? customer.notes : 'Brak'
            }
          ],
          footer: {
            text: 'AURA LIQUIDS • Liquid jak dawniej'
          },
          timestamp: createdAt || new Date().toISOString()
        }]
      })
    });

    if (!msgRes.ok) {
      const errDetail = await msgRes.text();
      console.error('Discord API Error:', msgRes.status, errDetail);
      return res.status(502).json({ error: 'Bot nie mógł wysłać wiadomości na kanał ticketu (sprawdź uprawnienia bota).' });
    }

    return res.status(200).json({ success: true, orderId, channelId: targetChannelId });
  } catch (error) {
    console.error('Server error:', error);
    return res.status(500).json({ error: 'Wewnętrzny błąd serwera podczas przetwarzania zamówienia.' });
  }
}
