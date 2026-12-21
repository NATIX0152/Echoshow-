# Bot Discord — Sécurité, modération & giveaways

## Commandes

### Protections (administrateurs)
| Commande | Rôle |
|---|---|
| `/antiraid action:activer\|désactiver\|état` | 4 arrivées en 10 s → **mode raid** : toute la vague est expulsée d'un coup, chaque nouvel arrivant est expulsé, le niveau de vérification passe au maximum puis revient à la normale après 5 min sans nouvelle vague. Désactiver lève le mode raid tout de suite. |
| `/antinuke action:…` | 3 actions destructrices en 15 s (salons, rôles, bans, kicks, webhooks, renommage du serveur) **ou** ajout d'une permission dangereuse à un rôle → le responsable perd ses rôles (un bot est banni) **et toutes ses actions sont annulées** : salons et rôles recréés, bans levés, salons/rôles/webhooks créés supprimés. Pendant 10 min, chaque nouvelle action de sa part est annulée à la volée. Le propriétaire est exempté. |
| `/antilink action:…` | Supprime instantanément les liens (même déguisés : `discord . gg`, `google.com`, messages modifiés…) des membres sans « Gérer les messages ». 3 liens en 1 min → exclusion 10 min. |
| `/securite` | État de toutes les protections, du salon de logs et de la liste blanche |
| `/logs creer` · `/logs definir type salon` · `/logs desactiver type` · `/logs etat` | 8 salons de logs : **général** (tout), **giveaways**, **chat** (messages supprimés/modifiés, insultes, liens), **sanctions** (bans, kicks, mutes, avertissements, y compris ceux faits à la main), **sécurité** (raids, tentatives de nuke, protections, liste blanche), **tickets** (ouvertures, fermetures et conversations complètes), **invitations** (qui crée une invitation, qui l'utilise, qui part), **rôles** (rank, derank, roleall). `creer` crée automatiquement les salons qui manquent dans une catégorie privée. |
| `/antiinsulte action:…` · `/insultes ajouter\|retirer\|liste\|tester` | Supprime les insultes, même déguisées (`c0nn4rd`, `c o n n a r d`…). 3 en 5 min = mute 10 min. Ajoute tes propres mots |
| `/antispam action:activer\|desactiver\|etat` | Flood (5 messages en 5 s), même message 3 fois en 20 s (même dans plusieurs salons), 5 mentions ou plus, @everyone sans permission → tous les messages du spam supprimés + mute 5 min, puis 30 min, puis 2 h si récidive dans l'heure. Les modos (« Gérer les messages ») et la liste blanche ne sont pas concernés |
| `/whitelist ajouter\|retirer membre` · `/whitelist liste` | Membres/bots de confiance ignorés par les 3 protections. **Seul le propriétaire** peut ajouter ou retirer (une personne de la liste peut tout casser sans être arrêtée). |

### Modération
| Commande | Rôle |
|---|---|
| `/kick membre [raison]` | Expulse et envoie **avant** un lien d'invitation en MP |
| `/ban membre [raison] [supprimer_messages]` | Bannit (marche aussi avec un ID de quelqu'un absent du serveur) et prévient la personne en MP avant |
| `/unban utilisateur [raison] [envoyer_lien]` | Débannit (liste des bannis proposée en tapant) et tente d'envoyer un lien de retour |
| `/mute membre [duree] [raison]` / `/unmute membre` | Rend muet avec l'exclusion temporaire de Discord (ne peut plus écrire, parler en vocal ni réagir). Durée par défaut 10 min, max 28 jours. La personne est prévenue en MP. |
| `/warn membre raison` | Avertit un membre (prévenu en MP). Sanctions automatiques par paliers : par défaut 3 → mute 1 h, 5 → kick (avec lien de retour), 7 → ban |
| `/warns membre` · `/unwarn membre [numero]` | Voir les avertissements · en retirer un (ou tous si pas de numéro) |
| `/sanctions liste\|definir\|retirer\|defaut` | Régler les paliers (ex. `/sanctions definir avertissements:2 action:mute duree:30m`) |
| `/lock [salon]` / `/unlock [salon]` | Verrouille / déverrouille un salon pour @everyone |
| `/roleall role [cible]` | Donne un rôle à tout le monde, aux humains seulement ou aux bots seulement |
| `/rank membre role [raison]` | Donne un rôle à un membre. Impossible de donner un rôle égal ou plus haut que le sien, ou qui a des permissions qu'on n'a pas |
| `/derank membre [role] [raison]` | Retire un rôle (ou, sans rôle, tous ceux qu'on a le droit de retirer). Même règle de hiérarchie |
| `/invite [membre]` | Fiche complète d'un membre : compte créé, arrivée, invité par qui, nombre d'invitations (valides, parties, comptes récents), liens actifs, boost, rôles, dernières personnes invitées |
| `/classementmessage` | Image du top 10 des membres qui ont envoyé le plus de messages cette semaine (du lundi au lundi, heure de Paris) : photos de profil du top 3 dans les grands cercles, 4e à 10e en lignes. Remise à zéro chaque lundi à minuit |
| `/statut creer [texte] [categorie]` · `/statut texte en_ligne [hors_ligne]` · `/statut salon` · `/statut desactiver` · `/statut etat` | Salon vocal de statut : le bot s'y connecte quand il est en ligne (nom « 🟢 texte »), et à l'arrêt il le quitte et le renomme « 🔴 texte ». Discord limite les renommages à 2 par 10 minutes |
| `/say message [salon]` | Fait parler le bot (`\n` pour un retour à la ligne). Réservé à « Gérer les messages ». Ne ping @everyone/les rôles que si la personne en a le droit, respecte l'anti-link, et l'auteur est noté dans les logs. |
| `/clear nombre [membre] [type]` | Supprime jusqu'à 1000 messages dans le salon, éventuellement seulement ceux d'un membre ou d'un type (bots, humains, liens, fichiers). Les messages épinglés sont gardés. Limite Discord : messages de moins de 14 jours. |
| `-perm` (dans le chat) | Liste tous les rôles du plus haut au plus bas avec leurs permissions et leur nombre de membres |

Quand un modo expulse quelqu'un sans passer par `/kick`, le bot tente aussi de lui envoyer le lien en MP (ça ne marche que si la personne partage encore un serveur avec le bot ; utilise `/kick` pour que ça marche à chaque fois). Les expulsions anti-raid/anti-nuke n'envoient pas de lien.

`/ban` et `/kick` comptent pour l'anti-nuke au nom du modo qui les lance : un modo qui enchaîne 3 bans en 15 s est neutralisé et ses bans sont annulés, même s'il passe par le bot.

### Arrivées & départs
`/bienvenue …` et `/depart …` (mêmes sous-commandes) :
| Sous-commande | Rôle |
|---|---|
| `salon` | Salon d'annonce (active automatiquement) |
| `message texte` | Message envoyé. Variables : `{membre}` (mention), `{pseudo}`, `{nom}`, `{serveur}`, `{compte}` (nombre de membres), `\n` |
| `fond image` ou `fond lien` · `fond retirer:True` | Arrière-plan de la carte image (gardé en local, les liens Discord expirent) |
| `texte-image titre sous-titre` | Texte écrit sur l'image (variables acceptées) |
| `couleur hex` | Couleur de l'anneau autour de l'avatar |
| `image activer` | Envoyer ou non la carte image |
| `test` · `etat` · `activer` · `desactiver` | Aperçu avec toi comme exemple, configuration, on/off |

Pas d'annonce pendant un raid.

### Rôles par réaction
| Commande | Rôle |
|---|---|
| `/rolesreaction creer titre [description] [salon] [couleur] [unique]` | Crée le message. `unique:True` = un seul rôle à la fois (ex. couleurs) |
| `/rolesreaction ajouter message_id role emoji [description]` | Ajoute un rôle avec son emoji et sa description (le message se met à jour) |
| `/rolesreaction retirer message_id role` · `modifier` · `liste` | Gestion (l'ID du message est proposé en tapant) |

Les membres cliquent sur l'emoji pour avoir le rôle et retirent leur réaction pour l'enlever. Par sécurité, un rôle avec des permissions de modération ou d'administration ne peut pas être mis en libre-service. Max 20 rôles par message.

### Tickets
| Commande | Rôle |
|---|---|
| `/ticket config [staff] [categorie]` | Rôle staff qui voit les tickets, catégorie où les créer |
| `/ticket panneau [salon] [titre] [description] [bouton] [couleur]` | Poste le message avec le bouton « Ouvrir un ticket » |
| `/ticket fermer [raison]` · `ajouter membre` · `retirer membre` · `renommer nom` | Dans un ticket |
| `/ticket liste` | Tickets ouverts (staff) |

Le membre clique sur le bouton, explique sa demande dans un formulaire, et un salon privé `ticket-0001-pseudo` est créé (visible par lui, le staff et le bot ; staff mentionné). Un ticket ouvert à la fois par membre. Boutons « Prendre en charge » (staff) et « Fermer » (avec confirmation). Tout est loggé dans `logs-tickets` (ouverture, prise en charge, ajout/retrait, fermeture). À la fermeture, toute la conversation est postée directement dans `logs-tickets`, l'auteur reçoit un MP, puis le salon est supprimé.

### Niveaux & XP
| Commande | Rôle |
|---|---|
| `/rang [membre]` | Carte de rang en image : niveau, rang, barre de progression |
| `/niveaux classement` · `/niveaux etat` | Top 10 · configuration |
| `/niveaux activer` / `desactiver` | On/off (désactivé par défaut) |
| `/niveaux annonces [salon] [message]` | Où annoncer les passages de niveau (vide = là où le membre écrit). Message : `{membre}`, `{pseudo}`, `{niveau}` |
| `/niveaux recompense niveau [role]` | Rôle donné en atteignant un niveau (vide = retirer). Donné aussi tout de suite à ceux qui l'ont déjà atteint |
| `/niveaux ignorer salon` | Pas d'XP dans ce salon/catégorie (re-taper pour annuler) |
| `/niveaux couleur hex` · `/niveaux xp membre [ajouter] [niveau]` · `/niveaux reset [membre]` | Couleur de la carte · ajuster l'XP · remise à zéro (tout le serveur : propriétaire seulement) |

Gains : 15 à 25 XP par message, au plus 1 message compté par minute (le spam ne sert à rien) ; 10 XP par minute en vocal si on est au moins 2 humains, hors salon AFK et sans être en sourdine casque. Niveau n → n+1 : 5n² + 50n + 100 XP. Les rôles de récompense ne peuvent pas avoir de permissions de modération.

### Économie
| Commande | Rôle |
|---|---|
| `/solde [membre]` · `/richesse` | Porte-monnaie, banque, total · top 10 des plus riches |
| `/daily` | 200 par jour, +25 par jour de série (max +250). La série se perd après 48 h sans daily |
| `/travail` | 50 à 150 toutes les heures |
| `/payer membre montant` | Donner de l'argent |
| `/banque deposer\|retirer montant` | L'argent en banque ne peut pas être volé |
| `/voler membre` | 40 % de réussite (vole 10–25 % du porte-monnaie), sinon amende de 10–20 % donnée à la victime. Toutes les 2 h |
| `/pileouface choix mise` · `/machine mise` | Jeux. Machine : 2 identiques x1.5, 3 identiques jusqu'à x50 (retour moyen 96,5 %) |
| `/boutique voir\|acheter` · `ajouter\|enlever` (admin) | Boutique de rôles (pas de rôle avec permissions de modération) |
| `/eco donner\|enlever\|reset\|config` (admin) | Ajuster l'argent, remise à zéro (serveur entier : propriétaire seulement), nom/emoji de la monnaie, vol on/off |

Les montants acceptent `tout`, `moitié`, `1k`, `2,5k`…

### Aide & style
- `/help` : menu d'aide avec un sélecteur par catégorie (commandes cliquables).
- Toutes les réponses sont des cartes colorées : vert = succès, rouge = erreur, jaune = attention, violet = info.
- Statut animé (« Regarde /help », nombre de serveurs, de membres…).

### Infos & giveaways
| Commande | Rôle |
|---|---|
| `/u [membre]` | Profil : messages envoyés et temps passé en vocal sur le serveur (avec classement), date d'arrivée, rôle le plus haut |
| `/classement [messages\|vocal]` | Top 10 des membres les plus actifs |
| `/stats` | Membres (humains/bots), en ligne, hors ligne, en vocal, boosts et niveau |
| `/giveaway lancer prix duree [image] [gagnants] [salon] [gagnant_garanti]` | Lance un giveaway ouvert à tout le monde (bouton « Participer »). Seuls le prix et la durée sont obligatoires. `image` s'affiche dans le message. `gagnant_garanti` : les participants qui ont ce rôle gagnent à coup sûr (non affiché publiquement). Durée : `30m`, `2h`, `1j`, `1h30m`… |
| `/giveaway terminer message_id` · `/giveaway reroll message_id` · `/giveaway liste` | Gestion |

Les messages et le temps en vocal sont comptés à partir du moment où le bot est sur le serveur (le salon AFK ne compte pas). Les giveaways et l'état des protections sont sauvegardés dans `data/` et reprennent après un redémarrage.

## Installation
1. Sur https://discord.com/developers/applications → ton appli → **Bot** :
   active **Server Members Intent** et **Message Content Intent**.
2. Invite le bot avec les scopes `bot` + `applications.commands` et la permission **Administrateur**
   (le plus simple : l'anti-nuke doit pouvoir recréer salons/rôles, lever des bans, etc.).
   Place son rôle **tout en haut** de la liste : il ne peut agir que sur les rôles en dessous du sien.
3. ```bash
   cd discord-bot
   npm install
   cp .env.example .env   # puis mets ton token dedans
   npm start
   ```

## Version « 1 seul fichier » (le plus simple pour un hébergeur)
`npm run build` crée `dist/index.js` : tout le bot (discord.js, code, polices) dans un seul fichier, avec le token de `.env` écrit en haut.
1. Crée un serveur **Node.js** (18+) chez l'hébergeur.
2. Dépose uniquement `index.js` dans le serveur, puis démarre. C'est tout.

Au premier démarrage, le bot installe tout seul la librairie d'images (le seul morceau qui ne peut pas être dans le fichier) et crée son dossier `data/`. Si l'installation échoue, le bot marche quand même, sans les images. `dist/` n'est jamais envoyé sur GitHub (il contient le token).

## Hébergeur, version dossier complet
- Le serveur doit être de type **Node.js** (pas Java, pas Python). Version 18 ou plus (22 conseillé).
- Envoie le **contenu** du dossier `discord-bot` à la racine du serveur : `package.json` et `index.js` doivent être directement dans `/home/container`. N'envoie pas `node_modules` (l'hébergeur fait `npm install`).
- Fichier de démarrage : `index.js`.
- N'oublie pas le fichier `.env` (fichier caché) avec le token.
