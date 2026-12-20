// Anti-raid : si trop de membres rejoignent en peu de temps, le serveur passe
// en « mode raid » pendant un moment et chaque nouvel arrivant est expulsé.
const store = require('../store');

const JOIN_LIMIT = 5;            // nombre d'arrivées…
const JOIN_WINDOW_MS = 10_000;   // …dans cette fenêtre déclenche le mode raid
const LOCKDOWN_MS = 5 * 60_000;  // durée du mode raid

const joins = new Map();    // guildId -> [timestamps]
const lockdown = new Map(); // guildId -> fin du mode raid (timestamp)

function isInLockdown(guildId) {
  return (lockdown.get(guildId) || 0) > Date.now();
}

async function onMemberJoin(member) {
  const guildId = member.guild.id;
  if (!store.get(guildId).antiraid || member.user.bot) return;

  const now = Date.now();
  const recent = (joins.get(guildId) || []).filter((t) => now - t < JOIN_WINDOW_MS);
  recent.push(now);
  joins.set(guildId, recent);

  if (!isInLockdown(guildId) && recent.length >= JOIN_LIMIT) {
    lockdown.set(guildId, now + LOCKDOWN_MS);
    console.warn(`[anti-raid] Raid détecté sur ${member.guild.name}, mode raid pendant 5 min`);
    // Expulse aussi ceux qui viennent d'arriver dans la vague
    const wave = member.guild.members.cache.filter(
      (m) => !m.user.bot && m.joinedTimestamp && now - m.joinedTimestamp < JOIN_WINDOW_MS,
    );
    for (const m of wave.values()) {
      await m.kick('Anti-raid : arrivée massive détectée').catch(() => {});
    }
    return;
  }

  if (isInLockdown(guildId)) {
    await member.kick('Anti-raid : serveur en mode raid').catch(() => {});
  }
}

module.exports = { onMemberJoin, isInLockdown };
