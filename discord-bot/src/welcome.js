// Messages d'arrivée et de départ, avec une carte image personnalisable
// (fond, titre, couleur) et un message à variables.
const fs = require('fs');
const path = require('path');
const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  AttachmentBuilder,
  EmbedBuilder,
} = require('discord.js');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const store = require('./store');

const FONTS = path.join(__dirname, '..', 'assets', 'fonts');
GlobalFonts.registerFromPath(path.join(FONTS, 'Poppins-Bold.ttf'), 'PoppinsBold');
GlobalFonts.registerFromPath(path.join(FONTS, 'Poppins-Medium.ttf'), 'PoppinsMedium');

const BG_DIR = path.join(__dirname, '..', 'data', 'backgrounds');
const MAX_BG_BYTES = 8 * 1024 * 1024;

const TYPES = {
  arrivee: {
    command: 'bienvenue',
    label: 'arrivées',
    defaults: {
      enabled: false,
      channelId: null,
      message: 'Bienvenue {membre} sur **{serveur}** ! Tu es notre **{compte}ᵉ** membre 🎉',
      title: 'BIENVENUE',
      subtitle: 'Membre n°{compte}',
      color: '#5865F2',
      image: true,
      background: null,
    },
  },
  depart: {
    command: 'depart',
    label: 'départs',
    defaults: {
      enabled: false,
      channelId: null,
      message: '**{pseudo}** a quitté le serveur. Nous sommes maintenant **{compte}**.',
      title: 'AU REVOIR',
      subtitle: 'Nous sommes maintenant {compte}',
      color: '#ED4245',
      image: true,
      background: null,
    },
  },
};

const configOf = (guildId, type) => ({ ...TYPES[type].defaults, ...(store.get(guildId)[`welcome_${type}`] || {}) });
const setConfig = (guildId, type, patch) =>
  store.set(guildId, `welcome_${type}`, { ...configOf(guildId, type), ...patch });

// Variables utilisables dans le message, le titre et le sous-titre
function fill(text, member) {
  return text
    .replace(/\{membre\}/gi, `<@${member.id}>`)
    .replace(/\{pseudo\}/gi, member.user.username)
    .replace(/\{nom\}/gi, member.displayName ?? member.user.globalName ?? member.user.username)
    .replace(/\{serveur\}/gi, member.guild.name)
    .replace(/\{compte\}/gi, String(member.guild.memberCount))
    .replace(/\\n/g, '\n');
}
// Sur l'image, une mention n'a pas de sens : on met le nom
const fillPlain = (text, member) =>
  fill(text.replace(/\{membre\}/gi, '{nom}'), member);

// ---------- Carte image ----------

function fitText(ctx, text, maxWidth, size, family) {
  let s = size;
  do {
    ctx.font = `${s}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    s -= 2;
  } while (s > 14);
  return s;
}

function drawCover(ctx, img, w, h) {
  const scale = Math.max(w / img.width, h / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

async function renderCard(member, cfg) {
  const W = 1024;
  const H = 450;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Fond : image choisie, sinon dégradé dans la couleur d'accent
  let bg = null;
  if (cfg.background) bg = await loadImage(path.join(BG_DIR, cfg.background)).catch(() => null);
  if (bg) {
    drawCover(ctx, bg, W, H);
  } else {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#1e1f22');
    g.addColorStop(1, cfg.color);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  // Voile sombre pour que le texte reste lisible sur n'importe quel fond
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.fillRect(0, 0, W, H);

  // Avatar rond avec anneau de couleur
  const R = 85;
  const cx = W / 2;
  const cy = 130;
  const avatar = await loadImage(member.user.displayAvatarURL({ extension: 'png', size: 256 })).catch(() => null);
  ctx.beginPath();
  ctx.arc(cx, cy, R + 7, 0, Math.PI * 2);
  ctx.fillStyle = cfg.color;
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  if (avatar) ctx.drawImage(avatar, cx - R, cy - R, R * 2, R * 2);
  else {
    ctx.fillStyle = '#2b2d31';
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  }
  ctx.restore();

  // Textes
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
  ctx.shadowBlur = 12;
  ctx.fillStyle = '#ffffff';

  const title = fillPlain(cfg.title, member);
  fitText(ctx, title, W - 80, 60, 'PoppinsBold');
  ctx.fillText(title, cx, 290);

  const name = member.displayName ?? member.user.username;
  fitText(ctx, name, W - 120, 40, 'PoppinsMedium');
  ctx.fillStyle = '#ffffff';
  ctx.fillText(name, cx, 345);

  const subtitle = fillPlain(cfg.subtitle, member);
  fitText(ctx, subtitle, W - 120, 26, 'PoppinsMedium');
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillText(subtitle, cx, 392);

  return canvas.encode('png');
}

async function send(member, type, { force = false, channelOverride = null } = {}) {
  const cfg = configOf(member.guild.id, type);
  if (!cfg.enabled && !force) return null;
  const channel = channelOverride ?? member.guild.channels.cache.get(cfg.channelId);
  if (!channel?.isTextBased()) return null;

  const payload = {
    content: fill(cfg.message, member).slice(0, 2000) || undefined,
    allowedMentions: { users: [member.id] },
  };
  if (cfg.image) {
    const png = await renderCard(member, cfg).catch((err) => {
      console.error('Carte d\'arrivée/départ :', err.message);
      return null;
    });
    if (png) payload.files = [new AttachmentBuilder(png, { name: `${type}.png` })];
  }
  return channel.send(payload).catch(() => null);
}

// ---------- Fond : téléchargé et gardé en local (les liens Discord expirent) ----------

async function saveBackground(guildId, type, url) {
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw new Error('Impossible de télécharger cette image.');
  }
  if (!res.ok) throw new Error('Impossible de télécharger cette image.');
  const mime = res.headers.get('content-type') || '';
  if (!/^image\/(png|jpe?g|webp|gif)/.test(mime)) throw new Error('Ce lien n\'est pas une image (PNG, JPG, WEBP ou GIF).');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BG_BYTES) throw new Error('Image trop lourde (8 Mo max).');
  await loadImage(buf).catch(() => {
    throw new Error('Image illisible.');
  });
  fs.mkdirSync(BG_DIR, { recursive: true });
  const ext = mime.split('/')[1].replace('jpeg', 'jpg');
  const file = `${guildId}-${type}.${ext}`;
  removeBackground(guildId, type);
  fs.writeFileSync(path.join(BG_DIR, file), buf);
  return file;
}

function removeBackground(guildId, type) {
  const old = configOf(guildId, type).background;
  if (old) fs.rmSync(path.join(BG_DIR, old), { force: true });
}

// ---------- Commandes ----------

const VARIABLES = '`{membre}` mention · `{pseudo}` · `{nom}` · `{serveur}` · `{compte}` nb de membres · `\\n` retour à la ligne';

function buildCommand(type) {
  const { command, label } = TYPES[type];
  return new SlashCommandBuilder()
    .setName(command)
    .setDescription(`Configurer les messages d'${type === 'arrivee' ? 'arrivée' : 'départ'}`)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s.setName('salon').setDescription(`Choisir le salon des ${label} (et activer)`)
        .addChannelOption((o) =>
          o.setName('salon').setDescription('Salon').setRequired(true)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        ),
    )
    .addSubcommand((s) =>
      s.setName('message').setDescription('Changer le message ({membre}, {pseudo}, {serveur}, {compte}…)')
        .addStringOption((o) => o.setName('texte').setDescription('Message (vide = message par défaut)').setMaxLength(1500)),
    )
    .addSubcommand((s) =>
      s.setName('fond').setDescription('Changer l\'arrière-plan de l\'image')
        .addAttachmentOption((o) => o.setName('image').setDescription('Image à envoyer'))
        .addStringOption((o) => o.setName('lien').setDescription('Ou un lien vers une image'))
        .addBooleanOption((o) => o.setName('retirer').setDescription('Revenir au fond par défaut')),
    )
    .addSubcommand((s) =>
      s.setName('texte-image').setDescription('Changer le titre et le sous-titre écrits sur l\'image')
        .addStringOption((o) => o.setName('titre').setDescription('Ex. BIENVENUE').setMaxLength(60))
        .addStringOption((o) => o.setName('sous-titre').setDescription('Ex. Membre n°{compte}').setMaxLength(80)),
    )
    .addSubcommand((s) =>
      s.setName('couleur').setDescription('Couleur d\'accent (anneau autour de l\'avatar)')
        .addStringOption((o) => o.setName('hex').setDescription('Ex. #FF66CC').setRequired(true)),
    )
    .addSubcommand((s) =>
      s.setName('image').setDescription('Envoyer ou non la carte image')
        .addBooleanOption((o) => o.setName('activer').setDescription('Oui / non').setRequired(true)),
    )
    .addSubcommand((s) => s.setName('test').setDescription('Voir le rendu avec toi comme exemple'))
    .addSubcommand((s) => s.setName('etat').setDescription('Voir la configuration'))
    .addSubcommand((s) => s.setName('activer').setDescription(`Activer les messages d'${type === 'arrivee' ? 'arrivée' : 'départ'}`))
    .addSubcommand((s) => s.setName('desactiver').setDescription(`Désactiver les messages d'${type === 'arrivee' ? 'arrivée' : 'départ'}`))
    .toJSON();
}

const definitions = Object.keys(TYPES).map(buildCommand);
const typeByCommand = Object.fromEntries(Object.entries(TYPES).map(([t, v]) => [v.command, t]));
const handles = (name) => name in typeByCommand;

function statusEmbed(guildId, type) {
  const cfg = configOf(guildId, type);
  return new EmbedBuilder()
    .setColor(cfg.color)
    .setTitle(`${type === 'arrivee' ? '👋 Arrivées' : '🚪 Départs'} — ${cfg.enabled ? '🟢 activé' : '🔴 désactivé'}`)
    .addFields(
      { name: 'Salon', value: cfg.channelId ? `<#${cfg.channelId}>` : 'aucun', inline: true },
      { name: 'Carte image', value: cfg.image ? 'oui' : 'non', inline: true },
      { name: 'Couleur', value: cfg.color, inline: true },
      { name: 'Fond', value: cfg.background ? 'image personnalisée' : 'dégradé par défaut', inline: true },
      { name: 'Titre / sous-titre', value: `${cfg.title}\n${cfg.subtitle}`, inline: true },
      { name: 'Message', value: cfg.message.slice(0, 1000) || '_(aucun)_' },
      { name: 'Variables', value: VARIABLES },
    );
}

async function handle(interaction) {
  const type = typeByCommand[interaction.commandName];
  const guildId = interaction.guildId;
  const sub = interaction.options.getSubcommand();
  const reply = (content) => interaction.reply({ content, embeds: [statusEmbed(guildId, type)], ephemeral: true });

  switch (sub) {
    case 'salon': {
      const channel = interaction.options.getChannel('salon', true);
      const me = interaction.guild.members.me;
      if (!channel.permissionsFor(me)?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles])) {
        return interaction.reply({ content: `Je ne peux pas écrire ou envoyer d'image dans ${channel}.`, ephemeral: true });
      }
      setConfig(guildId, type, { channelId: channel.id, enabled: true });
      return reply(`✅ Les ${TYPES[type].label} seront annoncées dans ${channel}.`);
    }
    case 'message': {
      const text = interaction.options.getString('texte');
      setConfig(guildId, type, { message: text ?? TYPES[type].defaults.message });
      return reply(text ? '✅ Message mis à jour.' : '✅ Message remis par défaut.');
    }
    case 'fond': {
      const attachment = interaction.options.getAttachment('image');
      const link = interaction.options.getString('lien');
      if (interaction.options.getBoolean('retirer')) {
        removeBackground(guildId, type);
        setConfig(guildId, type, { background: null });
        return reply('✅ Fond remis par défaut.');
      }
      const url = attachment?.url ?? link;
      if (!url) return interaction.reply({ content: 'Envoie une `image` ou un `lien` (ou `retirer:True`).', ephemeral: true });
      if (link && !/^https:\/\//i.test(link)) {
        return interaction.reply({ content: 'Le lien doit commencer par https://', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      try {
        const file = await saveBackground(guildId, type, url);
        setConfig(guildId, type, { background: file });
      } catch (err) {
        return interaction.editReply(`❌ ${err.message}`);
      }
      return interaction.editReply({ content: '✅ Fond mis à jour. Fais `test` pour voir le rendu.', embeds: [statusEmbed(guildId, type)] });
    }
    case 'texte-image': {
      const title = interaction.options.getString('titre');
      const subtitle = interaction.options.getString('sous-titre');
      if (!title && !subtitle) {
        setConfig(guildId, type, { title: TYPES[type].defaults.title, subtitle: TYPES[type].defaults.subtitle });
        return reply('✅ Titre et sous-titre remis par défaut.');
      }
      setConfig(guildId, type, { ...(title && { title }), ...(subtitle && { subtitle }) });
      return reply('✅ Texte de l\'image mis à jour.');
    }
    case 'couleur': {
      let hex = interaction.options.getString('hex', true).trim();
      if (!hex.startsWith('#')) hex = `#${hex}`;
      if (!/^#[0-9a-f]{6}$/i.test(hex)) return interaction.reply({ content: 'Couleur invalide. Exemple : `#FF66CC`.', ephemeral: true });
      setConfig(guildId, type, { color: hex.toUpperCase() });
      return reply('✅ Couleur mise à jour.');
    }
    case 'image':
      setConfig(guildId, type, { image: interaction.options.getBoolean('activer', true) });
      return reply('✅ C\'est noté.');
    case 'activer':
      if (!configOf(guildId, type).channelId) {
        return interaction.reply({ content: `Choisis d'abord un salon avec \`/${interaction.commandName} salon\`.`, ephemeral: true });
      }
      setConfig(guildId, type, { enabled: true });
      return reply('✅ Activé.');
    case 'desactiver':
      setConfig(guildId, type, { enabled: false });
      return reply('✅ Désactivé.');
    case 'etat':
      return interaction.reply({ embeds: [statusEmbed(guildId, type)], ephemeral: true });
    case 'test': {
      await interaction.deferReply({ ephemeral: true });
      const sent = await send(interaction.member, type, { force: true, channelOverride: interaction.channel });
      return interaction.editReply(sent ? `✅ Aperçu envoyé ici${configOf(guildId, type).enabled ? '' : ' (les ' + TYPES[type].label + ' sont désactivées pour l\'instant)'}.` : '❌ Impossible d\'envoyer l\'aperçu dans ce salon.');
    }
  }
}

module.exports = { definitions, handles, handle, send, renderCard, configOf };
