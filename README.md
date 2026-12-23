# Avalon Pharmacy

Stock, purchasing and billing for a single pharmacy. Next.js, TypeScript and PostgreSQL.

**Not ready for real use yet:** there is no login, so anyone who can open the app can use
all of it. The start scripts therefore only listen on this computer (127.0.0.1).

## Run it

Needs Node 22 and Docker (or your own PostgreSQL).

```bash
docker compose up -d
cp .env.example .env    # then set the currency and time zone
npm install
npm run db:migrate
npm run db:seed         # optional, made-up sample data
npm run dev
```

Open http://localhost:3000.

## Tests

The tests need their own database. They wipe it on every run, and refuse any database
whose name does not end in `_test`.

```bash
docker compose exec db createdb -U postgres avalon_test
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/avalon_test npm test
```

## How stock works

- **Units:** stock is counted in the smallest unit sold, such as one tablet. Prices are per
  pack, in whole minor units (paise, fils, cents).
- **Selling:** the soonest-expiring batch goes first. Expired batches are never sold; the
  expiry date itself is the last day of sale. One line can span several batches, each at
  its own price.
- **All or nothing:** a sale locks the batches it needs and commits everything together.
- **History:** every change adds a row to `stock_movements`, which always adds up to
  `batches.quantity`. Change stock through `lib/stock.ts`, never by editing the table.
- **Tax:** selling prices include tax, at a rate set per medicine.

| Where | What |
|---|---|
| `lib/db/schema.ts` | Tables. Run `npm run db:generate` after a change |
| `lib/sale-math.ts` | Batch choice and pricing, shared by the till and the server |
| `lib/stock.ts` | Purchases, sales, adjustments and reports |
| `app/` | Screens |

`/reference` is git-ignored. It holds third-party code for reading only; do not copy from it.
