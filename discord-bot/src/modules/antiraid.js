// Anti-raid : détecte les arrivées massives, expulse la vague en parallèle,
// monte le niveau de vérification au maximum pendant le mode raid puis le
// remet comme avant.
const { GuildVerificationLevel } = require('discord.js');
const store = require('../store');
const { log } = require('../logger');

const JOIN_LIMIT = 4;            // arrivées…
const JOIN_WINDOW_MS = 10_000;   // …dans cette fenêtre = raid
const LOCKDOWN_MS = 5 * 60_000;  // durée du mode raid (prolongée tant que ça continue)

const joins = new Map();    // guildId -> [{ id, t }]
const lockdown = new Map(); // guildId -> { until, previousLevel, timer }

const isInLockdown = (guildId) => (lockdown.get(guildId)?.until || 0) > Date.now();

const kick = (member, reason) =>
  member.kick(reason).then(
    () => {
      const state = lockdown.get(member.guild.id);
      if (state) state.kicked++;
    },
    () => {},
  );

async function startLockdown(guild) {
  const state = lockdown.get(guild.id);
  const until = Date.now() + LOCKDOWN_MS;
  if (state) {
    // Raid toujours en cours : on prolonge
    clearTimeout(state.timer);
    state.until = until;
    state.timer = setTimeout(() => endLockdown(guild), LOCKDOWN_MS);
    return;
  }
  const previousLevel = guild.verificationLevel;
  lockdown.set(guild.id, {
    until,
    previousLevel,
    kicked: 0,
    timer: setTimeout(() => endLockdown(guild), LOCKDOWN_MS),
  });
  log(guild, {
    level: 'danger',
    category: 'securite',
    title: 'Raid détecté : mode raid activé',
    description:
      `${JOIN_LIMIT} arrivées ou plus en ${JOIN_WINDOW_MS / 1000} s.\n` +
      'Les nouveaux arrivants sont expulsés et la vérification est au maximum pendant 5 min.',
  });
  if (previousLevel < GuildVerificationLevel.VeryHigh) {
    guild.setVerificationLevel(GuildVerificationLevel.VeryHigh, 'Anti-raid : mode raid').catch(() => {});
  }
}

async function endLockdown(guild) {
  const state = lockdown.get(guild.id);
  lockdown.delete(guild.id);
  joins.delete(guild.id);
  if (state && guild.verificationLevel !== state.previousLevel) {
    await guild.setVerificationLevel(state.previousLevel, 'Anti-raid : fin du mode raid').catch(() => {});
  }
  log(guild, {
    level: 'ok',
    category: 'securite',
    title: 'Fin du mode raid',
    description: `${state?.kicked ?? 0} compte(s) expulsé(s). Niveau de vérification remis comme avant.`,
  });
}

async function onMemberJoin(member) {
  const guild = member.guild;
  if (!store.get(guild.id).antiraid || member.user.bot) return;
  if (store.isTrusted(guild, member.id)) return;

  // Déjà en mode raid : expulsion immédiate
  if (isInLockdown(guild.id)) {
    startLockdown(guild); // prolonge
    return kick(member, 'Anti-raid : serveur en mode raid');
  }

  const now = Date.now();
  const recent = (joins.get(guild.id) || []).filter((j) => now - j.t < JOIN_WINDOW_MS);
  recent.push({ id: member.id, t: now });
  joins.set(guild.id, recent);

  if (recent.length < JOIN_LIMIT) return;

  startLockdown(guild);
  // Expulse toute la vague en parallèle
  await Promise.all(
    recent.map(({ id }) => {
      const m = guild.members.cache.get(id);
      return m ? kick(m, 'Anti-raid : arrivée massive détectée') : null;
    }),
  );
}

// Appelé par /antiraid désactiver : lève le mode raid tout de suite
function reset(guild) {
  const state = lockdown.get(guild.id);
  if (state) {
    clearTimeout(state.timer);
    endLockdown(guild);
  }
}

module.exports = { onMemberJoin, isInLockdown, reset };
