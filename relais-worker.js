// Relais Pocket-Money (Cloudflare Worker) — v2
// 1) Lecture seule de l'API Wallet (GET uniquement, deux chemins autorisés)
// 2) Coffre de synchronisation du foyer : un bloc CHIFFRÉ par foyer.
//    Le relais ne voit jamais le contenu en clair : le chiffrement est fait sur l'appareil.
//    Contrôle de version : chaque lecture renvoie un ETag ; une écriture avec « If-Match » est refusée (409)
//    si le coffre a changé entre-temps (l'appareil relit, refusionne et réessaie).
//
// Stockage :
//  - Durable Object « FOYER » (classe FoyerDO, stockage SQLite, gratuit sur le plan Workers Free) si la liaison existe :
//    lecture / écriture sérialisées, cohérence forte. Au premier accès, le contenu KV existant est repris.
//  - Sinon, repli sur l'espace KV « PM_KV » (version en métadonnée ; contrôle non atomique).
const ORIGINE_AUTORISEE = 'https://jeremiedaudignies.github.io';
const WALLET = 'https://rest.budgetbakers.com/wallet';
const CHEMINS = ['/v1/api/accounts', '/v1/api/records'];
const SYNC = /^\/sync\/[0-9a-f]{64}$/;          // identifiant = empreinte SHA-256 du code foyer
const TAILLE_MAX = 1900 * 1024;                  // ~1,9 Mo par foyer (limite d'une valeur de Durable Object : 2 Mo)

const cors = (methodes) => ({
  'Access-Control-Allow-Origin': ORIGINE_AUTORISEE,
  'Access-Control-Allow-Methods': methodes,
  'Access-Control-Allow-Headers': 'Authorization, Accept, Content-Type, If-Match',
  'Access-Control-Expose-Headers': 'ETag',
  'Access-Control-Max-Age': '86400',
  'Vary': 'Origin'
});
const etag = ver => '"' + ver + '"';
const valide = corps => { let o; try { o = JSON.parse(corps); } catch (e) { return false; }
  return !!o && o.v === 1 && typeof o.iv === 'string' && typeof o.ct === 'string'; };

// ---- Coffre en Durable Object (un objet par foyer) ----
export class FoyerDO {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
  async fetch(request) {
    const st = this.ctx.storage, cle = request.headers.get('X-Cle') || '';
    let corps = await st.get('corps'), ver = (await st.get('ver')) || 0;
    if (corps === undefined && this.env.PM_KV && cle) {                 // reprise unique du contenu KV
      const ancien = await this.env.PM_KV.get(cle);
      if (ancien !== null) { corps = ancien; ver = 1; await st.put({ corps, ver }); }
    }
    if (request.method === 'GET') {
      if (corps === undefined) return new Response('Vide', { status: 404, headers: { ETag: etag(0) } });
      return new Response(corps, { status: 200, headers: { 'Content-Type': 'application/json', ETag: etag(ver) } });
    }
    // PUT
    const attendu = request.headers.get('If-Match');
    if (attendu && attendu !== etag(corps === undefined ? 0 : ver)) return new Response('Conflit', { status: 409, headers: { ETag: etag(ver) } });
    const nouveau = await request.text();
    ver = ver + 1; await st.put({ corps: nouveau, ver });
    return new Response('OK', { status: 200, headers: { ETag: etag(ver) } });
  }
}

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
      const cle = url.pathname.slice(6);
      if (request.method !== 'GET' && request.method !== 'PUT') return new Response('Méthode refusée', { status: 405, headers: h });
      let corps = null;
      if (request.method === 'PUT') {
        corps = await request.text();
        if (corps.length > TAILLE_MAX) return new Response('Trop volumineux', { status: 413, headers: h });
        if (!valide(corps)) return new Response('Format refusé', { status: 400, headers: h });
      }
      // Durable Object si disponible
      if (env.FOYER) {
        const stub = env.FOYER.get(env.FOYER.idFromName(cle));
        const r = await stub.fetch('https://foyer/' + cle, { method: request.method, body: corps,
          headers: { 'X-Cle': cle, ...(request.headers.get('If-Match') ? { 'If-Match': request.headers.get('If-Match') } : {}) } });
        const e = new Headers(h); if (r.headers.get('ETag')) e.set('ETag', r.headers.get('ETag'));
        if (r.status === 200 && request.method === 'GET') { e.set('Content-Type', 'application/json'); e.set('Cache-Control', 'no-store'); }
        return new Response(r.body, { status: r.status, headers: e });
      }
      // Repli KV
      if (!env.PM_KV) return new Response('Espace KV non relié', { status: 501, headers: h });
      const { value, metadata } = await env.PM_KV.getWithMetadata(cle);
      const ver = (metadata && metadata.ver) || (value === null ? 0 : 1);
      if (request.method === 'GET') {
        if (value === null) return new Response('Vide', { status: 404, headers: { ...h, ETag: etag(0) } });
        return new Response(value, { status: 200, headers: { ...h, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ETag: etag(ver) } });
      }
      const attendu = request.headers.get('If-Match');
      if (attendu && attendu !== etag(ver)) return new Response('Conflit', { status: 409, headers: { ...h, ETag: etag(ver) } });
      await env.PM_KV.put(cle, corps, { metadata: { ver: ver + 1 } });
      return new Response('OK', { status: 200, headers: { ...h, ETag: etag(ver + 1) } });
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
