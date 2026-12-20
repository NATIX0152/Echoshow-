// Envoie les alertes du bot dans le salon de logs choisi avec /logs.
const { EmbedBuilder } = require('discord.js');
const store = require('./store');

const COLORS = { danger: 0xed4245, warn: 0xfaa61a, info: 0x7c5cff, ok: 0x57f287 };

async function log(guild, { title, description, level = 'info', fields = [] }) {
  const prefix = { danger: '🚨', warn: '⚠️', info: 'ℹ️', ok: '✅' }[level];
  console.log(`[${guild.name}] ${title}${description ? ` — ${description.replace(/\n/g, ' ')}` : ''}`);
  const channelId = store.get(guild.id).logChannelId;
  if (!channelId) return;
  const channel = guild.channels.cache.get(channelId);
  if (!channel?.isTextBased()) return;
  const embed = new EmbedBuilder()
    .setColor(COLORS[level])
    .setTitle(`${prefix} ${title}`)
    .setTimestamp();
  if (description) embed.setDescription(description.slice(0, 4000));
  if (fields.length) embed.addFields(fields.slice(0, 25));
  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
}

module.exports = { log };
