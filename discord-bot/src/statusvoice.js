// Salon vocal de statut : le bot crée un salon vocal et s'y connecte quand il
// est en ligne. Nom du salon : « 🟢 texte » en ligne, « 🔴 texte » hors ligne.
// Le bot rejoint le salon sans flux audio (simple présence), il reste muet et sourd.
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, Events } = require('discord.js');
const store = require('./store');
const { log } = require('./logger');

const ON = '🟢';
const OFF = '🔴';
const DEFAULT_TEXT = 'Bot en ligne';
const configOf = (guildId) => ({ channelId: null, text: DEFAULT_TEXT, offText: null, ...(store.get(guildId).statusVoice || {}) });
const setConfig = (guildId, patch) => store.set(guildId, 'statusVoice', { ...configOf(guildId), ...patch });

const nameFor = (cfg, online) => `${online ? ON : OFF} ${online ? cfg.text : cfg.offText || cfg.text}`.slice(0, 100);

// Renommer seulement si nécessaire (Discord : 2 renommages max par 10 min)
async function rename(channel, name, timeoutMs = 4000) {
  if (!channel || channel.name === name) return true;
  return Promise.race([
    channel.setName(name, 'Statut du bot').then(() => true, () => false),
    new Promise((r) => setTimeout(() => r(null), timeoutMs)),
  ]);
}

// Rejoindre (ou quitter avec channelId null) via la passerelle Discord
function joinVoice(guild, channelId) {
  guild.shard?.send({
    op: 4,
    d: { guild_id: guild.id, channel_id: channelId, self_mute: true, self_deaf: true },
  });
}

async function setOnline(guild) {
  const cfg = configOf(guild.id);
  if (!cfg.channelId) return;
  const channel = guild.channels.cache.get(cfg.channelId);
  if (!channel) return setConfig(guild.id, { channelId: null }); // salon supprimé
  if (guild.members.me.voice.channelId !== channel.id) joinVoice(guild, channel.id);
  await rename(channel, nameFor(cfg, true), 15_000);
}

async function setOffline(guild) {
  const cfg = configOf(guild.id);
  const channel = cfg.channelId && guild.channels.cache.get(cfg.channelId);
  if (!channel) return;
  joinVoice(guild, null);
  await rename(channel, nameFor(cfg, false));
}

function start(client) {
  const all = () => Promise.all(client.guilds.cache.map((g) => setOnline(g).catch(() => {})));
  all();
  // Reconnexion après une coupure réseau : on revient dans le salon
  client.on(Events.ShardResume, () => setTimeout(all, 2000));
  client.on(Events.ShardReady, () => setTimeout(all, 2000));
  // Vérification régulière (déconnecté par un modo, salon déplacé…)
  setInterval(all, 5 * 60_000).unref();
  // Expulsé du salon : on revient au bout de 5 s
  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    if (newState.id !== client.user.id) return;
    const cfg = configOf(newState.guild.id);
    if (cfg.channelId && oldState.channelId === cfg.channelId && newState.channelId !== cfg.channelId && !stopping) {
      setTimeout(() => setOnline(newState.guild).catch(() => {}), 5000);
    }
  });
}

let stopping = false;
// Appelé à l'arrêt du bot : emoji rouge + quitte le vocal
async function shutdown(client) {
  stopping = true;
  await Promise.all(client.guilds.cache.map((g) => setOffline(g).catch(() => {})));
}

// ---------- /statut ----------

const definition = new SlashCommandBuilder()
  .setName('statut')
  .setDescription('Salon vocal qui montre si le bot est en ligne 🟢 ou hors ligne 🔴')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setDMPermission(false)
  .addSubcommand((s) =>
    s.setName('creer').setDescription('Créer le salon vocal de statut (le bot s\'y connecte)')
      .addStringOption((o) => o.setName('texte').setDescription(`Texte après l'emoji (défaut : ${DEFAULT_TEXT})`).setMaxLength(90))
      .addChannelOption((o) => o.setName('categorie').setDescription('Catégorie où le mettre').addChannelTypes(ChannelType.GuildCategory)),
  )
  .addSubcommand((s) =>
    s.setName('texte').setDescription('Changer le texte du salon')
      .addStringOption((o) => o.setName('en_ligne').setDescription('Texte quand le bot est en ligne').setRequired(true).setMaxLength(90))
      .addStringOption((o) => o.setName('hors_ligne').setDescription('Texte quand il est hors ligne (défaut : le même)').setMaxLength(90)),
  )
  .addSubcommand((s) =>
    s.setName('salon').setDescription('Utiliser un salon vocal existant')
      .addChannelOption((o) => o.setName('salon').setDescription('Salon vocal').setRequired(true).addChannelTypes(ChannelType.GuildVoice)),
  )
  .addSubcommand((s) => s.setName('desactiver').setDescription('Le bot quitte le salon (le salon est gardé)'))
  .addSubcommand((s) => s.setName('etat').setDescription('Voir la configuration'))
  .toJSON();

const handles = (name) => name === 'statut';

async function handle(interaction) {
  const guild = interaction.guild;
  const sub = interaction.options.getSubcommand();
  const cfg = configOf(guild.id);
  const ephemeral = true;

  if (sub === 'creer') {
    const text = interaction.options.getString('texte') ?? cfg.text;
    const parent = interaction.options.getChannel('categorie');
    await interaction.deferReply({ ephemeral });
    let channel;
    try {
      channel = await guild.channels.create({
        name: nameFor({ ...cfg, text }, true),
        type: ChannelType.GuildVoice,
        parent: parent?.id,
        permissionOverwrites: [
          // Tout le monde voit le salon, mais personne ne peut y entrer
          { id: guild.id, allow: [PermissionFlagsBits.ViewChannel], deny: [PermissionFlagsBits.Connect] },
          { id: guild.members.me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.ManageChannels] },
        ],
        reason: `/statut creer par ${interaction.user.tag}`,
      });
    } catch {
      return interaction.editReply('❌ Impossible de créer le salon (permission « Gérer les salons » manquante ?).');
    }
    setConfig(guild.id, { channelId: channel.id, text });
    joinVoice(guild, channel.id);
    log(guild, { level: 'ok', title: 'Salon de statut créé', description: `${channel} par ${interaction.user}` });
    return interaction.editReply(`✅ Salon ${channel} créé, je m'y connecte.\nQuand je serai hors ligne, il deviendra **${nameFor({ ...cfg, text }, false)}**.`);
  }

  if (sub === 'salon') {
    const channel = interaction.options.getChannel('salon', true);
    setConfig(guild.id, { channelId: channel.id });
    await interaction.deferReply({ ephemeral });
    await setOnline(guild);
    return interaction.editReply(`✅ J'utilise maintenant ${channel} comme salon de statut.`);
  }

  if (sub === 'texte') {
    const text = interaction.options.getString('en_ligne', true);
    const offText = interaction.options.getString('hors_ligne');
    setConfig(guild.id, { text, offText });
    const next = configOf(guild.id);
    const channel = next.channelId && guild.channels.cache.get(next.channelId);
    await interaction.deferReply({ ephemeral });
    const ok = channel ? await rename(channel, nameFor(next, true)) : true;
    return interaction.editReply(
      `✅ En ligne : **${nameFor(next, true)}**\nHors ligne : **${nameFor(next, false)}**` +
        (ok === null ? '\n⏳ Discord limite à 2 renommages par 10 minutes : le nom changera dès que possible.' : '') +
        (channel ? '' : '\n💡 Crée le salon avec `/statut creer`.'),
    );
  }

  if (sub === 'desactiver') {
    const channel = cfg.channelId && guild.channels.cache.get(cfg.channelId);
    joinVoice(guild, null);
    if (channel) rename(channel, nameFor(cfg, false));
    setConfig(guild.id, { channelId: null });
    return interaction.reply({ content: `✅ Je quitte le salon${channel ? ` ${channel}` : ''}. Le salon est gardé.`, ephemeral });
  }

  return interaction.reply({
    ephemeral,
    content:
      `**Salon :** ${cfg.channelId ? `<#${cfg.channelId}>` : 'aucun (`/statut creer`)'}\n` +
      `**En ligne :** ${nameFor(cfg, true)}\n**Hors ligne :** ${nameFor(cfg, false)}\n` +
      `**Connecté :** ${guild.members.me.voice.channelId ? `oui, dans <#${guild.members.me.voice.channelId}>` : 'non'}`,
  });
}

module.exports = { definitions: [definition], handles, handle, start, shutdown };
