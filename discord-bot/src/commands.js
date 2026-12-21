const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ChannelType,
} = require('discord.js');
const store = require('./store');
const antiraid = require('./modules/antiraid');
const { sendRejoinLink, kickedWithLink } = require('./invite');
const warns = require('./warns');
const welcome = require('./welcome');
const activity = require('./activity');
const reactionroles = require('./reactionroles');
const tickets = require('./tickets');
const invites = require('./invites');
const statusvoice = require('./statusvoice');
const weeklyboard = require('./weeklyboard');
const levels = require('./levels');
const economy = require('./economy');
const ui = require('./ui');
const giveaway = require('./giveaway');
const logger = require('./logger');
const { log } = logger;
const { findInsult } = require('./modules/antiinsult');
const LOG_CHOICES = Object.entries(logger.TYPES).map(([value, t]) => ({ name: `${t.emoji} ${t.label}`, value }));
const antinuke = require('./modules/antinuke');
const antilink = require('./modules/antilink');
const { AuditLogEvent } = require('discord.js');


const PROTECTIONS = {
  antiraid: { label: 'Anti-raid', desc: 'expulse les arrivées massives (4 en 10 s → mode raid 5 min)' },
  antinuke: { label: 'Anti-nuke', desc: 'neutralise qui détruit le serveur et annule ses actions (3 en 15 s)' },
  antilink: { label: 'Anti-link', desc: 'supprime les liens des membres sans « Gérer les messages »' },
  antispam: { label: 'Anti-spam', desc: 'flood, messages répétés, mentions de masse → suppression + mute (5 min, 30 min, 2 h)' },
  antiinsulte: { label: 'Anti-insulte', desc: 'supprime les insultes (même déguisées) · 3 en 5 min = mute 10 min' },
};

const fmt = (on) => (on ? '🟢 Activé' : '🔴 Désactivé');

function protectionCommand(key) {
  return new SlashCommandBuilder()
    .setName(key)
    .setDescription(`Gérer l'${PROTECTIONS[key].label.toLowerCase()}`)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addStringOption((o) =>
      o
        .setName('action')
        .setDescription('Activer, désactiver ou voir l\'état')
        .setRequired(true)
        .addChoices(
          { name: 'activer', value: 'on' },
          { name: 'désactiver', value: 'off' },
          { name: 'état', value: 'etat' },
        ),
    );
}

const definitions = [
  ...Object.keys(PROTECTIONS).map(protectionCommand),
  new SlashCommandBuilder()
    .setName('securite')
    .setDescription('Voir l\'état de toutes les protections')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName('stats')
    .setDescription('Statistiques du serveur')
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName('roleall')
    .setDescription('Donner un rôle à tout le monde')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addRoleOption((o) => o.setName('role').setDescription('Rôle à donner').setRequired(true))
    .addStringOption((o) =>
      o
        .setName('cible')
        .setDescription('Qui reçoit le rôle (par défaut : tout le monde)')
        .addChoices(
          { name: 'tout le monde', value: 'tous' },
          { name: 'membres (humains) seulement', value: 'humains' },
          { name: 'bots seulement', value: 'bots' },
        ),
    ),
  new SlashCommandBuilder()
    .setName('lock')
    .setDescription('Verrouiller un salon (plus personne ne peut écrire)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .setDMPermission(false)
    .addChannelOption((o) =>
      o.setName('salon').setDescription('Salon à verrouiller (par défaut : celui-ci)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice),
    ),
  new SlashCommandBuilder()
    .setName('unlock')
    .setDescription('Déverrouiller un salon')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .setDMPermission(false)
    .addChannelOption((o) =>
      o.setName('salon').setDescription('Salon à déverrouiller (par défaut : celui-ci)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice),
    ),
  new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Expulser un membre (il reçoit en MP un lien pour revenir)')
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre à expulser').setRequired(true))
    .addStringOption((o) => o.setName('raison').setDescription('Raison')),
  new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Bannir un membre (ou un ID, même s\'il n\'est pas sur le serveur)')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre ou ID').setRequired(true))
    .addStringOption((o) => o.setName('raison').setDescription('Raison'))
    .addIntegerOption((o) =>
      o.setName('supprimer_messages').setDescription('Supprimer ses messages récents')
        .addChoices(
          { name: 'non', value: 0 },
          { name: 'dernière heure', value: 3600 },
          { name: 'dernières 24 h', value: 86400 },
          { name: '7 derniers jours', value: 604800 },
        ),
    ),
  new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Débannir quelqu\'un')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .setDMPermission(false)
    .addStringOption((o) =>
      o.setName('utilisateur').setDescription('Pseudo ou ID de la personne bannie').setRequired(true).setAutocomplete(true),
    )
    .addStringOption((o) => o.setName('raison').setDescription('Raison'))
    .addBooleanOption((o) => o.setName('envoyer_lien').setDescription('Lui envoyer un lien pour revenir en MP (défaut : oui)')),
  new SlashCommandBuilder()
    .setName('say')
    .setDescription('Faire parler le bot')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .setDMPermission(false)
    .addStringOption((o) =>
      o.setName('message').setDescription('Ce que le bot doit dire (\\n pour un retour à la ligne)').setRequired(true).setMaxLength(2000),
    )
    .addChannelOption((o) =>
      o.setName('salon').setDescription('Salon (défaut : celui-ci)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice),
    ),
  new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Supprimer des messages dans ce salon')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .setDMPermission(false)
    .addIntegerOption((o) =>
      o.setName('nombre').setDescription('Combien de messages (1 à 1000)').setRequired(true).setMinValue(1).setMaxValue(1000),
    )
    .addUserOption((o) => o.setName('membre').setDescription('Seulement les messages de ce membre'))
    .addStringOption((o) =>
      o.setName('type').setDescription('Seulement un type de messages')
        .addChoices(
          { name: 'bots', value: 'bots' },
          { name: 'humains', value: 'humains' },
          { name: 'liens', value: 'liens' },
          { name: 'fichiers / images', value: 'fichiers' },
        ),
    ),
  new SlashCommandBuilder()
    .setName('rank')
    .setDescription('Donner un rôle à un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
    .addRoleOption((o) => o.setName('role').setDescription('Rôle à donner').setRequired(true))
    .addStringOption((o) => o.setName('raison').setDescription('Raison').setMaxLength(300)),
  new SlashCommandBuilder()
    .setName('derank')
    .setDescription('Retirer un rôle à un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
    .addRoleOption((o) => o.setName('role').setDescription('Rôle à retirer (vide = tous ceux que tu peux retirer)'))
    .addStringOption((o) => o.setName('raison').setDescription('Raison').setMaxLength(300)),
  new SlashCommandBuilder()
    .setName('mute')
    .setDescription('Rendre un membre muet (exclusion temporaire Discord)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre à rendre muet').setRequired(true))
    .addStringOption((o) =>
      o.setName('duree').setDescription('Durée : 10m, 1h, 2j, 1h30m… (défaut 10m, max 28j)'),
    )
    .addStringOption((o) => o.setName('raison').setDescription('Raison')),
  new SlashCommandBuilder()
    .setName('unmute')
    .setDescription('Rendre la parole à un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
    .addStringOption((o) => o.setName('raison').setDescription('Raison')),
  ...warns.definitions,
  ...welcome.definitions,
  ...activity.definitions,
  ...reactionroles.definitions,
  ...tickets.definitions,
  ...invites.definitions,
  ...statusvoice.definitions,
  ...weeklyboard.definitions,
  ...levels.definitions,
  ...economy.definitions,
  ui.helpDefinition,
  giveaway.definition,
  new SlashCommandBuilder()
    .setName('logs')
    .setDescription('Salons de logs : général, giveaways, chat, sanctions, sécurité, tickets, invitations, rôles')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('creer').setDescription('Créer automatiquement les salons de logs (seulement ceux qui manquent)'))
    .addSubcommand((s) =>
      s.setName('definir').setDescription('Choisir le salon d\'un type de logs')
        .addStringOption((o) => o.setName('type').setDescription('Type de logs').setRequired(true).addChoices(...LOG_CHOICES))
        .addChannelOption((o) =>
          o.setName('salon').setDescription('Salon').setRequired(true).addChannelTypes(ChannelType.GuildText),
        ),
    )
    .addSubcommand((s) =>
      s.setName('desactiver').setDescription('Arrêter un type de logs')
        .addStringOption((o) => o.setName('type').setDescription('Type de logs').setRequired(true)
          .addChoices(...LOG_CHOICES, { name: 'tous', value: 'tous' })),
    )
    .addSubcommand((s) => s.setName('etat').setDescription('Voir les salons de logs')),
  new SlashCommandBuilder()
    .setName('insultes')
    .setDescription('Mots interdits de l\'anti-insulte')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s.setName('ajouter').setDescription('Ajouter un mot ou une expression interdite')
        .addStringOption((o) => o.setName('mot').setDescription('Mot ou expression').setRequired(true).setMaxLength(60)),
    )
    .addSubcommand((s) =>
      s.setName('retirer').setDescription('Retirer un mot ajouté')
        .addStringOption((o) => o.setName('mot').setDescription('Mot ou expression').setRequired(true).setMaxLength(60)),
    )
    .addSubcommand((s) => s.setName('liste').setDescription('Voir les mots ajoutés'))
    .addSubcommand((s) =>
      s.setName('tester').setDescription('Tester si un texte serait détecté')
        .addStringOption((o) => o.setName('texte').setDescription('Texte').setRequired(true).setMaxLength(500)),
    ),
  new SlashCommandBuilder()
    .setName('whitelist')
    .setDescription('Membres et bots de confiance, ignorés par les protections')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s.setName('ajouter').setDescription('Ajouter un membre ou un bot (propriétaire uniquement)')
        .addUserOption((o) => o.setName('membre').setDescription('Membre ou bot').setRequired(true)),
    )
    .addSubcommand((s) =>
      s.setName('retirer').setDescription('Retirer un membre ou un bot (propriétaire uniquement)')
        .addUserOption((o) => o.setName('membre').setDescription('Membre ou bot').setRequired(true)),
    )
    .addSubcommand((s) => s.setName('liste').setDescription('Voir la liste blanche')),
];

async function handleBan(interaction) {
  const guild = interaction.guild;
  const user = interaction.options.getUser('membre', true);
  const reason = interaction.options.getString('raison') ?? undefined;
  const deleteMessageSeconds = interaction.options.getInteger('supprimer_messages') ?? 0;

  if (user.id === interaction.user.id) return interaction.reply({ content: 'Tu ne peux pas te bannir toi-même.', ephemeral: true });
  if (user.id === guild.ownerId) return interaction.reply({ content: 'Impossible de bannir le propriétaire.', ephemeral: true });
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (member) {
    if (!member.bannable) return interaction.reply({ content: 'Je ne peux pas bannir ce membre (rôle trop haut).', ephemeral: true });
    if (interaction.user.id !== guild.ownerId && member.roles.highest.position >= interaction.member.roles.highest.position) {
      return interaction.reply({ content: 'Tu ne peux pas bannir quelqu\'un de rang égal ou supérieur.', ephemeral: true });
    }
  }
  await interaction.deferReply();

  // Prévenir avant (après le ban, le MP ne passe plus)
  const dm = member
    ? await user
        .send({
          embeds: [
            new EmbedBuilder()
              .setColor(0xed4245)
              .setTitle(`Tu as été banni de ${guild.name}`)
              .setDescription(`Raison : ${reason ?? 'aucune'}`),
          ],
        })
        .then(() => true, () => false)
    : false;

  try {
    await guild.members.ban(user.id, { reason: `${reason ?? 'Sans raison'} — par ${interaction.user.tag}`, deleteMessageSeconds });
  } catch {
    return interaction.editReply('❌ Bannissement impossible (ID invalide ou permission manquante).');
  }
  antinuke.track(guild, interaction.user.id, AuditLogEvent.MemberBanAdd, user.id);
  log(guild, {
    level: 'danger',
    category: 'sanctions',
    title: 'Membre banni',
    description: `${user} (${user.tag}, \`${user.id}\`) par ${interaction.user}\nRaison : ${reason ?? 'aucune'}`,
  });
  await interaction.editReply(`🔨 **${user.tag}** a été banni.${member ? (dm ? ' Il a été prévenu en MP.' : ' (MP impossible.)') : ''}`);
}

async function handleUnban(interaction) {
  const guild = interaction.guild;
  const input = interaction.options.getString('utilisateur', true).trim();
  const reason = interaction.options.getString('raison') ?? undefined;
  const sendLink = interaction.options.getBoolean('envoyer_lien') ?? true;
  const id = input.replace(/[<@!>]/g, '');

  await interaction.deferReply();
  const bans = await guild.bans.fetch().catch(() => null);
  const ban =
    bans?.get(id) ??
    bans?.find((b) => b.user.username.toLowerCase() === input.toLowerCase() || b.user.tag.toLowerCase() === input.toLowerCase());
  if (!ban) return interaction.editReply('❌ Personne de banni ne correspond à ça.');

  try {
    await guild.members.unban(ban.user.id, `${reason ?? 'Sans raison'} — par ${interaction.user.tag}`);
  } catch {
    return interaction.editReply('❌ Débannissement impossible (permission manquante).');
  }
  // Après un unban, plus de serveur en commun : le MP ne passe que si la
  // personne partage un autre serveur avec le bot.
  const linkSent = sendLink ? await sendRejoinLink(guild, ban.user, null, true).catch(() => false) : false;
  log(guild, {
    level: 'ok',
    category: 'sanctions',
    title: 'Membre débanni',
    description: `${ban.user} (${ban.user.tag}) par ${interaction.user}\nRaison : ${reason ?? 'aucune'}`,
  });
  await interaction.editReply(
    `✅ **${ban.user.tag}** a été débanni.${sendLink ? (linkSent ? ' Lien de retour envoyé en MP.' : ' (MP impossible : aucun serveur en commun avec le bot.)') : ''}`,
  );
}

async function handleUnbanAutocomplete(interaction) {
  const query = interaction.options.getFocused().toLowerCase();
  const bans = await interaction.guild.bans.fetch().catch(() => null);
  const choices = [...(bans?.values() ?? [])]
    .filter((b) => b.user.tag.toLowerCase().includes(query) || b.user.id.includes(query))
    .slice(0, 25)
    .map((b) => ({ name: `${b.user.tag} (${b.user.id})`.slice(0, 100), value: b.user.id }));
  await interaction.respond(choices).catch(() => {});
}

async function handleSay(interaction) {
  const channel = interaction.options.getChannel('salon') ?? interaction.channel;
  const content = interaction.options.getString('message', true).replace(/\\n/g, '\n');
  const member = interaction.member;

  // Le bot n'est pas soumis à l'anti-link : on vérifie donc pour la personne
  if (
    store.get(interaction.guildId).antilink &&
    !member.permissions.has(PermissionFlagsBits.ManageMessages) &&
    !store.isTrusted(interaction.guild, interaction.user.id) &&
    antilink.hasLink({ content, embeds: [] })
  ) {
    return interaction.reply({ content: 'Les liens ne sont pas autorisés (anti-link activé).', ephemeral: true });
  }
  if (!channel.permissionsFor(member)?.has(PermissionFlagsBits.SendMessages)) {
    return interaction.reply({ content: `Tu ne peux pas écrire dans ${channel}.`, ephemeral: true });
  }

  // @everyone / @here / rôles seulement si la personne en a le droit elle-même
  const canPing = member.permissions.has(PermissionFlagsBits.MentionEveryone);
  const sent = await channel
    .send({ content, allowedMentions: canPing ? { parse: ['users', 'roles', 'everyone'] } : { parse: ['users'] } })
    .catch(() => null);
  if (!sent) return interaction.reply({ content: `Je ne peux pas écrire dans ${channel}.`, ephemeral: true });

  await interaction.reply({ content: `✅ Message envoyé dans ${channel}.`, ephemeral: true });
  log(interaction.guild, {
    category: 'chat',
    title: '/say',
    description: `${interaction.user} dans ${channel} ([voir](${sent.url}))\n\`\`\`${content.slice(0, 1000).replace(/`/g, "'")}\`\`\``,
  });
}

const FOURTEEN_DAYS = 14 * 24 * 3600_000 - 60_000;

async function handleClear(interaction) {
  const channel = interaction.channel;
  const wanted = interaction.options.getInteger('nombre', true);
  const user = interaction.options.getUser('membre');
  const type = interaction.options.getString('type');

  if (!channel.permissionsFor(interaction.guild.members.me)?.has(PermissionFlagsBits.ManageMessages)) {
    return interaction.reply({ content: 'Il me manque la permission « Gérer les messages » ici.', ephemeral: true });
  }
  await interaction.deferReply({ ephemeral: true });

  const matches = (m) =>
    !m.pinned &&
    (!user || m.author.id === user.id) &&
    (type !== 'bots' || m.author.bot) &&
    (type !== 'humains' || !m.author.bot) &&
    (type !== 'liens' || antilink.hasLink(m)) &&
    (type !== 'fichiers' || m.attachments.size > 0);

  // Discord ne supprime en masse que les messages de moins de 14 jours
  let deleted = 0;
  let scanned = 0;
  let before;
  let tooOld = false;
  while (deleted < wanted && scanned < 5000 && !tooOld) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch?.size) break;
    scanned += batch.size;
    before = batch.last().id;
    const recent = batch.filter((m) => Date.now() - m.createdTimestamp < FOURTEEN_DAYS);
    if (recent.size < batch.size) tooOld = true;
    const toDelete = [...recent.filter(matches).values()].slice(0, wanted - deleted);
    if (toDelete.length) {
      logger.markClearing(channel.id);
      const done = await channel.bulkDelete(toDelete, true).catch(() => null);
      deleted += done?.size ?? 0;
    }
  }

  const filters = [user && `de ${user}`, type && `type : ${type}`].filter(Boolean).join(', ');
  let text = `🧹 **${deleted}** message(s) supprimé(s)${filters ? ` (${filters})` : ''}.`;
  if (deleted < wanted && tooOld) text += '\n-# Les messages de plus de 14 jours ne peuvent pas être supprimés en masse (limite de Discord).';
  await interaction.editReply(text);
  if (deleted) {
    log(interaction.guild, {
      category: 'chat',
      title: '/clear',
      description: `${interaction.user} a supprimé ${deleted} message(s) dans ${channel}${filters ? ` (${filters})` : ''}.`,
    });
  }
}

const MAX_MUTE = 28 * 24 * 3600_000;

function formatDuration(ms) {
  const parts = [];
  for (const [unit, size] of [['j', 86400e3], ['h', 3600e3], ['min', 60e3], ['s', 1e3]]) {
    const n = Math.floor(ms / size);
    if (n) parts.push(`${n} ${unit}`);
    ms -= n * size;
  }
  return parts.join(' ') || '0 s';
}

async function getModeratable(interaction, user) {
  const member = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!member) return { error: 'Ce membre n\'est pas sur le serveur.' };
  if (member.id === interaction.guild.ownerId) return { error: 'Impossible de toucher au propriétaire.' };
  if (member.permissions.has(PermissionFlagsBits.Administrator)) {
    return { error: 'Discord ne permet pas de rendre muet un administrateur.' };
  }
  if (!member.moderatable) return { error: 'Je ne peux pas modérer ce membre (son rôle est au-dessus du mien).' };
  if (
    interaction.user.id !== interaction.guild.ownerId &&
    member.roles.highest.position >= interaction.member.roles.highest.position
  ) {
    return { error: 'Tu ne peux pas modérer quelqu\'un de rang égal ou supérieur.' };
  }
  return { member };
}

async function handleMute(interaction) {
  const user = interaction.options.getUser('membre', true);
  const reason = interaction.options.getString('raison') ?? undefined;
  const durationText = interaction.options.getString('duree') ?? '10m';
  const duration = giveaway.parseDuration(durationText);
  if (duration < 1000 || duration > MAX_MUTE) {
    return interaction.reply({ content: 'Durée invalide. Exemples : `10m`, `1h`, `2j`, `1h30m` (max 28j).', ephemeral: true });
  }
  const { member, error } = await getModeratable(interaction, user);
  if (error) return interaction.reply({ content: error, ephemeral: true });

  try {
    await member.timeout(duration, `${reason ?? 'Sans raison'} — par ${interaction.user.tag}`);
  } catch {
    return interaction.reply({ content: 'Impossible de rendre ce membre muet.', ephemeral: true });
  }
  const until = Math.floor((Date.now() + duration) / 1000);
  user
    .send(`🔇 Tu as été rendu muet sur **${interaction.guild.name}** pendant ${formatDuration(duration)} (fin <t:${until}:R>).\nRaison : ${reason ?? 'aucune'}`)
    .catch(() => {});
  log(interaction.guild, {
    level: 'warn',
    category: 'sanctions',
    title: 'Membre rendu muet',
    description: `${user} (${user.tag}) par ${interaction.user} pendant ${formatDuration(duration)}\nRaison : ${reason ?? 'aucune'}`,
  });
  await interaction.reply(`🔇 ${user} est muet pendant **${formatDuration(duration)}** (fin <t:${until}:R>).`);
}

async function handleUnmute(interaction) {
  const user = interaction.options.getUser('membre', true);
  const reason = interaction.options.getString('raison') ?? undefined;
  const { member, error } = await getModeratable(interaction, user);
  if (error) return interaction.reply({ content: error, ephemeral: true });
  if (!member.isCommunicationDisabled()) {
    return interaction.reply({ content: `${user} n'est pas muet.`, ephemeral: true });
  }
  try {
    await member.timeout(null, `${reason ?? 'Sans raison'} — par ${interaction.user.tag}`);
  } catch {
    return interaction.reply({ content: 'Impossible de rendre la parole à ce membre.', ephemeral: true });
  }
  user.send(`🔊 Tu peux de nouveau parler sur **${interaction.guild.name}**.`).catch(() => {});
  log(interaction.guild, {
    level: 'ok',
    category: 'sanctions',
    title: 'Membre plus muet',
    description: `${user} (${user.tag}) par ${interaction.user}\nRaison : ${reason ?? 'aucune'}`,
  });
  await interaction.reply(`🔊 ${user} peut de nouveau parler.`);
}

function logsEmbed(guildId) {
  const channels = logger.channelsOf(guildId);
  return new EmbedBuilder()
    .setColor(0x7c5cff)
    .setTitle('📁 Salons de logs')
    .setDescription('-# Chaque log va dans son salon **et** dans le salon général.')
    .addFields(
      Object.entries(logger.TYPES).map(([type, t]) => ({
        name: `${t.emoji} ${t.label}`,
        value: `${channels[type] ? `<#${channels[type]}>` : '❌ aucun'}\n-# ${t.desc}`,
        inline: true,
      })),
    );
}

async function handleLogs(interaction) {
  const sub = interaction.options.getSubcommand();
  const guild = interaction.guild;
  const me = guild.members.me;

  if (sub === 'creer') {
    await interaction.deferReply({ ephemeral: true });
    const current = logger.channelsOf(guild.id);
    const missing = Object.keys(logger.TYPES).filter((t) => !guild.channels.cache.has(current[t]));
    if (!missing.length) {
      return interaction.editReply({ content: '✅ Tous les salons de logs existent déjà.', embeds: [logsEmbed(guild.id)] });
    }
    try {
      // On réutilise la catégorie des logs déjà créés, sinon on en crée une
      // visible seulement par le bot et les administrateurs
      let category = Object.values(current)
        .map((id) => guild.channels.cache.get(id)?.parent)
        .find(Boolean);
      if (!category) {
        category = await guild.channels.create({
          name: '📁 Logs',
          type: ChannelType.GuildCategory,
          permissionOverwrites: [
            { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
            { id: me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks] },
          ],
          reason: `/logs creer par ${interaction.user.tag}`,
        });
      }
      for (const type of missing) {
        const t = logger.TYPES[type];
        const channel = await guild.channels.create({
          name: t.channel,
          type: ChannelType.GuildText,
          parent: category.id,
          topic: `${t.emoji} Logs ${t.label.toLowerCase()} — ${t.desc}`,
          reason: `/logs creer par ${interaction.user.tag}`,
        });
        logger.setChannel(guild.id, type, channel.id);
      }
    } catch {
      return interaction.editReply('❌ Impossible de créer les salons (permission « Gérer les salons » manquante ?).');
    }
    log(guild, { level: 'ok', title: 'Salons de logs créés', description: `Par ${interaction.user}` });
    return interaction.editReply({
      content: `✅ Salon(s) créé(s) : ${missing.map((t) => `${logger.TYPES[t].emoji} ${logger.TYPES[t].label}`).join(', ')}.`,
      embeds: [logsEmbed(guild.id)],
    });
  }

  if (sub === 'definir') {
    const type = interaction.options.getString('type', true);
    const channel = interaction.options.getChannel('salon', true);
    if (!channel.permissionsFor(me)?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
      return interaction.reply({ content: `Je ne peux pas écrire dans ${channel}.`, ephemeral: true });
    }
    logger.setChannel(guild.id, type, channel.id);
    log(guild, { level: 'ok', title: `Salon de logs ${logger.TYPES[type].label.toLowerCase()} configuré`, description: `${channel} par ${interaction.user}` });
    return interaction.reply({ content: `✅ Logs ${logger.TYPES[type].label.toLowerCase()} → ${channel}`, embeds: [logsEmbed(guild.id)], ephemeral: true });
  }

  if (sub === 'desactiver') {
    const type = interaction.options.getString('type', true);
    for (const t of type === 'tous' ? Object.keys(logger.TYPES) : [type]) logger.setChannel(guild.id, t, null);
    return interaction.reply({ content: '✅ C\'est noté.', embeds: [logsEmbed(guild.id)], ephemeral: true });
  }

  return interaction.reply({ embeds: [logsEmbed(guild.id)], ephemeral: true });
}

async function handleInsultes(interaction) {
  const sub = interaction.options.getSubcommand();
  const guildId = interaction.guildId;
  const words = store.get(guildId).insultWords || [];
  if (sub === 'tester') {
    const found = findInsult(interaction.options.getString('texte', true), guildId);
    return interaction.reply({ content: found ? `⚠️ Détecté : **${found}**` : '✅ Rien de détecté.', ephemeral: true });
  }
  if (sub === 'liste') {
    return interaction.reply({
      content: `📋 **Mots ajoutés** (en plus de la liste intégrée) :\n${words.map((w) => `• ${w}`).join('\n') || '_aucun_'}`,
      ephemeral: true,
    });
  }
  const word = interaction.options.getString('mot', true).trim().toLowerCase();
  if (sub === 'ajouter') {
    if (words.includes(word)) return interaction.reply({ content: 'Ce mot est déjà dans la liste.', ephemeral: true });
    store.set(guildId, 'insultWords', [...words, word]);
    return interaction.reply({ content: `✅ « ${word} » ajouté.`, ephemeral: true });
  }
  if (!words.includes(word)) return interaction.reply({ content: 'Ce mot n\'est pas dans les mots ajoutés.', ephemeral: true });
  store.set(guildId, 'insultWords', words.filter((w) => w !== word));
  return interaction.reply({ content: `✅ « ${word} » retiré.`, ephemeral: true });
}

async function handleWhitelist(interaction) {
  const sub = interaction.options.getSubcommand();
  const guild = interaction.guild;
  const list = store.get(guild.id).whitelist;

  if (sub === 'liste') {
    const lines = [`👑 <@${guild.ownerId}> (propriétaire, toujours de confiance)`, ...list.map((id) => `• <@${id}>`)];
    return interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setTitle('🤝 Liste blanche')
          .setColor(0x57f287)
          .setDescription(lines.join('\n'))
          .setFooter({ text: 'Ignorés par l\'anti-raid, l\'anti-nuke et l\'anti-link' }),
      ],
      ephemeral: true,
    });
  }

  // Ajouter quelqu'un à la liste blanche, c'est lui permettre de détruire le
  // serveur sans être arrêté : seul le propriétaire peut le faire.
  if (interaction.user.id !== guild.ownerId) {
    return interaction.reply({ content: 'Seul le propriétaire du serveur peut modifier la liste blanche.', ephemeral: true });
  }
  const user = interaction.options.getUser('membre', true);
  if (user.id === guild.ownerId) {
    return interaction.reply({ content: 'Le propriétaire est déjà toujours de confiance.', ephemeral: true });
  }
  if (sub === 'ajouter') {
    if (list.includes(user.id)) return interaction.reply({ content: `${user} est déjà dans la liste blanche.`, ephemeral: true });
    store.set(guild.id, 'whitelist', [...list, user.id]);
    await interaction.reply({ content: `🤝 ${user} ajouté à la liste blanche.`, ephemeral: true });
    return log(guild, { category: 'securite', level: 'warn', title: 'Liste blanche : ajout', description: `${user} (${user.tag}) ajouté par ${interaction.user}` });
  }
  if (!list.includes(user.id)) return interaction.reply({ content: `${user} n'est pas dans la liste blanche.`, ephemeral: true });
  store.set(guild.id, 'whitelist', list.filter((id) => id !== user.id));
  await interaction.reply({ content: `${user} retiré de la liste blanche.`, ephemeral: true });
  return log(guild, { category: 'securite', title: 'Liste blanche : retrait', description: `${user} (${user.tag}) retiré par ${interaction.user}` });
}

const TARGET_LABEL = { tous: 'tout le monde', humains: 'tous les membres humains', bots: 'tous les bots' };

// ---------- /rank et /derank ----------
// Règle : personne (sauf le propriétaire) ne peut donner ou retirer un rôle
// égal ou plus haut que son propre rôle le plus haut, ni donner un rôle qui
// a des permissions qu'il n'a pas lui-même.
function roleProblem(interaction, role) {
  const guild = interaction.guild;
  const isOwner = interaction.user.id === guild.ownerId;
  if (role.id === guild.id) return 'On ne peut pas donner ou retirer @everyone.';
  if (role.managed) return `${role} est géré par une intégration (bot, boost…) : impossible.`;
  if (role.position >= guild.members.me.roles.highest.position) {
    return `Je ne peux pas gérer ${role} : mon rôle doit être placé **au-dessus** de lui.`;
  }
  if (!isOwner && role.position >= interaction.member.roles.highest.position) {
    return `Tu ne peux pas gérer ${role} : il est **égal ou plus haut** que ton rôle le plus haut.`;
  }
  return null;
}

async function handleRank(interaction, give) {
  const guild = interaction.guild;
  const user = interaction.options.getUser('membre', true);
  const role = interaction.options.getRole('role');
  const reason = interaction.options.getString('raison');
  const isOwner = interaction.user.id === guild.ownerId;
  const target = await guild.members.fetch(user.id).catch(() => null);
  if (!target) return interaction.reply({ content: 'Ce membre n\'est pas sur le serveur.', ephemeral: true });
  if (!isOwner && target.id !== interaction.user.id && target.roles.highest.position >= interaction.member.roles.highest.position) {
    return interaction.reply({ content: `Tu ne peux pas ${give ? 'rank' : 'derank'} quelqu'un de rang égal ou supérieur au tien.`, ephemeral: true });
  }
  if (give && target.id === interaction.user.id && !isOwner) {
    return interaction.reply({ content: 'Tu ne peux pas te rank toi-même.', ephemeral: true });
  }
  const auditReason = `/${give ? 'rank' : 'derank'} par ${interaction.user.tag}${reason ? ` — ${reason}` : ''}`;

  // /derank sans rôle : retire tous les rôles que l'auteur a le droit de retirer
  if (!give && !role) {
    const removable = target.roles.cache.filter((r) => !roleProblem(interaction, r));
    if (!removable.size) return interaction.reply({ content: `${user} n'a aucun rôle que tu peux retirer.`, ephemeral: true });
    try {
      await target.roles.remove(removable, auditReason);
    } catch {
      return interaction.reply({ content: 'Impossible de retirer les rôles.', ephemeral: true });
    }
    const list = removable.map((r) => `${r}`).join(' ');
    log(guild, { category: 'roles', level: 'warn', title: 'Derank complet', description: `${interaction.user} a retiré à ${user} : ${list}`, fields: reason ? [{ name: 'Raison', value: reason }] : [], user });
    return interaction.reply({ content: `⬇️ ${user} a perdu **${removable.size}** rôle(s) : ${list}`, allowedMentions: { parse: [] } });
  }

  const problem = roleProblem(interaction, role);
  if (problem) return interaction.reply({ content: problem, ephemeral: true });
  if (give) {
    const missing = interaction.member.permissions.missing(role.permissions);
    if (!isOwner && missing.length && !interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: `Tu ne peux pas donner ${role} : il a des permissions que tu n'as pas toi-même.`, ephemeral: true });
    }
    if (target.roles.cache.has(role.id)) return interaction.reply({ content: `${user} a déjà ${role}.`, ephemeral: true, allowedMentions: { parse: [] } });
  } else if (!target.roles.cache.has(role.id)) {
    return interaction.reply({ content: `${user} n'a pas ${role}.`, ephemeral: true, allowedMentions: { parse: [] } });
  }

  try {
    if (give) await target.roles.add(role, auditReason);
    else await target.roles.remove(role, auditReason);
  } catch {
    return interaction.reply({ content: 'Impossible de modifier les rôles de ce membre.', ephemeral: true });
  }
  log(guild, {
    category: 'roles',
    level: give ? 'ok' : 'warn',
    title: give ? 'Rank' : 'Derank',
    description: `${interaction.user} a ${give ? 'donné' : 'retiré'} ${role} à ${user}`,
    fields: reason ? [{ name: 'Raison', value: reason }] : [],
    user,
  });
  return interaction.reply({
    content: give ? `⬆️ ${user} a reçu ${role}.` : `⬇️ ${user} a perdu ${role}.`,
    allowedMentions: { parse: [] },
  });
}

async function handleRoleAll(interaction) {
  const role = interaction.options.getRole('role', true);
  const target = interaction.options.getString('cible') ?? 'tous';
  const guild = interaction.guild;
  const me = guild.members.me;

  if (role.managed || role.id === guild.id) {
    return interaction.reply({ content: 'Ce rôle ne peut pas être attribué manuellement.', ephemeral: true });
  }
  if (role.position >= me.roles.highest.position) {
    return interaction.reply({
      content: `Je ne peux pas donner ${role} : mon rôle doit être placé **au-dessus** de lui.`,
      ephemeral: true,
    });
  }
  if (interaction.user.id !== guild.ownerId && role.position >= interaction.member.roles.highest.position) {
    return interaction.reply({ content: `Tu ne peux pas donner un rôle égal ou supérieur au tien.`, ephemeral: true });
  }

  await interaction.deferReply();
  const members = await guild.members.fetch();
  const todo = members.filter(
    (m) =>
      !m.roles.cache.has(role.id) &&
      (target === 'tous' || (target === 'bots' ? m.user.bot : !m.user.bot)),
  );

  if (todo.size === 0) {
    return interaction.editReply(`Tout le monde dans la cible (${TARGET_LABEL[target]}) a déjà ${role}.`);
  }

  await interaction.editReply(`⏳ Ajout de ${role} à ${todo.size} membre(s) (${TARGET_LABEL[target]})…`);
  let ok = 0;
  let fail = 0;
  let last = Date.now();
  const list = [...todo.values()];
  // Par petits paquets en parallèle : rapide sans se faire bloquer par Discord
  for (let i = 0; i < list.length; i += 5) {
    const results = await Promise.all(
      list.slice(i, i + 5).map((m) =>
        m.roles.add(role, `/roleall par ${interaction.user.tag}`).then(() => true, () => false),
      ),
    );
    for (const r of results) r ? ok++ : fail++;
    if (Date.now() - last > 3000) {
      last = Date.now();
      await interaction.editReply(`⏳ ${ok + fail}/${list.length} — ${role}…`).catch(() => {});
    }
  }
  log(guild, {
    category: 'roles',
    title: '/roleall',
    description: `${interaction.user} a donné ${role} à ${ok} membre(s) (${TARGET_LABEL[target]})${fail ? `, ${fail} échec(s)` : ''}.`,
  });
  await interaction.editReply(
    `✅ ${role} ajouté à **${ok}** membre(s) (${TARGET_LABEL[target]})${fail ? ` · ❌ ${fail} échec(s)` : ''}.`,
  );
}

async function handleLock(interaction, lock) {
  const channel = interaction.options.getChannel('salon') ?? interaction.channel;
  const everyone = interaction.guild.roles.everyone;
  const reason = `/${lock ? 'lock' : 'unlock'} par ${interaction.user.tag}`;
  const perms = lock
    ? { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, AddReactions: false }
    : { SendMessages: null, SendMessagesInThreads: null, CreatePublicThreads: null, AddReactions: null };

  try {
    // Le bot garde le droit d'écrire pour pouvoir annoncer / déverrouiller
    if (lock) await channel.permissionOverwrites.edit(interaction.guild.members.me, { SendMessages: true }, { reason });
    await channel.permissionOverwrites.edit(everyone, perms, { reason });
  } catch {
    return interaction.reply({ content: `Je n'ai pas la permission de modifier ${channel}.`, ephemeral: true });
  }
  await interaction.reply(lock ? `🔒 ${channel} est verrouillé.` : `🔓 ${channel} est déverrouillé.`);
  log(interaction.guild, { title: lock ? 'Salon verrouillé' : 'Salon déverrouillé', description: `${channel} par ${interaction.user}` });
}

async function handleKick(interaction) {
  const user = interaction.options.getUser('membre', true);
  const reason = interaction.options.getString('raison') ?? undefined;
  const member = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!member) return interaction.reply({ content: 'Ce membre n\'est pas sur le serveur.', ephemeral: true });
  if (!member.kickable) return interaction.reply({ content: 'Je ne peux pas expulser ce membre.', ephemeral: true });
  if (
    interaction.user.id !== interaction.guild.ownerId &&
    member.roles.highest.position >= interaction.member.roles.highest.position
  ) {
    return interaction.reply({ content: 'Tu ne peux pas expulser quelqu\'un de rang égal ou supérieur.', ephemeral: true });
  }
  await interaction.deferReply();
  const dmSent = await sendRejoinLink(interaction.guild, user, reason);
  kickedWithLink.add(`${interaction.guildId}:${user.id}`);
  await member.kick(`${reason ?? 'Sans raison'} — par ${interaction.user.tag}`);
  antinuke.track(interaction.guild, interaction.user.id, AuditLogEvent.MemberKick, user.id);
  log(interaction.guild, {
    level: 'warn',
    category: 'sanctions',
    title: 'Membre expulsé',
    description:
      `${user} (${user.tag}) par ${interaction.user}\nRaison : ${reason ?? 'aucune'}\n` +
      `Lien de retour : ${dmSent ? 'envoyé en MP' : 'MP impossible'}`,
  });
  await interaction.editReply(
    `👢 ${user.tag} a été expulsé.${dmSent ? ' Lien de retour envoyé en MP.' : ' (MP impossible : ses messages privés sont fermés.)'}`,
  );
}

async function handleProtection(interaction) {
  const key = interaction.commandName;
  const { label, desc } = PROTECTIONS[key];
  const action = interaction.options.getString('action', true);

  if (action !== 'etat') store.set(interaction.guildId, key, action === 'on');
  if (key === 'antiraid' && action === 'off') antiraid.reset(interaction.guild);
  if (action !== 'etat') {
    log(interaction.guild, {
      level: action === 'on' ? 'ok' : 'warn',
      category: 'securite',
      title: `${label} ${action === 'on' ? 'activé' : 'désactivé'}`,
      description: `Par ${interaction.user}`,
    });
  }
  const on = store.get(interaction.guildId)[key];

  let text = `**${label}** : ${fmt(on)}\n-# ${desc}`;
  if (key === 'antiraid' && on && antiraid.isInLockdown(interaction.guildId)) {
    text += '\n⚠️ Mode raid en cours : les nouveaux arrivants sont expulsés.';
  }
  await interaction.reply({ content: text, ephemeral: true });
}

async function handleSecurite(interaction) {
  const cfg = store.get(interaction.guildId);
  const embed = new EmbedBuilder()
    .setTitle('🛡️ Protections du serveur')
    .setColor(0x7c5cff)
    .addFields(
      Object.entries(PROTECTIONS).map(([key, { label, desc }]) => ({
        name: `${label} — ${fmt(cfg[key])}`,
        value: desc,
      })),
    );
  embed.addFields(
    {
      name: '📁 Logs',
      value: Object.entries(logger.channelsOf(interaction.guildId))
        .map(([t, id]) => `${logger.TYPES[t]?.emoji ?? ''} ${id ? `<#${id}>` : '—'}`)
        .join(' · ') + (logger.channelsOf(interaction.guildId).general ? '' : '\n-# `/logs creer` pour tout créer'),
      inline: true,
    },
    { name: '🤝 Liste blanche', value: `${cfg.whitelist.length} membre(s) + le propriétaire`, inline: true },
  );
  if (cfg.antiraid && antiraid.isInLockdown(interaction.guildId)) {
    embed.setFooter({ text: '⚠️ Mode raid en cours' });
  }
  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleStats(interaction) {
  await interaction.deferReply();
  const guild = interaction.guild;

  // Compteurs fournis par Discord (pas besoin de l'intent Presences)
  const counted = await interaction.client.guilds
    .fetch({ guild: guild.id, withCounts: true, force: true })
    .catch(() => guild);
  const total = counted.approximateMemberCount ?? guild.memberCount;
  const online = counted.approximatePresenceCount ?? 0;
  const offline = Math.max(total - online, 0);

  const members = await guild.members.fetch().catch(() => guild.members.cache);
  const bots = members.filter((m) => m.user.bot).size;
  const humans = members.size - bots;

  const inVoice = guild.voiceStates.cache.filter((v) => v.channelId).size;
  const voiceChannels = guild.channels.cache.filter(
    (c) => c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice,
  );
  const activeVoice = voiceChannels.filter((c) => c.members.size > 0).size;

  const boosters = members.filter((m) => m.premiumSince).size;

  const embed = new EmbedBuilder()
    .setTitle(`📊 Statistiques — ${guild.name}`)
    .setThumbnail(guild.iconURL())
    .setColor(0xf47fff)
    .addFields(
      { name: '👥 Membres', value: `**${total}**\n${humans} humains · ${bots} bots`, inline: true },
      { name: '🟢 En ligne', value: `**${online}**`, inline: true },
      { name: '⚫ Hors ligne', value: `**${offline}**`, inline: true },
      {
        name: '🔊 En vocal',
        value: `**${inVoice}**\ndans ${activeVoice} salon(s) sur ${voiceChannels.size}`,
        inline: true,
      },
      {
        name: '🚀 Boosts',
        value: `**${guild.premiumSubscriptionCount ?? 0}** boost(s)\nNiveau ${guild.premiumTier} · ${boosters} booster(s)`,
        inline: true,
      },
    )
    .setTimestamp();

  await interaction.editReply({ embeds: [embed] });
}

async function handle(interaction) {
  if (PROTECTIONS[interaction.commandName]) return handleProtection(interaction);
  if (interaction.commandName === 'securite') return handleSecurite(interaction);
  if (interaction.commandName === 'stats') return handleStats(interaction);
  if (interaction.commandName === 'roleall') return handleRoleAll(interaction);
  if (interaction.commandName === 'rank') return handleRank(interaction, true);
  if (interaction.commandName === 'derank') return handleRank(interaction, false);
  if (interaction.commandName === 'lock') return handleLock(interaction, true);
  if (interaction.commandName === 'unlock') return handleLock(interaction, false);
  if (interaction.commandName === 'kick') return handleKick(interaction);
  if (interaction.commandName === 'giveaway') return giveaway.handleCommand(interaction);
  if (interaction.commandName === 'logs') return handleLogs(interaction);
  if (interaction.commandName === 'insultes') return handleInsultes(interaction);
  if (interaction.commandName === 'ban') return handleBan(interaction);
  if (interaction.commandName === 'say') return handleSay(interaction);
  if (interaction.commandName === 'clear') return handleClear(interaction);
  if (interaction.commandName === 'mute') return handleMute(interaction);
  if (warns.handles(interaction.commandName)) return warns.handle(interaction);
  if (welcome.handles(interaction.commandName)) return welcome.handle(interaction);
  if (activity.handles(interaction.commandName)) return activity.handle(interaction);
  if (reactionroles.handles(interaction.commandName)) return reactionroles.handle(interaction);
  if (tickets.handles(interaction.commandName)) return tickets.handle(interaction);
  if (invites.handles(interaction.commandName)) return invites.handle(interaction);
  if (statusvoice.handles(interaction.commandName)) return statusvoice.handle(interaction);
  if (weeklyboard.handles(interaction.commandName)) return weeklyboard.handle(interaction);
  if (levels.handles(interaction.commandName)) return levels.handle(interaction);
  if (economy.handles(interaction.commandName)) return economy.handle(interaction);
  if (interaction.commandName === 'help') return ui.handleHelp(interaction, module.exports.definitions);
  if (interaction.commandName === 'unmute') return handleUnmute(interaction);
  if (interaction.commandName === 'unban') return handleUnban(interaction);
  if (interaction.commandName === 'whitelist') return handleWhitelist(interaction);
}

module.exports = {
  definitions: definitions.map((d) => (typeof d.toJSON === 'function' ? d.toJSON() : d)),
  handle,
  handleUnbanAutocomplete,
  kickedWithLink,
};
