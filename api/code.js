// Plik: api/order.js
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const token = process.env.DISCORD_BOT_TOKEN;
  const guildId = process.env.DISCORD_GUILD_ID;
  const fallbackChannelId = process.env.DISCORD_ORDERS_CHANNEL_ID;

  if (!token || !guildId) {
    return res.status(500).json({ error: 'Brak konfiguracji bota na serwerze' });
  }

  try {
    const { orderId, customer, items, total } = req.body;
    if (!items?.length || !customer?.discordUsername) {
      return res.status(400).json({ error: 'Brak produktów lub nazwy z Discorda' });
    }

    // 1. Znajdź kanał ticketu po ID (jeśli podano) lub po nazwie użytkownika
    let targetChannelId = customer.ticketChannelId || null;

    if (!targetChannelId) {
      const channelsRes = await fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
        headers: { Authorization: `Bot ${token}` }
      });
      const channels = await channelsRes.json();

      const cleanNick = customer.discordUsername.toLowerCase().replace(/[^a-z0-9-_]/g, '');
      const match = Array.isArray(channels)
        ? channels.find(ch =>
            (ch.type === 0 || ch.type === 11) && // kanał tekstowy lub wątek
            (ch.name?.toLowerCase().includes(cleanNick) || ch.topic?.toLowerCase().includes(customer.discordUsername.toLowerCase()))
          )
        : null;

      targetChannelId = match?.id || fallbackChannelId;
    }

    if (!targetChannelId) {
      return res.status(404).json({ error: 'Nie znaleziono kanału ticketu' });
    }

    // 2. Zbuduj podsumowanie zamówienia
    const itemsList = items
      .map(i => `• **${i.name}** \`[${i.strength}]\` × **${i.qty}** — ${Number(i.lineTotal).toFixed(2)} zł`)
      .join('\n');

    // 3. Wyślij wiadomość jako BOT (token jest tylko w ENV na Vercel)
    const msgRes = await fetch(`https://discord.com/api/v10/channels/${targetChannelId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        content: `🎫 Nowe podsumowanie dla **${customer.discordUsername}**`,
        embeds: [{
          title: `Zamówienie #${orderId}`,
          color: 0x00f5d4,
          fields: [
            { name: 'Produkty', value: itemsList },
            { name: 'Dostawa', value: `${customer.deliveryMethod || '—'}\n${customer.address || '—'}`, inline: true },
            { name: 'Razem', value: `**${Number(total).toFixed(2)} zł**`, inline: true }
          ]
        }]
      })
    });

    if (!msgRes.ok) {
      const errText = await msgRes.text();
      throw new Error(`Discord API error: ${msgRes.status} ${errText}`);
    }

    return res.status(200).json({ success: true, channelId: targetChannelId });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Błąd wysyłki przez bota' });
  }
}
