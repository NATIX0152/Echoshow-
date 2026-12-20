// Envoie en MP un lien pour revenir sur le serveur à un membre expulsé.
const { PermissionFlagsBits, ChannelType, EmbedBuilder } = require('discord.js');

async function createInvite(guild, reason) {
  if (guild.vanityURLCode) return `https://discord.gg/${guild.vanityURLCode}`;
  const me = guild.members.me;
  const candidates = [guild.systemChannel, guild.rulesChannel, ...guild.channels.cache.values()];
  const channel = candidates.find(
    (c) =>
      c &&
      c.type === ChannelType.GuildText &&
      c.permissionsFor(me)?.has(PermissionFlagsBits.CreateInstantInvite),
  );
  if (!channel) return null;
  const invite = await channel
    .createInvite({ maxAge: 7 * 24 * 3600, maxUses: 1, unique: true, reason })
    .catch(() => null);
  return invite?.url ?? null;
}

// Le MP doit partir AVANT l'expulsion : après, le bot ne partage plus de
// serveur avec la personne et Discord refuse souvent le message.
async function sendRejoinLink(guild, user, kickReason, unbanned = false) {
  const url = await createInvite(guild, `Lien de retour pour ${user.tag}`);
  if (!url) return false;
  const embed = new EmbedBuilder()
    .setColor(0xfaa61a)
    .setTitle(unbanned ? `Tu as été débanni de ${guild.name}` : `Tu as été expulsé de ${guild.name}`)
    .setDescription(`${kickReason ? `Raison : ${kickReason}\n\n` : ''}Tu peux revenir avec ce lien :\n${url}`);
  return user.send({ embeds: [embed] }).then(() => true).catch(() => false);
}

// Expulsions faites par le bot qui ont déjà envoyé le lien (évite un doublon
// quand l'entrée du journal d'audit arrive)
const kickedWithLink = new Set();

module.exports = { sendRejoinLink, kickedWithLink };
