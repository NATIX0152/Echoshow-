require('dotenv').config({ path: require('path').join(require('./paths').ROOT, '.env') });

/* global BOT_TOKEN */
// Token : variable d'environnement / fichier .env, sinon celui écrit en haut du fichier unique
const TOKEN = process.env.DISCORD_TOKEN || (typeof BOT_TOKEN !== 'undefined' ? BOT_TOKEN : '');
const { Client, GatewayIntentBits, Events, Partials, AuditLogEvent, ActivityType } = require('discord.js');
const ui = require('./ui');
const commands = require('./commands');
const antiraid = require('./modules/antiraid');
const antinuke = require('./modules/antinuke');
const antilink = require('./modules/antilink');
const antispam = require('./modules/antispam');
const perms = require('./perms');
const chatlogs = require('./chatlogs');
const antiinsult = require('./modules/antiinsult');
const welcome = require('./welcome');
const activity = require('./activity');
const reactionroles = require('./reactionroles');
const tickets = require('./tickets');
const invites = require('./invites');
const statusvoice = require('./statusvoice');
const weeklyboard = require('./weeklyboard');
const levels = require('./levels');
const giveaway = require('./giveaway');
const { sendRejoinLink, kickedWithLink } = require('./invite');
const { log } = require('./logger');

if (!TOKEN || TOKEN.includes('METS_TON_TOKEN')) {
  console.error('Token manquant : mets ton token en haut de index.js (ou DISCORD_TOKEN dans un fichier .env).');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,      // privilégié : anti-raid, /stats, /roleall
    GatewayIntentBits.GuildModeration,   // journal d'audit : anti-nuke, kicks
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,    // privilégié : anti-link, -perm
    GatewayIntentBits.GuildVoiceStates,  // /stats, /u (temps en vocal)
    GatewayIntentBits.GuildMessageReactions, // rôles par réaction
    GatewayIntentBits.GuildInvites,      // suivi des invitations
  ],
  // Partials : réagir sur un message envoyé avant le dernier redémarrage
  partials: [Partials.GuildMember, Partials.Message, Partials.Reaction, Partials.User],
});

// Enregistre les commandes sur chaque serveur (disponibles immédiatement)
async function registerCommands(guild) {
  await guild.commands.set(commands.definitions).catch((err) =>
    console.error(`Impossible d'enregistrer les commandes sur ${guild.name} :`, err.message),
  );
}

// Statut animé : alterne toutes les 20 secondes
function startPresence(c) {
  let i = 0;
  const update = () => {
    const members = c.guilds.cache.reduce((n, g) => n + g.memberCount, 0);
    const list = [
      { name: '/help', type: ActivityType.Watching },
      { name: `${c.guilds.cache.size} serveur(s)`, type: ActivityType.Watching },
      { name: `${members.toLocaleString('fr-FR')} membres`, type: ActivityType.Watching },
      { name: 'la sécurité du serveur 🛡️', type: ActivityType.Watching },
    ];
    c.user.setPresence({ activities: [list[i++ % list.length]], status: 'online' });
  };
  update();
  setInterval(update, 20_000).unref();
}

client.once(Events.ClientReady, async (c) => {
  const line = '─'.repeat(44);
  console.log(`\n${line}\n  ✅ ${c.user.tag} est en ligne\n  🌐 ${c.guilds.cache.size} serveur(s) · ${commands.definitions.length} commandes\n  🔗 Invitation : https://discord.com/oauth2/authorize?client_id=${c.user.id}&permissions=8&scope=bot%20applications.commands\n${line}\n`);
  startPresence(c);
  giveaway.restore(c);
  activity.start(c);
  levels.startVoiceXp(c);
  invites.start(c).catch(console.error);
  statusvoice.start(c);
  await Promise.all(c.guilds.cache.map(registerCommands));
});

client.on(Events.GuildCreate, (guild) => {
  registerCommands(guild);
  invites.refresh(guild).catch(() => {});
});
client.on(Events.InviteCreate, (invite) => invites.onInviteCreate(invite));
client.on(Events.InviteDelete, (invite) => invites.onInviteDelete(invite));
client.on(Events.GuildMemberAdd, async (member) => {
  invites.onMemberJoin(member).catch(console.error);
  await antiraid.onMemberJoin(member).catch(console.error);
  // Pas de message de bienvenue pendant un raid (ils sont expulsés)
  if (!antiraid.isInLockdown(member.guild.id)) welcome.send(member, 'arrivee').catch(console.error);
});
client.on(Events.GuildMemberRemove, (member) => {
  invites.onMemberLeave(member);
  if (!antiraid.isInLockdown(member.guild.id)) welcome.send(member, 'depart').catch(console.error);
});

client.on(Events.GuildAuditLogEntryCreate, async (entry, guild) => {
  antinuke.onAuditLogEntry(entry, guild).catch(console.error);

  // Expulsion faite à la main par un modo : on envoie le lien de retour.
  // (Les expulsions du bot lui-même — anti-raid/anti-nuke — n'en reçoivent pas,
  // sinon les raiders reviendraient aussitôt.)
  if (entry.action === AuditLogEvent.MemberKick && entry.executorId !== client.user.id) {
    const key = `${guild.id}:${entry.targetId}`;
    if (kickedWithLink.delete(key)) return; // déjà envoyé par /kick
    const user = await client.users.fetch(entry.targetId).catch(() => null);
    if (!user || user.bot) return;
    const sent = await sendRejoinLink(guild, user, entry.reason).catch(() => false);
    log(guild, {
      category: 'sanctions',
      level: 'warn',
      user,
      title: 'Membre expulsé',
      description:
        `${user} (${user.tag}) par <@${entry.executorId}>\nRaison : ${entry.reason ?? 'aucune'}\n` +
        `Lien de retour : ${sent ? 'envoyé en MP' : 'MP impossible (plus de serveur en commun)'}`,
    });
  }

  // Sanctions faites à la main (clic droit dans Discord), pas par le bot
  if (entry.executorId === client.user.id) return;
  const by = `<@${entry.executorId}>`;
  const reason = `Raison : ${entry.reason ?? 'aucune'}`;
  if (entry.action === AuditLogEvent.MemberBanAdd || entry.action === AuditLogEvent.MemberBanRemove) {
    const user = await client.users.fetch(entry.targetId).catch(() => null);
    const banned = entry.action === AuditLogEvent.MemberBanAdd;
    log(guild, {
      category: 'sanctions',
      level: banned ? 'danger' : 'ok',
      user: user ?? undefined,
      title: banned ? 'Membre banni' : 'Membre débanni',
      description: `${user ?? `<@${entry.targetId}>`} par ${by}\n${reason}`,
    });
  }
  if (entry.action === AuditLogEvent.MemberUpdate) {
    const change = entry.changes?.find((c) => c.key === 'communication_disabled_until');
    if (!change) return;
    const user = await client.users.fetch(entry.targetId).catch(() => null);
    const until = change.new ? new Date(change.new).getTime() : null;
    log(guild, {
      category: 'sanctions',
      level: until ? 'warn' : 'ok',
      user: user ?? undefined,
      title: until ? 'Membre rendu muet' : 'Membre plus muet',
      description: `${user ?? `<@${entry.targetId}>`} par ${by}${until ? ` — fin <t:${Math.floor(until / 1000)}:R>` : ''}\n${reason}`,
    });
  }
});

client.on(Events.MessageCreate, (msg) => {
  antilink.onMessage(msg).catch(console.error);
  antispam.onMessage(msg).catch(console.error);
  antiinsult.onMessage(msg).catch(console.error);
  perms.onMessage(msg).catch(console.error);
  activity.onMessage(msg);
  weeklyboard.onMessage(msg);
  levels.onMessage(msg);
});
client.on(Events.MessageUpdate, (old, msg) => {
  if (msg.partial) return;
  chatlogs.onUpdate(old, msg)?.catch?.(console.error);
  antilink.onMessage(msg).catch(console.error);
  antiinsult.onMessage(msg).catch(console.error);
});
client.on(Events.MessageDelete, (msg) => chatlogs.onDelete(msg)?.catch?.(console.error));
client.on(Events.MessageBulkDelete, (msgs, channel) => chatlogs.onBulkDelete(msgs, channel)?.catch?.(console.error));

client.on(Events.VoiceStateUpdate, activity.onVoiceStateUpdate);
client.on(Events.ChannelDelete, tickets.onChannelDelete);
client.on(Events.MessageReactionAdd, (r, u) => reactionroles.onReactionAdd(r, u).catch(console.error));
client.on(Events.MessageReactionRemove, (r, u) => reactionroles.onReactionRemove(r, u).catch(console.error));

client.on(Events.InteractionCreate, async (interaction) => {
  ui.wrap(interaction); // réponses en cartes colorées
  try {
    if (interaction.isStringSelectMenu() && interaction.customId === ui.HELP_MENU) {
      return await ui.handleHelpMenu(interaction, commands.definitions);
    }
    if ((interaction.isButton() || interaction.isModalSubmit()) && tickets.isButton(interaction.customId)) {
      return await tickets.handleComponent(interaction);
    }
    if (interaction.isButton() && interaction.customId === giveaway.BUTTON_ID) {
      return await giveaway.handleButton(interaction);
    }
    if (interaction.isAutocomplete()) {
      if (interaction.commandName === 'unban') return await commands.handleUnbanAutocomplete(interaction);
      if (interaction.commandName === 'rolesreaction') return await reactionroles.autocomplete(interaction);
      return;
    }
    if (interaction.isChatInputCommand()) await commands.handle(interaction);
  } catch (err) {
    console.error(err);
    if (!interaction.isRepliable()) return;
    const reply = { content: 'Une erreur est survenue.', ephemeral: true };
    if (interaction.deferred || interaction.replied) await interaction.followUp(reply).catch(() => {});
    else await interaction.reply(reply).catch(() => {});
  }
});

// Arrêt propre (Ctrl+C, arrêt du service) : on enregistre le vocal en cours
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    if (stopping) return process.exit(0); // 2e Ctrl+C : on quitte tout de suite
    stopping = true;
    activity.flush();
    levels.flush();
    invites._flush();
    weeklyboard.flush();
    // Salon de statut en 🔴 avant de partir (5 s max)
    if (client.isReady()) {
      console.log('🔴 Arrêt du bot…');
      await Promise.race([statusvoice.shutdown(client), new Promise((r) => setTimeout(r, 5000))]);
      await new Promise((r) => setTimeout(r, 300)); // laisse partir le « quitter le vocal »
      client.destroy();
    }
    process.exit(0);
  });
}

process.on('unhandledRejection', (err) => {
  if (/disallowed intents/i.test(err?.message ?? '')) return; // géré par login() ci-dessous
  console.error('Erreur non gérée :', err);
});

require('./canvas').init();

client.login(TOKEN).catch((err) => {
  if (/disallowed intents/i.test(err.message)) {
    console.error(
      '\n❌ Discord refuse la connexion : il faut activer 2 options sur le portail développeur.\n' +
        '   https://discord.com/developers/applications → ton application → Bot → Privileged Gateway Intents\n' +
        '   ✔ SERVER MEMBERS INTENT\n   ✔ MESSAGE CONTENT INTENT\n' +
        '   Enregistre, puis relance le bot.\n',
    );
  } else if (/token/i.test(err.code ?? '') || /token/i.test(err.message)) {
    console.error('\n❌ Token invalide : vérifie le token (en haut de index.js ou dans .env). Nouveau token : portail Discord → Bot → Reset Token.\n');
  } else {
    console.error('\n❌ Connexion impossible :', err.message, '\n');
  }
  process.exit(1);
});
