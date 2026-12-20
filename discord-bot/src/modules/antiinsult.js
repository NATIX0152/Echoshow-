// Anti-insulte : supprime les messages contenant des insultes (mots déguisés
// compris), prévient le membre, logge dans « chat ». 3 insultes en 5 min =
// exclusion 10 min (loggée dans « sanctions »).
const { PermissionFlagsBits } = require('discord.js');
const store = require('../store');
const { log, markBotDeleted, botDeleted } = require('../logger');

// Mots seuls (comparés mot par mot, avec pluriel/féminin) et expressions
const WORDS = [
  'connard', 'connasse', 'salope', 'salopard', 'salaud', 'pute', 'putes', 'encule', 'enculer',
  'batard', 'fdp', 'ntm', 'nique', 'niquer', 'pd', 'pede', 'tapette', 'tafiole', 'gogole', 'mongole', 'abruti',
  'debile', 'cretin', 'imbecile', 'petasse', 'pouffiasse', 'trouduc', 'enfoire', 'raclure', 'merdeux',
  'bouffon', 'boloss', 'bolosse', 'catin', 'trainee', 'negre', 'bougnoule', 'youpin',
  'bicot', 'chintok', 'gouine', 'travelo', 'attarde', 'triso', 'trisomique', 'cassos', 'grognasse', 'baltringue',
  'fuck', 'fucker', 'motherfucker', 'bitch', 'asshole', 'nigger', 'nigga', 'faggot', 'fag', 'cunt',
  'whore', 'slut', 'dumbass', 'dickhead', 'bastard',
];
const PHRASES = [
  'ta gueule', 'ferme ta gueule', 'ftg', 'fils de pute', 'nique ta mere', 'nique ta race', 'ta mere la pute',
  'sale con', 'gros con', 'pauvre con', 'espece de con', 'sale conne', 'grosse conne', 'trou du cul', 'sous merde',
  'va te faire foutre', 'va te faire enculer', 'suce ma bite', 'sale chien', 'sale arabe', 'sale noir', 'sale juif',
  'sale pd', 'tg', 'fuck you', 'son of a bitch', 'kys', 'kill yourself', 'va mourir',
];

// Normalise : minuscules, sans accents, leetspeak, lettres répétées réduites
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '€': 'e', '!': 'i' };
function normalize(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[0134578@$€!]/g, (c) => LEET[c])
    .replace(/[^a-z\s]/g, ' ')
    .replace(/(.)\1+/g, '$1') // « connnnard » → « conard »
    .replace(/\s+/g, ' ')
    .trim();
}
const squeeze = (w) => normalize(w);
const WORD_SET = new Set(WORDS.map(squeeze));
const PHRASE_LIST = PHRASES.map(squeeze);
// Forme normalisée → mot d'origine (pour l'affichage dans les logs)
const ORIGINAL = new Map([...WORDS, ...PHRASES].map((w) => [squeeze(w), w]));

function customWords(guildId) {
  return (store.get(guildId).insultWords || []).map(squeeze);
}

// Renvoie l'insulte trouvée, ou null
function findInsult(text, guildId) {
  if (!text) return null;
  const norm = normalize(text);
  // Lettres espacées : « c o n n a r d » → « connard »
  const joined = norm.replace(/\b(\w) (?=\w\b)/g, '$1').replace(/(.)\1+/g, '$1');
  const extra = guildId ? customWords(guildId) : [];
  for (const variant of new Set([norm, joined])) {
    const padded = ` ${variant} `;
    for (const phrase of [...PHRASE_LIST, ...extra.filter((w) => w.includes(' '))]) {
      if (padded.includes(` ${phrase} `)) return ORIGINAL.get(phrase) ?? phrase;
    }
    for (const token of variant.split(' ')) {
      // pluriel / féminin : « connards », « abrutie », « debiles »
      const base = [token, token.replace(/s$/, ''), token.replace(/e$/, ''), token.replace(/es$/, '')];
      for (const b of base) {
        if (WORD_SET.has(b) || extra.includes(b)) return ORIGINAL.get(b) ?? b;
      }
    }
  }
  return null;
}

const STRIKE_LIMIT = 3;
const STRIKE_WINDOW_MS = 5 * 60_000;
const TIMEOUT_MS = 10 * 60_000;
const strikes = new Map();

async function onMessage(message) {
  if (!message.guild || message.author?.bot || !message.content || botDeleted.has(message.id)) return;
  if (!store.get(message.guild.id).antiinsulte) return;
  if (message.member?.permissions.has(PermissionFlagsBits.ManageMessages)) return;
  if (store.isTrusted(message.guild, message.author.id)) return;
  const found = findInsult(message.content, message.guild.id);
  if (!found) return;

  markBotDeleted(message.id);
  await message.delete().catch(() => {});

  const key = `${message.guild.id}:${message.author.id}`;
  const now = Date.now();
  const recent = (strikes.get(key) || []).filter((t) => now - t < STRIKE_WINDOW_MS);
  recent.push(now);
  strikes.set(key, recent);

  const excerpt = message.content.slice(0, 900).replace(/`/g, "'");
  log(message.guild, {
    category: 'chat',
    level: 'warn',
    title: 'Insulte détectée',
    user: message.author,
    description: `${message.author} dans ${message.channel} (${recent.length}/${STRIKE_LIMIT})\nMot détecté : **${found}**\n\`\`\`${excerpt}\`\`\``,
  });

  if (recent.length >= STRIKE_LIMIT && message.member?.moderatable) {
    strikes.delete(key);
    await message.member.timeout(TIMEOUT_MS, 'Anti-insulte : insultes répétées').catch(() => {});
    log(message.guild, {
      category: 'sanctions',
      level: 'danger',
      title: 'Membre rendu muet (anti-insulte)',
      user: message.author,
      description: `${message.author} — ${STRIKE_LIMIT} insultes en 5 min → exclusion **10 min**.`,
    });
    return sendTemp(message, `🔇 ${message.author} a été rendu muet 10 minutes pour insultes répétées.`);
  }
  return sendTemp(message, `⚠️ ${message.author}, pas d'insultes ici (${recent.length}/${STRIKE_LIMIT}).`);
}

async function sendTemp(message, content) {
  const warn = await message.channel.send({ content, allowedMentions: { users: [message.author.id] } }).catch(() => null);
  if (warn) setTimeout(() => warn.delete().catch(() => {}), 6000);
}

module.exports = { onMessage, findInsult, normalize };
