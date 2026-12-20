// Logs du chat : messages supprimés, modifiés, suppressions en masse.
const { log, botDeleted, clearing } = require('./logger');

const clip = (t, n = 1000) => (t || '').slice(0, n).replace(/```/g, "'''");

function onDelete(message) {
  if (!message.guild || botDeleted.has(message.id)) return;
  if (message.author?.bot) return;
  if (message.partial || !message.author) {
    return log(message.guild, {
      category: 'chat',
      title: 'Message supprimé',
      description: `Dans ${message.channel}\n-# Contenu inconnu (message envoyé avant le démarrage du bot).`,
    });
  }
  const files = [...message.attachments.values()].map((a) => `[${a.name}](${a.url})`);
  return log(message.guild, {
    category: 'chat',
    level: 'warn',
    title: 'Message supprimé',
    user: message.author,
    description:
      `${message.author} dans ${message.channel}\n` +
      (message.content ? `\`\`\`${clip(message.content)}\`\`\`` : '-# (pas de texte)') +
      (files.length ? `\n📎 ${files.join(' · ')}` : ''),
    fields: [{ name: 'Envoyé', value: `<t:${Math.floor(message.createdTimestamp / 1000)}:R>`, inline: true }],
  });
}

function onBulkDelete(messages, channel) {
  if (!channel?.guild || clearing.has(channel.id)) return;
  const shown = [...messages.values()]
    .filter((m) => !m.partial && m.author && !m.author.bot)
    .slice(0, 15)
    .map((m) => `**${m.author.tag}** : ${clip(m.content, 120) || '(sans texte)'}`);
  return log(channel.guild, {
    category: 'chat',
    level: 'warn',
    title: `${messages.size} messages supprimés d'un coup`,
    description: `Dans ${channel}\n\n${shown.join('\n') || '-# Contenu inconnu.'}`,
  });
}

function onUpdate(oldMessage, newMessage) {
  if (!newMessage.guild || newMessage.author?.bot || oldMessage.partial || newMessage.partial) return;
  if (oldMessage.content === newMessage.content) return; // ex. aperçu de lien ajouté
  return log(newMessage.guild, {
    category: 'chat',
    title: 'Message modifié',
    user: newMessage.author,
    description: `${newMessage.author} dans ${newMessage.channel} — [voir le message](${newMessage.url})`,
    fields: [
      { name: 'Avant', value: `\`\`\`${clip(oldMessage.content, 1000) || ' '}\`\`\`` },
      { name: 'Après', value: `\`\`\`${clip(newMessage.content, 1000) || ' '}\`\`\`` },
    ],
  });
}

module.exports = { onDelete, onBulkDelete, onUpdate };
