// Anti-nuke : surveille le journal d'audit. Si quelqu'un (hors propriétaire)
// supprime/crée trop de salons, rôles, bannit ou expulse trop vite, on lui
// retire ses rôles (ou on expulse si c'est un bot).
const { AuditLogEvent } = require('discord.js');
const store = require('../store');

const WATCHED = new Set([
  AuditLogEvent.ChannelDelete,
  AuditLogEvent.ChannelCreate,
  AuditLogEvent.RoleDelete,
  AuditLogEvent.RoleCreate,
  AuditLogEvent.MemberBanAdd,
  AuditLogEvent.MemberKick,
  AuditLogEvent.WebhookCreate,
  AuditLogEvent.MemberPrune,
]);

const ACTION_LIMIT = 3;         // actions dangereuses…
const ACTION_WINDOW_MS = 10_000; // …dans cette fenêtre = nuke

const actions = new Map(); // `${guildId}:${userId}` -> [timestamps]

async function onAuditLogEntry(entry, guild) {
  if (!store.get(guild.id).antinuke || !WATCHED.has(entry.action)) return;

  const executorId = entry.executorId;
  if (!executorId || executorId === guild.ownerId || executorId === guild.client.user.id) return;

  const key = `${guild.id}:${executorId}`;
  const now = Date.now();
  const recent = (actions.get(key) || []).filter((t) => now - t < ACTION_WINDOW_MS);
  recent.push(now);
  actions.set(key, recent);
  if (recent.length < ACTION_LIMIT) return;

  actions.delete(key);
  const member = await guild.members.fetch(executorId).catch(() => null);
  if (!member) return;

  console.warn(`[anti-nuke] ${member.user.tag} neutralisé sur ${guild.name}`);
  const reason = 'Anti-nuke : actions destructrices en rafale';
  if (member.user.bot) {
    await member.kick(reason).catch(() => {});
  } else {
    await member.roles.set([], reason).catch(() => {});
  }
}

module.exports = { onAuditLogEntry };
