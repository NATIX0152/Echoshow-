// Giveaways avec rôles bonus : chaque rôle bonus a un multiplicateur de
// chances (ex. VIP x10 = 10 fois plus de chances qu'un membre normal).
const fs = require('fs');
const path = require('path');
const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
} = require('discord.js');
const { log } = require('./logger');

const FILE = path.join(require('./paths').DATA_DIR, 'giveaways.json');
const BUTTON_ID = 'giveaway:join';

let giveaways = {}; // messageId -> giveaway
try {
  giveaways = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  giveaways = {};
}
function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(giveaways, null, 2));
}

const timers = new Map();

// « 1h30m », « 2j », « 45s », « 1d » -> millisecondes
function parseDuration(text) {
  const units = { s: 1e3, m: 60e3, h: 3600e3, j: 86400e3, d: 86400e3, w: 604800e3 };
  let total = 0;
  const re = /(\d+)\s*([smhjdw])/gi;
  let match;
  let consumed = '';
  while ((match = re.exec(text))) {
    total += Number(match[1]) * units[match[2].toLowerCase()];
    consumed += match[0];
  }
  return consumed.replace(/\s/g, '').length === text.replace(/\s/g, '').length ? total : 0;
}

const definition = (() => {
  const b = new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Gérer les giveaways')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false);
  b.addSubcommand((s) => {
    s.setName('lancer')
      .setDescription('Lancer un giveaway')
      .addStringOption((o) => o.setName('prix').setDescription('Ce qu\'on gagne').setRequired(true))
      .addStringOption((o) =>
        o.setName('duree').setDescription('Durée : 30m, 2h, 1j, 1h30m…').setRequired(true),
      )
      .addIntegerOption((o) =>
        o.setName('gagnants').setDescription('Nombre de gagnants (défaut 1)').setMinValue(1).setMaxValue(50),
      )
      .addChannelOption((o) =>
        o.setName('salon').setDescription('Salon (défaut : celui-ci)')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addAttachmentOption((o) => o.setName('image').setDescription('Image du giveaway (facultatif)'))
      .addRoleOption((o) =>
        o.setName('gagnant_garanti').setDescription('Les participants qui ont ce rôle gagnent à coup sûr (facultatif)'),
      );
    return s;
  });
  b.addSubcommand((s) =>
    s.setName('terminer').setDescription('Terminer un giveaway maintenant')
      .addStringOption((o) => o.setName('message_id').setDescription('ID du message du giveaway').setRequired(true)),
  );
  b.addSubcommand((s) =>
    s.setName('reroll').setDescription('Retirer de nouveaux gagnants')
      .addStringOption((o) => o.setName('message_id').setDescription('ID du message du giveaway').setRequired(true))
      .addIntegerOption((o) => o.setName('gagnants').setDescription('Combien (défaut 1)').setMinValue(1).setMaxValue(50)),
  );
  b.addSubcommand((s) => s.setName('liste').setDescription('Voir les giveaways en cours'));
  return b.toJSON();
})();

function bonusText(g) {
  if (!g.bonus?.length) return '';
  return '\n\n**Chances bonus**\n' + g.bonus.map((b) => `<@&${b.roleId}> : **x${b.mult}**`).join('\n');
}

function buildEmbed(g, ended = false, winners = []) {
  const ts = Math.floor(g.endsAt / 1000);
  const lines = [
    `**${g.prize}**`,
    '',
    ended ? `Terminé <t:${ts}:R>` : `Fin <t:${ts}:R> (<t:${ts}:f>)`,
    `Gagnant(s) : **${g.winnersCount}** · Participants : **${g.entrants.length}**`,
    `Organisé par <@${g.hostId}>`,
  ];
  if (g.requiredRoleId) lines.push(`Rôle requis : <@&${g.requiredRoleId}>`);
  if (ended) lines.push('', winners.length ? `🏆 ${winners.map((id) => `<@${id}>`).join(', ')}` : 'Aucun participant valable.');
  const embed = new EmbedBuilder()
    .setTitle(ended ? '🎉 Giveaway terminé' : '🎉 Giveaway')
    .setDescription(lines.join('\n') + bonusText(g))
    .setColor(ended ? 0x747f8d : 0xeb459e)
    .setFooter({ text: ended ? 'Terminé' : 'Clique sur 🎉 pour participer' })
    .setTimestamp(g.endsAt);
  // L'image est envoyée en pièce jointe du message (les liens Discord expirent)
  if (g.imageName) embed.setImage(`attachment://${g.imageName}`);
  return embed;
}

function buildRow(g, ended = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(BUTTON_ID)
      .setLabel(ended ? 'Terminé' : `Participer (${g.entrants.length})`)
      .setEmoji('🎉')
      .setStyle(ended ? ButtonStyle.Secondary : ButtonStyle.Primary)
      .setDisabled(ended),
  );
}

// Poids d'un membre = meilleur multiplicateur parmi ses rôles bonus (1 sinon)
function weightOf(member, g) {
  let w = 1;
  for (const b of g.bonus ?? []) if (member.roles.cache.has(b.roleId)) w = Math.max(w, b.mult);
  return w;
}

// Tirage pondéré sans remise
async function draw(guild, g, count, exclude = []) {
  const members = await guild.members.fetch({ user: g.entrants }).catch(() => null);
  if (!members) return [];
  let pool = [...members.values()]
    .filter((m) => !exclude.includes(m.id))
    .filter((m) => !g.requiredRoleId || m.roles.cache.has(g.requiredRoleId))
    .map((m) => ({ id: m.id, w: weightOf(m, g), sure: !!g.guaranteedRoleId && m.roles.cache.has(g.guaranteedRoleId) }));
  const winners = [];
  // Participants avec le rôle « gagnant garanti » : tirés en premier (au hasard entre eux)
  const sure = pool.filter((p) => p.sure).sort(() => Math.random() - 0.5);
  for (const p of sure) {
    if (winners.length >= count) break;
    winners.push(p.id);
    pool = pool.filter((x) => x.id !== p.id);
  }
  while (winners.length < count && pool.length) {
    const total = pool.reduce((s, p) => s + p.w, 0);
    let r = Math.random() * total;
    const idx = pool.findIndex((p) => (r -= p.w) < 0);
    const pick = idx === -1 ? pool.length - 1 : idx;
    winners.push(pool[pick].id);
    pool.splice(pick, 1);
  }
  return winners;
}

async function end(client, messageId) {
  const g = giveaways[messageId];
  if (!g || g.ended) return;
  clearTimeout(timers.get(messageId));
  timers.delete(messageId);
  g.ended = true;
  g.endsAt = Math.min(g.endsAt, Date.now());
  const guild = await client.guilds.fetch(g.guildId).catch(() => null);
  const channel = guild && (await guild.channels.fetch(g.channelId).catch(() => null));
  const winners = guild ? await draw(guild, g, g.winnersCount) : [];
  g.winners = winners;
  save();
  if (guild) {
    log(guild, {
      category: 'giveaway',
      level: 'ok',
      title: 'Giveaway terminé',
      description:
        `**${g.prize}** — <#${g.channelId}>${channel ? ` · [voir](https://discord.com/channels/${g.guildId}/${g.channelId}/${messageId})` : ''}\n` +
        `Gagnant(s) : ${winners.length ? winners.map((id) => `<@${id}>`).join(', ') : 'aucun'}`,
      fields: [
        { name: 'Participants', value: String(g.entrants.length), inline: true },
        { name: 'Organisé par', value: `<@${g.hostId}>`, inline: true },
      ],
    });
  }
  if (!channel) return;
  const message = await channel.messages.fetch(messageId).catch(() => null);
  await message?.edit({ embeds: [buildEmbed(g, true, winners)], components: [buildRow(g, true)] }).catch(() => {});
  await channel
    .send({
      content: winners.length
        ? `🎉 Bravo ${winners.map((id) => `<@${id}>`).join(', ')} ! Vous gagnez **${g.prize}** !`
        : `Personne n'a gagné **${g.prize}** (pas de participant valable).`,
      reply: message ? { messageReference: messageId, failIfNotExists: false } : undefined,
    })
    .catch(() => {});
}

function schedule(client, messageId) {
  const g = giveaways[messageId];
  if (!g || g.ended) return;
  clearTimeout(timers.get(messageId));
  // setTimeout plafonne à ~24,8 jours : on se re-programme si besoin
  const delay = Math.min(g.endsAt - Date.now(), 2 ** 31 - 1);
  timers.set(
    messageId,
    setTimeout(() => (Date.now() >= g.endsAt ? end(client, messageId) : schedule(client, messageId)), Math.max(delay, 0)),
  );
}

// Reprend les giveaways en cours après un redémarrage
function restore(client) {
  for (const id of Object.keys(giveaways)) schedule(client, id);
}

async function handleCommand(interaction) {
  const sub = interaction.options.getSubcommand();

  if (sub === 'lancer') {
    const duration = parseDuration(interaction.options.getString('duree', true));
    if (duration < 10_000) {
      return interaction.reply({ content: 'Durée invalide. Exemples : `30m`, `2h`, `1j`, `1h30m` (min. 10 s).', ephemeral: true });
    }
    const attachment = interaction.options.getAttachment('image');
    if (attachment && !attachment.contentType?.startsWith('image/')) {
      return interaction.reply({ content: 'Le fichier doit être une image (PNG, JPG, GIF, WEBP).', ephemeral: true });
    }
    if (attachment && attachment.size > 8 * 1024 * 1024) {
      return interaction.reply({ content: 'Image trop lourde (8 Mo max).', ephemeral: true });
    }
    const guaranteed = interaction.options.getRole('gagnant_garanti');
    await interaction.deferReply({ ephemeral: true });
    const channel = interaction.options.getChannel('salon') ?? interaction.channel;
    const g = {
      guildId: interaction.guildId,
      channelId: channel.id,
      hostId: interaction.user.id,
      prize: interaction.options.getString('prix', true),
      winnersCount: interaction.options.getInteger('gagnants') ?? 1,
      requiredRoleId: null,
      guaranteedRoleId: guaranteed?.id ?? null,
      bonus: [],
      imageName: null,
      endsAt: Date.now() + duration,
      entrants: [],
      ended: false,
    };
    const files = [];
    if (attachment) {
      const ext = (attachment.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
      g.imageName = `giveaway.${ext}`;
      files.push({ attachment: attachment.url, name: g.imageName });
    }
    const message = await channel.send({ embeds: [buildEmbed(g)], components: [buildRow(g)], files }).catch(() => null);
    if (!message) return interaction.editReply(`❌ Je ne peux pas écrire (ou envoyer d'image) dans ${channel}.`);
    giveaways[message.id] = g;
    save();
    schedule(interaction.client, message.id);
    log(interaction.guild, {
      category: 'giveaway',
      title: 'Giveaway lancé',
      user: interaction.user,
      description: `**${g.prize}** dans ${channel} · [voir](${message.url})`,
      fields: [
        { name: 'Fin', value: `<t:${Math.floor(g.endsAt / 1000)}:R>`, inline: true },
        { name: 'Gagnant(s)', value: String(g.winnersCount), inline: true },
        { name: 'Par', value: `${interaction.user}`, inline: true },
      ],
    });
    return interaction.editReply(
      `✅ Giveaway lancé dans ${channel} ! (ID : \`${message.id}\`)` +
        (guaranteed ? `\n-# 🔒 Visible par toi seul : les participants avec ${guaranteed} gagneront à coup sûr.` : ''),
    );
  }

  if (sub === 'terminer' || sub === 'reroll') {
    const id = interaction.options.getString('message_id', true).trim();
    const g = giveaways[id];
    if (!g || g.guildId !== interaction.guildId) {
      return interaction.reply({ content: 'Giveaway introuvable.', ephemeral: true });
    }
    if (sub === 'terminer') {
      if (g.ended) return interaction.reply({ content: 'Ce giveaway est déjà terminé.', ephemeral: true });
      await interaction.reply({ content: 'Giveaway terminé.', ephemeral: true });
      return end(interaction.client, id);
    }
    if (!g.ended) return interaction.reply({ content: 'Ce giveaway n\'est pas encore terminé.', ephemeral: true });
    const winners = await draw(interaction.guild, g, interaction.options.getInteger('gagnants') ?? 1, g.winners || []);
    if (!winners.length) return interaction.reply({ content: 'Plus aucun participant à tirer.', ephemeral: true });
    g.winners = [...(g.winners || []), ...winners];
    save();
    log(interaction.guild, {
      category: 'giveaway',
      title: 'Giveaway : nouveau tirage',
      description: `**${g.prize}** — par ${interaction.user}\nNouveau(x) gagnant(s) : ${winners.map((w) => `<@${w}>`).join(', ')}`,
    });
    return interaction.reply(`🔁 Nouveau tirage pour **${g.prize}** : ${winners.map((w) => `<@${w}>`).join(', ')} !`);
  }

  if (sub === 'liste') {
    const running = Object.entries(giveaways).filter(([, g]) => g.guildId === interaction.guildId && !g.ended);
    if (!running.length) return interaction.reply({ content: 'Aucun giveaway en cours.', ephemeral: true });
    const text = running
      .map(([id, g]) => `• **${g.prize}** — <#${g.channelId}> — fin <t:${Math.floor(g.endsAt / 1000)}:R> — ${g.entrants.length} participant(s) — \`${id}\``)
      .join('\n');
    return interaction.reply({ content: text.slice(0, 2000), ephemeral: true });
  }
}

async function handleButton(interaction) {
  const g = giveaways[interaction.message.id];
  if (!g || g.ended) return interaction.reply({ content: 'Ce giveaway est terminé.', ephemeral: true });
  if (g.requiredRoleId && !interaction.member.roles.cache.has(g.requiredRoleId)) {
    return interaction.reply({ content: `Il faut le rôle <@&${g.requiredRoleId}> pour participer.`, ephemeral: true });
  }
  const i = g.entrants.indexOf(interaction.user.id);
  let text;
  if (i === -1) {
    g.entrants.push(interaction.user.id);
    const w = weightOf(interaction.member, g);
    text = `✅ Tu participes ! Bonne chance 🍀${w > 1 ? ` Tes rôles te donnent **x${w}** chances.` : ''}`;
  } else {
    g.entrants.splice(i, 1);
    text = '👋 Tu ne participes plus.';
  }
  save();
  await interaction.update({ embeds: [buildEmbed(g)], components: [buildRow(g)] });
  await interaction.followUp({ content: text, ephemeral: true });
}

module.exports = { definition, handleCommand, handleButton, restore, BUTTON_ID, parseDuration };
