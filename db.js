"use strict";

// ---------------------------------------------------------------------------
// SQLite database (file: ./data/elvora.db). Created automatically on first run.
// ---------------------------------------------------------------------------

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");

const DATA_DIR = path.join(__dirname, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(process.env.DB_FILE || path.join(DATA_DIR, "elvora.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL,
    email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT    NOT NULL,
    phone         TEXT    NOT NULL DEFAULT '',
    role          TEXT    NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','admin')),
    active        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    brand       TEXT    NOT NULL DEFAULT '',
    category    TEXT    NOT NULL DEFAULT 'General',
    description TEXT    NOT NULL DEFAULT '',
    price       REAL    NOT NULL CHECK (price > 0),
    stock       INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
    image       TEXT    NOT NULL,
    sizes       TEXT    NOT NULL DEFAULT '',
    rating      INTEGER NOT NULL DEFAULT 5,
    featured    INTEGER NOT NULL DEFAULT 0,
    active      INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS coupons (
    code         TEXT    PRIMARY KEY,
    percent      INTEGER NOT NULL CHECK (percent BETWEEN 1 AND 90),
    min_subtotal REAL    NOT NULL DEFAULT 0,
    active       INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS orders (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id        INTEGER NOT NULL REFERENCES users(id),
    status         TEXT    NOT NULL DEFAULT 'Pending',
    subtotal       REAL    NOT NULL,
    discount       REAL    NOT NULL DEFAULT 0,
    shipping       REAL    NOT NULL DEFAULT 0,
    total          REAL    NOT NULL,
    coupon_code    TEXT,
    payment_method TEXT    NOT NULL DEFAULT 'COD',
    ship_name      TEXT    NOT NULL,
    ship_phone     TEXT    NOT NULL,
    ship_address   TEXT    NOT NULL,
    ship_city      TEXT    NOT NULL,
    ship_state     TEXT    NOT NULL,
    ship_pincode   TEXT    NOT NULL,
    created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_items (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    name       TEXT    NOT NULL,
    image      TEXT    NOT NULL,
    size       TEXT    NOT NULL DEFAULT '',
    price      REAL    NOT NULL,
    quantity   INTEGER NOT NULL CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS idx_orders_user   ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_items_order   ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_products_cat  ON products(category);
`);

// ---------------------------------------------------------------------------
// Seed data (only when tables are empty)
// ---------------------------------------------------------------------------

function seedProducts() {
    if (db.prepare("SELECT COUNT(*) AS c FROM products").get().c > 0) return;

    const insert = db.prepare(`
        INSERT INTO products (name, brand, category, description, price, stock, image, sizes, rating, featured)
        VALUES (@name, @brand, @category, @description, @price, @stock, @image, @sizes, @rating, @featured)
    `);

    // These mirror the 16 products that were hard-coded in index.html / shop.html.
    // Edit or replace them from the Admin dashboard.
    const description =
        "Cotton shirt made from substantial 6.0 oz. per sq. yd. fabric constructed from 100% cotton, " +
        "this classic fit preshrunk jersey knit provides unmatched comfort with each wear.";

    db.transaction(() => {
        for (let i = 1; i <= 8; i++) {
            insert.run({
                name: "Astronaut Tshirts", brand: "Adidas", category: "T-Shirts", description,
                price: 999, stock: 25, image: `img/products/f${i}.jpg`,
                sizes: "Small,Medium,Large,XL,XXL", rating: 5, featured: 1
            });
        }
        for (let i = 1; i <= 8; i++) {
            insert.run({
                name: "Astronaut Tshirts", brand: "Adidas", category: "T-Shirts", description,
                price: 999, stock: 25, image: `img/products/n${i}.jpg`,
                sizes: "Small,Medium,Large,XL,XXL", rating: 5, featured: 0
            });
        }
    })();
}

function seedCoupons() {
    if (db.prepare("SELECT COUNT(*) AS c FROM coupons").get().c > 0) return;
    const ins = db.prepare("INSERT INTO coupons (code, percent, min_subtotal) VALUES (?, ?, ?)");
    ins.run("WELCOME10", 10, 0);
    ins.run("SAVE20", 20, 1999);
}

function ensureAdmin() {
    if (db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get()) return;

    const email = (process.env.ADMIN_EMAIL || "admin@elvora.in").trim().toLowerCase();
    let password = process.env.ADMIN_PASSWORD;
    let generated = false;
    if (!password) {
        password = crypto.randomBytes(9).toString("base64url");
        generated = true;
    }

    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existing) {
        db.prepare("UPDATE users SET role = 'admin', active = 1 WHERE id = ?").run(existing.id);
        console.log(`[admin] Existing account ${email} was promoted to admin.`);
        return;
    }

    db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'admin')")
        .run("Administrator", email, bcrypt.hashSync(password, 10));

    console.log("\n==================== ADMIN ACCOUNT CREATED ====================");
    console.log(`  Email   : ${email}`);
    if (generated) {
        console.log(`  Password: ${password}   (shown only once - change it in My Account)`);
    } else {
        console.log("  Password: taken from ADMIN_PASSWORD in your .env");
    }
    console.log("================================================================\n");
}

seedProducts();
seedCoupons();
ensureAdmin();

module.exports = db;
