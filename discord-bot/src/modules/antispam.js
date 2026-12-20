// Anti-spam : flood (trop de messages d'affilée), messages répétés (même
// texte, même dans plusieurs salons), mentions de masse et @everyone sans
// permission. Les messages de spam sont tous supprimés et le membre est
// rendu muet, de plus en plus longtemps s'il recommence.
const { PermissionFlagsBits } = require('discord.js');
const store = require('../store');
const { log, markBotDeleted } = require('../logger');

const FLOOD_COUNT = 5;          // 5 messages…
const FLOOD_WINDOW = 5_000;     // …en 5 secondes
const DUP_COUNT = 3;            // même message 3 fois…
const DUP_WINDOW = 20_000;      // …en 20 secondes
const MENTION_LIMIT = 5;        // 5 personnes/rôles mentionnés dans un message
const MUTES = [5 * 60_000, 30 * 60_000, 2 * 3600_000]; // 1re, 2e, 3e fois (et plus)
const OFFENSE_MEMORY = 3600_000; // récidive = dans l'heure

const history = new Map(); // `${guildId}:${userId}` -> [{ id, channel, at, text }]
const offenses = new Map(); // `${guildId}:${userId}` -> [timestamps]
const busy = new Set(); // sanction en cours (évite de sanctionner 5 fois d'un coup)

// Nettoyage régulier de la mémoire
setInterval(() => {
  const now = Date.now();
  for (const [k, list] of history) if (!list.length || now - list[list.length - 1].at > DUP_WINDOW) history.delete(k);
  for (const [k, list] of offenses) if (list.every((t) => now - t > OFFENSE_MEMORY)) offenses.delete(k);
}, 60_000).unref();

const normalize = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

function check(message, list) {
  const now = Date.now();
  const mentions = new Set([...message.mentions.users.keys(), ...message.mentions.roles.keys()]);
  mentions.delete(message.author.id);
  if (mentions.size >= MENTION_LIMIT) return { reason: `mentions de masse (${mentions.size} mentions)`, all: false };
  if (message.mentions.everyone && !message.member?.permissions.has(PermissionFlagsBits.MentionEveryone)) {
    return { reason: 'tentative de @everyone / @here', all: false };
  }
  const flood = list.filter((m) => now - m.at < FLOOD_WINDOW);
  if (flood.length >= FLOOD_COUNT) return { reason: `flood (${flood.length} messages en ${FLOOD_WINDOW / 1000} s)`, all: true };
  const text = normalize(message.content || '');
  if (text || message.attachments.size) {
    const key = text || `[fichier:${[...message.attachments.values()].map((a) => a.name).join(',')}]`;
    const same = list.filter((m) => m.text === key && now - m.at < DUP_WINDOW);
    if (same.length >= DUP_COUNT) {
      const channels = new Set(same.map((m) => m.channel.id)).size;
      return { reason: `message répété ${same.length} fois${channels > 1 ? ` dans ${channels} salons` : ''}`, all: true, onlyKey: key };
    }
  }
  return null;
}

async function onMessage(message) {
  if (!message.guild || message.author?.bot || message.webhookId) return;
  if (!store.get(message.guild.id).antispam) return;
  if (message.member?.permissions.has(PermissionFlagsBits.ManageMessages)) return;
  if (store.isTrusted(message.guild, message.author.id)) return;

  const key = `${message.guild.id}:${message.author.id}`;
  const now = Date.now();
  const text = normalize(message.content || '') || (message.attachments.size ? `[fichier:${[...message.attachments.values()].map((a) => a.name).join(',')}]` : '');
  const list = (history.get(key) || []).filter((m) => now - m.at < DUP_WINDOW);
  list.push({ id: message.id, channel: message.channel, at: now, text });
  history.set(key, list);

  const hit = check(message, list);
  if (!hit) return;

  // Messages à supprimer : celui-ci, ou toute la rafale
  const toDelete = hit.all ? (hit.onlyKey ? list.filter((m) => m.text === hit.onlyKey) : list.filter((m) => now - m.at < FLOOD_WINDOW)) : [list[list.length - 1]];
  history.set(key, list.filter((m) => !toDelete.includes(m)));
  const byChannel = new Map();
  for (const m of toDelete) {
    markBotDeleted(m.id);
    if (!byChannel.has(m.channel.id)) byChannel.set(m.channel.id, { channel: m.channel, ids: [] });
    byChannel.get(m.channel.id).ids.push(m.id);
  }
  const tasks = [...byChannel.values()].map(({ channel, ids }) =>
    ids.length > 1 ? channel.bulkDelete(ids, true).catch(() => {}) : channel.messages.delete(ids[0]).catch(() => {}),
  );

  if (busy.has(key)) return Promise.all(tasks); // déjà sanctionné il y a un instant
  busy.add(key);
  setTimeout(() => busy.delete(key), 10_000).unref();

  const past = (offenses.get(key) || []).filter((t) => now - t < OFFENSE_MEMORY);
  past.push(now);
  offenses.set(key, past);
  const duration = MUTES[Math.min(past.length, MUTES.length) - 1];
  const minutes = duration >= 3600_000 ? `${duration / 3600_000} h` : `${duration / 60_000} min`;
  const member = message.member;
  const muted = member?.moderatable
    ? await member.timeout(duration, `Anti-spam : ${hit.reason}`).then(() => true, () => false)
    : false;

  tasks.push(sendTemp(message.channel,
    muted
      ? `🚫 ${message.author} a été rendu muet **${minutes}** pour spam (${hit.reason}).`
      : `🚫 ${message.author}, arrête de spammer (${hit.reason}).`,
  ));
  log(message.guild, {
    level: 'warn',
    category: ['chat', 'sanctions', 'securite'],
    title: muted ? `Anti-spam : membre muet ${minutes}` : 'Anti-spam : spam supprimé',
    description:
      `${message.author} (${message.author.tag}) dans ${message.channel}\n` +
      `Raison : **${hit.reason}** · ${toDelete.length} message(s) supprimé(s) · infraction n°${past.length} dans l'heure` +
      (message.content ? `\n\`\`\`${message.content.slice(0, 400).replace(/`/g, "'")}\`\`\`` : ''),
    user: message.author,
  });
  await Promise.all(tasks);
}

async function sendTemp(channel, content) {
  const msg = await channel.send({ content, allowedMentions: { parse: [] } }).catch(() => null);
  if (msg) setTimeout(() => msg.delete().catch(() => {}), 6000);
}

module.exports = { onMessage };
