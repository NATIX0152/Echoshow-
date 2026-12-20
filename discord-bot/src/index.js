require('dotenv').config();
const { Client, GatewayIntentBits, Events, Partials } = require('discord.js');
const commands = require('./commands');
const antiraid = require('./modules/antiraid');
const antinuke = require('./modules/antinuke');
const antilink = require('./modules/antilink');

if (!process.env.DISCORD_TOKEN) {
  console.error('DISCORD_TOKEN manquant : copie .env.example en .env et remplis-le.');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,      // privilégié : anti-raid + /stats
    GatewayIntentBits.GuildModeration,   // journal d'audit : anti-nuke
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,    // privilégié : anti-link
    GatewayIntentBits.GuildVoiceStates,  // /stats (membres en vocal)
  ],
  partials: [Partials.GuildMember],
});

// Enregistre les commandes sur chaque serveur (disponibles immédiatement)
async function registerCommands(guild) {
  await guild.commands.set(commands.definitions).catch((err) =>
    console.error(`Impossible d'enregistrer les commandes sur ${guild.name} :`, err.message),
  );
}

client.once(Events.ClientReady, async (c) => {
  console.log(`Connecté en tant que ${c.user.tag} sur ${c.guilds.cache.size} serveur(s)`);
  for (const guild of c.guilds.cache.values()) await registerCommands(guild);
});

client.on(Events.GuildCreate, registerCommands);
client.on(Events.GuildMemberAdd, antiraid.onMemberJoin);
client.on(Events.GuildAuditLogEntryCreate, antinuke.onAuditLogEntry);
client.on(Events.MessageCreate, antilink.onMessage);
client.on(Events.MessageUpdate, (_old, msg) => {
  if (!msg.partial) antilink.onMessage(msg);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  try {
    await commands.handle(interaction);
  } catch (err) {
    console.error(err);
    const reply = { content: 'Une erreur est survenue.', ephemeral: true };
    if (interaction.deferred || interaction.replied) await interaction.followUp(reply).catch(() => {});
    else await interaction.reply(reply).catch(() => {});
  }
});

client.login(process.env.DISCORD_TOKEN);
