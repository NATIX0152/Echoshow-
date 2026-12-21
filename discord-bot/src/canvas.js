// Chargement de @napi-rs/canvas (dessin des cartes image).
// Cette librairie contient du code natif : elle ne peut pas être incluse
// dans le fichier unique. Si elle manque, le bot l'installe tout seul en
// arrière-plan au démarrage. En attendant (ou si ça échoue), les commandes
// marchent sans image.
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { createRequire } = require('module');
const { ROOT } = require('./paths');

const CANVAS_VERSION = '1.2.1';
/* global __BUNDLED__ */
const BUNDLED = typeof __BUNDLED__ !== 'undefined' && __BUNDLED__;
// En fichier unique, les polices sont intégrées (esbuild les transforme en Buffer)
const FONTS = path.join(__dirname, '..', 'assets', 'fonts');
const boldFont = BUNDLED ? require('../assets/fonts/Poppins-Bold.ttf') : path.join(FONTS, 'Poppins-Bold.ttf');
const mediumFont = BUNDLED ? require('../assets/fonts/Poppins-Medium.ttf') : path.join(FONTS, 'Poppins-Medium.ttf');
const loraFont = BUNDLED ? require('../assets/fonts/Lora.ttf') : path.join(FONTS, 'Lora.ttf');
const cinzelFont = BUNDLED ? require('../assets/fonts/Cinzel.ttf') : path.join(FONTS, 'Cinzel.ttf');
const loraItalicFont = BUNDLED ? require('../assets/fonts/Lora-Italic.ttf') : path.join(FONTS, 'Lora-Italic.ttf');

let canvas = null;
let installing = null;

function tryLoad() {
  for (const base of [__filename, path.join(ROOT, 'package.json')]) {
    try {
      const mod = createRequire(base)('@napi-rs/canvas');
      // Polices intégrées (Buffer en version fichier unique, chemin sinon)
      for (const [font, name] of [[boldFont, 'PoppinsBold'], [mediumFont, 'PoppinsMedium'], [loraFont, 'Lora'], [loraItalicFont, 'LoraItalic'], [cinzelFont, 'Cinzel']]) {
        if (Buffer.isBuffer(font) || font instanceof Uint8Array) mod.GlobalFonts.register(Buffer.from(font), name);
        else mod.GlobalFonts.registerFromPath(font, name);
      }
      return mod;
    } catch {
      /* essai suivant */
    }
  }
  return null;
}

function install() {
  if (installing) return installing;
  installing = new Promise((resolve) => {
    console.log('🖼️  Installation de la librairie d\'images (une seule fois, ~1 min)…');
    // npm a besoin d'un package.json pour installer à cet endroit
    const pkg = path.join(ROOT, 'package.json');
    if (!fs.existsSync(pkg)) {
      fs.writeFileSync(pkg, JSON.stringify({ name: 'discord-bot', private: true }, null, 2));
    }
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const child = spawn(npm, ['install', `@napi-rs/canvas@${CANVAS_VERSION}`, '--no-audit', '--no-fund', '--loglevel=error'], {
      cwd: ROOT,
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
    child.on('error', () => resolve(null));
    child.on('exit', () => {
      canvas = tryLoad();
      console.log(canvas ? '🖼️  Librairie d\'images prête.' : '⚠️  Images désactivées (installation impossible) : le reste du bot fonctionne.');
      resolve(canvas);
    });
  });
  return installing;
}

// À appeler au démarrage : charge ou lance l'installation en arrière-plan
function init() {
  canvas = tryLoad();
  if (!canvas) install();
}

// Renvoie la librairie, ou null si elle n'est pas (encore) disponible
function get() {
  return canvas;
}

module.exports = { init, get };
