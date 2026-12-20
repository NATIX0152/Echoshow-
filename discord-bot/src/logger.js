// Logs par catégorie. Chaque log va dans le salon de sa catégorie
// (giveaway, chat, sanctions) ET dans le salon général, qui regroupe tout.
const { EmbedBuilder } = require('discord.js');
const store = require('./store');

const COLORS = { danger: 0xe74c3c, warn: 0xf1c40f, info: 0x7c5cff, ok: 0x2ecc71 };
const PREFIX = { danger: '🚨', warn: '⚠️', info: 'ℹ️', ok: '✅' };

const TYPES = {
  general: { label: 'Général', emoji: '📋', channel: 'logs-général', desc: 'tout, regroupé' },
  giveaway: { label: 'Giveaways', emoji: '🎉', channel: 'logs-giveaways', desc: 'lancements, gagnants, rerolls' },
  chat: { label: 'Chat', emoji: '💬', channel: 'logs-chat', desc: 'messages supprimés/modifiés, insultes, liens' },
  sanctions: { label: 'Sanctions', emoji: '🔨', channel: 'logs-sanctions', desc: 'bans, kicks, mutes, avertissements' },
  securite: { label: 'Sécurité', emoji: '🛡️', channel: 'logs-sécurité', desc: 'raids, tentatives de nuke, protections' },
  tickets: { label: 'Tickets', emoji: '🎫', channel: 'logs-tickets', desc: 'ouvertures, prises en charge, fermetures et conversations' },
  invitations: { label: 'Invitations', emoji: '📨', channel: 'logs-invitations', desc: 'invitations créées, utilisées, supprimées' },
  roles: { label: 'Rôles', emoji: '🎖️', channel: 'logs-rôles', desc: 'rank, derank, roleall' },
};

// Salons configurés (compatible avec l'ancien salon unique « logChannelId »)
function channelsOf(guildId) {
  const cfg = store.get(guildId);
  const base = Object.fromEntries(Object.keys(TYPES).map((t) => [t, null]));
  return { ...base, general: cfg.logChannelId ?? null, ...(cfg.logChannels || {}) };
}

function setChannel(guildId, type, channelId) {
  const channels = { ...channelsOf(guildId), [type]: channelId };
  store.set(guildId, 'logChannels', channels);
  if (type === 'general') store.set(guildId, 'logChannelId', channelId); // ancien format
}

/**
 * @param {import('discord.js').Guild} guild
 * @param {{ category?: string|string[], title: string, description?: string, level?: string,
 *           fields?: object[], user?: import('discord.js').User, thumbnail?: string, image?: string }} entry
 */
async function log(guild, { category = [], title, description, level = 'info', fields = [], user, thumbnail, image }) {
  console.log(`[${guild.name}] ${title}${description ? ` — ${description.replace(/\n/g, ' ').slice(0, 200)}` : ''}`);
  const channels = channelsOf(guild.id);
  const ids = new Set([...[].concat(category).map((c) => channels[c]), channels.general].filter(Boolean));
  if (!ids.size) return;

  const embed = new EmbedBuilder().setColor(COLORS[level] ?? COLORS.info).setTitle(`${PREFIX[level] ?? ''} ${title}`).setTimestamp();
  if (description) embed.setDescription(description.slice(0, 4000));
  if (fields.length) embed.addFields(fields.slice(0, 25));
  if (user) embed.setAuthor({ name: user.tag ?? user.username, iconURL: user.displayAvatarURL?.() }).setFooter({ text: `ID : ${user.id}` });
  if (thumbnail) embed.setThumbnail(thumbnail);
  if (image) embed.setImage(image);

  for (const id of ids) {
    const channel = guild.channels.cache.get(id);
    if (channel?.isTextBased()) await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
  }
}

// Messages supprimés par le bot lui-même (anti-link, anti-insulte…) : déjà
// loggés avec plus de détails, on ne les re-logge pas comme « supprimés ».
const botDeleted = new Set();
function markBotDeleted(messageId) {
  botDeleted.add(messageId);
  setTimeout(() => botDeleted.delete(messageId), 60_000).unref();
}
// Salons en cours de /clear (la suppression en masse est déjà loggée)
const clearing = new Set();
function markClearing(channelId) {
  clearing.add(channelId);
  setTimeout(() => clearing.delete(channelId), 120_000).unref();
}

module.exports = { log, channelsOf, setChannel, TYPES, botDeleted, markBotDeleted, clearing, markClearing };
