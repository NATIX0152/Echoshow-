// Commande texte « -perm » : liste tous les rôles du plus haut au plus bas,
// avec leurs permissions importantes et leur nombre de membres.
const { PermissionFlagsBits, EmbedBuilder } = require('discord.js');

const LABELS = [
  ['Administrator', '👑 Admin'],
  ['ManageGuild', 'Gérer serveur'],
  ['ManageRoles', 'Gérer rôles'],
  ['ManageChannels', 'Gérer salons'],
  ['ManageWebhooks', 'Webhooks'],
  ['BanMembers', 'Bannir'],
  ['KickMembers', 'Expulser'],
  ['ModerateMembers', 'Exclure (timeout)'],
  ['ManageMessages', 'Gérer messages'],
  ['MentionEveryone', '@everyone'],
  ['ManageNicknames', 'Pseudos'],
  ['ViewAuditLog', 'Logs'],
  ['MoveMembers', 'Déplacer (vocal)'],
  ['MuteMembers', 'Mute (vocal)'],
];

function describe(role) {
  if (role.permissions.has(PermissionFlagsBits.Administrator)) return '👑 **Administrateur** (toutes les permissions)';
  const perms = LABELS.filter(([flag]) => role.permissions.has(PermissionFlagsBits[flag])).map(([, l]) => l);
  return perms.length ? perms.join(' · ') : '_aucune permission sensible_';
}

async function onMessage(message) {
  if (!message.guild || message.author.bot) return;
  if (message.content.trim().toLowerCase() !== '-perm') return;
  if (!message.member?.permissions.has(PermissionFlagsBits.ManageRoles)) return;

  await message.guild.members.fetch().catch(() => {});
  const roles = [...message.guild.roles.cache.values()].sort((a, b) => b.position - a.position);

  const lines = roles.map((r, i) => {
    const name = r.id === message.guild.id ? '@everyone' : `${r}`;
    const tag = r.managed ? ' 🤖' : '';
    return `**${i + 1}.** ${name}${tag} — ${r.members.size} membre(s)\n> ${describe(r)}`;
  });

  // Découpe en plusieurs embeds (4096 caractères max chacun, 10 par message)
  const chunks = [];
  let current = '';
  for (const line of lines) {
    if (current.length + line.length + 1 > 4000) {
      chunks.push(current);
      current = '';
    }
    current += line + '\n';
  }
  if (current) chunks.push(current);

  const embeds = chunks.map((text, i) =>
    new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(i === 0 ? `🔐 Rôles de ${message.guild.name} (${roles.length}) — du plus haut au plus bas` : null)
      .setDescription(text),
  );
  for (let i = 0; i < embeds.length; i += 10) {
    await message.channel.send({ embeds: embeds.slice(i, i + 10) }).catch(() => {});
  }
}

module.exports = { onMessage };
