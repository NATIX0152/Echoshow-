// construit dist/index.js : le bot entier dans UN seul fichier à déposer sur
// l'hébergeur. Usage : npm run build   (ajoute le token de .env en haut si présent)
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist', 'index.js');

let token = '';
try {
  token = (fs.readFileSync(path.join(root, '.env'), 'utf8').match(/^DISCORD_TOKEN=(.*)$/m)?.[1] ?? '').trim();
} catch {
  /* pas de .env */
}

const banner = `/*
 * Bot Discord — fichier unique.
 * Dépose ce fichier sur ton hébergeur (serveur Node.js 18+) et lance-le : c'est tout.
 * Les données (config, niveaux, économie…) sont créées dans un dossier « data » à côté.
 * La librairie d'images s'installe toute seule au premier démarrage.
 */

// ============ TON TOKEN ============
const BOT_TOKEN = ${JSON.stringify(token || 'METS_TON_TOKEN_ICI')};
// ===================================
// Ne partage JAMAIS ce fichier : avec le token, n'importe qui contrôle ton bot.
`;

esbuild
  .build({
    entryPoints: [path.join(root, 'src', 'index.js')],
    outfile: out,
    bundle: true,
    platform: 'node',
    target: 'node18',
    format: 'cjs',
    charset: 'utf8',
    legalComments: 'none',
    banner: { js: banner },
    define: { __BUNDLED__: 'true' },
    loader: { '.ttf': 'binary', '.jpg': 'binary' },
    // Modules natifs ou optionnels : chargés à part (ou ignorés s'ils manquent)
    external: ['@napi-rs/canvas', 'zlib-sync', 'bufferutil', 'utf-8-validate', 'erlpack', '@discordjs/opus', 'ffmpeg-static'],
    logLevel: 'warning',
  })
  .then(() => {
    const size = (fs.statSync(out).size / 1024 / 1024).toFixed(1);
    console.log(`✅ ${path.relative(root, out)} (${size} Mo)${token ? ' — token inclus' : ' — sans token (à mettre en haut du fichier)'}`);
  });
