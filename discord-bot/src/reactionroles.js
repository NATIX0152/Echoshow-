// Rôles par réaction : un message où chacun clique sur un emoji pour
// obtenir (ou retirer) un rôle. Chaque rôle a sa description.
const fs = require('fs');
const path = require('path');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, ChannelType } = require('discord.js');
const { log } = require('./logger');

const FILE = path.join(require('./paths').DATA_DIR, 'reactionroles.json');
let panels = {}; // messageId -> { guildId, channelId, title, description, color, unique, roles: [{ roleId, emoji, key, description }] }
try {
  panels = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  panels = {};
}
function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(panels, null, 2));
}

// Un rôle qui donne ces permissions ne doit jamais être en libre-service
const DANGEROUS =
  PermissionFlagsBits.Administrator | PermissionFlagsBits.ManageGuild | PermissionFlagsBits.ManageRoles |
  PermissionFlagsBits.ManageChannels | PermissionFlagsBits.BanMembers | PermissionFlagsBits.KickMembers |
  PermissionFlagsBits.ManageWebhooks | PermissionFlagsBits.ManageMessages | PermissionFlagsBits.MentionEveryone |
  PermissionFlagsBits.ModerateMembers;

// Clé d'un emoji : l'ID pour un emoji perso, le caractère sinon
const normalize = (s) => s.replace(/\uFE0F/g, '');
function parseEmoji(input) {
  const custom = input.trim().match(/^<(a?):(\w+):(\d+)>$/);
  if (custom) return { display: input.trim(), key: custom[3], react: custom[3] };
  const text = input.trim();
  if (!text || /[\w<>@#:]/.test(text) || [...text].length > 8) return null;
  return { display: text, key: normalize(text), react: text };
}
const keyOfReaction = (emoji) => emoji.id ?? normalize(emoji.name ?? '');

function buildEmbed(p) {
  const lines = p.roles.map((r) => `${r.emoji} — <@&${r.roleId}>${r.description ? `\n-# ${r.description}` : ''}`);
  return new EmbedBuilder()
    .setColor(p.color)
    .setTitle(p.title)
    .setDescription(
      [p.description, lines.join('\n\n') || '_Aucun rôle pour l\'instant._'].filter(Boolean).join('\n\n').slice(0, 4096),
    )
    .setFooter({ text: p.unique ? 'Clique sur un emoji pour choisir ton rôle (un seul à la fois)' : 'Clique sur un emoji pour avoir le rôle, enlève ta réaction pour le retirer' });
}

async function fetchPanelMessage(guild, messageId) {
  const p = panels[messageId];
  const channel = p && (await guild.channels.fetch(p.channelId).catch(() => null));
  return channel ? channel.messages.fetch(messageId).catch(() => null) : null;
}

const definition = new SlashCommandBuilder()
  .setName('rolesreaction')
  .setDescription('Rôles à choisir en cliquant sur un emoji')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .setDMPermission(false)
  .addSubcommand((s) =>
    s.setName('creer').setDescription('Créer un message de rôles')
      .addStringOption((o) => o.setName('titre').setDescription('Titre du message').setRequired(true).setMaxLength(200))
      .addStringOption((o) => o.setName('description').setDescription('Texte au-dessus des rôles (\\n = retour à la ligne)').setMaxLength(1500))
      .addChannelOption((o) =>
        o.setName('salon').setDescription('Salon (défaut : celui-ci)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addStringOption((o) => o.setName('couleur').setDescription('Couleur, ex. #5865F2'))
      .addBooleanOption((o) => o.setName('unique').setDescription('Un seul rôle à la fois (ex. choix de couleur)')),
  )
  .addSubcommand((s) =>
    s.setName('ajouter').setDescription('Ajouter un rôle au message')
      .addStringOption((o) => o.setName('message_id').setDescription('ID du message de rôles').setRequired(true).setAutocomplete(true))
      .addRoleOption((o) => o.setName('role').setDescription('Rôle à donner').setRequired(true))
      .addStringOption((o) => o.setName('emoji').setDescription('Emoji sur lequel cliquer').setRequired(true))
      .addStringOption((o) => o.setName('description').setDescription('Description du rôle').setMaxLength(200)),
  )
  .addSubcommand((s) =>
    s.setName('retirer').setDescription('Retirer un rôle du message')
      .addStringOption((o) => o.setName('message_id').setDescription('ID du message de rôles').setRequired(true).setAutocomplete(true))
      .addRoleOption((o) => o.setName('role').setDescription('Rôle à retirer').setRequired(true)),
  )
  .addSubcommand((s) =>
    s.setName('modifier').setDescription('Changer le titre, la description ou la couleur')
      .addStringOption((o) => o.setName('message_id').setDescription('ID du message de rôles').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('titre').setDescription('Nouveau titre').setMaxLength(200))
      .addStringOption((o) => o.setName('description').setDescription('Nouvelle description').setMaxLength(1500))
      .addStringOption((o) => o.setName('couleur').setDescription('Nouvelle couleur, ex. #FF66CC'))
      .addBooleanOption((o) => o.setName('unique').setDescription('Un seul rôle à la fois')),
  )
  .addSubcommand((s) => s.setName('liste').setDescription('Voir les messages de rôles du serveur'))
  .toJSON();

const handles = (name) => name === 'rolesreaction';

function parseColor(input, fallback) {
  if (!input) return fallback;
  const hex = input.trim().replace(/^#/, '');
  return /^[0-9a-f]{6}$/i.test(hex) ? parseInt(hex, 16) : null;
}

function checkRole(interaction, role) {
  const guild = interaction.guild;
  if (role.id === guild.id || role.managed) return 'Ce rôle ne peut pas être attribué.';
  if (role.permissions.bitfield & DANGEROUS) {
    return `${role} a des permissions de modération/administration : impossible de le mettre en libre-service.`;
  }
  if (role.position >= guild.members.me.roles.highest.position) return `Mon rôle doit être placé au-dessus de ${role}.`;
  if (interaction.user.id !== guild.ownerId && role.position >= interaction.member.roles.highest.position) {
    return 'Tu ne peux pas proposer un rôle égal ou supérieur au tien.';
  }
  return null;
}

async function handle(interaction) {
  const sub = interaction.options.getSubcommand();
  const guild = interaction.guild;
  const ephemeral = true;

  if (sub === 'creer') {
    const channel = interaction.options.getChannel('salon') ?? interaction.channel;
    const color = parseColor(interaction.options.getString('couleur'), 0x7c5cff);
    if (color === null) return interaction.reply({ content: 'Couleur invalide. Exemple : `#5865F2`.', ephemeral });
    const p = {
      guildId: guild.id,
      channelId: channel.id,
      title: interaction.options.getString('titre', true),
      description: (interaction.options.getString('description') ?? '').replace(/\\n/g, '\n'),
      color,
      unique: interaction.options.getBoolean('unique') ?? false,
      roles: [],
    };
    const msg = await channel.send({ embeds: [buildEmbed(p)] }).catch(() => null);
    if (!msg) return interaction.reply({ content: `Je ne peux pas écrire dans ${channel}.`, ephemeral });
    panels[msg.id] = p;
    save();
    return interaction.reply({
      content: `✅ Message créé dans ${channel} (ID : \`${msg.id}\`).\nAjoute des rôles avec \`/rolesreaction ajouter\`.`,
      ephemeral,
    });
  }

  if (sub === 'liste') {
    const mine = Object.entries(panels).filter(([, p]) => p.guildId === guild.id);
    if (!mine.length) return interaction.reply({ content: 'Aucun message de rôles.', ephemeral });
    const text = mine
      .map(([id, p]) => `• **${p.title}** — <#${p.channelId}> — ${p.roles.length} rôle(s) — \`${id}\` — [voir](https://discord.com/channels/${guild.id}/${p.channelId}/${id})`)
      .join('\n');
    return interaction.reply({ content: text.slice(0, 2000), ephemeral });
  }

  const messageId = interaction.options.getString('message_id', true).trim();
  const p = panels[messageId];
  if (!p || p.guildId !== guild.id) return interaction.reply({ content: 'Message de rôles introuvable. Vois `/rolesreaction liste`.', ephemeral });
  const message = await fetchPanelMessage(guild, messageId);
  if (!message) {
    delete panels[messageId];
    save();
    return interaction.reply({ content: 'Ce message a été supprimé : je l\'ai retiré de la liste.', ephemeral });
  }

  if (sub === 'ajouter') {
    const role = interaction.options.getRole('role', true);
    const problem = checkRole(interaction, role);
    if (problem) return interaction.reply({ content: problem, ephemeral });
    const emoji = parseEmoji(interaction.options.getString('emoji', true));
    if (!emoji) return interaction.reply({ content: 'Emoji invalide : mets un seul emoji (ex. 🎮 ou un emoji du serveur).', ephemeral });
    if (p.roles.length >= 20) return interaction.reply({ content: 'Maximum 20 rôles par message (limite de réactions Discord).', ephemeral });
    if (p.roles.some((r) => r.key === emoji.key && r.roleId !== role.id)) {
      return interaction.reply({ content: 'Cet emoji est déjà utilisé pour un autre rôle sur ce message.', ephemeral });
    }
    try {
      await message.react(emoji.react);
    } catch {
      return interaction.reply({ content: 'Je ne peux pas utiliser cet emoji (emoji d\'un autre serveur ?).', ephemeral });
    }
    const description = interaction.options.getString('description') ?? '';
    const existing = p.roles.find((r) => r.roleId === role.id);
    if (existing && existing.key !== emoji.key) {
      await message.reactions.cache.find((r) => keyOfReaction(r.emoji) === existing.key)?.users.remove(interaction.client.user).catch(() => {});
    }
    p.roles = p.roles.filter((r) => r.roleId !== role.id);
    p.roles.push({ roleId: role.id, emoji: emoji.display, key: emoji.key, description });
    save();
    await message.edit({ embeds: [buildEmbed(p)] });
    return interaction.reply({ content: `✅ ${emoji.display} → ${role} ajouté.`, ephemeral });
  }

  if (sub === 'retirer') {
    const role = interaction.options.getRole('role', true);
    const r = p.roles.find((x) => x.roleId === role.id);
    if (!r) return interaction.reply({ content: `${role} n'est pas sur ce message.`, ephemeral });
    p.roles = p.roles.filter((x) => x.roleId !== role.id);
    save();
    await message.reactions.cache.find((x) => keyOfReaction(x.emoji) === r.key)?.remove().catch(() => {});
    await message.edit({ embeds: [buildEmbed(p)] });
    return interaction.reply({ content: `✅ ${role} retiré du message.`, ephemeral });
  }

  if (sub === 'modifier') {
    const title = interaction.options.getString('titre');
    const description = interaction.options.getString('description');
    const colorInput = interaction.options.getString('couleur');
    const unique = interaction.options.getBoolean('unique');
    if (colorInput) {
      const color = parseColor(colorInput);
      if (color === null) return interaction.reply({ content: 'Couleur invalide. Exemple : `#5865F2`.', ephemeral });
      p.color = color;
    }
    if (title) p.title = title;
    if (description !== null) p.description = description.replace(/\\n/g, '\n');
    if (unique !== null) p.unique = unique;
    save();
    await message.edit({ embeds: [buildEmbed(p)] });
    return interaction.reply({ content: '✅ Message mis à jour.', ephemeral });
  }
}

async function autocomplete(interaction) {
  const q = interaction.options.getFocused().toLowerCase();
  const choices = Object.entries(panels)
    .filter(([id, p]) => p.guildId === interaction.guildId && (p.title.toLowerCase().includes(q) || id.includes(q)))
    .slice(0, 25)
    .map(([id, p]) => ({ name: `${p.title} (${id})`.slice(0, 100), value: id }));
  await interaction.respond(choices).catch(() => {});
}

// ---------- Réactions ----------

async function onReaction(reaction, user, added) {
  if (user.partial) await user.fetch().catch(() => null);
  if (user.bot) return;
  const p = panels[reaction.message.id];
  if (!p) return;
  if (reaction.partial) await reaction.fetch().catch(() => null);
  const entry = p.roles.find((r) => r.key === keyOfReaction(reaction.emoji));
  const guild = reaction.message.guild;
  if (!guild) return;

  // Emoji qui ne correspond à aucun rôle : on l'enlève
  if (!entry) {
    if (added) await reaction.users.remove(user.id).catch(() => {});
    return;
  }
  const member = await guild.members.fetch(user.id).catch(() => null);
  const role = guild.roles.cache.get(entry.roleId);
  if (!member || !role) return;

  if (!added) {
    await member.roles.remove(role, 'Rôle par réaction').catch(() => {});
    return;
  }
  // Re-vérifie au moment du clic (le rôle a pu recevoir des permissions entre-temps)
  if (role.permissions.bitfield & DANGEROUS) {
    await reaction.users.remove(user.id).catch(() => {});
    log(guild, { category: 'securite', level: 'danger', title: 'Rôle par réaction bloqué', description: `${role} a des permissions dangereuses : il n'est pas donné.` });
    return;
  }
  await member.roles.add(role, 'Rôle par réaction').catch(() => {});

  if (p.unique) {
    const others = p.roles.filter((r) => r.roleId !== entry.roleId);
    const toRemove = others.map((r) => r.roleId).filter((id) => member.roles.cache.has(id));
    if (toRemove.length) await member.roles.remove(toRemove, 'Rôle par réaction (choix unique)').catch(() => {});
    for (const r of others) {
      const react = reaction.message.reactions.cache.find((x) => keyOfReaction(x.emoji) === r.key);
      if (react) react.users.remove(user.id).catch(() => {});
    }
  }
}

module.exports = {
  definitions: [definition],
  handles,
  handle,
  autocomplete,
  onReactionAdd: (r, u) => onReaction(r, u, true),
  onReactionRemove: (r, u) => onReaction(r, u, false),
  parseEmoji,
};
