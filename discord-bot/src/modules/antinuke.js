// Anti-nuke : surveille le journal d'audit en temps réel. Dès qu'un membre
// (hors propriétaire) enchaîne des actions destructrices, il est neutralisé
// et TOUTES ses actions récentes sont annulées (salons/rôles recréés, bans
// levés, webhooks supprimés…). Ses actions suivantes sont annulées à la volée.
const { AuditLogEvent, PermissionFlagsBits } = require('discord.js');
const store = require('../store');

const ACTION_LIMIT = 3;           // actions destructrices…
const ACTION_WINDOW_MS = 15_000;  // …dans cette fenêtre = nuke
const FLAG_MS = 10 * 60_000;      // durée pendant laquelle un « nuker » reste sous surveillance

const DANGEROUS_PERMS =
  PermissionFlagsBits.Administrator |
  PermissionFlagsBits.ManageGuild |
  PermissionFlagsBits.ManageRoles |
  PermissionFlagsBits.ManageChannels |
  PermissionFlagsBits.BanMembers |
  PermissionFlagsBits.KickMembers |
  PermissionFlagsBits.ManageWebhooks;

const old = (entry) => Object.fromEntries((entry.changes || []).map((c) => [c.key, c.old]));
const quiet = (p) => Promise.resolve(p).catch(() => {});
const REASON = 'Anti-nuke : annulation';

// Comment annuler chaque type d'action
const REVERT = {
  [AuditLogEvent.ChannelCreate]: (e, g) => quiet(g.channels.cache.get(e.targetId)?.delete(REASON)),
  [AuditLogEvent.ChannelDelete]: (e, g) => {
    const o = old(e);
    const base = {
      name: o.name ?? 'salon-restauré',
      type: o.type,
      topic: o.topic ?? undefined,
      nsfw: o.nsfw ?? undefined,
      rateLimitPerUser: o.rate_limit_per_user ?? undefined,
      bitrate: o.bitrate ?? undefined,
      userLimit: o.user_limit ?? undefined,
      reason: REASON,
    };
    const overwrites = (o.permission_overwrites || []).map((ow) => ({
      id: ow.id, type: ow.type, allow: BigInt(ow.allow), deny: BigInt(ow.deny),
    }));
    return g.channels
      .create({ ...base, permissionOverwrites: overwrites })
      .catch(() => quiet(g.channels.create(base)));
  },
  [AuditLogEvent.ChannelUpdate]: (e, g) => {
    const o = old(e);
    const ch = g.channels.cache.get(e.targetId);
    if (!ch) return;
    const edit = {};
    if (o.name !== undefined) edit.name = o.name;
    if (o.topic !== undefined) edit.topic = o.topic;
    if (o.nsfw !== undefined) edit.nsfw = o.nsfw;
    return quiet(Object.keys(edit).length && ch.edit({ ...edit, reason: REASON }));
  },
  [AuditLogEvent.RoleCreate]: (e, g) => quiet(g.roles.cache.get(e.targetId)?.delete(REASON)),
  [AuditLogEvent.RoleDelete]: (e, g) => {
    const o = old(e);
    return quiet(
      g.roles.create({
        name: o.name ?? 'rôle-restauré',
        color: o.color,
        hoist: o.hoist,
        mentionable: o.mentionable,
        permissions: o.permissions !== undefined ? BigInt(o.permissions) : undefined,
        reason: REASON,
      }),
    );
  },
  [AuditLogEvent.RoleUpdate]: (e, g) => {
    const o = old(e);
    const role = g.roles.cache.get(e.targetId);
    if (!role) return;
    const edit = {};
    if (o.name !== undefined) edit.name = o.name;
    if (o.permissions !== undefined) edit.permissions = BigInt(o.permissions);
    if (o.color !== undefined) edit.color = o.color;
    return quiet(Object.keys(edit).length && role.edit({ ...edit, reason: REASON }));
  },
  [AuditLogEvent.MemberBanAdd]: (e, g) => quiet(g.members.unban(e.targetId, REASON)),
  [AuditLogEvent.WebhookCreate]: (e, g) =>
    quiet(g.client.fetchWebhook(e.targetId).then((w) => w.delete(REASON))),
  [AuditLogEvent.GuildUpdate]: (e, g) => {
    const o = old(e);
    const edit = {};
    if (o.name !== undefined) edit.name = o.name;
    if (o.vanity_url_code !== undefined) return; // non modifiable par un bot
    return quiet(Object.keys(edit).length && g.edit({ ...edit, reason: REASON }));
  },
  [AuditLogEvent.MemberKick]: () => {}, // impossible à annuler (le lien de retour est envoyé ailleurs)
  [AuditLogEvent.MemberPrune]: () => {},
  [AuditLogEvent.BotAdd]: (e, g) => quiet(g.members.cache.get(e.targetId)?.kick(REASON)),
};

// Certaines modifications sont dangereuses dès la première fois
function isInstantThreat(entry) {
  if (entry.action === AuditLogEvent.RoleUpdate) {
    const perms = (entry.changes || []).find((c) => c.key === 'permissions');
    if (!perms) return false;
    const added = BigInt(perms.new ?? 0) & ~BigInt(perms.old ?? 0);
    return (added & DANGEROUS_PERMS) !== 0n;
  }
  return false;
}

const history = new Map(); // `${guildId}:${userId}` -> [entries]
const flagged = new Map(); // `${guildId}:${userId}` -> timestamp de fin

async function punish(guild, executorId) {
  const member =
    guild.members.cache.get(executorId) ?? (await guild.members.fetch(executorId).catch(() => null));
  if (!member) return;
  console.warn(`[anti-nuke] ${member.user.tag} neutralisé sur ${guild.name}`);
  const reason = 'Anti-nuke : tentative de destruction du serveur';
  if (member.user.bot) {
    await quiet(member.ban({ reason }));
  } else {
    // On retire les rôles (le compte a peut-être été piraté), sauf ceux gérés par Discord
    await quiet(member.roles.set(member.roles.cache.filter((r) => r.managed), reason));
  }
}

async function onAuditLogEntry(entry, guild) {
  if (!store.get(guild.id).antinuke || !(entry.action in REVERT)) return;

  const executorId = entry.executorId;
  if (!executorId || executorId === guild.ownerId || executorId === guild.client.user.id) return;
  // Ajout d'un bot : toujours suspect si l'ajout vient de quelqu'un sous surveillance
  const key = `${guild.id}:${executorId}`;
  const now = Date.now();

  // Déjà repéré : on annule tout de suite, sans attendre
  if ((flagged.get(key) || 0) > now) {
    return REVERT[entry.action](entry, guild);
  }

  if (entry.action === AuditLogEvent.BotAdd) return; // ajout de bot isolé = normal

  const recent = (history.get(key) || []).filter((e) => now - e.createdTimestamp < ACTION_WINDOW_MS);
  recent.push(entry);
  history.set(key, recent);

  if (recent.length < ACTION_LIMIT && !isInstantThreat(entry)) return;

  history.delete(key);
  flagged.set(key, now + FLAG_MS);
  // Neutralisation + annulation de toutes les actions en parallèle
  await Promise.all([punish(guild, executorId), ...recent.map((e) => REVERT[e.action](e, guild))]);
}

module.exports = { onAuditLogEntry };
