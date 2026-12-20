// Dossier racine du bot. En version « fichier unique » (dist/bot.js), c'est
// le dossier où se trouve ce fichier ; sinon, le dossier discord-bot.
const path = require('path');

/* global __BUNDLED__ */
const ROOT =
  typeof __BUNDLED__ !== 'undefined' && __BUNDLED__
    ? path.dirname(require.main?.filename ?? process.argv[1])
    : path.join(__dirname, '..');

const DATA_DIR = path.join(ROOT, 'data');

module.exports = { ROOT, DATA_DIR };
