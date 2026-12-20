// Anti-link : supprime les messages contenant un lien, sauf pour les membres
// qui ont la permission « Gérer les messages ».
const { PermissionFlagsBits } = require('discord.js');
const store = require('../store');

const LINK_REGEX = /(https?:\/\/\S+|www\.\S+|discord(?:\.gg|(?:app)?\.com\/invite)\/\S+)/i;

async function onMessage(message) {
  if (!message.guild || message.author.bot) return;
  if (!store.get(message.guild.id).antilink) return;
  if (message.member?.permissions.has(PermissionFlagsBits.ManageMessages)) return;
  if (!LINK_REGEX.test(message.content)) return;

  await message.delete().catch(() => {});
  const warn = await message.channel
    .send(`${message.author}, les liens ne sont pas autorisés ici.`)
    .catch(() => null);
  if (warn) setTimeout(() => warn.delete().catch(() => {}), 5000);
}

module.exports = { onMessage };
