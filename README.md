# Avalon Pharmacy

Billing, purchases, stock, GST and accounts for a retail pharmacy in Kerala.

**Status: trial.** Run it beside your current software until the numbers agree. Ask your accountant to check the GST reports, and your pharmacist or drugs inspector to check the Schedule H1 register.

## What it does

| Area | Included |
| --- | --- |
| Billing | Scan or type a medicine to see its details, stock and price before adding it. Loose tablets, soonest expiry sold first, discount in rupees or percent, patient's ABHA, cash/UPI/card/credit, printable GST bill. Hold a bill (F9) to serve someone else |
| Returns | Customer returns with credit notes, supplier returns with debit notes, and write-offs, each with a reason. Start from the Returns page. Debit notes print on the same paper as bills |
| Orders | Suggested from recent sales, stock and reorder level; printable; become the purchase entry when goods arrive |
| Purchases | Free packs, trade discount, CGST and SGST boxes (or IGST for other states), check against the printed total |
| Stock | By batch, expiry and place (rack or row, and how much is in the store room), reorder list, write-offs, count corrections, history of every change. The Refill shelf page moves stock from the store room and records who moved it |
| Accounts | What customers owe, what you owe suppliers, payments |
| Reports | Day book, sales, purchases, profit, GST summary, GSTR-1 details, H1/X register, stock value, slow-moving stock, expiry. All download for Excel |
| GST rates | Add a rate, or move many medicines to a new one, now or from a set date. Selling prices can follow. Can be undone |
| Backup | Automatic or by hand, to two or more folders, with history. Export to Excel or CSV |
| Logins | Owner (everything), pharmacist (no profit, GST returns or settings), cashier (bills and shelf refills) |

## Install

You need [Node.js 22](https://nodejs.org) and [Docker Desktop](https://www.docker.com/products/docker-desktop/). In this folder, run each of these once:

```bash
npm install
```

Copy `.env.example` to a new file named `.env`, then:

```bash
docker compose up -d
```

```bash
npm run db:migrate
```

```bash
npm run build
```

## Start it each day

```bash
npm start
```

Open http://localhost:3000. The first visit asks for the owner's login and shop details.

To try it with made-up data, run `npm run db:seed` before that first visit and sign in as `owner` with `sample-password`. To clear the trial data afterwards, `docker compose down -v` **deletes the whole database**; then repeat from `docker compose up -d`.

## After downloading a newer version

Take a backup first (`npm run backup`), stop the app, then run each of these and start it again:

```bash
npm install
```

```bash
npm run db:migrate
```

```bash
npm run build
```

## Printing bills

Bills are laid out for a dot matrix printer on continuous paper 12 inches wide and 6 inches high. Settings has other sizes. Set the printer up once in Windows:

1. In the printer's preferences, choose paper 12 × 6 inches. If it is not listed, add it under Print server properties, Forms.
2. Line the perforation up with the print head, then print a test bill.
3. In the browser's print window, choose that printer and paper, set Margins to None (or Default), Scale to 100, and turn Headers and footers off.

Check that the last carbon copy is readable. If it is faint, move the printer's head-gap lever for multi-part paper or change the ribbon.

## Back up every day

The owner's **Backup** page does this:

- **Automatic:** choose daily, weekly or monthly, a time, and at least two folders. Use different drives, such as this computer and a pen drive. It runs while the app is open, and catches up at the next start if the app was closed.
- **By hand:** save to the same folders, or download the file.
- **Export:** everything as one Excel file, or one list at a time as CSV.

The Today page warns the owner when a backup failed or is overdue. Backups contain patient details, so keep them safe. Nothing is deleted from the folders, so clear out old files yourself.

To put a backup back, or to move to a new computer (install first, up to `npm run db:migrate`), stop the app and run:

```bash
npm run restore -- "D:\PharmacyBackups\pharmacy_24_12_2026_20_00.zip" replace-everything
```

Backups from older versions work too. The data from before is kept in a second database. Practise this once before relying on it.

`npm run backup` also still works without the app open. It writes a database file to `backups/`.

## Moving from other software

Settings has a stock import. It takes a CSV with one row per batch, and tells you which rows to fix. Include barcodes if your old software has them, so scanning works straight away. Enter what you owe each supplier as you add them.

## How it calculates

- Selling prices include GST. Purchase rates do not.
- Every counter sale is treated as made within Kerala (CGST + SGST). Purchases use IGST when the supplier's GSTIN is from another state.
- Bills are rounded to the nearest rupee.
- An expiry of 06/27 means the medicine can be sold until 30 June 2027.
- Bill numbers restart each April, for example `AP/26-27/000001`. Saved bills cannot be edited; use a return.
- Sales take stock from the shelf first, then the store room. Every change to the store room is recorded, including units sold straight from it.
- The discount on a bill is everything off the MRP: a lower selling price, and any discount given on the bill.
- An ABHA is optional. Only its shape is checked. It stays in this software and is not sent anywhere, so ask the patient before saving it.
- Medicine a customer returns as expired, damaged, recalled, or after side effects or a quality complaint is always written off, never put back on sale.
- Changing a GST rate never alters saved bills, purchases or returns. A planned change starts by itself on its date.
- A held bill does not reserve stock, and stays held until it is charged or discarded.
- Order suggestions use average sales over the last 30 days, less stock in date and packs already on order.
- An order closes when its invoice is entered. Anything short is suggested again next time.
- Slow-moving stock needs 30 days of history here before it shows anything.
- Profit is sales less returns, GST and stock cost. It leaves out rent, salaries and other costs.

## Not included yet

- Use from more than one computer. The app only answers on the computer it runs on. Opening it to a network needs HTTPS first.
- Filing GST returns, e-invoices or e-way bills. The reports give figures to enter or check.
- Sales to other states, returns against purchases from before this software when their GST matters, and opening balances for customers.
- The government's ABDM network. Checking an ABHA or sharing records with a patient's health account needs registration with the National Health Authority.
- Sending orders to suppliers electronically, loading their bills from a file, full accounts (expenses, balance sheet), SMS or WhatsApp bills, and thermal-printer layouts.

## For developers

Next.js, TypeScript, PostgreSQL and Drizzle. Money is whole paise and stock is whole units. `lib/stock.ts` holds every stock change, `lib/sale-math.ts` the bill arithmetic, and `lib/reports.ts` the reports.

Tests need an empty database whose name ends in `_test`, and wipe it:

```bash
docker compose exec db createdb -U postgres avalon_test
```

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/avalon_test npm test
```
