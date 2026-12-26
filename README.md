### Consignes JS:

- Si probleme de version pnpm, utiliser `corepack enable pnpm` qui devrait automatiquement utiliser la bonne version
- Ne pas modifier les classes qui ont un commentaire: `// WARN: Should not be changed during the exercise
`
- Pour lancer les tests: `pnpm test`
  - integration only in watch mode `pnpm test:integration`
  - unit only in watch mode `pnpm test:unit`

## Architecture

The order-processing flow is split along application boundaries:

- `src/presentation/controllers/order.controller.ts` validates HTTP parameters and delegates to the application use case.
- `src/application/use-cases/process-order.use-case.ts` coordinates order claiming, product processing and notification intents.
- `src/application/ports/` defines repository and notification abstractions.
- `src/domain/` contains product entities and pure NORMAL, SEASONAL and EXPIRABLE rules.
- `src/infrastructure/persistence/drizzle/` implements Drizzle and SQLite transaction access.
- `src/infrastructure/notifications/` adapts the existing notification contract.

The database transaction claims and processes an order atomically. Notification intents are dispatched only after a successful commit.
