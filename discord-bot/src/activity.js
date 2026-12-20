// Suivi d'activité : nombre de messages et temps passé en vocal par membre.
// Commandes : /u [membre] (profil) et /classement (top messages / vocal).
const fs = require('fs');
const path = require('path');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');

const FILE = path.join(require('./paths').DATA_DIR, 'activity.json');
let data = {}; // guildId -> userId -> { messages, voiceMs }
try {
  data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  data = {};
}

let dirty = false;
function save() {
  if (!dirty) return;
  dirty = false;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(data));
}
setInterval(save, 30_000).unref();

function entry(guildId, userId) {
  data[guildId] ??= {};
  return (data[guildId][userId] ??= { messages: 0, voiceMs: 0 });
}

// Sessions vocales en cours : `${guildId}:${userId}` -> début
const sessions = new Map();
const countsAsVoice = (state) => state.channelId && state.channelId !== state.guild.afkChannelId && !state.member?.user.bot;

function closeSession(guildId, userId) {
  const key = `${guildId}:${userId}`;
  const start = sessions.get(key);
  if (!start) return;
  sessions.delete(key);
  entry(guildId, userId).voiceMs += Date.now() - start;
  dirty = true;
}

function onMessage(message) {
  if (!message.guild || message.author.bot || message.system) return;
  entry(message.guild.id, message.author.id).messages++;
  dirty = true;
}

function onVoiceStateUpdate(oldState, newState) {
  const guildId = newState.guild.id;
  const userId = newState.id;
  const key = `${guildId}:${userId}`;
  const wasIn = countsAsVoice(oldState);
  const isIn = countsAsVoice(newState);
  if (wasIn && !isIn) closeSession(guildId, userId);
  if (isIn && !sessions.has(key)) sessions.set(key, Date.now());
}

// Au démarrage : ceux déjà en vocal commencent à compter maintenant
function start(client) {
  for (const guild of client.guilds.cache.values()) {
    for (const state of guild.voiceStates.cache.values()) {
      if (countsAsVoice(state)) sessions.set(`${guild.id}:${state.id}`, Date.now());
    }
  }
}

// À l'arrêt du bot : on enregistre les sessions en cours
function flush() {
  for (const key of [...sessions.keys()]) {
    const [g, u] = key.split(':');
    closeSession(g, u);
  }
  save();
}

// Stats « en direct » (inclut la session vocale en cours)
function statsOf(guildId, userId) {
  const e = data[guildId]?.[userId] ?? { messages: 0, voiceMs: 0 };
  const start = sessions.get(`${guildId}:${userId}`);
  return { messages: e.messages, voiceMs: e.voiceMs + (start ? Date.now() - start : 0), inVoice: !!start };
}

function allStats(guildId) {
  const ids = new Set([
    ...Object.keys(data[guildId] ?? {}),
    ...[...sessions.keys()].filter((k) => k.startsWith(`${guildId}:`)).map((k) => k.split(':')[1]),
  ]);
  return [...ids].map((id) => ({ id, ...statsOf(guildId, id) }));
}

function rankOf(guildId, userId, key) {
  const sorted = allStats(guildId).filter((s) => s[key] > 0).sort((a, b) => b[key] - a[key]);
  const i = sorted.findIndex((s) => s.id === userId);
  return i === -1 ? null : { rank: i + 1, total: sorted.length };
}

function formatVoice(ms) {
  const totalMin = Math.floor(ms / 60_000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  return [d && `${d} j`, (d || h) && `${h} h`, `${m} min`].filter(Boolean).join(' ');
}

const definitions = [
  new SlashCommandBuilder()
    .setName('u')
    .setDescription('Profil d\'un membre : messages envoyés et temps en vocal')
    .setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre (défaut : toi)')),
  new SlashCommandBuilder()
    .setName('classement')
    .setDescription('Top des membres les plus actifs')
    .setDMPermission(false)
    .addStringOption((o) =>
      o.setName('type').setDescription('Classement')
        .addChoices({ name: 'messages', value: 'messages' }, { name: 'vocal', value: 'voiceMs' }),
    ),
].map((d) => d.toJSON());

const handles = (name) => name === 'u' || name === 'classement';

async function handle(interaction) {
  const guild = interaction.guild;

  if (interaction.commandName === 'classement') {
    const key = interaction.options.getString('type') ?? 'messages';
    const top = allStats(guild.id).filter((s) => s[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, 10);
    const medals = ['🥇', '🥈', '🥉'];
    const lines = top.map(
      (s, i) => `${medals[i] ?? `**${i + 1}.**`} <@${s.id}> — ${key === 'messages' ? `${s.messages} message(s)` : formatVoice(s.voiceMs)}`,
    );
    const embed = new EmbedBuilder()
      .setColor(0xfee75c)
      .setTitle(key === 'messages' ? '💬 Top messages' : '🔊 Top vocal')
      .setDescription(lines.join('\n') || 'Pas encore de données.');
    return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
  }

  const user = interaction.options.getUser('membre') ?? interaction.user;
  const member = await guild.members.fetch(user.id).catch(() => null);
  const s = statsOf(guild.id, user.id);
  const msgRank = rankOf(guild.id, user.id, 'messages');
  const voiceRank = rankOf(guild.id, user.id, 'voiceMs');
  const rankText = (r) => (r ? `\n-# ${r.rank === 1 ? "1er" : `${r.rank}ᵉ`} sur ${r.total}` : "");

  const embed = new EmbedBuilder()
    .setColor(member?.displayColor || 0x7c5cff)
    .setAuthor({ name: member?.displayName ?? user.username, iconURL: user.displayAvatarURL() })
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .addFields(
      { name: '💬 Messages envoyés', value: `**${s.messages}**${rankText(msgRank)}`, inline: true },
      {
        name: '🔊 Temps en vocal',
        value: `**${formatVoice(s.voiceMs)}**${s.inVoice ? ' (en vocal)' : ''}${rankText(voiceRank)}`,
        inline: true,
      },
      { name: '\u200b', value: '\u200b', inline: true },
      { name: '📅 Compte créé', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:D>`, inline: true },
      {
        name: '📥 Arrivé sur le serveur',
        value: member?.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:D>` : '—',
        inline: true,
      },
      {
        name: '🎭 Rôle le plus haut',
        value: member && member.roles.highest.id !== guild.id ? `${member.roles.highest}` : '—',
        inline: true,
      },
    )
    .setFooter({ text: 'Compté depuis l\'arrivée du bot sur le serveur' });
  await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

module.exports = { definitions, handles, handle, onMessage, onVoiceStateUpdate, start, flush, formatVoice };
