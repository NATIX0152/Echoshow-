// Stockage simple de la configuration par serveur dans data/config.json
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'config.json');

const DEFAULTS = { antiraid: false, antinuke: false, antilink: false };

let cache = {};
try {
  cache = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  cache = {};
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(cache, null, 2));
}

function get(guildId) {
  return { ...DEFAULTS, ...(cache[guildId] || {}) };
}

function set(guildId, key, value) {
  cache[guildId] = { ...get(guildId), [key]: value };
  save();
  return cache[guildId];
}

module.exports = { get, set };
