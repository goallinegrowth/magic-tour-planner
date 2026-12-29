// Website quote form -> HighLevel (contact + trip note + "Nuevo lead" opportunity).
// Env: GHL_PRIVATE_INTEGRATION_TOKEN, GHL_LOCATION_ID. Never put either in the repo.
const GHL = 'https://services.leadconnectorhq.com';
const PIPELINE = 'Magic Tours Planner - Ventas';
const STAGE = 'Nuevo lead';

const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

async function ghl(path, body) {
  const res = await fetch(GHL + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + process.env.GHL_PRIVATE_INTEGRATION_TOKEN,
      Version: '2021-07-28',
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(path.split('?')[0] + ' ' + res.status);
  return data;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const b = typeof req.body === 'object' && req.body ? req.body : {};
  if (b.company) return res.status(200).json({ ok: true }); // honeypot: bots fill it

  const name = clip(b.name, 100);
  const email = clip(b.email, 150);
  const phone = clip(b.phone, 30).replace(/[^\d+]/g, '');
  if (!name || (!/^\S+@\S+\.\S+$/.test(email) && phone.length < 7)) {
    return res.status(400).json({ ok: false });
  }
  const locationId = process.env.GHL_LOCATION_ID;

  try {
    const tags = ['sitio-web'];
    if (b.utm && b.utm.utm_medium === 'paid') tags.push('anuncio');
    if (b.offers === true) tags.push('acepta-ofertas');
    const up = await ghl('/contacts/upsert', {
      locationId,
      name,
      email: email || undefined,
      phone: phone.length >= 7 ? phone : undefined,
      source: 'Sitio web magictoursplanner.com',
    });
    const contactId = up.contact.id;

    // Tags are added separately so an upsert never wipes the contact's existing tags.
    const extra = [ghl(`/contacts/${contactId}/tags`, { tags })];

    const lines = [
      ['Viajeros', clip(b.travelers, 40)],
      ['Tipo de viaje', clip(b.tripType, 60)],
      ['Fecha aproximada', clip(b.date, 20)],
      ['Mensaje', clip(b.message, 1500)],
      ['Idioma', b.lang === 'en' ? 'English' : 'Español'],
      ['Anuncio (UTM)', clip(Object.entries(b.utm && typeof b.utm === 'object' ? b.utm : {}).filter(([k]) => /^utm_[a-z]+$/.test(k)).map(([k, v]) => `${k}=${clip(v, 80)}`).join(' '), 400)],
      ['Acepta ofertas', b.offers === true ? 'Sí' : 'No'],
    ].filter(([, v]) => v);
    extra.push(ghl(`/contacts/${contactId}/notes`, {
      body: 'Solicitud del sitio web\n' + lines.map(([k, v]) => `${k}: ${v}`).join('\n'),
    }));

    // A returning contact may already have an open opportunity; HighLevel rejects the duplicate.
    extra.push((async () => {
      const { pipelines } = await ghl(`/opportunities/pipelines?locationId=${locationId}`);
      const pipe = pipelines.find((p) => p.name === PIPELINE);
      const stage = pipe && pipe.stages.find((s) => s.name === STAGE);
      if (!stage) throw new Error('pipeline or stage not found');
      await ghl('/opportunities/', {
        locationId,
        pipelineId: pipe.id,
        pipelineStageId: stage.id,
        contactId,
        name: `${name} - sitio web`,
        status: 'open',
      });
    })());

    const failed = (await Promise.allSettled(extra)).filter((r) => r.status === 'rejected');
    failed.forEach((r) => console.error('lead extra step failed:', r.reason.message));
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('lead failed:', err.message);
    return res.status(502).json({ ok: false });
  }
};
