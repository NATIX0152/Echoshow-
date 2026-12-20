const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ChannelType,
} = require('discord.js');
const store = require('./store');
const antiraid = require('./modules/antiraid');
const { sendRejoinLink } = require('./invite');
const giveaway = require('./giveaway');

// Expulsions faites par /kick (le lien est déjà parti, inutile de le renvoyer)
const kickedWithLink = new Set();

const PROTECTIONS = {
  antiraid: { label: 'Anti-raid', desc: 'expulse les arrivées massives (5 en 10 s → mode raid 5 min)' },
  antinuke: { label: 'Anti-nuke', desc: 'retire les rôles de qui détruit le serveur (3 actions en 10 s)' },
  antilink: { label: 'Anti-link', desc: 'supprime les liens des membres sans « Gérer les messages »' },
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
  giveaway.definition,
];

const TARGET_LABEL = { tous: 'tout le monde', humains: 'tous les membres humains', bots: 'tous les bots' };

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
    .setColor(0x5865f2)
    .addFields(
      Object.entries(PROTECTIONS).map(([key, { label, desc }]) => ({
        name: `${label} — ${fmt(cfg[key])}`,
        value: desc,
      })),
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
  if (interaction.commandName === 'lock') return handleLock(interaction, true);
  if (interaction.commandName === 'unlock') return handleLock(interaction, false);
  if (interaction.commandName === 'kick') return handleKick(interaction);
  if (interaction.commandName === 'giveaway') return giveaway.handleCommand(interaction);
}

module.exports = {
  definitions: definitions.map((d) => (typeof d.toJSON === 'function' ? d.toJSON() : d)),
  handle,
  kickedWithLink,
};
