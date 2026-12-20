// Système de niveaux : XP gagnée en écrivant et en vocal, annonces de
// passage de niveau, rôles en récompense, carte de rang en image.
const fs = require('fs');
const path = require('path');
const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  AttachmentBuilder,
  ChannelType,
} = require('discord.js');
const canvasLib = require('./canvas');
const store = require('./store');

const FILE = path.join(require('./paths').DATA_DIR, 'levels.json');
let data = {}; // guildId -> userId -> { xp, last }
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

// Réglages
const MSG_XP_MIN = 15;
const MSG_XP_MAX = 25;
const MSG_COOLDOWN_MS = 60_000; // 1 message récompensé par minute (anti-spam)
const VOICE_XP_PER_MIN = 10;

const DEFAULTS = {
  enabled: false,
  channelId: null, // null = annonce dans le salon où le membre a écrit
  message: '🎉 Bravo {membre}, tu passes **niveau {niveau}** !',
  rewards: {}, // niveau -> roleId
  ignored: [], // salons où l'on ne gagne pas d'XP
  color: '#7C5CFF',
};
const configOf = (guildId) => ({ ...DEFAULTS, ...(store.get(guildId).levels || {}) });
const setConfig = (guildId, patch) => store.set(guildId, 'levels', { ...configOf(guildId), ...patch });

// XP nécessaire pour passer du niveau n au niveau n+1
const xpForNext = (n) => 5 * n * n + 50 * n + 100;
function levelFromXp(xp) {
  let level = 0;
  let rest = xp;
  while (rest >= xpForNext(level)) {
    rest -= xpForNext(level);
    level++;
  }
  return { level, current: rest, needed: xpForNext(level) };
}
const totalXpForLevel = (lvl) => Array.from({ length: lvl }, (_, i) => xpForNext(i)).reduce((a, b) => a + b, 0);

const entry = (guildId, userId) => {
  data[guildId] ??= {};
  return (data[guildId][userId] ??= { xp: 0, last: 0 });
};

function rankOf(guildId, userId) {
  const sorted = Object.entries(data[guildId] ?? {}).filter(([, e]) => e.xp > 0).sort((a, b) => b[1].xp - a[1].xp);
  const i = sorted.findIndex(([id]) => id === userId);
  return i === -1 ? null : i + 1;
}

// ---------- Gain d'XP ----------

async function addXp(member, amount, channel) {
  const guild = member.guild;
  const e = entry(guild.id, member.id);
  const before = levelFromXp(e.xp).level;
  e.xp = Math.max(0, e.xp + amount);
  dirty = true;
  const after = levelFromXp(e.xp).level;
  if (after > before) await onLevelUp(member, after, channel);
  return after;
}

async function onLevelUp(member, level, channel) {
  const cfg = configOf(member.guild.id);
  // Rôles de récompense : tous ceux des niveaux atteints
  const roles = Object.entries(cfg.rewards)
    .filter(([lvl]) => Number(lvl) <= level)
    .map(([, roleId]) => roleId)
    .filter((id) => member.guild.roles.cache.has(id) && !member.roles.cache.has(id));
  if (roles.length) await member.roles.add(roles, `Récompense niveau ${level}`).catch(() => {});

  const target = (cfg.channelId && member.guild.channels.cache.get(cfg.channelId)) || channel;
  if (!target?.isTextBased()) return;
  const newRole = cfg.rewards[level];
  const text =
    cfg.message
      .replace(/\{membre\}/gi, `${member}`)
      .replace(/\{pseudo\}/gi, member.user.username)
      .replace(/\{niveau\}/gi, String(level))
      .replace(/\\n/g, '\n');
  const embed = new EmbedBuilder()
    .setColor(cfg.color)
    .setAuthor({ name: 'Niveau supérieur !', iconURL: member.guild.iconURL() ?? undefined })
    .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
    .setDescription(text)
    .addFields({ name: 'Nouveau niveau', value: `**${level}**`, inline: true })
    .setFooter({ text: 'Continue comme ça · /rang pour voir ta progression' });
  if (newRole) embed.addFields({ name: 'Récompense', value: `<@&${newRole}>`, inline: true });
  // La mention hors de la carte pour que le membre soit notifié
  await target.send({ content: `${member}`, embeds: [embed], allowedMentions: { users: [member.id] } }).catch(() => {});
}

function onMessage(message) {
  if (!message.guild || message.author.bot || message.system || !message.member) return;
  const cfg = configOf(message.guild.id);
  if (!cfg.enabled || cfg.ignored.includes(message.channelId) || cfg.ignored.includes(message.channel.parentId)) return;
  const e = entry(message.guild.id, message.author.id);
  const now = Date.now();
  if (now - e.last < MSG_COOLDOWN_MS) return;
  e.last = now;
  const gain = MSG_XP_MIN + Math.floor(Math.random() * (MSG_XP_MAX - MSG_XP_MIN + 1));
  addXp(message.member, gain, message.channel).catch(console.error);
}

// Chaque minute : XP pour ceux qui sont vraiment en vocal (pas AFK, pas
// en sourdine casque, et au moins 2 personnes dans le salon)
function startVoiceXp(client) {
  setInterval(() => {
    for (const guild of client.guilds.cache.values()) {
      if (!configOf(guild.id).enabled) continue;
      for (const channel of guild.channels.cache.values()) {
        if (!channel.isVoiceBased() || channel.id === guild.afkChannelId) continue;
        const humans = channel.members.filter((m) => !m.user.bot);
        if (humans.size < 2) continue;
        for (const m of humans.values()) {
          if (m.voice.selfDeaf || m.voice.serverDeaf) continue;
          addXp(m, VOICE_XP_PER_MIN, null).catch(console.error);
        }
      }
    }
  }, 60_000).unref();
}

// ---------- Carte de rang ----------

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fit(ctx, text, max, size, family) {
  let s = size;
  do {
    ctx.font = `${s}px ${family}`;
    if (ctx.measureText(text).width <= max) break;
    s -= 2;
  } while (s > 14);
}

async function renderRankCard({ name, avatarURL, level, current, needed, rank, totalXp, color }) {
  const lib = canvasLib.get();
  if (!lib) return null; // librairie d'images pas encore prête
  const { createCanvas, loadImage } = lib;
  const W = 934;
  const H = 282;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#1e1f22');
  bg.addColorStop(1, '#2b2d31');
  roundRect(ctx, 0, 0, W, H, 28);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.save();
  roundRect(ctx, 0, 0, W, H, 28);
  ctx.clip();
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(W - 60, -40, 220, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Avatar
  const R = 90;
  const cx = 40 + R;
  const cy = H / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, R + 6, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  const avatar = await loadImage(avatarURL).catch(() => null);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  if (avatar) ctx.drawImage(avatar, cx - R, cy - R, R * 2, R * 2);
  else {
    ctx.fillStyle = '#404249';
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  }
  ctx.restore();

  const left = 270;
  const right = W - 40;

  // Rang et niveau (en haut à droite)
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  ctx.font = '64px PoppinsBold';
  const lvlText = String(level);
  ctx.fillText(lvlText, right, 90);
  let x = right - ctx.measureText(lvlText).width - 10;
  ctx.fillStyle = '#b5bac1';
  ctx.font = '26px PoppinsMedium';
  ctx.fillText('NIVEAU', x, 90);
  x -= ctx.measureText('NIVEAU').width + 30;
  if (rank) {
    ctx.fillStyle = '#ffffff';
    ctx.font = '64px PoppinsBold';
    const rankText = `#${rank}`;
    ctx.fillText(rankText, x, 90);
    x -= ctx.measureText(rankText).width + 10;
    ctx.fillStyle = '#b5bac1';
    ctx.font = '26px PoppinsMedium';
    ctx.fillText('RANG', x, 90);
  }

  // Pseudo
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  fit(ctx, name, 420, 40, 'PoppinsBold');
  ctx.fillText(name, left, 165);

  // XP
  ctx.textAlign = 'right';
  ctx.fillStyle = '#b5bac1';
  ctx.font = '24px PoppinsMedium';
  const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace('.0', '')}k` : String(n));
  ctx.fillText(`${fmt(current)} / ${fmt(needed)} XP`, right, 165);

  // Barre de progression
  const barY = 190;
  const barH = 38;
  const barW = right - left;
  roundRect(ctx, left, barY, barW, barH, barH / 2);
  ctx.fillStyle = '#404249';
  ctx.fill();
  const pct = Math.max(0, Math.min(1, current / needed));
  if (pct > 0) {
    roundRect(ctx, left, barY, Math.max(barH, barW * pct), barH, barH / 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = '#80848e';
  ctx.font = '18px PoppinsMedium';
  ctx.fillText(`${totalXp.toLocaleString('fr-FR')} XP au total`, left, barY + barH + 28);

  return canvas.encode('png');
}

// ---------- Commandes ----------

const definitions = [
  new SlashCommandBuilder()
    .setName('rang')
    .setDescription('Voir ton niveau et ton XP (ou celui d\'un membre)')
    .setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre (défaut : toi)')),
  new SlashCommandBuilder()
    .setName('niveaux')
    .setDescription('Système de niveaux')
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('classement').setDescription('Top 10 des niveaux'))
    .addSubcommand((s) => s.setName('activer').setDescription('Activer les niveaux (admin)'))
    .addSubcommand((s) => s.setName('desactiver').setDescription('Désactiver les niveaux (admin)'))
    .addSubcommand((s) => s.setName('etat').setDescription('Voir la configuration'))
    .addSubcommand((s) =>
      s.setName('annonces').setDescription('Où annoncer les passages de niveau (admin)')
        .addChannelOption((o) =>
          o.setName('salon').setDescription('Salon fixe (vide = là où le membre a écrit)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addStringOption((o) =>
          o.setName('message').setDescription('Message : {membre}, {pseudo}, {niveau}').setMaxLength(500),
        ),
    )
    .addSubcommand((s) =>
      s.setName('recompense').setDescription('Donner un rôle à un niveau (admin)')
        .addIntegerOption((o) => o.setName('niveau').setDescription('Niveau').setRequired(true).setMinValue(1).setMaxValue(500))
        .addRoleOption((o) => o.setName('role').setDescription('Rôle (vide = retirer la récompense)')),
    )
    .addSubcommand((s) =>
      s.setName('ignorer').setDescription('Ne pas donner d\'XP dans un salon ou une catégorie (re-taper pour annuler) (admin)')
        .addChannelOption((o) =>
          o.setName('salon').setDescription('Salon ou catégorie').setRequired(true)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildCategory, ChannelType.GuildAnnouncement),
        ),
    )
    .addSubcommand((s) =>
      s.setName('couleur').setDescription('Couleur de la carte de rang (admin)')
        .addStringOption((o) => o.setName('hex').setDescription('Ex. #FF66CC').setRequired(true)),
    )
    .addSubcommand((s) =>
      s.setName('xp').setDescription('Donner ou retirer de l\'XP / fixer un niveau (admin)')
        .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
        .addIntegerOption((o) => o.setName('ajouter').setDescription('XP à ajouter (négatif pour retirer)'))
        .addIntegerOption((o) => o.setName('niveau').setDescription('Fixer directement ce niveau').setMinValue(0).setMaxValue(500)),
    )
    .addSubcommand((s) =>
      s.setName('reset').setDescription('Remettre un membre (ou tout le serveur) à zéro (admin)')
        .addUserOption((o) => o.setName('membre').setDescription('Membre (vide = TOUT le serveur)')),
    ),
].map((d) => d.toJSON());

const handles = (name) => name === 'rang' || name === 'niveaux';
const PUBLIC_SUBS = new Set(['classement', 'etat']);

function statusEmbed(guildId) {
  const cfg = configOf(guildId);
  const rewards = Object.entries(cfg.rewards).sort((a, b) => a[0] - b[0]);
  return new EmbedBuilder()
    .setColor(cfg.color)
    .setTitle(`📈 Niveaux — ${cfg.enabled ? '🟢 activé' : '🔴 désactivé'}`)
    .addFields(
      { name: 'Annonces', value: cfg.channelId ? `<#${cfg.channelId}>` : 'dans le salon où le membre écrit', inline: true },
      { name: 'Gains', value: `${MSG_XP_MIN}-${MSG_XP_MAX} XP/message (1/min)\n${VOICE_XP_PER_MIN} XP/min en vocal`, inline: true },
      { name: 'Message', value: cfg.message.slice(0, 500) },
      { name: 'Récompenses', value: rewards.map(([l, r]) => `Niveau **${l}** → <@&${r}>`).join('\n') || 'aucune' },
      { name: 'Salons ignorés', value: cfg.ignored.map((id) => `<#${id}>`).join(' ') || 'aucun' },
    );
}

async function handle(interaction) {
  const guild = interaction.guild;
  const ephemeral = true;

  if (interaction.commandName === 'rang') {
    const user = interaction.options.getUser('membre') ?? interaction.user;
    if (user.bot) return interaction.reply({ content: 'Les bots n\'ont pas de niveau.', ephemeral });
    const member = await guild.members.fetch(user.id).catch(() => null);
    const xp = data[guild.id]?.[user.id]?.xp ?? 0;
    const { level, current, needed } = levelFromXp(xp);
    await interaction.deferReply();
    const png = await renderRankCard({
      name: member?.displayName ?? user.username,
      avatarURL: user.displayAvatarURL({ extension: 'png', size: 256 }),
      level,
      current,
      needed,
      rank: rankOf(guild.id, user.id),
      totalXp: xp,
      color: configOf(guild.id).color,
    });
    const note = configOf(guild.id).enabled ? '' : '-# Les niveaux sont désactivés sur ce serveur (`/niveaux activer`).';
    if (!png) {
      // Pas de librairie d'images : version texte
      const filled = Math.round((current / needed) * 20);
      const rank = rankOf(guild.id, user.id);
      const embed = new EmbedBuilder()
        .setColor(configOf(guild.id).color)
        .setAuthor({ name: member?.displayName ?? user.username, iconURL: user.displayAvatarURL() })
        .setDescription(
          `**Niveau ${level}**${rank ? ` · Rang #${rank}` : ''}\n\`${'█'.repeat(filled)}${'░'.repeat(20 - filled)}\` ${current} / ${needed} XP\n-# ${xp.toLocaleString('fr-FR')} XP au total`,
        );
      return interaction.editReply({ content: note || undefined, embeds: [embed] });
    }
    return interaction.editReply({ content: note || undefined, files: [new AttachmentBuilder(png, { name: 'rang.png' })] });
  }

  const sub = interaction.options.getSubcommand();
  if (!PUBLIC_SUBS.has(sub) && !interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
    return interaction.reply({ content: 'Il faut la permission « Gérer le serveur ».', ephemeral });
  }

  switch (sub) {
    case 'classement': {
      const top = Object.entries(data[guild.id] ?? {}).filter(([, e]) => e.xp > 0).sort((a, b) => b[1].xp - a[1].xp).slice(0, 10);
      const medals = ['🥇', '🥈', '🥉'];
      const lines = top.map(([id, e], i) => {
        const { level } = levelFromXp(e.xp);
        return `${medals[i] ?? `**${i + 1}.**`} <@${id}> — niveau **${level}** (${e.xp.toLocaleString('fr-FR')} XP)`;
      });
      return interaction.reply({
        embeds: [new EmbedBuilder().setColor(configOf(guild.id).color).setTitle('📈 Top niveaux').setDescription(lines.join('\n') || 'Personne n\'a encore d\'XP.')],
        allowedMentions: { parse: [] },
      });
    }
    case 'etat':
      return interaction.reply({ embeds: [statusEmbed(guild.id)], ephemeral });
    case 'activer':
    case 'desactiver':
      setConfig(guild.id, { enabled: sub === 'activer' });
      return interaction.reply({ embeds: [statusEmbed(guild.id)], ephemeral });
    case 'annonces': {
      const channel = interaction.options.getChannel('salon');
      const message = interaction.options.getString('message');
      setConfig(guild.id, { channelId: channel?.id ?? null, ...(message && { message }) });
      return interaction.reply({ content: '✅ Annonces mises à jour.', embeds: [statusEmbed(guild.id)], ephemeral });
    }
    case 'recompense': {
      const level = interaction.options.getInteger('niveau', true);
      const role = interaction.options.getRole('role');
      const rewards = { ...configOf(guild.id).rewards };
      if (!role) {
        delete rewards[level];
      } else {
        if (role.managed || role.id === guild.id) return interaction.reply({ content: 'Ce rôle ne peut pas être donné.', ephemeral });
        if (role.permissions.has(PermissionFlagsBits.Administrator) || role.permissions.has(PermissionFlagsBits.ManageGuild) ||
            role.permissions.has(PermissionFlagsBits.BanMembers) || role.permissions.has(PermissionFlagsBits.ManageRoles)) {
          return interaction.reply({ content: `${role} a des permissions de modération : impossible d'en faire une récompense automatique.`, ephemeral });
        }
        if (role.position >= guild.members.me.roles.highest.position) {
          return interaction.reply({ content: `Mon rôle doit être au-dessus de ${role}.`, ephemeral });
        }
        rewards[level] = role.id;
      }
      setConfig(guild.id, { rewards });
      // Donne tout de suite le rôle à ceux qui ont déjà le niveau
      let given = 0;
      if (role) {
        const members = await guild.members.fetch().catch(() => null);
        for (const [id, e] of Object.entries(data[guild.id] ?? {})) {
          const m = members?.get(id);
          if (m && levelFromXp(e.xp).level >= level && !m.roles.cache.has(role.id)) {
            if (await m.roles.add(role, `Récompense niveau ${level}`).then(() => true, () => false)) given++;
          }
        }
      }
      return interaction.reply({
        content: role ? `✅ Niveau ${level} → ${role}.${given ? ` Donné à ${given} membre(s) qui l'avaient déjà atteint.` : ''}` : `✅ Récompense du niveau ${level} retirée.`,
        ephemeral,
      });
    }
    case 'ignorer': {
      const channel = interaction.options.getChannel('salon', true);
      const ignored = configOf(guild.id).ignored;
      const has = ignored.includes(channel.id);
      setConfig(guild.id, { ignored: has ? ignored.filter((id) => id !== channel.id) : [...ignored, channel.id] });
      return interaction.reply({ content: has ? `✅ ${channel} donne de nouveau de l'XP.` : `✅ Plus d'XP dans ${channel}.`, ephemeral });
    }
    case 'couleur': {
      let hex = interaction.options.getString('hex', true).trim();
      if (!hex.startsWith('#')) hex = `#${hex}`;
      if (!/^#[0-9a-f]{6}$/i.test(hex)) return interaction.reply({ content: 'Couleur invalide. Exemple : `#FF66CC`.', ephemeral });
      setConfig(guild.id, { color: hex.toUpperCase() });
      return interaction.reply({ content: '✅ Couleur mise à jour. Essaie `/rang`.', ephemeral });
    }
    case 'xp': {
      const user = interaction.options.getUser('membre', true);
      const add = interaction.options.getInteger('ajouter');
      const setLevel = interaction.options.getInteger('niveau');
      if (add === null && setLevel === null) return interaction.reply({ content: 'Indique `ajouter` ou `niveau`.', ephemeral });
      const member = await guild.members.fetch(user.id).catch(() => null);
      if (!member || user.bot) return interaction.reply({ content: 'Membre introuvable.', ephemeral });
      if (setLevel !== null) {
        entry(guild.id, user.id).xp = totalXpForLevel(setLevel);
        dirty = true;
        await onLevelUp(member, setLevel, null); // donne les rôles, annonce si salon fixe
      } else {
        await addXp(member, add, null);
      }
      const { level } = levelFromXp(entry(guild.id, user.id).xp);
      return interaction.reply({ content: `✅ ${user} est maintenant niveau **${level}** (${entry(guild.id, user.id).xp} XP).`, ephemeral });
    }
    case 'reset': {
      const user = interaction.options.getUser('membre');
      if (user) {
        delete data[guild.id]?.[user.id];
      } else {
        if (interaction.user.id !== guild.ownerId) {
          return interaction.reply({ content: 'Seul le propriétaire peut remettre tout le serveur à zéro.', ephemeral });
        }
        delete data[guild.id];
      }
      dirty = true;
      save();
      return interaction.reply({ content: user ? `✅ ${user} remis à zéro.` : '✅ Tous les niveaux du serveur ont été remis à zéro.', ephemeral });
    }
  }
}

module.exports = { definitions, handles, handle, onMessage, startVoiceXp, flush: save, levelFromXp, renderRankCard };
