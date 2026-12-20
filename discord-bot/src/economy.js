// Économie : porte-monnaie + banque, /daily, /travail, /payer, /voler,
// jeux (pile ou face, machine à sous), boutique de rôles, classement.
const fs = require('fs');
const path = require('path');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const store = require('./store');
const { log } = require('./logger');

const FILE = path.join(require('./paths').DATA_DIR, 'economy.json');
let data = {}; // guildId -> userId -> compte
try {
  data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  data = {};
}
function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(data));
}
function account(guildId, userId) {
  data[guildId] ??= {};
  return (data[guildId][userId] ??= { wallet: 0, bank: 0, lastDaily: 0, streak: 0, lastWork: 0, lastRob: 0 });
}

const HOUR = 3600_000;
const DAILY_BASE = 200;
const DAILY_STREAK_BONUS = 25; // par jour de série, max 10 jours
const WORK_COOLDOWN = HOUR;
const ROB_COOLDOWN = 2 * HOUR;
const MAX_BET = 1_000_000;

const DEFAULTS = { name: 'pièces', emoji: '🪙', robEnabled: true, shop: [] };
const configOf = (guildId) => ({ ...DEFAULTS, ...(store.get(guildId).economy || {}) });
const setConfig = (guildId, patch) => store.set(guildId, 'economy', { ...configOf(guildId), ...patch });
const money = (guildId, n) => {
  const c = configOf(guildId);
  return `**${Math.floor(n).toLocaleString('fr-FR')}** ${c.emoji} ${c.name}`;
};
const rand = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

// « 500 », « tout », « moitié », « 1k », « 2,5k »
function parseAmount(text, max) {
  const t = text.trim().toLowerCase().replace(/\s/g, '');
  if (['tout', 'all', 'max'].includes(t)) return max;
  if (['moitié', 'moitie', 'half'].includes(t)) return Math.floor(max / 2);
  const m = t.replace(',', '.').match(/^(\d+(?:\.\d+)?)(k|m)?$/);
  if (!m) return null;
  const n = Math.floor(Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1));
  return n > 0 ? n : null;
}

const JOBS = [
  ['as livré des pizzas', '🍕'], ['as codé un site web', '💻'], ['as promené des chiens', '🐕'],
  ['as réparé une voiture', '🔧'], ['as fait le service au restaurant', '🍽️'], ['as streamé toute la nuit', '🎮'],
  ['as tondu la pelouse du voisin', '🌱'], ['as donné des cours de maths', '📐'], ['as vendu des crêpes', '🥞'],
  ['as monté des meubles', '🪑'], ['as fait un montage vidéo', '🎬'], ['as modéré un serveur Discord', '🛡️'],
];

// ---------- Définitions ----------

const montant = (o, desc = 'Montant (nombre, « tout », « moitié », 1k…)') => o.setName('montant').setDescription(desc).setRequired(true);

const definitions = [
  new SlashCommandBuilder().setName('solde').setDescription('Voir ton argent (ou celui d\'un membre)').setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre')),
  new SlashCommandBuilder().setName('daily').setDescription('Récompense quotidienne (bonus si tu reviens chaque jour)').setDMPermission(false),
  new SlashCommandBuilder().setName('travail').setDescription('Travailler pour gagner de l\'argent (toutes les heures)').setDMPermission(false),
  new SlashCommandBuilder().setName('payer').setDescription('Donner de l\'argent à un membre').setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
    .addStringOption((o) => montant(o)),
  new SlashCommandBuilder().setName('banque').setDescription('Mettre ton argent à l\'abri des voleurs').setDMPermission(false)
    .addSubcommand((s) => s.setName('deposer').setDescription('Déposer à la banque').addStringOption((o) => montant(o)))
    .addSubcommand((s) => s.setName('retirer').setDescription('Retirer de la banque').addStringOption((o) => montant(o))),
  new SlashCommandBuilder().setName('voler').setDescription('Tenter de voler le porte-monnaie d\'un membre (risqué !)').setDMPermission(false)
    .addUserOption((o) => o.setName('membre').setDescription('Victime').setRequired(true)),
  new SlashCommandBuilder().setName('pileouface').setDescription('Parier sur pile ou face (x2)').setDMPermission(false)
    .addStringOption((o) => o.setName('choix').setDescription('Pile ou face').setRequired(true)
      .addChoices({ name: 'pile', value: 'pile' }, { name: 'face', value: 'face' }))
    .addStringOption((o) => montant(o, 'Mise (nombre, « tout », « moitié », 1k…)')),
  new SlashCommandBuilder().setName('machine').setDescription('Machine à sous').setDMPermission(false)
    .addStringOption((o) => montant(o, 'Mise (nombre, « tout », « moitié », 1k…)')),
  new SlashCommandBuilder().setName('boutique').setDescription('Boutique de rôles').setDMPermission(false)
    .addSubcommand((s) => s.setName('voir').setDescription('Voir les articles'))
    .addSubcommand((s) => s.setName('acheter').setDescription('Acheter un article')
      .addIntegerOption((o) => o.setName('article').setDescription('Numéro de l\'article').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('ajouter').setDescription('Ajouter un rôle à vendre (admin)')
      .addRoleOption((o) => o.setName('role').setDescription('Rôle').setRequired(true))
      .addIntegerOption((o) => o.setName('prix').setDescription('Prix').setRequired(true).setMinValue(1).setMaxValue(1_000_000_000))
      .addStringOption((o) => o.setName('description').setDescription('Description').setMaxLength(200)))
    .addSubcommand((s) => s.setName('enlever').setDescription('Retirer un article (admin)')
      .addIntegerOption((o) => o.setName('article').setDescription('Numéro de l\'article').setRequired(true).setMinValue(1))),
  new SlashCommandBuilder().setName('richesse').setDescription('Classement des plus riches').setDMPermission(false),
  new SlashCommandBuilder().setName('eco').setDescription('Administration de l\'économie')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setDMPermission(false)
    .addSubcommand((s) => s.setName('donner').setDescription('Donner de l\'argent (créé de rien)')
      .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
      .addIntegerOption((o) => o.setName('montant').setDescription('Montant').setRequired(true).setMinValue(1).setMaxValue(1_000_000_000)))
    .addSubcommand((s) => s.setName('enlever').setDescription('Enlever de l\'argent (porte-monnaie puis banque)')
      .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
      .addIntegerOption((o) => o.setName('montant').setDescription('Montant').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('reset').setDescription('Remettre à zéro un membre (ou tout le serveur)')
      .addUserOption((o) => o.setName('membre').setDescription('Membre (vide = TOUT le serveur)')))
    .addSubcommand((s) => s.setName('config').setDescription('Nom et emoji de la monnaie, vol on/off')
      .addStringOption((o) => o.setName('nom').setDescription('Ex. pièces, euros, coins').setMaxLength(30))
      .addStringOption((o) => o.setName('emoji').setDescription('Ex. 🪙 💶 💎').setMaxLength(60))
      .addBooleanOption((o) => o.setName('vol').setDescription('Autoriser /voler'))),
].map((d) => d.toJSON());

const NAMES = new Set(definitions.map((d) => d.name));
const handles = (name) => NAMES.has(name);

// ---------- Commandes ----------

async function handle(interaction) {
  const g = interaction.guildId;
  const me = account(g, interaction.user.id);
  const ephemeral = true;
  const embed = (color = 0xf1c40f) => new EmbedBuilder().setColor(color);

  switch (interaction.commandName) {
    case 'solde': {
      const user = interaction.options.getUser('membre') ?? interaction.user;
      if (user.bot) return interaction.reply({ content: 'Les bots n\'ont pas d\'argent.', ephemeral });
      const a = account(g, user.id);
      return interaction.reply({
        embeds: [
          embed()
            .setAuthor({ name: user.username, iconURL: user.displayAvatarURL() })
            .addFields(
              { name: '👛 Porte-monnaie', value: money(g, a.wallet), inline: true },
              { name: '🏦 Banque', value: money(g, a.bank), inline: true },
              { name: '💰 Total', value: money(g, a.wallet + a.bank), inline: true },
            ),
        ],
      });
    }

    case 'daily': {
      const now = Date.now();
      const next = me.lastDaily + 24 * HOUR;
      if (now < next) return interaction.reply({ content: `⏳ Reviens ${ts(next)} pour ton daily.`, ephemeral });
      // Série : il faut revenir dans les 48 h
      me.streak = now - me.lastDaily < 48 * HOUR ? me.streak + 1 : 1;
      const gain = DAILY_BASE + DAILY_STREAK_BONUS * Math.min(me.streak - 1, 10);
      me.wallet += gain;
      me.lastDaily = now;
      save();
      return interaction.reply({
        embeds: [
          embed(0x57f287).setDescription(
            `🎁 Tu reçois ${money(g, gain)} !\n🔥 Série : **${me.streak}** jour(s)${me.streak < 11 ? ` — reviens demain pour +${DAILY_STREAK_BONUS}` : ' (bonus max)'}`,
          ),
        ],
      });
    }

    case 'travail': {
      const now = Date.now();
      const next = me.lastWork + WORK_COOLDOWN;
      if (now < next) return interaction.reply({ content: `😮‍💨 Tu es fatigué. Retravaille ${ts(next)}.`, ephemeral });
      const [job, emoji] = JOBS[rand(0, JOBS.length - 1)];
      const gain = rand(50, 150);
      me.wallet += gain;
      me.lastWork = now;
      save();
      return interaction.reply({ embeds: [embed(0x57f287).setDescription(`${emoji} Tu ${job} et tu gagnes ${money(g, gain)}.`)] });
    }

    case 'payer': {
      const user = interaction.options.getUser('membre', true);
      if (user.bot || user.id === interaction.user.id) return interaction.reply({ content: 'Destinataire invalide.', ephemeral });
      const amount = parseAmount(interaction.options.getString('montant', true), me.wallet);
      if (!amount) return interaction.reply({ content: 'Montant invalide.', ephemeral });
      if (amount > me.wallet) return interaction.reply({ content: `Tu n'as que ${money(g, me.wallet)} sur toi.`, ephemeral });
      me.wallet -= amount;
      account(g, user.id).wallet += amount;
      save();
      if (amount >= 10000) log(interaction.guild, { title: 'Gros transfert', description: `${interaction.user} → ${user} : ${money(g, amount)}` });
      return interaction.reply({ embeds: [embed(0x57f287).setDescription(`💸 ${interaction.user} a donné ${money(g, amount)} à ${user}.`)] });
    }

    case 'banque': {
      const deposit = interaction.options.getSubcommand() === 'deposer';
      const from = deposit ? me.wallet : me.bank;
      const amount = parseAmount(interaction.options.getString('montant', true), from);
      if (!amount) return interaction.reply({ content: from ? 'Montant invalide.' : 'Il n\'y a rien à déplacer.', ephemeral });
      if (amount > from) return interaction.reply({ content: `Tu n'as que ${money(g, from)} ${deposit ? 'sur toi' : 'en banque'}.`, ephemeral });
      if (deposit) { me.wallet -= amount; me.bank += amount; } else { me.bank -= amount; me.wallet += amount; }
      save();
      return interaction.reply({
        embeds: [embed().setDescription(`${deposit ? '🏦 Déposé' : '👛 Retiré'} : ${money(g, amount)}\nPorte-monnaie : ${money(g, me.wallet)} · Banque : ${money(g, me.bank)}`)],
      });
    }

    case 'voler': {
      if (!configOf(g).robEnabled) return interaction.reply({ content: 'Le vol est désactivé sur ce serveur.', ephemeral });
      const user = interaction.options.getUser('membre', true);
      if (user.bot || user.id === interaction.user.id) return interaction.reply({ content: 'Victime invalide.', ephemeral });
      const now = Date.now();
      const next = me.lastRob + ROB_COOLDOWN;
      if (now < next) return interaction.reply({ content: `🚓 La police te surveille. Réessaie ${ts(next)}.`, ephemeral });
      if (me.wallet < 100) return interaction.reply({ content: `Il te faut au moins ${money(g, 100)} sur toi pour payer l'amende si tu rates.`, ephemeral });
      const victim = account(g, user.id);
      if (victim.wallet < 100) return interaction.reply({ content: `${user} n'a presque rien dans son porte-monnaie (tout est à la banque ?).`, ephemeral });
      me.lastRob = now;
      if (Math.random() < 0.4) {
        const stolen = Math.max(1, Math.floor(victim.wallet * (rand(10, 25) / 100)));
        victim.wallet -= stolen;
        me.wallet += stolen;
        save();
        return interaction.reply({ embeds: [embed(0x57f287).setDescription(`🦹 Réussi ! Tu as volé ${money(g, stolen)} à ${user}.`)] });
      }
      const fine = Math.max(50, Math.floor(me.wallet * (rand(10, 20) / 100)));
      me.wallet -= fine;
      victim.wallet += fine;
      save();
      return interaction.reply({ embeds: [embed(0xed4245).setDescription(`🚔 Raté ! Tu t'es fait attraper et tu payes ${money(g, fine)} d'amende à ${user}.`)] });
    }

    case 'pileouface': {
      const bet = parseAmount(interaction.options.getString('montant', true), Math.min(me.wallet, MAX_BET));
      if (!bet || bet > me.wallet) return interaction.reply({ content: `Mise invalide. Tu as ${money(g, me.wallet)} sur toi.`, ephemeral });
      if (bet > MAX_BET) return interaction.reply({ content: `Mise max : ${money(g, MAX_BET)}.`, ephemeral });
      const choice = interaction.options.getString('choix', true);
      const result = Math.random() < 0.5 ? 'pile' : 'face';
      const win = result === choice;
      me.wallet += win ? bet : -bet;
      save();
      return interaction.reply({
        embeds: [
          embed(win ? 0x57f287 : 0xed4245).setDescription(
            `🪙 La pièce tombe sur **${result}** !\n${win ? `Gagné : +${money(g, bet)}` : `Perdu : -${money(g, bet)}`}\nPorte-monnaie : ${money(g, me.wallet)}`,
          ),
        ],
      });
    }

    case 'machine': {
      const bet = parseAmount(interaction.options.getString('montant', true), Math.min(me.wallet, MAX_BET));
      if (!bet || bet > me.wallet) return interaction.reply({ content: `Mise invalide. Tu as ${money(g, me.wallet)} sur toi.`, ephemeral });
      if (bet > MAX_BET) return interaction.reply({ content: `Mise max : ${money(g, MAX_BET)}.`, ephemeral });
      // Symboles pondérés : plus c'est rare, plus ça paye
      const SYMBOLS = [['🍒', 30, 3], ['🍋', 25, 4], ['🍇', 20, 6], ['🔔', 13, 10], ['⭐', 8, 20], ['💎', 4, 50]];
      const total = SYMBOLS.reduce((s, x) => s + x[1], 0);
      const spin = () => {
        let r = Math.random() * total;
        return SYMBOLS.find((x) => (r -= x[1]) < 0) ?? SYMBOLS[0];
      };
      const reels = [spin(), spin(), spin()];
      let mult = 0;
      if (reels[0] === reels[1] && reels[1] === reels[2]) mult = reels[0][2];
      else if (reels[0] === reels[1] || reels[1] === reels[2] || reels[0] === reels[2]) mult = 1.5;
      const gain = Math.floor(bet * mult);
      me.wallet += gain - bet;
      save();
      const line = reels.map((r) => r[0]).join(' │ ');
      return interaction.reply({
        embeds: [
          embed(mult ? 0x57f287 : 0xed4245)
            .setTitle('🎰 Machine à sous')
            .setDescription(
              `**[ ${line} ]**\n\n${mult ? `x${mult} — Tu gagnes ${money(g, gain)} !` : `Perdu : -${money(g, bet)}`}\nPorte-monnaie : ${money(g, me.wallet)}`,
            )
            .setFooter({ text: '2 identiques = x1.5 · 3 identiques = 🍒x3 🍋x4 🍇x6 🔔x10 ⭐x20 💎x50' }),
        ],
      });
    }

    case 'boutique': return handleShop(interaction, me);

    case 'richesse': {
      const top = Object.entries(data[g] ?? {})
        .map(([id, a]) => [id, a.wallet + a.bank])
        .filter(([, t]) => t > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10);
      const medals = ['🥇', '🥈', '🥉'];
      return interaction.reply({
        embeds: [embed().setTitle('💰 Les plus riches').setDescription(top.map(([id, t], i) => `${medals[i] ?? `**${i + 1}.**`} <@${id}> — ${money(g, t)}`).join('\n') || 'Personne n\'a encore d\'argent.')],
        allowedMentions: { parse: [] },
      });
    }

    case 'eco': return handleAdmin(interaction);
  }
}

const DANGEROUS =
  PermissionFlagsBits.Administrator | PermissionFlagsBits.ManageGuild | PermissionFlagsBits.ManageRoles |
  PermissionFlagsBits.ManageChannels | PermissionFlagsBits.BanMembers | PermissionFlagsBits.KickMembers |
  PermissionFlagsBits.ManageWebhooks | PermissionFlagsBits.ManageMessages | PermissionFlagsBits.MentionEveryone |
  PermissionFlagsBits.ModerateMembers;

async function handleShop(interaction, me) {
  const g = interaction.guildId;
  const guild = interaction.guild;
  const sub = interaction.options.getSubcommand();
  const shop = configOf(g).shop;
  const ephemeral = true;

  if (sub === 'ajouter' || sub === 'enlever') {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ content: 'Il faut la permission « Gérer le serveur ».', ephemeral });
    }
  }

  if (sub === 'voir') {
    const lines = shop.map(
      (it, i) => `**${i + 1}.** <@&${it.roleId}> — ${money(g, it.price)}${it.description ? `\n-# ${it.description}` : ''}`,
    );
    return interaction.reply({
      embeds: [
        new EmbedBuilder().setColor(0xf1c40f).setTitle('🛒 Boutique')
          .setDescription(lines.join('\n\n') || 'La boutique est vide.')
          .setFooter({ text: 'Achète avec /boutique acheter article:<numéro>' }),
      ],
      allowedMentions: { parse: [] },
    });
  }

  if (sub === 'ajouter') {
    const role = interaction.options.getRole('role', true);
    if (role.managed || role.id === guild.id) return interaction.reply({ content: 'Ce rôle ne peut pas être vendu.', ephemeral });
    if (role.permissions.bitfield & DANGEROUS) return interaction.reply({ content: `${role} a des permissions de modération : impossible de le vendre.`, ephemeral });
    if (role.position >= guild.members.me.roles.highest.position) return interaction.reply({ content: `Mon rôle doit être au-dessus de ${role}.`, ephemeral });
    if (shop.length >= 25) return interaction.reply({ content: 'Maximum 25 articles.', ephemeral });
    const item = { roleId: role.id, price: interaction.options.getInteger('prix', true), description: interaction.options.getString('description') ?? '' };
    setConfig(g, { shop: [...shop.filter((x) => x.roleId !== role.id), item] });
    return interaction.reply({ content: `✅ ${role} en vente pour ${money(g, item.price)}.`, ephemeral });
  }

  const index = interaction.options.getInteger('article', true) - 1;
  const item = shop[index];
  if (!item) return interaction.reply({ content: 'Article introuvable. Vois `/boutique voir`.', ephemeral });

  if (sub === 'enlever') {
    setConfig(g, { shop: shop.filter((_, i) => i !== index) });
    return interaction.reply({ content: `✅ <@&${item.roleId}> retiré de la boutique.`, ephemeral });
  }

  // acheter
  const role = guild.roles.cache.get(item.roleId);
  if (!role) return interaction.reply({ content: 'Ce rôle n\'existe plus.', ephemeral });
  if (interaction.member.roles.cache.has(role.id)) return interaction.reply({ content: `Tu as déjà ${role}.`, ephemeral });
  if (me.wallet < item.price) {
    return interaction.reply({ content: `Il te faut ${money(g, item.price)} sur toi (tu as ${money(g, me.wallet)}${me.bank ? ` + ${money(g, me.bank)} en banque` : ''}).`, ephemeral });
  }
  if (role.permissions.bitfield & DANGEROUS) return interaction.reply({ content: 'Ce rôle a reçu des permissions de modération : achat bloqué.', ephemeral });
  try {
    await interaction.member.roles.add(role, `Achat boutique (${item.price})`);
  } catch {
    return interaction.reply({ content: 'Je n\'arrive pas à te donner ce rôle (mon rôle est trop bas ?).', ephemeral });
  }
  me.wallet -= item.price;
  save();
  return interaction.reply({ embeds: [new EmbedBuilder().setColor(0x57f287).setDescription(`🛍️ ${interaction.user} a acheté ${role} pour ${money(g, item.price)} !`)] });
}

async function handleAdmin(interaction) {
  const g = interaction.guildId;
  const sub = interaction.options.getSubcommand();
  const ephemeral = true;

  if (sub === 'config') {
    const patch = {};
    const name = interaction.options.getString('nom');
    const emoji = interaction.options.getString('emoji');
    const rob = interaction.options.getBoolean('vol');
    if (name) patch.name = name;
    if (emoji) patch.emoji = emoji;
    if (rob !== null) patch.robEnabled = rob;
    setConfig(g, patch);
    const c = configOf(g);
    return interaction.reply({ content: `💱 Monnaie : ${c.emoji} ${c.name} · Vol : ${c.robEnabled ? 'autorisé' : 'désactivé'}`, ephemeral });
  }

  if (sub === 'reset') {
    const user = interaction.options.getUser('membre');
    if (!user && interaction.user.id !== interaction.guild.ownerId) {
      return interaction.reply({ content: 'Seul le propriétaire peut remettre tout le serveur à zéro.', ephemeral });
    }
    if (user) delete data[g]?.[user.id];
    else delete data[g];
    save();
    log(interaction.guild, { level: 'warn', title: 'Économie remise à zéro', description: `${user ? `${user}` : 'Tout le serveur'} par ${interaction.user}` });
    return interaction.reply({ content: `✅ ${user ? `${user} remis à zéro` : 'Économie du serveur remise à zéro'}.`, ephemeral });
  }

  const user = interaction.options.getUser('membre', true);
  if (user.bot) return interaction.reply({ content: 'Les bots n\'ont pas d\'argent.', ephemeral });
  const a = account(g, user.id);
  const amount = interaction.options.getInteger('montant', true);
  if (sub === 'donner') {
    a.wallet += amount;
  } else {
    const fromWallet = Math.min(a.wallet, amount);
    a.wallet -= fromWallet;
    a.bank = Math.max(0, a.bank - (amount - fromWallet));
  }
  save();
  log(interaction.guild, {
    title: sub === 'donner' ? 'Argent donné (admin)' : 'Argent enlevé (admin)',
    description: `${interaction.user} → ${user} : ${money(g, amount)}`,
  });
  return interaction.reply({ content: `✅ ${user} — porte-monnaie : ${money(g, a.wallet)} · banque : ${money(g, a.bank)}.`, ephemeral });
}

module.exports = { definitions, handles, handle, parseAmount };
