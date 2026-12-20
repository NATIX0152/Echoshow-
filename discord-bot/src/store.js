// Stockage simple de la configuration par serveur dans data/config.json
const fs = require('fs');
const path = require('path');

const { DATA_DIR } = require('./paths');
const FILE = path.join(DATA_DIR, 'config.json');

const DEFAULTS = { antiraid: false, antinuke: false, antilink: false, antiinsulte: false, antispam: false, logChannelId: null, whitelist: [] };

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

// Liste blanche : ces membres/bots sont ignorés par toutes les protections.
// Le propriétaire du serveur est toujours considéré comme de confiance.
function isTrusted(guild, userId) {
  return userId === guild.ownerId || get(guild.id).whitelist.includes(userId);
}

module.exports = { get, set, isTrusted };
