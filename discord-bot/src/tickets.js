// Système de tickets : panneau avec bouton → formulaire (raison) → salon
// privé entre le membre et le staff. Prise en charge, ajout/retrait de
// membres, fermeture : toute la conversation est envoyée dans les logs tickets.
const fs = require('fs');
const path = require('path');
const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
} = require('discord.js');
const store = require('./store');
const { log, channelsOf } = require('./logger');

const FILE = path.join(require('./paths').DATA_DIR, 'tickets.json');
let tickets = {}; // channelId -> { guildId, ownerId, number, reason, claimedBy, openedAt, members: [] }
try {
  tickets = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  tickets = {};
}
function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(tickets, null, 2));
}

const ID = { open: 'ticket:open', modal: 'ticket:modal', claim: 'ticket:claim', close: 'ticket:close', confirm: 'ticket:confirm', cancel: 'ticket:cancel' };
const configOf = (guildId) => ({ staffRoleId: null, categoryId: null, counter: 0, ...(store.get(guildId).tickets || {}) });
const setConfig = (guildId, patch) => store.set(guildId, 'tickets', { ...configOf(guildId), ...patch });

const isStaff = (member) => {
  const cfg = configOf(member.guild.id);
  return (
    member.permissions.has(PermissionFlagsBits.ManageChannels) ||
    (cfg.staffRoleId && member.roles.cache.has(cfg.staffRoleId))
  );
};

// ---------- Commandes ----------

const definition = new SlashCommandBuilder()
  .setName('ticket')
  .setDescription('Système de tickets')
  .setDMPermission(false)
  .addSubcommand((s) =>
    s.setName('config').setDescription('Configurer les tickets (admin)')
      .addRoleOption((o) => o.setName('staff').setDescription('Rôle qui voit et gère les tickets'))
      .addChannelOption((o) =>
        o.setName('categorie').setDescription('Catégorie où créer les tickets').addChannelTypes(ChannelType.GuildCategory),
      ),
  )
  .addSubcommand((s) =>
    s.setName('panneau').setDescription('Poster le message avec le bouton « Ouvrir un ticket » (admin)')
      .addChannelOption((o) =>
        o.setName('salon').setDescription('Salon (défaut : celui-ci)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addStringOption((o) => o.setName('titre').setDescription('Titre').setMaxLength(200))
      .addStringOption((o) => o.setName('description').setDescription('Texte (\\n = retour à la ligne)').setMaxLength(2000))
      .addStringOption((o) => o.setName('bouton').setDescription('Texte du bouton').setMaxLength(80))
      .addStringOption((o) => o.setName('couleur').setDescription('Couleur, ex. #5865F2')),
  )
  .addSubcommand((s) =>
    s.setName('fermer').setDescription('Fermer ce ticket')
      .addStringOption((o) => o.setName('raison').setDescription('Raison').setMaxLength(500)),
  )
  .addSubcommand((s) =>
    s.setName('ajouter').setDescription('Ajouter quelqu\'un à ce ticket')
      .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true)),
  )
  .addSubcommand((s) =>
    s.setName('retirer').setDescription('Retirer quelqu\'un de ce ticket')
      .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true)),
  )
  .addSubcommand((s) =>
    s.setName('renommer').setDescription('Renommer ce ticket')
      .addStringOption((o) => o.setName('nom').setDescription('Nouveau nom').setRequired(true).setMaxLength(90)),
  )
  .addSubcommand((s) => s.setName('liste').setDescription('Tickets ouverts (staff)'))
  .toJSON();

const handles = (name) => name === 'ticket';
const isButton = (id) => id.startsWith('ticket:');

async function handle(interaction) {
  const sub = interaction.options.getSubcommand();
  const guild = interaction.guild;
  const member = interaction.member;
  const ephemeral = true;

  if (sub === 'config' || sub === 'panneau') {
    if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ content: 'Il faut la permission « Gérer le serveur ».', ephemeral });
    }
  }

  if (sub === 'config') {
    const staff = interaction.options.getRole('staff');
    const category = interaction.options.getChannel('categorie');
    const patch = {};
    if (staff) patch.staffRoleId = staff.id;
    if (category) patch.categoryId = category.id;
    if (Object.keys(patch).length) setConfig(guild.id, patch);
    const cfg = configOf(guild.id);
    const logs = channelsOf(guild.id);
    const logId = logs.tickets ?? logs.general;
    return interaction.reply({
      ephemeral,
      embeds: [
        new EmbedBuilder()
          .setColor(0x7c5cff)
          .setTitle('🎫 Configuration des tickets')
          .addFields(
            { name: 'Rôle staff', value: cfg.staffRoleId ? `<@&${cfg.staffRoleId}>` : 'aucun (seuls ceux qui gèrent les salons)', inline: true },
            { name: 'Catégorie', value: cfg.categoryId ? `<#${cfg.categoryId}>` : 'aucune (en haut du serveur)', inline: true },
            {
              name: 'Logs tickets',
              value: logId ? `<#${logId}>` : 'aucun (`/logs creer` ou `/logs definir type:Tickets`)',
              inline: true,
            },
            { name: 'Tickets créés', value: String(cfg.counter), inline: true },
          ),
      ],
    });
  }

  if (sub === 'panneau') {
    const channel = interaction.options.getChannel('salon') ?? interaction.channel;
    const hex = (interaction.options.getString('couleur') ?? '#7C5CFF').replace('#', '');
    if (!/^[0-9a-f]{6}$/i.test(hex)) return interaction.reply({ content: 'Couleur invalide. Exemple : `#5865F2`.', ephemeral });
    const embed = new EmbedBuilder()
      .setColor(parseInt(hex, 16))
      .setTitle(interaction.options.getString('titre') ?? '🎫 Besoin d\'aide ?')
      .setDescription(
        (interaction.options.getString('description') ?? 'Clique sur le bouton ci-dessous pour ouvrir un ticket.\nUn membre du staff te répondra dès que possible.').replace(/\\n/g, '\n'),
      );
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(ID.open)
        .setLabel(interaction.options.getString('bouton') ?? 'Ouvrir un ticket')
        .setEmoji('🎫')
        .setStyle(ButtonStyle.Primary),
    );
    const sent = await channel.send({ embeds: [embed], components: [row] }).catch(() => null);
    if (!sent) return interaction.reply({ content: `Je ne peux pas écrire dans ${channel}.`, ephemeral });
    const cfg = configOf(guild.id);
    return interaction.reply({
      content: `✅ Panneau posté dans ${channel}.${cfg.staffRoleId ? '' : '\n💡 Pense à définir le rôle staff : `/ticket config staff:@Staff`.'}`,
      ephemeral,
    });
  }

  if (sub === 'liste') {
    if (!isStaff(member)) return interaction.reply({ content: 'Réservé au staff.', ephemeral });
    const open = Object.entries(tickets).filter(([, t]) => t.guildId === guild.id);
    if (!open.length) return interaction.reply({ content: 'Aucun ticket ouvert.', ephemeral });
    const text = open
      .map(([id, t]) => `• <#${id}> — <@${t.ownerId}> — ${t.claimedBy ? `pris par <@${t.claimedBy}>` : '**non pris en charge**'} — <t:${Math.floor(t.openedAt / 1000)}:R>`)
      .join('\n');
    return interaction.reply({ content: text.slice(0, 2000), ephemeral, allowedMentions: { parse: [] } });
  }

  // Les autres sous-commandes se font dans un ticket
  const ticket = tickets[interaction.channelId];
  if (!ticket) return interaction.reply({ content: 'Cette commande s\'utilise dans un ticket.', ephemeral });

  if (sub === 'fermer') {
    if (!isStaff(member) && member.id !== ticket.ownerId) return interaction.reply({ content: 'Tu ne peux pas fermer ce ticket.', ephemeral });
    await interaction.reply({ content: '🔒 Fermeture du ticket…' });
    return closeTicket(interaction.channel, member, interaction.options.getString('raison'));
  }

  if (!isStaff(member)) return interaction.reply({ content: 'Réservé au staff.', ephemeral });

  if (sub === 'ajouter' || sub === 'retirer') {
    const user = interaction.options.getUser('membre', true);
    if (user.id === ticket.ownerId) return interaction.reply({ content: 'C\'est l\'auteur du ticket.', ephemeral });
    if (sub === 'ajouter') {
      await interaction.channel.permissionOverwrites.edit(user.id, {
        ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true,
      });
      ticket.members = [...new Set([...(ticket.members || []), user.id])];
      save();
      log(guild, { category: 'tickets', title: `Ticket n°${ticket.number} : membre ajouté`, description: `${user} ajouté à ${interaction.channel} par ${interaction.user}` });
      return interaction.reply(`➕ ${user} a été ajouté au ticket.`);
    }
    await interaction.channel.permissionOverwrites.delete(user.id).catch(() => {});
    ticket.members = (ticket.members || []).filter((id) => id !== user.id);
    save();
    log(guild, { category: 'tickets', title: `Ticket n°${ticket.number} : membre retiré`, description: `${user} retiré de ${interaction.channel} par ${interaction.user}` });
    return interaction.reply(`➖ ${user} a été retiré du ticket.`);
  }

  if (sub === 'renommer') {
    const name = interaction.options.getString('nom', true);
    // Discord limite le renommage d'un salon à 2 fois par 10 minutes
    const ok = await Promise.race([
      interaction.channel.setName(name).then(() => true, () => false),
      new Promise((r) => setTimeout(() => r(null), 4000)),
    ]);
    if (ok !== false) log(guild, { category: 'tickets', title: `Ticket n°${ticket.number} renommé`, description: `${interaction.channel} → **${name}** par ${interaction.user}` });
    if (ok === null) return interaction.reply({ content: '⏳ Discord limite à 2 renommages par 10 minutes : ce sera fait dès que possible.', ephemeral });
    return interaction.reply(ok ? `✏️ Ticket renommé en **${name}**.` : { content: 'Renommage impossible.', ephemeral });
  }
}

// ---------- Boutons et formulaire ----------

async function handleComponent(interaction) {
  const id = interaction.customId;
  const guild = interaction.guild;

  if (id === ID.open) {
    const existing = Object.entries(tickets).find(([, t]) => t.guildId === guild.id && t.ownerId === interaction.user.id);
    if (existing) {
      if (guild.channels.cache.has(existing[0])) {
        return interaction.reply({ content: `Tu as déjà un ticket ouvert : <#${existing[0]}>`, ephemeral: true });
      }
      delete tickets[existing[0]]; // salon supprimé à la main
      save();
    }
    const modal = new ModalBuilder()
      .setCustomId(ID.modal)
      .setTitle('Ouvrir un ticket')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('reason')
            .setLabel('Explique ta demande')
            .setStyle(TextInputStyle.Paragraph)
            .setMinLength(5)
            .setMaxLength(1000)
            .setRequired(true),
        ),
      );
    return interaction.showModal(modal);
  }

  if (id === ID.modal) return openTicket(interaction);

  const ticket = tickets[interaction.channelId];
  if (!ticket) return interaction.reply({ content: 'Ce ticket n\'existe plus.', ephemeral: true });

  if (id === ID.claim) {
    if (!isStaff(interaction.member)) return interaction.reply({ content: 'Réservé au staff.', ephemeral: true });
    if (ticket.claimedBy) return interaction.reply({ content: `Déjà pris en charge par <@${ticket.claimedBy}>.`, ephemeral: true });
    ticket.claimedBy = interaction.user.id;
    save();
    const row = buildTicketRow(true);
    await interaction.update({ components: [row] });
    log(guild, { category: 'tickets', title: `Ticket n°${ticket.number} pris en charge`, description: `${interaction.channel} par ${interaction.user}` });
    return interaction.channel.send(`🙋 ${interaction.user} prend en charge ce ticket.`);
  }

  if (id === ID.close) {
    if (!isStaff(interaction.member) && interaction.user.id !== ticket.ownerId) {
      return interaction.reply({ content: 'Tu ne peux pas fermer ce ticket.', ephemeral: true });
    }
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(ID.confirm).setLabel('Oui, fermer').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(ID.cancel).setLabel('Annuler').setStyle(ButtonStyle.Secondary),
    );
    return interaction.reply({ content: 'Fermer ce ticket ?', components: [row], ephemeral: true });
  }
  if (id === ID.cancel) return interaction.update({ content: 'Fermeture annulée.', components: [] });
  if (id === ID.confirm) {
    await interaction.update({ content: '🔒 Fermeture…', components: [] });
    await interaction.channel.send(`🔒 Ticket fermé par ${interaction.user}.`).catch(() => {});
    return closeTicket(interaction.channel, interaction.member, null);
  }
}

function buildTicketRow(claimed) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(ID.claim)
      .setLabel(claimed ? 'Pris en charge' : 'Prendre en charge')
      .setEmoji('🙋')
      .setStyle(ButtonStyle.Success)
      .setDisabled(claimed),
    new ButtonBuilder().setCustomId(ID.close).setLabel('Fermer').setEmoji('🔒').setStyle(ButtonStyle.Danger),
  );
}

async function openTicket(interaction) {
  const guild = interaction.guild;
  const user = interaction.user;
  const reason = interaction.fields.getTextInputValue('reason');
  const cfg = configOf(guild.id);
  await interaction.deferReply({ ephemeral: true });

  const number = cfg.counter + 1;
  setConfig(guild.id, { counter: number });
  const category = cfg.categoryId && guild.channels.cache.get(cfg.categoryId);
  const staffRole = cfg.staffRoleId && guild.roles.cache.get(cfg.staffRoleId);
  const slug = user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'membre';

  const allow = [
    PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks,
  ];
  const overwrites = [
    { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: user.id, allow },
    { id: guild.members.me.id, allow: [...allow, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages] },
  ];
  if (staffRole) overwrites.push({ id: staffRole.id, allow });

  let channel;
  try {
    channel = await guild.channels.create({
      name: `ticket-${String(number).padStart(4, '0')}-${slug}`,
      type: ChannelType.GuildText,
      parent: category?.id,
      topic: `Ticket de ${user.tag} (${user.id})`,
      permissionOverwrites: overwrites,
      reason: `Ticket ouvert par ${user.tag}`,
    });
  } catch {
    return interaction.editReply('❌ Impossible de créer le ticket (permission « Gérer les salons » manquante ou catégorie pleine).');
  }

  tickets[channel.id] = { guildId: guild.id, ownerId: user.id, number, reason, claimedBy: null, openedAt: Date.now(), members: [] };
  save();

  const embed = new EmbedBuilder()
    .setColor(0x7c5cff)
    .setTitle(`🎫 Ticket n°${number}`)
    .setDescription(`Bonjour ${user}, merci d'avoir ouvert un ticket. Un membre du staff va te répondre.\n\n**Demande :**\n${reason}`)
    .setFooter({ text: 'Le bouton « Fermer » ou /ticket fermer clôture le ticket' })
    .setTimestamp();
  await channel.send({
    content: `${user}${staffRole ? ` ${staffRole}` : ''}`,
    embeds: [embed],
    components: [buildTicketRow(false)],
    allowedMentions: { users: [user.id], roles: staffRole ? [staffRole.id] : [] },
  });

  log(guild, {
    category: 'tickets',
    level: 'ok',
    title: `Ticket n°${number} ouvert`,
    description: `${user} → ${channel}`,
    fields: [{ name: 'Demande', value: reason.slice(0, 1024) }],
    user,
  });
  await interaction.editReply(`✅ Ton ticket est ouvert : ${channel}`);
}

// ---------- Fermeture et logs de la conversation ----------

async function fetchMessages(channel) {
  const all = [];
  let before;
  while (all.length < 2000) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch?.size) break;
    all.push(...batch.values());
    before = batch.last().id;
  }
  return all.reverse();
}

// Conversation découpée en blocs de texte (un bloc = un embed)
function conversationBlocks(messages) {
  const lines = [];
  for (const m of messages) {
    const parts = [];
    if (m.content) parts.push(m.content);
    for (const e of m.embeds) {
      const t = [e.title, e.description].filter(Boolean).join(' — ');
      if (t) parts.push(`*[embed] ${t}*`);
    }
    for (const a of m.attachments.values()) parts.push(`📎 [${a.name}](${a.url})`);
    if (!parts.length) continue;
    const time = `<t:${Math.floor(m.createdTimestamp / 1000)}:t>`;
    const who = `**${m.member?.displayName ?? m.author.username}**${m.author.bot ? ' 🤖' : ''}`;
    let line = `${time} ${who} : ${parts.join('\n')}`;
    if (line.length > 3900) line = `${line.slice(0, 3900)}…`;
    lines.push(line);
  }
  const blocks = [];
  let cur = '';
  for (const line of lines) {
    if (cur.length + line.length + 1 > 3900) {
      blocks.push(cur);
      cur = '';
    }
    cur += (cur ? '\n' : '') + line;
  }
  if (cur) blocks.push(cur);
  return blocks;
}

async function closeTicket(channel, closer, reason) {
  const ticket = tickets[channel.id];
  if (!ticket) return;
  delete tickets[channel.id];
  save();
  const guild = channel.guild;

  const messages = await fetchMessages(channel);
  const participants = [...new Set(messages.filter((m) => !m.author.bot).map((m) => m.author.id))];

  // Résumé : logs tickets + général
  await log(guild, {
    category: 'tickets',
    title: `Ticket n°${ticket.number} fermé`,
    description: `Salon : **#${channel.name}**`,
    fields: [
      { name: 'Auteur', value: `<@${ticket.ownerId}>`, inline: true },
      { name: 'Pris en charge par', value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : 'personne', inline: true },
      { name: 'Fermé par', value: `${closer}`, inline: true },
      { name: 'Ouvert', value: `<t:${Math.floor(ticket.openedAt / 1000)}:f>`, inline: true },
      { name: 'Messages', value: String(messages.length), inline: true },
      { name: 'Participants', value: participants.map((id) => `<@${id}>`).join(' ').slice(0, 1024) || 'aucun', inline: true },
      { name: 'Demande', value: ticket.reason.slice(0, 1024) },
      { name: 'Raison de fermeture', value: reason ?? 'aucune' },
    ],
  });

  // Conversation complète : seulement dans les logs tickets (sinon général)
  const logs = channelsOf(guild.id);
  const target = guild.channels.cache.get(logs.tickets ?? logs.general);
  if (target?.isTextBased()) {
    const blocks = conversationBlocks(messages);
    const embeds = blocks.map((text, i) =>
      new EmbedBuilder()
        .setColor(0x7c5cff)
        .setTitle(i === 0 ? `💬 Conversation du ticket n°${ticket.number}` : null)
        .setDescription(text)
        .setFooter(blocks.length > 1 ? { text: `Partie ${i + 1}/${blocks.length}` } : null),
    );
    if (!embeds.length) embeds.push(new EmbedBuilder().setColor(0x7c5cff).setTitle(`💬 Conversation du ticket n°${ticket.number}`).setDescription('*Aucun message.*'));
    // Max 6000 caractères par message Discord → 1 embed par message
    for (const embed of embeds) {
      await target.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
    }
  }

  const owner = await guild.client.users.fetch(ticket.ownerId).catch(() => null);
  await owner?.send(`🎫 Ton ticket n°${ticket.number} sur **${guild.name}** a été fermé${reason ? ` : ${reason}` : '.'}`).catch(() => {});

  await channel.send('Ce salon sera supprimé dans 5 secondes.').catch(() => {});
  setTimeout(() => channel.delete(`Ticket fermé par ${closer.user.tag}`).catch(() => {}), 5000);
}

// Salon de ticket supprimé à la main : on oublie le ticket
function onChannelDelete(channel) {
  if (tickets[channel.id]) {
    delete tickets[channel.id];
    save();
  }
}

module.exports = { definitions: [definition], handles, handle, isButton, handleComponent, onChannelDelete };
