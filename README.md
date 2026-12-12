# Elvora store upgrade

Adds user accounts, product management + search, cart + orders, an admin
dashboard and a SQLite database to the existing site. Your design (style.css,
chatbot.css, layout of every page) is unchanged.

## Install

1. Copy every file from this zip into your project folder (overwrite when asked).
   Your `img/` folder, `style.css`, `chatbot.css`, `faq.json`, `tickets.json` etc. are not touched.
2. Add the lines from `.env.example` to your `.env`.
3. Run:

       npm install
       node server.js

4. Open http://localhost:3000 (the server now serves the website too).

The database file is created automatically at `data/elvora.db` and is seeded with
the 16 products that were hard-coded in your pages. Don't commit `data/` or `.env`.

## What was added

| Feature | Where |
|---|---|
| Registration / login / logout, profile, change password | `register.html`, `login.html`, `account.html` |
| Product search, category filter, sort, pagination | `shop.html` (search bar added by `store.js`) |
| Product details from the database | `sproduct.html?id=...` |
| Cart (sizes, quantity, coupons) | `cart.html` |
| Checkout (Cash on Delivery), order history, cancel pending orders | cart + `account.html` |
| Admin: dashboard, products, orders, users | `admin.html` (admin accounts only) |
| Database + REST API | `db.js`, `api.js` (mounted in `server.js` at `/api`) |

## Changes to your existing files

- Every existing page: 2 added lines (`store.css` link and `store.js` script). Nothing else.
- `server.js`: mounts `/api`, serves the website files (never `.env`, `*.json`, `data/` or server code).
  `/chat` and `/ticket` are unchanged.
- `package.json`: new dependencies `better-sqlite3`, `bcryptjs`, `jsonwebtoken` and a `start` script.

## Notes

- Coupons `WELCOME10` (10%) and `SAVE20` (20% off carts of Rs 1999+) are seeded; edit the `coupons` table to change them.
- Prices, stock and totals are always recalculated on the server at checkout.
- Product images are a path like `img/products/f1.jpg` (or an https URL), set in the admin product form.
- Payment is Cash on Delivery only; no online payment gateway is integrated.
