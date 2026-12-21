// Style commun du bot : couleurs, mise en forme automatique des réponses,
// menu /help.
const {
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  SlashCommandBuilder,
} = require('discord.js');

const COLORS = {
  brand: 0x7c5cff, // violet
  success: 0x2ecc71,
  error: 0xe74c3c,
  warn: 0xf1c40f,
  info: 0x3498db,
};

const SUCCESS = /^(✅|🔓|🔒|🔊|🔇|👢|🔨|🧹|🧽|➕|➖|✏️|🎉|💸|🛍️|🏦|👛|📋|🤝|💱|🔁|🙋)/u;
const ERROR = /^❌|^(Il faut|Tu ne peux|Tu n'as|Je ne peux|Je n'arrive|Impossible|Ce rôle|Ce membre|Cette commande|Ce giveaway|Réservé|Seul le|Durée invalide|Couleur invalide|Montant invalide|Mise invalide|Emoji invalide|Destinataire invalide|Victime invalide|Indique|Choisis d'abord|Envoie une|Le lien doit|Personne de banni|Article introuvable|Giveaway introuvable|Message de rôles introuvable|Membre introuvable|Ce salon|Plus aucun|Maximum|Mon rôle|Discord ne permet|Les liens ne sont pas|On ne peut pas|Les bots)/u;
const WARN = /^(⚠️|⏳|😮‍💨|🚓|🚔)/u;

function kindOf(text) {
  if (ERROR.test(text)) return 'error';
  if (WARN.test(text)) return 'warn';
  if (SUCCESS.test(text)) return 'success';
  return 'brand';
}

// Transforme une réponse « texte seul » en carte colorée. Les réponses qui ont
// déjà une carte, un fichier ou des boutons ne sont pas touchées.
function style(payload, method) {
  if (typeof payload === 'string') payload = { content: payload };
  if (!payload || typeof payload !== 'object') return payload;
  const { content } = payload;
  if (!content || payload.embeds?.length || payload.files?.length || payload.components?.length) return payload;

  const kind = kindOf(content);
  const text = kind === 'error' && !content.startsWith('❌') ? `❌ ${content}` : content;
  const embed = new EmbedBuilder().setColor(COLORS[kind]).setDescription(text.slice(0, 4096));
  return {
    ...payload,
    // editReply / update : il faut vider le texte précédent
    content: method === 'editReply' || method === 'update' ? '' : undefined,
    embeds: [embed],
  };
}

// Applique le style à toutes les réponses d'une interaction
function wrap(interaction) {
  for (const method of ['reply', 'editReply', 'followUp', 'update']) {
    if (typeof interaction[method] !== 'function') continue;
    const original = interaction[method].bind(interaction);
    interaction[method] = (payload) => original(style(payload, method));
  }
}

// ---------- /help ----------

const CATEGORIES = [
  { id: 'protection', emoji: '🛡️', name: 'Protection', desc: 'Anti-raid, anti-nuke, anti-link, anti-spam, anti-insulte, logs',
    commands: ['antiraid', 'antinuke', 'antilink', 'antispam', 'antiinsulte', 'insultes', 'securite', 'logs', 'whitelist'] },
  { id: 'moderation', emoji: '🔨', name: 'Modération', desc: 'Sanctions, avertissements, salons',
    commands: ['kick', 'ban', 'unban', 'mute', 'unmute', 'warn', 'warns', 'unwarn', 'sanctions', 'clear', 'lock', 'unlock'] },
  { id: 'gestion', emoji: '⚙️', name: 'Gestion', desc: 'Rôles, messages, arrivées et départs',
    commands: ['rank', 'derank', 'roleall', 'rolesreaction', 'say', 'bienvenue', 'depart', 'statut'], extra: ['`-perm` — liste des rôles et de leurs permissions'] },
  { id: 'communaute', emoji: '🎫', name: 'Communauté', desc: 'Tickets et giveaways', commands: ['ticket', 'giveaway'] },
  { id: 'niveaux', emoji: '📈', name: 'Niveaux', desc: 'XP, rang, récompenses', commands: ['rang', 'niveaux'] },
  { id: 'economie', emoji: '💰', name: 'Économie', desc: 'Argent, jeux, boutique',
    commands: ['solde', 'daily', 'travail', 'payer', 'banque', 'voler', 'pileouface', 'machine', 'boutique', 'richesse', 'eco'] },
  { id: 'infos', emoji: '📊', name: 'Infos', desc: 'Statistiques et activité', commands: ['stats', 'u', 'invite', 'classement', 'classementmessage', 'help'] },
];

const helpDefinition = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Toutes les commandes du bot')
  .setDMPermission(false)
  .toJSON();

const HELP_MENU = 'help:menu';

function helpMenu(selected) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(HELP_MENU)
      .setPlaceholder('📂 Choisis une catégorie')
      .addOptions(
        { label: 'Accueil', value: 'home', emoji: '🏠', default: selected === 'home' },
        ...CATEGORIES.map((c) => ({ label: c.name, value: c.id, emoji: c.emoji, description: c.desc, default: selected === c.id })),
      ),
  );
}

function helpHome(client, guild) {
  return new EmbedBuilder()
    .setColor(COLORS.brand)
    .setAuthor({ name: `${client.user.username} — Aide`, iconURL: client.user.displayAvatarURL() })
    .setThumbnail(client.user.displayAvatarURL({ size: 256 }))
    .setDescription(
      'Bienvenue ! Choisis une catégorie dans le menu ci-dessous pour voir ses commandes.\n\u200b',
    )
    .addFields(CATEGORIES.map((c) => ({ name: `${c.emoji} ${c.name}`, value: `-# ${c.desc}\n\`${c.commands.length}\` commande(s)`, inline: true })))
    .setFooter({ text: guild.name, iconURL: guild.iconURL() ?? undefined })
    .setTimestamp();
}

function helpCategory(client, guild, id, definitions) {
  const cat = CATEGORIES.find((c) => c.id === id);
  const byName = Object.fromEntries(definitions.map((d) => [d.name, d]));
  // ID des commandes enregistrées : permet d'afficher des mentions cliquables
  const registered = guild.commands.cache;
  const lines = cat.commands
    .filter((n) => byName[n])
    .map((n) => {
      const cmd = registered.find((c) => c.name === n);
      const mention = cmd ? `</${n}:${cmd.id}>` : `\`/${n}\``;
      const subs = (byName[n].options || []).filter((o) => o.type === 1).map((o) => `\`${o.name}\``);
      return `${mention} — ${byName[n].description}${subs.length ? `\n-# ${subs.join(' · ')}` : ''}`;
    });
  if (cat.extra) lines.push(...cat.extra);
  return new EmbedBuilder()
    .setColor(COLORS.brand)
    .setAuthor({ name: `${client.user.username} — Aide`, iconURL: client.user.displayAvatarURL() })
    .setTitle(`${cat.emoji} ${cat.name}`)
    .setDescription(lines.join('\n\n').slice(0, 4096))
    .setFooter({ text: guild.name, iconURL: guild.iconURL() ?? undefined });
}

async function handleHelp(interaction, definitions) {
  if (!interaction.guild.commands.cache.size) await interaction.guild.commands.fetch().catch(() => {});
  return interaction.reply({ embeds: [helpHome(interaction.client, interaction.guild)], components: [helpMenu('home')], ephemeral: true });
}

async function handleHelpMenu(interaction, definitions) {
  const id = interaction.values[0];
  const embed = id === 'home'
    ? helpHome(interaction.client, interaction.guild)
    : helpCategory(interaction.client, interaction.guild, id, definitions);
  return interaction.update({ embeds: [embed], components: [helpMenu(id)] });
}

module.exports = { COLORS, style, wrap, helpDefinition, HELP_MENU, handleHelp, handleHelpMenu, CATEGORIES };
