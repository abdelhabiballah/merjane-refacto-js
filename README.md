# Merjane

Application Node.js et TypeScript de gestion des stocks et du traitement des commandes.
Elle utilise Fastify pour l'API HTTP, Drizzle ORM avec SQLite pour la persistence et Awilix pour l'injection
de dependances.

## Sommaire

- [Fonctionnalites](#fonctionnalites)
- [Technologies](#technologies)
- [Architecture](#architecture)
- [Flux de traitement d'une commande](#flux-de-traitement-dune-commande)
- [Regles metier](#regles-metier)
- [API HTTP](#api-http)
- [Structure du projet](#structure-du-projet)
- [Prerequis](#prerequis)
- [Installation](#installation)
- [Configuration](#configuration)
- [Base de donnees](#base-de-donnees)
- [Commandes](#commandes)
- [Tests](#tests)
- [Fiabilite et concurrence](#fiabilite-et-concurrence)
- [Notifications](#notifications)
- [Fichiers proteges](#fichiers-proteges)
- [Securite et publication](#securite-et-publication)
- [Limites actuelles](#limites-actuelles)

## Fonctionnalites

- Gestion des produits `NORMAL`, `SEASONAL` et `EXPIRABLE`.
- Traitement atomique des commandes.
- Decrement atomique du stock avec protection contre les stocks negatifs.
- Idempotence des commandes grace au champ `processedAt`.
- Gestion des notifications de delai, rupture de stock et expiration.
- Injection d'horloge pour des tests deterministes.
- Separation entre HTTP, application, domaine et infrastructure.

## Technologies

- Node.js 20 ou superieur
- TypeScript
- Fastify
- Zod
- Awilix
- Drizzle ORM
- better-sqlite3
- SQLite
- Convict
- dotenv
- Vitest
- Supertest
- pnpm

## Architecture

Le projet suit une adaptation pragmatique des architectures Clean / Hexagonale.

```text
src/
├── presentation/
│   └── controllers/
│       └── order.controller.ts
├── application/
│   ├── use-cases/
│   │   └── process-order.use-case.ts
│   ├── ports/
│   │   ├── notification.port.ts
│   │   └── order-processing.port.ts
│   └── errors/
│       └── order-not-found.error.ts
├── domain/
│   ├── entities/
│   │   └── product.ts
│   ├── services/
│   │   └── product-rules.service.ts
│   └── types/
│       └── notification-intent.ts
├── infrastructure/
│   ├── persistence/drizzle/
│   │   └── drizzle-order-processing.repository.ts
│   └── notifications/
│       └── notification.adapter.ts
├── db/
├── di/
├── configuration/
├── services/
├── utils/
├── shutdown/
└── main.ts
```

### Couche presentation

`OrderController` est la seule couche responsable des details HTTP :

- validation du parametre `orderId` avec Zod ;
- delegation au cas d'utilisation `ProcessOrderUseCase` ;
- construction des reponses HTTP ;
- traduction de `OrderNotFoundError` en reponse 404.

Elle ne contient aucune regle produit, aucune requete Drizzle et aucune gestion directe de transaction.

### Couche application

`ProcessOrderUseCase` orchestre le traitement complet d'une commande :

1. recherche de la commande ;
2. revendication de la commande via `processedAt` ;
3. parcours des produits associes ;
4. traitement de chaque produit ;
5. collecte des intentions de notification ;
6. retour du resultat apres commit ;
7. dispatch des notifications apres la transaction.

Le cas d'utilisation ne depend ni de Fastify ni de Drizzle.

### Couche domaine

`ProductRulesService` contient les regles metier purement techniques des trois types de produit :

- aucune dependance Fastify ;
- aucune dependance Drizzle ;
- aucune dependance SQLite ;
- aucune mutation directe de la base ;
- resultats explicites sous forme de decision de traitement.

### Couche infrastructure

`DrizzleOrderProcessingRepository` encapsule :

- les requetes Drizzle ;
- la recherche d'une commande ;
- la lecture des produits ;
- la revendication de `processedAt` ;
- le decrement atomique du stock ;
- la mise a jour du delai ;
- la mise a jour d'un produit indisponible ;
- la transaction SQLite.

`NotificationAdapter` convertit les intentions metier en appels vers l'interface de notification existante.

### Inversion des dependances

L'application depend des ports suivants :

- `OrderProcessingRepository` ;
- `NotificationPort`.

Les implementations concretes sont fournies par l'infrastructure dans le conteneur Awilix.

## Flux de traitement d'une commande

```text
Client HTTP
  -> OrderController
  -> ProcessOrderUseCase
  -> DrizzleOrderProcessingRepository
  -> Transaction SQLite
     -> Claim de l'ordre avec processedAt
     -> Lecture des produits
     -> ProductRulesService
     -> Mise a jour atomique du stock ou du delai
  -> Commit
  -> NotificationAdapter
  -> Service de notification
  -> Reponse HTTP
```

Toutes les modifications associees a une commande sont tentees dans une seule transaction.
Si une modification echoue, les changements precedents sont annules.

## Regles metier

### Produit NORMAL

- Si `available > 0`, une unite est decrementee directement dans SQLite.
- Si `available` est nul ou devient indisponible, le stock reste nul ou negatif est interdit.
- Si `leadTime > 0`, une notification de delai est generee.
- Si `leadTime` est nul, aucune notification de delai n'est necessaire.

### Produit SEASONAL

Une vente est possible uniquement dans cet intervalle strict :

```text
seasonStartDate < now < seasonEndDate
```

- Aux limites exacte de debut ou de fin, le produit n'est pas vendu.
- Si le produit a du stock pendant la saison, une unite est decremente.
- Si le delai de reapprovisionnement dépasse la fin de saison, le produit devient indisponible
  et une notification de rupture est generee.
- Le reapprovisionnement exactement a la limite de fin suit la comparaison stricte originale.
- Si la saison n'a pas encore commence, une notification de rupture peut etre generee.

### Produit EXPIRABLE

- Une vente est possible uniquement si `expiryDate > now`.
- Si `expiryDate <= now`, le produit devient indisponible.
- Un stock positif peut etre vendu avant l'expiration.
- Une date d'expiration manquante rend le produit indisponible sans inventer une date.
- Une notification d'expiration est generee seulement si la date existe et est deja atteinte
  ou depassee.
- Une fin de stock sur un produit encore valide ne doit pas etre interpretee comme une expiration.

### Idempotence

Chaque ordre possede un champ nullable `processedAt`.

- La premiere requete revendique l'ordre en mettant `processedAt`.
- Les requetes suivantes voient que l'ordre est deja traite.
- Les requetes concurrentes ne peuvent pas traiter le meme ordre deux fois.
- Le stock n'est pas decremente plusieurs fois pour une meme commande.

### Decrement du stock

Le decrement utilise une mise a jour conditionnelle dans SQLite :

```sql
UPDATE products
SET available = available - 1
WHERE id = ?
  AND available > 0;
```

Le nombre de lignes affectees est controle afin d'eviter toute modification avec un stock stale.

## API HTTP

### Endpoint

```text
POST /orders/:orderId/processOrder
```

### Parametre

| Parametre | Emplacement | Type | Requis |
|---|---|---|---|
| `orderId` | Chemin | nombre | oui |

Aucun corps de requete n'est requis.

### Exemple avec curl

```bash
curl -i -X POST "http://127.0.0.1:3901/orders/301/processOrder"
```

### Reponse 200

```json
{
  "orderId": 301
}
```

### Reponse 404

```json
{
  "statusCode": 404,
  "error": "Not Found",
  "message": "Order 999999 was not found"
}
```

### Reponse 500

Les erreurs de base de donnees ou de notification peuvent produire une reponse HTTP 500.
Une erreur de notification apres commit ne peut pas annuler les modifications deja valides.

Le service actuel ne definit aucune authentification ou autorisation HTTP.
Ajouter ces mecanismes avant une exposition publique.

## Structure du projet

- `src/main.ts` : demarrage du serveur.
- `src/fastify.ts` : construction Fastify et enregistrement des plugins.
- `src/presentation/` : controleurs HTTP.
- `src/application/` : cas d'utilisation, ports et erreurs applicatives.
- `src/domain/` : entites et regles metier.
- `src/infrastructure/` : implementation Drizzle et notifications.
- `src/db/` : schema Drizzle, connexion SQLite et types.
- `src/di/` : configuration Awilix.
- `src/configuration/` : configuration Convict et variables d'environnement.
- `src/utils/test-utils/` : outils de base de donnees et configuration Vitest.
- `src/shutdown/` : gestion de l'arret Fastify.

## Prerequis

- Node.js 20 ou superieur.
- pnpm 9.1.4 via Corepack ou version compatible.
- Un environnement Windows, Linux ou macOS.

## Installation

```bash
corepack enable pnpm
pnpm install --frozen-lockfile
```

Si le gestionnaire pnpm n'est pas disponible :

```bash
npm install --global pnpm@9.1.4
```

## Configuration

L'application charge ses variables avec dotenv et valide la configuration avec Convict.

Variables prises en charge :

| Variable | Description | Defaut |
|---|---|---|
| `APP_ENV` | Environnement : LOCAL, DEV, PREPROD, PROD ou TEST | PROD |
| `PORT` | Port HTTP valide | 8080 |
| `SERVER_TIMEOUT` | Timeout Fastify en millisecondes | 3000 |
| `DB_URI` | Chemin SQLite | ./database.db |
| `LOG_LEVEL` | Niveau : error, warning, notice, info, debug | warning |
| `LOG_FORMAT` | Format de log | tiny |
| `SOURCE_MAP` | Active les source maps | false |

Une copie securisee est disponible dans `.env.example`.

Pour le developpement :

```bash
cp .env.example .env.dev
pnpm dev
```

Pour les tests :

```bash
cp .env.example .env.test
pnpm test
```

Ne commitez jamais de vrai secret ou identifiant dans un fichier `.env`.
Les fichiers `.env`, `.env.dev` et `.env.test` sont ignores par Git.

## Base de donnees

Le projet utilise SQLite avec `better-sqlite3` et Drizzle.

`DB_URI` doit contenir un chemin de fichier SQLite local :

```text
DB_URI=./database.db
```

Les fichiers de test doivent etre separes :

```text
.env.dev  -> database.db
.env.test -> integration.db
```

Appliquer le schema de developpement :

```bash
pnpm drizzle:push
```

Le script charge automatiquement `.env.dev`.
Un fichier `.db` ne doit pas etre publie.

## Commandes

```bash
pnpm dev
pnpm build
pnpm typecheck
pnpm lint
pnpm test
pnpm test:unit
pnpm test:integration
pnpm drizzle:push
```

## Tests

Les tests unitaires couvrent :

- les produits NORMAL ;
- les produits SEASONAL ;
- les produits EXPIRABLE ;
- les limites exactes de date ;
- les dates d'expiration ;
- les dates de saison manquantes ;
- les intentions de notification ;
- les cas d'ordre deja traite ;
- les ordres inexistants.

Les tests d'integration couvrent :

- le traitement normal d'un ordre ;
- plusieurs produits ;
- le rollback transactionnel ;
- les requetes concurrentes ;
- l'idempotence ;
- plusieurs ordres utilisant le meme produit ;
- la notification apres commit ;
- l'echec de notification.

Lancer toute la suite :

```bash
pnpm test
```

Lancer uniquement les tests unitaires :

```bash
pnpm test:unit --run
```

Lancer uniquement les tests d'integration :

```bash
pnpm test:integration --run
```

## Fiabilite et concurrence

### Transactions

Le claim de l'ordre, les decrements de stock, les mises a jour de delai et les changements
`processedAt` utilisent une meme transaction SQLite.

Si une operation echoue :

- toutes les modifications precedentes sont annulees ;
- l'ordre reste non traite ;
- l'ordre peut etre retente.

### Concurrence

Le decrementation utilise `available > 0` directement dans SQL.
Le claim utilise `processedAt IS NULL`.

SQLite peut retourner `SQLITE_BUSY` sous une forte concurrence avec plusieurs connexions.
Le plugin configure `busy_timeout = 5000`.
Une logique de retry applicatif ou un ordonnanceur plus adapte doit etre ajoute avant
une mise a l'echelle importante.

### Notifications

Les notifications sont envoyees apres commit.
Cela evite qu'une notification soit envoyee alors que la base effectue un rollback.

La livraison externe reste non atomique :

- une notification peut echouer apres commit ;
- l'ordre reste marque comme traite ;
- aucun outbox durable n'est implemente ;
- une reprise automatique des notifications n'est pas disponible.

Un outbox transactionnel n'est pas ajoute dans cette version car il necessiterait une
architecture plus complexe, une file persistante et des mecanismes de retry.

## Fichiers proteges

Ne modifiez pas :

- `src/services/notifications.port.ts`
- `src/services/impl/notification.service.ts`

Ces fichiers portent le contrat de notification et son implementation initialement
proteges pour cet exercice.

## Securite et publication

- Ne commitez pas `.env`, `.env.dev`, `.env.test` ou un fichier `.db`.
- N'exposez pas la base SQLite directement sur le reseau.
- Ajoutez une authentification et une autorisation avant de rendre l'API publique.
- Ajoutez des limites de debit si l'endpoint devient accessible publiquement.
- Limitez les informations de base de donnees exposees dans les erreurs HTTP.
- Ajoutez un logging structure sans contenu sensible.
- Mettez en place une analyse Dependabot ou pnpm audit en CI.

Avant publication :

```bash
pnpm lint
pnpm build
pnpm test
```

## Limites actuelles

- Aucun systeme d'authentification n'est implemente.
- Aucun outbox durable pour les notifications n'est implemente.
- Aucun retry applicatif automatique n'est implemente pour `SQLITE_BUSY`.
- Aucun volume ou pool de base de donnees multi-proces n'est configure.
- Aucun endpoint de listage ou de lecture d'ordre n'est fourni.
- Aucun serveur de notification externe reel n'est implemente.
