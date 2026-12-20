// Système d'avertissements : /warn, /warns, /unwarn et /sanctions.
// À certains paliers, une sanction automatique tombe (mute, kick ou ban).
const fs = require('fs');
const path = require('path');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, AuditLogEvent } = require('discord.js');
const store = require('./store');
const { log } = require('./logger');
const { sendRejoinLink, kickedWithLink } = require('./invite');
const { parseDuration } = require('./giveaway');
const antinuke = require('./modules/antinuke');

const FILE = path.join(require('./paths').DATA_DIR, 'warns.json');
let data = {}; // guildId -> userId -> [{ id, reason, modId, at }]
try {
  data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  data = {};
}
function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
}
const listOf = (guildId, userId) => data[guildId]?.[userId] ?? [];
function setList(guildId, userId, list) {
  data[guildId] ??= {};
  if (list.length) data[guildId][userId] = list;
  else delete data[guildId][userId];
  save();
}

// Paliers par défaut : 3 → mute 1 h, 5 → kick, 7 → ban
const DEFAULT_SANCTIONS = {
  3: { action: 'mute', duration: 3600_000 },
  5: { action: 'kick' },
  7: { action: 'ban' },
};
const sanctionsOf = (guildId) => store.get(guildId).warnSanctions ?? DEFAULT_SANCTIONS;

const ACTION_LABEL = { mute: '🔇 mute', kick: '👢 expulsion', ban: '🔨 bannissement' };

function formatDuration(ms) {
  const parts = [];
  for (const [unit, size] of [['j', 86400e3], ['h', 3600e3], ['min', 60e3]]) {
    const n = Math.floor(ms / size);
    if (n) parts.push(`${n} ${unit}`);
    ms -= n * size;
  }
  return parts.join(' ') || 'moins d\'1 min';
}
const describeSanction = (s) =>
  `${ACTION_LABEL[s.action]}${s.action === 'mute' ? ` ${formatDuration(s.duration)}` : ''}`;

const definitions = [
  new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Avertir un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre à avertir').setRequired(true))
    .addStringOption((o) => o.setName('raison').setDescription('Raison').setRequired(true).setMaxLength(500)),
  new SlashCommandBuilder()
    .setName('warns')
    .setDescription('Voir les avertissements d\'un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true)),
  new SlashCommandBuilder()
    .setName('unwarn')
    .setDescription('Retirer un avertissement (ou tous)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
    .addIntegerOption((o) =>
      o.setName('numero').setDescription('Numéro de l\'avertissement (voir /warns). Vide = tous').setMinValue(1),
    ),
  new SlashCommandBuilder()
    .setName('sanctions')
    .setDescription('Sanctions automatiques selon le nombre d\'avertissements')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('liste').setDescription('Voir les paliers'))
    .addSubcommand((s) =>
      s.setName('definir').setDescription('Définir la sanction d\'un palier')
        .addIntegerOption((o) =>
          o.setName('avertissements').setDescription('Nombre d\'avertissements').setRequired(true).setMinValue(1).setMaxValue(50),
        )
        .addStringOption((o) =>
          o.setName('action').setDescription('Sanction').setRequired(true)
            .addChoices({ name: 'mute', value: 'mute' }, { name: 'kick', value: 'kick' }, { name: 'ban', value: 'ban' }),
        )
        .addStringOption((o) => o.setName('duree').setDescription('Durée du mute : 10m, 1h, 1j… (défaut 1h)')),
    )
    .addSubcommand((s) =>
      s.setName('retirer').setDescription('Supprimer un palier')
        .addIntegerOption((o) =>
          o.setName('avertissements').setDescription('Palier à supprimer').setRequired(true).setMinValue(1),
        ),
    )
    .addSubcommand((s) => s.setName('defaut').setDescription('Revenir aux paliers par défaut (3 → mute 1h, 5 → kick, 7 → ban)')),
].map((d) => d.toJSON());

const NAMES = new Set(definitions.map((d) => d.name));
const handles = (name) => NAMES.has(name);

function checkTarget(interaction, member) {
  const guild = interaction.guild;
  if (member.user.bot) return 'On ne peut pas avertir un bot.';
  if (member.id === interaction.user.id) return 'Tu ne peux pas t\'avertir toi-même.';
  if (member.id === guild.ownerId) return 'Impossible d\'avertir le propriétaire.';
  if (interaction.user.id !== guild.ownerId && member.roles.highest.position >= interaction.member.roles.highest.position) {
    return 'Tu ne peux pas avertir quelqu\'un de rang égal ou supérieur.';
  }
  return null;
}

async function applySanction(interaction, member, sanction, count) {
  const guild = interaction.guild;
  const reason = `Sanction automatique : ${count} avertissements — warn par ${interaction.user.tag}`;
  try {
    if (sanction.action === 'mute') {
      if (!member.moderatable || member.permissions.has(PermissionFlagsBits.Administrator)) throw new Error();
      await member.timeout(Math.min(sanction.duration, 28 * 86400e3), reason);
    } else if (sanction.action === 'kick') {
      if (!member.kickable) throw new Error();
      await sendRejoinLink(guild, member.user, `${count} avertissements`).catch(() => {});
      kickedWithLink.add(`${guild.id}:${member.id}`);
      await member.kick(reason);
      antinuke.track(guild, interaction.user.id, AuditLogEvent.MemberKick, member.id);
    } else if (sanction.action === 'ban') {
      if (!member.bannable) throw new Error();
      await member.user
        .send(`🔨 Tu as été banni de **${guild.name}** après ${count} avertissements.`)
        .catch(() => {});
      await member.ban({ reason });
      antinuke.track(guild, interaction.user.id, AuditLogEvent.MemberBanAdd, member.id);
    }
    return true;
  } catch {
    return false;
  }
}

async function handleWarn(interaction) {
  const guild = interaction.guild;
  const user = interaction.options.getUser('membre', true);
  const reason = interaction.options.getString('raison', true);
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) return interaction.reply({ content: 'Ce membre n\'est pas sur le serveur.', ephemeral: true });
  const problem = checkTarget(interaction, member);
  if (problem) return interaction.reply({ content: problem, ephemeral: true });

  const list = listOf(guild.id, user.id);
  const nextId = (list.at(-1)?.id ?? 0) + 1;
  list.push({ id: nextId, reason, modId: interaction.user.id, at: Date.now() });
  setList(guild.id, user.id, list);
  const count = list.length;

  const sanction = sanctionsOf(guild.id)[count];
  // Prévenir avant une éventuelle expulsion/ban (sinon le MP ne passe plus)
  await user
    .send(
      `⚠️ Tu as reçu un avertissement sur **${guild.name}** (${count} au total).\nRaison : ${reason}` +
        (sanction ? `\nSanction : ${describeSanction(sanction)}.` : ''),
    )
    .catch(() => {});

  let sanctionText = '';
  if (sanction) {
    const ok = await applySanction(interaction, member, sanction, count);
    sanctionText = ok
      ? `\n➡️ Sanction automatique : **${describeSanction(sanction)}**.`
      : `\n❌ La sanction automatique (${describeSanction(sanction)}) a échoué : mon rôle est peut-être trop bas.`;
  } else {
    const next = Object.keys(sanctionsOf(guild.id)).map(Number).sort((a, b) => a - b).find((n) => n > count);
    if (next) sanctionText = `\n-# Prochaine sanction à ${next} avertissements : ${describeSanction(sanctionsOf(guild.id)[next])}.`;
  }

  log(guild, {
    level: 'warn',
    category: 'sanctions',
    user,
    title: `Avertissement n°${count}`,
    description: `${user} (${user.tag}) par ${interaction.user}\nRaison : ${reason}${sanctionText}`,
  });
  await interaction.reply(`⚠️ ${user} a reçu un avertissement (**${count}** au total).\nRaison : ${reason}${sanctionText}`);
}

async function handleWarns(interaction) {
  const user = interaction.options.getUser('membre', true);
  const list = listOf(interaction.guildId, user.id);
  if (!list.length) return interaction.reply({ content: `${user} n'a aucun avertissement.`, ephemeral: true });
  const lines = list.map(
    (w, i) => `**${i + 1}.** ${w.reason}\n-# par <@${w.modId}> <t:${Math.floor(w.at / 1000)}:R>`,
  );
  const embed = new EmbedBuilder()
    .setColor(0xfaa61a)
    .setAuthor({ name: user.tag, iconURL: user.displayAvatarURL() })
    .setTitle(`⚠️ ${list.length} avertissement(s)`)
    .setDescription(lines.join('\n').slice(0, 4000));
  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleUnwarn(interaction) {
  const user = interaction.options.getUser('membre', true);
  const number = interaction.options.getInteger('numero');
  const list = listOf(interaction.guildId, user.id);
  if (!list.length) return interaction.reply({ content: `${user} n'a aucun avertissement.`, ephemeral: true });

  let text;
  if (number === null) {
    setList(interaction.guildId, user.id, []);
    text = `🧽 Les ${list.length} avertissement(s) de ${user} ont été retirés.`;
  } else {
    if (number > list.length) {
      return interaction.reply({ content: `${user} n'a que ${list.length} avertissement(s).`, ephemeral: true });
    }
    const [removed] = list.splice(number - 1, 1);
    setList(interaction.guildId, user.id, list);
    text = `🧽 Avertissement n°${number} de ${user} retiré (« ${removed.reason} »). Il lui en reste ${list.length}.`;
  }
  log(interaction.guild, { category: 'sanctions', level: 'ok', title: 'Avertissement retiré', description: `${text}\nPar ${interaction.user}` });
  await interaction.reply({ content: text, ephemeral: true });
}

async function handleSanctions(interaction) {
  const sub = interaction.options.getSubcommand();
  const guildId = interaction.guildId;
  const current = { ...sanctionsOf(guildId) };

  if (sub === 'definir') {
    const count = interaction.options.getInteger('avertissements', true);
    const action = interaction.options.getString('action', true);
    const sanction = { action };
    if (action === 'mute') {
      const duration = parseDuration(interaction.options.getString('duree') ?? '1h');
      if (duration < 60_000 || duration > 28 * 86400e3) {
        return interaction.reply({ content: 'Durée invalide. Exemples : `10m`, `1h`, `1j` (max 28j).', ephemeral: true });
      }
      sanction.duration = duration;
    }
    current[count] = sanction;
    store.set(guildId, 'warnSanctions', current);
  } else if (sub === 'retirer') {
    const count = interaction.options.getInteger('avertissements', true);
    if (!current[count]) return interaction.reply({ content: `Aucun palier à ${count} avertissements.`, ephemeral: true });
    delete current[count];
    store.set(guildId, 'warnSanctions', current);
  } else if (sub === 'defaut') {
    store.set(guildId, 'warnSanctions', null);
  }

  const tiers = Object.entries(sanctionsOf(guildId)).sort(([a], [b]) => a - b);
  const embed = new EmbedBuilder()
    .setColor(0x7c5cff)
    .setTitle('⚖️ Sanctions automatiques')
    .setDescription(
      tiers.length
        ? tiers.map(([n, s]) => `**${n}** avertissement(s) → ${describeSanction(s)}`).join('\n')
        : 'Aucune sanction automatique.',
    );
  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handle(interaction) {
  switch (interaction.commandName) {
    case 'warn': return handleWarn(interaction);
    case 'warns': return handleWarns(interaction);
    case 'unwarn': return handleUnwarn(interaction);
    case 'sanctions': return handleSanctions(interaction);
  }
}

module.exports = { definitions, handles, handle };
