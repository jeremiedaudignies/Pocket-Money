# Mettre à jour le relais (pocket-money-relais)

Le nouveau code (`relais-worker.js`) ajoute un contrôle de version (deux appareils qui envoient en même temps ne s'écrasent plus) et relève la limite de taille. Il fonctionne de deux façons :

## Option A — Durable Object (recommandé, gratuit sur le plan Workers Free)
1. Dans ce dépôt : renseigne dans `wrangler.toml` l'identifiant de ton espace KV actuel (Cloudflare → Storage & Databases → KV → ton espace → ID).
2. Dans un terminal, depuis le dossier du dépôt : `npx wrangler login` puis `npx wrangler deploy`.
3. Au premier accès, le contenu du coffre KV est repris automatiquement dans le Durable Object.

## Option B — sans Wrangler (coller le code dans le tableau de bord)
1. Cloudflare → Workers & Pages → pocket-money-relais → Modifier le code.
2. Remplace tout le code par celui de `relais-worker.js`, puis Déployer.
3. Sans liaison « FOYER », le relais continue d'utiliser l'espace KV (liaison « PM_KV ») avec un contrôle de version simple.

Dans les deux cas, l'ancienne version de l'application continue de fonctionner pendant la transition ; mets ensuite tous les appareils à jour (recharger la page).
