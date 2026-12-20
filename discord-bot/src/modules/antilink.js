// Anti-link : supprime instantanément tout message contenant un lien (y
// compris liens déguisés : « discord . gg », hxxp, domaines nus…), sauf pour
// les membres qui ont « Gérer les messages ». Récidive = exclusion temporaire.
const { PermissionFlagsBits } = require('discord.js');
const store = require('../store');
const { log, markBotDeleted } = require('../logger');

const TLDS = 'com|net|org|gg|io|co|fr|be|ch|ca|me|tv|xyz|ru|info|biz|app|dev|link|ly|to|sh|site|online|store|shop|club|top|live|gift|cc';
const PATTERNS = [
  /\b(?:https?|hxxps?):\/\//i,                         // http(s)://
  /\bwww\./i,                                          // www.
  /discord(?:app)?\s*(?:\.|dot|\(dot\)|\[dot\])\s*(?:gg|com\s*\/\s*invite)/i, // invitations même espacées
  new RegExp(`\\b[a-z0-9-]{2,}\\s*(?:\\.|\\(dot\\)|\\[dot\\])\\s*(?:${TLDS})\\b(?:\\/|\\s|$)`, 'i'), // domaine nu
];

const STRIKE_LIMIT = 3;
const STRIKE_WINDOW_MS = 60_000;
const TIMEOUT_MS = 10 * 60_000;
const strikes = new Map(); // `${guildId}:${userId}` -> [timestamps]

function hasLink(message) {
  const text = [
    message.content,
    ...message.embeds.map((e) => `${e.url ?? ''} ${e.description ?? ''}`),
  ].join(' ');
  return PATTERNS.some((re) => re.test(text));
}

async function onMessage(message) {
  if (!message.guild || message.author?.bot) return;
  if (!store.get(message.guild.id).antilink) return;
  if (message.member?.permissions.has(PermissionFlagsBits.ManageMessages)) return;
  if (store.isTrusted(message.guild, message.author.id)) return;
  if (!hasLink(message)) return;

  const key = `${message.guild.id}:${message.author.id}`;
  const now = Date.now();
  const recent = (strikes.get(key) || []).filter((t) => now - t < STRIKE_WINDOW_MS);
  recent.push(now);
  strikes.set(key, recent);

  markBotDeleted(message.id);
  const tasks = [message.delete().catch(() => {})];
  const excerpt = message.content.slice(0, 500).replace(/`/g, "'");
  if (recent.length >= STRIKE_LIMIT && message.member?.moderatable) {
    strikes.delete(key);
    tasks.push(message.member.timeout(TIMEOUT_MS, 'Anti-link : envoi de liens répété').catch(() => {}));
    tasks.push(sendTemp(message, `${message.author} a été exclu 10 minutes pour envoi de liens répété.`));
    log(message.guild, {
      level: 'warn',
      category: ['chat', 'sanctions'],
      title: 'Anti-link : membre exclu 10 min',
      description: `${message.author} (${message.author.tag}) dans ${message.channel} — ${STRIKE_LIMIT} liens en 1 min.\n\`\`\`${excerpt}\`\`\``,
    });
  } else {
    tasks.push(sendTemp(message, `${message.author}, les liens ne sont pas autorisés ici (${recent.length}/${STRIKE_LIMIT}).`));
    log(message.guild, {
      category: 'chat',
      title: 'Anti-link : lien supprimé',
      description: `${message.author} (${message.author.tag}) dans ${message.channel}\n\`\`\`${excerpt}\`\`\``,
    });
  }
  await Promise.all(tasks);
}

async function sendTemp(message, content) {
  const warn = await message.channel.send(content).catch(() => null);
  if (warn) setTimeout(() => warn.delete().catch(() => {}), 5000);
}

module.exports = { onMessage, hasLink };
