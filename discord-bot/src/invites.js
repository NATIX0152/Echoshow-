// Suivi des invitations : qui crée une invitation, qui l'utilise.
// Logs dans « logs-invitations » + commande /invite [membre] (fiche complète).
const fs = require('fs');
const path = require('path');
const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { log } = require('./logger');

const FILE = path.join(require('./paths').DATA_DIR, 'invites.json');
let data = {}; // guildId -> { joins: { userId: { inviterId, code, at, left, fake } } }
try {
  data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  data = {};
}
let timer = null;
function save() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data));
  }, 2000);
}
const joinsOf = (guildId) => ((data[guildId] ??= { joins: {} }).joins);

const FAKE_DAYS = 7; // compte créé il y a moins de 7 jours = suspect
const cache = new Map(); // guildId -> Map(code -> { uses, inviterId, channelId })
const vanityUses = new Map(); // guildId -> uses

async function refresh(guild) {
  const invites = await guild.invites.fetch({ cache: false }).catch(() => null);
  if (!invites) return null;
  const map = new Map();
  for (const inv of invites.values()) map.set(inv.code, { uses: inv.uses ?? 0, inviterId: inv.inviterId ?? null, channelId: inv.channelId });
  cache.set(guild.id, map);
  if (guild.vanityURLCode) {
    const v = await guild.fetchVanityData().catch(() => null);
    if (v) vanityUses.set(guild.id, v.uses);
  }
  return map;
}

async function start(client) {
  await Promise.all(client.guilds.cache.map(refresh));
}

function onInviteCreate(invite) {
  if (!invite.guild) return;
  const map = cache.get(invite.guild.id) ?? new Map();
  map.set(invite.code, { uses: invite.uses ?? 0, inviterId: invite.inviterId ?? null, channelId: invite.channelId });
  cache.set(invite.guild.id, map);
  const guild = invite.client.guilds.cache.get(invite.guild.id);
  if (!guild) return;
  log(guild, {
    category: 'invitations',
    level: 'ok',
    title: 'Invitation créée',
    description: `${invite.inviter ?? 'Inconnu'} a créé **discord.gg/${invite.code}** pour <#${invite.channelId}>`,
    fields: [
      { name: 'Utilisations max', value: invite.maxUses ? String(invite.maxUses) : 'illimité', inline: true },
      { name: 'Expire', value: invite.expiresTimestamp ? `<t:${Math.floor(invite.expiresTimestamp / 1000)}:R>` : 'jamais', inline: true },
      { name: 'Temporaire', value: invite.temporary ? 'oui' : 'non', inline: true },
    ],
    user: invite.inviter ?? undefined,
  });
}

function onInviteDelete(invite) {
  if (!invite.guild) return;
  const info = cache.get(invite.guild.id)?.get(invite.code);
  // On garde l'entrée un instant : une invitation à 1 utilisation est
  // supprimée juste après avoir servi, il faut encore pouvoir la retrouver.
  setTimeout(() => cache.get(invite.guild.id)?.delete(invite.code), 5000).unref();
  const guild = invite.client.guilds.cache.get(invite.guild.id);
  if (!guild) return;
  log(guild, {
    category: 'invitations',
    level: 'warn',
    title: 'Invitation supprimée ou expirée',
    description: `**discord.gg/${invite.code}**${info?.inviterId ? ` (créée par <@${info.inviterId}>, ${info.uses} utilisation(s))` : ''}`,
  });
}

// Trouve l'invitation utilisée en comparant les compteurs avant / après
async function onMemberJoin(member) {
  const guild = member.guild;
  const before = cache.get(guild.id) ?? new Map();
  const beforeVanity = vanityUses.get(guild.id);
  const after = await refresh(guild);
  let used = null;
  if (after) {
    for (const [code, inv] of after) {
      const old = before.get(code);
      if (inv.uses > (old?.uses ?? 0)) {
        used = { code, ...inv };
        break;
      }
    }
    // Invitation à usage unique : elle disparaît dès qu'elle a servi
    if (!used) {
      const gone = [...before].filter(([code]) => !after.has(code));
      if (gone.length === 1) used = { code: gone[0][0], ...gone[0][1], uses: gone[0][1].uses + 1 };
    }
  }
  const vanity = !used && guild.vanityURLCode && (vanityUses.get(guild.id) ?? 0) > (beforeVanity ?? 0);
  const ageDays = (Date.now() - member.user.createdTimestamp) / 86_400_000;
  const fake = ageDays < FAKE_DAYS;

  joinsOf(guild.id)[member.id] = {
    inviterId: used?.inviterId ?? null,
    code: used?.code ?? (vanity ? guild.vanityURLCode : null),
    vanity: !!vanity,
    at: Date.now(),
    left: false,
    fake,
  };
  save();

  let how;
  if (used) {
    const stats = used.inviterId ? statsOf(guild.id, used.inviterId) : null;
    how =
      `avec **discord.gg/${used.code}**` +
      (used.inviterId ? ` créée par <@${used.inviterId}> (${stats.valid} invitation(s) valides)` : '') +
      ` · ${used.uses} utilisation(s)`;
  } else if (vanity) {
    how = `avec le lien personnalisé **discord.gg/${guild.vanityURLCode}**`;
  } else {
    how = 'avec une invitation **inconnue** (widget, découverte, ou je n\'ai pas la permission « Gérer le serveur »)';
  }
  log(guild, {
    category: 'invitations',
    level: fake ? 'warn' : 'info',
    title: 'Invitation utilisée',
    description: `${member} (${member.user.tag}) a rejoint ${how}` + (fake ? `\n⚠️ Compte récent : créé <t:${Math.floor(member.user.createdTimestamp / 1000)}:R>` : ''),
    user: member.user,
  });
}

function onMemberLeave(member) {
  const entry = joinsOf(member.guild.id)[member.id];
  if (!entry) return;
  entry.left = true;
  save();
  log(member.guild, {
    category: 'invitations',
    title: 'Membre invité parti',
    description: `${member.user.tag} est parti${entry.inviterId ? ` — il avait été invité par <@${entry.inviterId}>` : ''}${entry.code ? ` (discord.gg/${entry.code})` : ''}`,
    user: member.user,
  });
}

function statsOf(guildId, inviterId) {
  const list = Object.entries(joinsOf(guildId)).filter(([id, e]) => e.inviterId === inviterId && id !== inviterId);
  const total = list.length;
  const left = list.filter(([, e]) => e.left).length;
  const fake = list.filter(([, e]) => !e.left && e.fake).length;
  return { total, left, fake, valid: total - left - fake, list };
}

// ---------- /invite ----------

const definition = new SlashCommandBuilder()
  .setName('invite')
  .setDescription('Toutes les infos d\'un membre : invitations, compte, rôles…')
  .setDMPermission(false)
  .addUserOption((o) => o.setName('membre').setDescription('Membre (défaut : toi)'))
  .toJSON();

const ts = (ms, f = 'f') => `<t:${Math.floor(ms / 1000)}:${f}>`;

async function handle(interaction) {
  const guild = interaction.guild;
  const user = await (interaction.options.getUser('membre') ?? interaction.user).fetch(true).catch(() => interaction.user);
  const member = await guild.members.fetch(user.id).catch(() => null);
  await interaction.deferReply();

  const joined = joinsOf(guild.id)[user.id];
  const stats = statsOf(guild.id, user.id);
  // Invitations actuellement actives créées par ce membre
  const map = cache.get(guild.id) ?? (await refresh(guild)) ?? new Map();
  const codes = [...map].filter(([, inv]) => inv.inviterId === user.id);

  let invitedBy = 'inconnu (arrivé avant le bot ou invitation non trouvée)';
  if (joined?.inviterId) invitedBy = `<@${joined.inviterId}> · discord.gg/${joined.code}`;
  else if (joined?.vanity) invitedBy = `lien personnalisé discord.gg/${joined.code}`;

  const roles = member
    ? member.roles.cache.filter((r) => r.id !== guild.id).sort((a, b) => b.position - a.position).map((r) => `${r}`)
    : [];
  const recent = stats.list
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 8)
    .map(([id, e]) => `<@${id}>${e.left ? ' *(parti)*' : e.fake ? ' *(compte récent)*' : ''}`);

  const embed = new EmbedBuilder()
    .setColor(member?.displayColor || 0x7c5cff)
    .setAuthor({ name: member?.displayName ?? user.username, iconURL: user.displayAvatarURL() })
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .setTitle(`📨 ${user.tag}`)
    .setDescription(`${user} · ID \`${user.id}\`${user.bot ? ' · 🤖 bot' : ''}`)
    .addFields(
      { name: '📅 Compte créé', value: `${ts(user.createdTimestamp)}\n${ts(user.createdTimestamp, 'R')}`, inline: true },
      {
        name: '📥 Arrivé sur le serveur',
        value: member?.joinedTimestamp ? `${ts(member.joinedTimestamp)}\n${ts(member.joinedTimestamp, 'R')}` : 'n\'est plus sur le serveur',
        inline: true,
      },
      { name: '🤝 Invité par', value: invitedBy, inline: true },
      {
        name: '📨 Invitations',
        value: `**${stats.valid}** valides\n✅ ${stats.total} au total · 🚪 ${stats.left} partis · ⚠️ ${stats.fake} comptes récents`,
        inline: true,
      },
      {
        name: '🔗 Liens actifs',
        value: codes.length ? codes.slice(0, 5).map(([c, inv]) => `discord.gg/${c} (${inv.uses} util.)`).join('\n') : 'aucun',
        inline: true,
      },
      {
        name: '💎 Boost',
        value: member?.premiumSinceTimestamp ? `depuis ${ts(member.premiumSinceTimestamp, 'R')}` : 'non',
        inline: true,
      },
      { name: `🎖️ Rôles (${roles.length})`, value: roles.length ? roles.join(' ').slice(0, 1024) : 'aucun' },
      { name: '👥 Dernières personnes invitées', value: recent.length ? recent.join(' ') : 'personne' },
    )
    .setFooter({ text: `Un compte créé il y a moins de ${FAKE_DAYS} jours ne compte pas comme invitation valide` })
    .setTimestamp();
  if (member?.communicationDisabledUntilTimestamp > Date.now()) {
    embed.addFields({ name: '🔇 Muet', value: `jusqu'à ${ts(member.communicationDisabledUntilTimestamp, 'R')}`, inline: true });
  }
  if (user.bannerURL()) embed.setImage(user.bannerURL({ size: 1024 }));
  return interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
}

const handles = (name) => name === 'invite';

module.exports = {
  definitions: [definition], handles, handle, start, refresh,
  onInviteCreate, onInviteDelete, onMemberJoin, onMemberLeave, statsOf,
  _flush: () => { if (timer) { clearTimeout(timer); timer = null; fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(data)); } },
};
