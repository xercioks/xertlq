// Plik: api/order.js
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { orderId, customer, items, subtotal, shipping, total, createdAt } = req.body;

    // 1. Zapis zamówienia do bazy danych Supabase (PostgreSQL)
    if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
      const supabaseBase = process.env.SUPABASE_URL.replace(/\/$/, '');
      const dbResponse = await fetch(`${supabaseBase}/rest/v1/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': process.env.SUPABASE_SERVICE_KEY,
          'Authorization': `Bearer ${process.env.SUPABASE_SERVICE_KEY}`,
          'Prefer': 'return=minimal'
        },
        body: JSON.stringify({
          order_id: orderId,
          customer_name: customer.name,
          contact: customer.contact,
          delivery_method: customer.deliveryMethod,
          address: customer.address,
          notes: customer.notes,
          items: items,
          subtotal_pln: subtotal,
          shipping_pln: shipping,
          total_pln: total,
          status: 'NEW'
        })
      });

      if (!dbResponse.ok) {
        console.error('Błąd zapisu do Supabase:', await dbResponse.text());
      }
    }

    // 2. Wysłanie powiadomienia Embed do Bota / Kanału Discord
    if (process.env.DISCORD_WEBHOOK_URL) {
      const itemsList = items
        .map(i => `• **${i.name}** \`[${i.strength}]\` × **${i.qty}** — ${i.lineTotal.toFixed(2)} PLN`)
        .join('\n');

      await fetch(process.env.DISCORD_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'AURA LIQUIDS • Nowe Zamówienie',
          embeds: [{
            title: `🛍️ NOWE ZAMÓWIENIE #${orderId}`,
            description: 'Klient właśnie sfinalizował zakup w sklepie.',
            color: 62932, // Neon Cyan (#00F5D4)
            fields: [
              { name: '👤 Klient', value: `${customer.name}\nKontakt: \`${customer.contact}\``, inline: true },
              { name: '📦 Dostawa', value: `${customer.deliveryMethod}\n${customer.address}`, inline: true },
              { name: '💰 Kwota', value: `**${total.toFixed(2)} PLN**`, inline: true },
              { name: '🧪 Zamówione Liquidy', value: itemsList },
              { name: '📝 Uwagi klienta', value: customer.notes || 'Brak' }
            ],
            footer: { text: 'AURA LIQUIDS • Vercel Serverless' },
            timestamp: createdAt || new Date().toISOString()
          }]
        })
      });
    }

    return res.status(200).json({ success: true, orderId });
  } catch (error) {
    console.error('Błąd przetwarzania zamówienia:', error);
    return res.status(500).json({ error: 'Wewnętrzny błąd serwera' });
  }
}
