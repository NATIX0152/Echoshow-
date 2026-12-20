const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ChannelType,
} = require('discord.js');
const store = require('./store');
const antiraid = require('./modules/antiraid');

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
];

async function handleProtection(interaction) {
  const key = interaction.commandName;
  const { label, desc } = PROTECTIONS[key];
  const action = interaction.options.getString('action', true);

  if (action !== 'etat') store.set(interaction.guildId, key, action === 'on');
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
}

module.exports = { definitions: definitions.map((d) => d.toJSON()), handle };
