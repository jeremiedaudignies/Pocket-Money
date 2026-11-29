// Relais Pocket-Money (Cloudflare Worker)
// 1) Lecture seule de l'API Wallet (GET uniquement, deux chemins autorisés)
// 2) Coffre de synchronisation du foyer : un bloc CHIFFRÉ par foyer (espace KV « PM_KV »)
//    Le relais ne voit jamais le contenu en clair : le chiffrement est fait sur l'appareil.
const ORIGINE_AUTORISEE = 'https://jeremiedaudignies.github.io';
const WALLET = 'https://rest.budgetbakers.com/wallet';
const CHEMINS = ['/v1/api/accounts', '/v1/api/records'];
const SYNC = /^\/sync\/[0-9a-f]{64}$/;          // identifiant = empreinte SHA-256 du code foyer
const TAILLE_MAX = 512 * 1024;                   // 512 Ko maximum par foyer

const cors = (methodes) => ({
  'Access-Control-Allow-Origin': ORIGINE_AUTORISEE,
  'Access-Control-Allow-Methods': methodes,
  'Access-Control-Allow-Headers': 'Authorization, Accept, Content-Type',
  'Access-Control-Max-Age': '86400',
  'Vary': 'Origin'
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origine = request.headers.get('Origin');
    if (origine && origine !== ORIGINE_AUTORISEE) return new Response('Origine refusée', { status: 403 });

    // ---- Coffre du foyer (GET / PUT) ----
    if (SYNC.test(url.pathname)) {
      const h = cors('GET, PUT, OPTIONS');
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
      if (!origine) return new Response('Origine requise', { status: 403, headers: h });
      if (!env.PM_KV) return new Response('Espace KV non relié', { status: 501, headers: h });
      const cle = url.pathname.slice(6);
      if (request.method === 'GET') {
        const v = await env.PM_KV.get(cle);
        if (v === null) return new Response('Vide', { status: 404, headers: h });
        return new Response(v, { status: 200, headers: { ...h, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      }
      if (request.method === 'PUT') {
        const corps = await request.text();
        if (corps.length > TAILLE_MAX) return new Response('Trop volumineux', { status: 413, headers: h });
        let o; try { o = JSON.parse(corps); } catch (e) { o = null; }
        if (!o || o.v !== 1 || typeof o.iv !== 'string' || typeof o.ct !== 'string')
          return new Response('Format refusé', { status: 400, headers: h });
        await env.PM_KV.put(cle, corps);
        return new Response('OK', { status: 200, headers: h });
      }
      return new Response('Méthode refusée', { status: 405, headers: h });
    }

    // ---- API Wallet (lecture seule) ----
    const h = cors('GET, OPTIONS');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (request.method !== 'GET') return new Response('Méthode refusée', { status: 405, headers: h });
    if (!CHEMINS.includes(url.pathname)) return new Response('Chemin refusé', { status: 404, headers: h });
    const reponse = await fetch(WALLET + url.pathname + url.search, {
      headers: { Authorization: request.headers.get('Authorization') || '', Accept: 'application/json' }
    });
    const entetes = new Headers(h);
    entetes.set('Content-Type', reponse.headers.get('Content-Type') || 'application/json');
    const retry = reponse.headers.get('Retry-After');
    if (retry) entetes.set('Retry-After', retry);
    return new Response(reponse.body, { status: reponse.status, headers: entetes });
  }
};
