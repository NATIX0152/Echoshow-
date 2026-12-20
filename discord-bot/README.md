# Bot Discord — Sécurité & Stats

## Commandes
| Commande | Rôle |
|---|---|
| `/antiraid action:activer\|désactiver\|état` | 5 arrivées en 10 s → mode raid 5 min (nouveaux arrivants expulsés) |
| `/antinuke action:…` | 3 actions destructrices en 10 s (salons, rôles, bans, kicks, webhooks) → rôles retirés (bot : expulsé). Le propriétaire est exempté. |
| `/antilink action:…` | Supprime les liens des membres sans « Gérer les messages » |
| `/securite` | État de toutes les protections |
| `/stats` | Membres, en ligne, hors ligne, en vocal, boosts |

Les commandes de protection sont réservées aux administrateurs. Tout est désactivé par défaut. L'état est sauvegardé dans `data/config.json`.

## Installation
1. Sur https://discord.com/developers/applications → ton appli → **Bot** :
   active **Server Members Intent** et **Message Content Intent**.
2. Invite le bot avec les scopes `bot` + `applications.commands` et les permissions
   *Expulser*, *Gérer les rôles*, *Gérer les messages*, *Voir les logs du serveur*.
   Place son rôle **au-dessus** des rôles à surveiller.
3. ```bash
   cd discord-bot
   npm install
   cp .env.example .env   # puis mets ton token dedans
   npm start
   ```
