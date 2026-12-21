// Classement des messages de la semaine (du lundi au lundi, heure de Paris),
// dessiné sur l'image « classement-messages.jpg » : top 3 dans les grands
// cercles (2e à gauche, 1er au milieu, 3e à droite) puis 4e à 10e en lignes.
const fs = require('fs');
const path = require('path');
const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const canvasLib = require('./canvas');

/* global __BUNDLED__ */
const BUNDLED = typeof __BUNDLED__ !== 'undefined' && __BUNDLED__;
const TEMPLATE = BUNDLED ? require('../assets/classement-messages.jpg') : path.join(__dirname, '..', 'assets', 'classement-messages.jpg');

const FILE = path.join(require('./paths').DATA_DIR, 'weekly.json');
let data = {}; // guildId -> { week: 'AAAA-MM-JJ', counts: { userId: n } }
try {
  data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  data = {};
}
let dirty = false;
setInterval(() => flush(), 30_000).unref();
function flush() {
  if (!dirty) return;
  dirty = false;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(data));
}

// ---------- Semaine (heure de Paris) ----------
function parisDate(ts = Date.now()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(ts)).map((x) => [x.type, x.value]),
  );
  return p;
}
function weekOf(ts = Date.now()) {
  const p = parisDate(ts);
  const dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday);
  const start = new Date(Date.UTC(+p.year, +p.month - 1, +p.day - dow));
  const end = new Date(start.getTime() + 7 * 86_400_000);
  const fmt = (d) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  return { key: start.toISOString().slice(0, 10), label: `Semaine du ${fmt(start)} au ${fmt(end)}` };
}

function bucket(guildId) {
  const week = weekOf().key;
  if (data[guildId]?.week !== week) data[guildId] = { week, counts: {} };
  return data[guildId];
}

function onMessage(message) {
  if (!message.guild || message.author.bot || message.system) return;
  const b = bucket(message.guild.id);
  b.counts[message.author.id] = (b.counts[message.author.id] || 0) + 1;
  dirty = true;
}

function top(guildId, n = 10) {
  return Object.entries(bucket(guildId).counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([id, count]) => ({ id, count }));
}

// ---------- Dessin ----------
// Positions mesurées sur l'image (1122 × 1402)
const PODIUM = [
  { cx: 559.5, cy: 549.5, r: 98, banner: { x: 437, w: 247, cy: 677 } }, // 1er (or, milieu)
  { cx: 252.5, cy: 560.5, r: 86, banner: { x: 141, w: 227, cy: 677 } },  // 2e (argent, gauche)
  { cx: 867, cy: 560.5, r: 86, banner: { x: 756, w: 223, cy: 677 } },    // 3e (bronze, droite)
];
const ROWS = [759, 841, 922.5, 1004, 1085.5, 1166.5, 1249]; // 4e à 10e
const ROW_AVATAR = { cx: 187.5, r: 32 };
const ROW_TEXT = { left: 250, right: 965 };
const TITLE = 'CLASSEMENT DES MESSAGES';
const CREAM = '#ecdcc8';
const GOLD = '#e3b56a';
const METAL = ['#e9c27a', '#d6d6d6', '#d9a184'];

let templateImage = null;

const cleanName = (s) =>
  (s || '').normalize('NFKC').replace(/[^\p{L}\p{N}\p{P}\p{Zs}+=<>^`|~$]/gu, '').replace(/\s+/g, ' ').trim() || 'Membre';

function fit(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}

async function fetchAvatar(loadImage, url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error();
    return await loadImage(Buffer.from(await res.arrayBuffer()));
  } catch {
    return null;
  }
}

function drawAvatar(ctx, img, cx, cy, r, fallbackText) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (img) ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  else {
    ctx.fillStyle = '#3a2e28';
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = CREAM;
    ctx.font = `${Math.round(r * 0.9)}px Lora`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fallbackText, cx, cy + 2);
  }
  ctx.restore();
}

const plural = (n) => `${n.toLocaleString('fr-FR')} message${n > 1 ? 's' : ''}`;

async function render(guild) {
  const lib = canvasLib.get();
  if (!lib) return null;
  const { createCanvas, loadImage } = lib;
  templateImage ??= await loadImage(Buffer.isBuffer(TEMPLATE) || TEMPLATE instanceof Uint8Array ? Buffer.from(TEMPLATE) : TEMPLATE);
  const W = templateImage.width;
  const H = templateImage.height;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(templateImage, 0, 0);

  const week = weekOf();
  const list = top(guild.id, 10);

  // Efface les textes d'exemple de l'image en recopiant le fond voisin
  // (on étire une fine bande de fond vide prise de chaque côté du texte)
  const wipe = (x0, x1, y, h, srcL, srcR) => {
    const mid = (x0 + x1) / 2;
    ctx.drawImage(templateImage, srcL, y, 4, h, x0, y, mid - x0 + 1, h);
    ctx.drawImage(templateImage, srcR, y, 4, h, mid, y, x1 - mid, h);
  };
  wipe(232, 890, 334, 82, 230, 888); // titre + « Semaine du … »
  wipe(462, 662, 1316, 34, 456, 664); // « Mis à jour à … »
  // « Personne n'est encore classé… »
  if (list.length) wipe(318, 852, 738, 42, 312, 854);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#e8d3bd';
  let size = 44;
  ctx.font = `700 ${size}px Cinzel`;
  while (ctx.measureText(TITLE).width > 630 && size > 20) ctx.font = `700 ${--size}px Cinzel`;
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 6;
  ctx.fillText(TITLE, 561, 373);
  ctx.shadowBlur = 0;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = CREAM;
  ctx.font = '22px Lora';
  ctx.fillText(week.label, 561, 399);
  const now = parisDate();
  ctx.font = '17px LoraItalic';
  ctx.fillText(`Mis à jour à ${now.hour}h${now.minute}`, 561, 1333);

  // Membres + avatars (téléchargés en parallèle)
  const members = await Promise.all(list.map((e) => guild.members.fetch(e.id).catch(() => null)));
  const users = await Promise.all(list.map((e, i) => members[i]?.user ?? guild.client.users.fetch(e.id).catch(() => null)));
  const avatars = await Promise.all(
    users.map((u) => (u ? fetchAvatar(loadImage, u.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true })) : null)),
  );
  const nameOf = (i) => cleanName(members[i]?.displayName ?? users[i]?.globalName ?? users[i]?.username ?? 'Ancien membre');

  // Top 3
  for (let i = 0; i < Math.min(3, list.length); i++) {
    const p = PODIUM[i];
    drawAvatar(ctx, avatars[i], p.cx, p.cy, p.r, nameOf(i)[0]?.toUpperCase() ?? '?');
    const b = p.banner;
    ctx.textAlign = 'center';
    ctx.fillStyle = METAL[i];
    ctx.font = '600 19px Lora';
    ctx.fillText(fit(ctx, nameOf(i), b.w - 34), b.x + b.w / 2, b.cy - 10);
    ctx.fillStyle = CREAM;
    ctx.font = '14px LoraItalic';
    ctx.fillText(plural(list[i].count), b.x + b.w / 2, b.cy + 12);
  }

  // 4e à 10e
  for (let i = 3; i < list.length; i++) {
    const cy = ROWS[i - 3];
    drawAvatar(ctx, avatars[i], ROW_AVATAR.cx, cy, ROW_AVATAR.r, nameOf(i)[0]?.toUpperCase() ?? '?');
    ctx.textAlign = 'left';
    ctx.fillStyle = GOLD;
    ctx.font = '600 24px Lora';
    const rank = `#${i + 1}`;
    ctx.fillText(rank, ROW_TEXT.left, cy + 1);
    const nameX = ROW_TEXT.left + ctx.measureText(rank).width + 16;
    ctx.font = '22px LoraItalic';
    const count = plural(list[i].count);
    const countW = ctx.measureText(count).width;
    ctx.textAlign = 'right';
    ctx.fillStyle = CREAM;
    ctx.fillText(count, ROW_TEXT.right, cy + 1);
    ctx.textAlign = 'left';
    ctx.font = '24px Lora';
    ctx.fillText(fit(ctx, nameOf(i), ROW_TEXT.right - countW - 30 - nameX), nameX, cy + 1);
  }

  return canvas.encode('jpeg', 90);
}

// ---------- /classementmessage ----------
const definition = new SlashCommandBuilder()
  .setName('classementmessage')
  .setDescription('Top 10 des membres qui ont envoyé le plus de messages cette semaine')
  .setDMPermission(false)
  .toJSON();

const handles = (name) => name === 'classementmessage';

async function handle(interaction) {
  await interaction.deferReply();
  const guild = interaction.guild;
  const buffer = await render(guild).catch((err) => {
    console.error('Classement :', err);
    return null;
  });
  if (buffer) {
    return interaction.editReply({ files: [new AttachmentBuilder(buffer, { name: 'classement-messages.jpg' })] });
  }
  // Sans la librairie d'images : version texte
  const list = top(guild.id, 10);
  const medals = ['🥇', '🥈', '🥉'];
  return interaction.editReply({
    embeds: [
      new EmbedBuilder()
        .setColor(0xe3b56a)
        .setTitle('🏆 Classement des messages')
        .setDescription(
          list.map((e, i) => `${medals[i] ?? `**#${i + 1}**`} <@${e.id}> — ${plural(e.count)}`).join('\n') ||
            'Personne n\'est encore classé cette semaine.',
        )
        .setFooter({ text: weekOf().label }),
    ],
    allowedMentions: { parse: [] },
  });
}

module.exports = { definitions: [definition], handles, handle, onMessage, flush, render, weekOf, top, _data: () => data };
