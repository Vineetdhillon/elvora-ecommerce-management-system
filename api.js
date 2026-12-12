"use strict";

// ---------------------------------------------------------------------------
// REST API:  /api/auth, /api/products, /api/cart, /api/orders, /api/admin
// Mounted from server.js with:  app.use("/api", require("./api"));
// ---------------------------------------------------------------------------

const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const db = require("./db");

const router = express.Router();
router.use(express.json({ limit: "100kb" }));

// ----------------------------- helpers -------------------------------------

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const IMG_RE = /^(img\/[A-Za-z0-9_\-\/.]+|https?:\/\/[^\s"'<>]+)$/;
const STATUSES = ["Pending", "Processing", "Shipped", "Delivered", "Cancelled"];

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const toInt = (v, def) => {
    const n = Number.parseInt(v, 10);
    return Number.isFinite(n) ? n : def;
};
const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const flag = (v) => (v === true || v === 1 || v === "1" || v === "true" ? 1 : 0);

class HttpError extends Error {
    constructor(status, message, extra) {
        super(message);
        this.status = status;
        this.extra = extra || null;
    }
}
const fail = (msg, status = 400, extra) => {
    throw new HttpError(status, msg, extra);
};

function loadSecret() {
    if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
    const file = path.join(__dirname, "data", "jwt.secret");
    try {
        return fs.readFileSync(file, "utf8").trim();
    } catch {
        const secret = crypto.randomBytes(48).toString("hex");
        fs.writeFileSync(file, secret, { mode: 0o600 });
        return secret;
    }
}
const SECRET = loadSecret();
const signToken = (user) => jwt.sign({ id: user.id }, SECRET, { expiresIn: "7d" });

const publicUser = (u) => ({
    id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, active: u.active, created_at: u.created_at
});

// ---- auth middleware ----

function auth(req, res, next) {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: "Please log in to continue." });
    try {
        const payload = jwt.verify(token, SECRET);
        const user = db
            .prepare("SELECT id, name, email, phone, role, active, created_at FROM users WHERE id = ?")
            .get(payload.id);
        if (!user || !user.active) throw new Error("inactive");
        req.user = user;
        next();
    } catch {
        res.status(401).json({ error: "Your session has expired. Please log in again." });
    }
}

function adminOnly(req, res, next) {
    if (req.user && req.user.role === "admin") return next();
    res.status(403).json({ error: "Admin access required." });
}
const requireAdmin = [auth, adminOnly];

// ---- tiny in-memory login throttle (10 failures / 15 min per ip+email) ----

const failures = new Map();
function throttleKey(req, email) {
    return `${req.ip}|${email}`;
}
function isThrottled(key) {
    const rec = failures.get(key);
    if (!rec) return false;
    if (Date.now() > rec.reset) {
        failures.delete(key);
        return false;
    }
    return rec.count >= 10;
}
function recordFailure(key) {
    const rec = failures.get(key);
    if (!rec || Date.now() > rec.reset) failures.set(key, { count: 1, reset: Date.now() + 15 * 60 * 1000 });
    else rec.count++;
    if (failures.size > 5000) {
        for (const [k, v] of failures) if (Date.now() > v.reset) failures.delete(k);
    }
}

// ----------------------------- AUTH ----------------------------------------

router.post("/auth/register", async (req, res) => {
    const b = req.body ?? {};
    const name = text(b.name, 80);
    const email = text(b.email, 120).toLowerCase();
    const phone = text(b.phone, 15).replace(/[\s-]/g, "");
    const password = typeof b.password === "string" ? b.password : "";

    if (name.length < 2) fail("Please enter your name.");
    if (!EMAIL_RE.test(email)) fail("Please enter a valid email address.");
    if (phone && !/^\+?[0-9]{10,13}$/.test(phone)) fail("Please enter a valid phone number.");
    if (password.length < 8) fail("Password must be at least 8 characters.");
    if (password.length > 72) fail("Password must be 72 characters or fewer.");

    if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) {
        fail("An account with this email already exists.", 409);
    }

    const hash = await bcrypt.hash(password, 10);
    let id;
    try {
        id = db
            .prepare("INSERT INTO users (name, email, password_hash, phone) VALUES (?, ?, ?, ?)")
            .run(name, email, hash, phone).lastInsertRowid;
    } catch (e) {
        if (String(e.code).startsWith("SQLITE_CONSTRAINT")) fail("An account with this email already exists.", 409);
        throw e;
    }
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

// Pre-computed hash so a missing account takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

router.post("/auth/login", async (req, res) => {
    const b = req.body ?? {};
    const email = text(b.email, 120).toLowerCase();
    const password = typeof b.password === "string" ? b.password : "";
    if (!email || !password) fail("Enter your email and password.");

    const key = throttleKey(req, email);
    if (isThrottled(key)) fail("Too many failed attempts. Please try again in a few minutes.", 429);

    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    const match = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !match) {
        recordFailure(key);
        fail("Incorrect email or password.", 401);
    }
    if (!user.active) fail("This account has been deactivated. Please contact support.", 403);

    failures.delete(key);
    res.json({ token: signToken(user), user: publicUser(user) });
});

router.get("/auth/me", auth, (req, res) => {
    res.json({ user: publicUser(req.user) });
});

router.put("/auth/me", auth, (req, res) => {
    const b = req.body ?? {};
    const name = text(b.name, 80);
    const phone = text(b.phone, 15).replace(/[\s-]/g, "");
    if (name.length < 2) fail("Please enter your name.");
    if (phone && !/^\+?[0-9]{10,13}$/.test(phone)) fail("Please enter a valid phone number.");
    db.prepare("UPDATE users SET name = ?, phone = ? WHERE id = ?").run(name, phone, req.user.id);
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    res.json({ user: publicUser(user) });
});

router.put("/auth/password", auth, async (req, res) => {
    const b = req.body ?? {};
    const current = typeof b.current === "string" ? b.current : "";
    const next = typeof b.password === "string" ? b.password : "";
    if (next.length < 8) fail("New password must be at least 8 characters.");
    if (next.length > 72) fail("New password must be 72 characters or fewer.");
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    if (!(await bcrypt.compare(current, user.password_hash))) fail("Your current password is incorrect.", 403);
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(await bcrypt.hash(next, 10), user.id);
    res.json({ ok: true });
});

// ----------------------------- PRODUCTS ------------------------------------

function mapProduct(p) {
    return {
        id: p.id,
        name: p.name,
        brand: p.brand,
        category: p.category,
        description: p.description,
        price: p.price,
        stock: p.stock,
        image: p.image,
        sizes: p.sizes ? p.sizes.split(",").map((s) => s.trim()).filter(Boolean) : [],
        rating: p.rating,
        featured: !!p.featured,
        active: !!p.active,
        created_at: p.created_at
    };
}

const SORTS = {
    id: "id ASC",
    newest: "id DESC",
    price_asc: "price ASC, id ASC",
    price_desc: "price DESC, id ASC",
    name: "name COLLATE NOCASE ASC, id ASC",
    default: "featured DESC, id ASC"
};

function searchProducts(query, { includeInactive = false } = {}) {
    const q = text(query.q, 80);
    const category = text(query.category, 50);
    const where = [];
    const params = [];

    if (!includeInactive) where.push("active = 1");
    if (q) {
        const like = "%" + q.replace(/[\\%_]/g, "\\$&") + "%";
        where.push(
            "(name LIKE ? ESCAPE '\\' OR brand LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')"
        );
        params.push(like, like, like, like);
    }
    if (category) {
        where.push("category = ? COLLATE NOCASE");
        params.push(category);
    }
    if (query.featured === "1" || query.featured === "0") {
        where.push("featured = ?");
        params.push(Number(query.featured));
    }

    const clause = where.length ? "WHERE " + where.join(" AND ") : "";
    const orderBy = SORTS[query.sort] || SORTS.default;
    const limit = Math.min(Math.max(toInt(query.limit, 12), 1), 100);
    const total = db.prepare(`SELECT COUNT(*) AS c FROM products ${clause}`).get(...params).c;
    const pages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(Math.max(toInt(query.page, 1), 1), pages);

    const rows = db
        .prepare(`SELECT * FROM products ${clause} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
        .all(...params, limit, (page - 1) * limit);

    return { products: rows.map(mapProduct), total, page, pages, limit };
}

router.get("/products", (req, res) => {
    res.json(searchProducts(req.query));
});

router.get("/categories", (req, res) => {
    const rows = db
        .prepare("SELECT DISTINCT category FROM products WHERE active = 1 ORDER BY category COLLATE NOCASE")
        .all();
    res.json({ categories: rows.map((r) => r.category) });
});

router.get("/products/:id", (req, res) => {
    const p = db.prepare("SELECT * FROM products WHERE id = ? AND active = 1").get(toInt(req.params.id, 0));
    if (!p) fail("Product not found.", 404);
    res.json({ product: mapProduct(p) });
});

// ----------------------------- CART PRICING --------------------------------

function priceCart(rawItems, couponCode, { allowEmpty = false } = {}) {
    if (!Array.isArray(rawItems)) fail("Invalid cart.");
    if (rawItems.length > 50) fail("Too many items in the cart.");

    const merged = new Map();
    for (const r of rawItems) {
        const id = toInt(r && r.id, 0);
        const qty = toInt(r && r.qty, 0);
        const size = text(r && r.size, 12);
        if (id < 1 || qty < 1 || qty > 99) fail("Invalid cart item.");
        const key = `${id}|${size}`;
        const m = merged.get(key);
        if (m) m.qty = Math.min(99, m.qty + qty);
        else merged.set(key, { id, qty, size });
    }
    if (!merged.size && !allowEmpty) fail("Your cart is empty.");

    const getProduct = db.prepare("SELECT * FROM products WHERE id = ? AND active = 1");
    const items = [];
    const issues = [];
    let subtotal = 0;

    for (const it of merged.values()) {
        const p = getProduct.get(it.id);
        if (!p) {
            issues.push({ id: it.id, size: it.size, remove: true, message: "A product in your cart is no longer available." });
            continue;
        }
        const sizes = p.sizes ? p.sizes.split(",").map((s) => s.trim()).filter(Boolean) : [];
        let size = it.size;
        if (sizes.length && !sizes.includes(size)) {
            issues.push({ id: it.id, size: it.size, remove: true, message: `Please choose a size for ${p.name}.` });
            continue;
        }
        if (!sizes.length) size = "";

        if (p.stock < 1) {
            issues.push({ id: p.id, size, message: `${p.name} is out of stock.` });
        } else if (it.qty > p.stock) {
            issues.push({ id: p.id, size, message: `Only ${p.stock} of ${p.name} left in stock.` });
        }

        const line = round2(p.price * it.qty);
        subtotal += line;
        items.push({
            id: p.id, size, name: p.name, image: p.image, price: p.price,
            quantity: it.qty, subtotal: line, stock: p.stock
        });
    }

    subtotal = round2(subtotal);
    let discount = 0;
    let coupon = null;
    let couponError = null;
    const code = text(couponCode, 30).toUpperCase();
    if (code) {
        const c = db.prepare("SELECT * FROM coupons WHERE code = ? AND active = 1").get(code);
        if (!c) couponError = "Invalid coupon code.";
        else if (subtotal < c.min_subtotal) couponError = `This coupon needs a cart value of at least ₹${c.min_subtotal}.`;
        else {
            coupon = { code: c.code, percent: c.percent };
            discount = round2((subtotal * c.percent) / 100);
        }
    }

    const shipping = 0;
    const total = round2(subtotal - discount + shipping);
    return { items, issues, subtotal, discount, shipping, total, coupon, couponError };
}

router.post("/cart/validate", (req, res) => {
    const b = req.body ?? {};
    res.json(priceCart(b.items || [], b.coupon, { allowEmpty: true }));
});

// ----------------------------- ORDERS --------------------------------------

function getOrder(id) {
    const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(id);
    if (!order) return null;
    order.items = db
        .prepare("SELECT product_id, name, image, size, price, quantity FROM order_items WHERE order_id = ? ORDER BY id")
        .all(id);
    return order;
}

function validateShipping(s) {
    s = s || {};
    const out = {
        name: text(s.name, 80),
        phone: text(s.phone, 15).replace(/[\s-]/g, ""),
        address: text(s.address, 300),
        city: text(s.city, 60),
        state: text(s.state, 60),
        pincode: text(s.pincode, 10)
    };
    if (out.name.length < 2) fail("Enter the recipient's name.");
    if (!/^\+?[0-9]{10,13}$/.test(out.phone)) fail("Enter a valid phone number.");
    if (out.address.length < 5) fail("Enter your full delivery address.");
    if (out.city.length < 2) fail("Enter your city.");
    if (out.state.length < 2) fail("Enter your state.");
    if (!/^[1-9][0-9]{5}$/.test(out.pincode)) fail("Enter a valid 6-digit PIN code.");
    return out;
}

router.post("/orders", auth, (req, res) => {
    const b = req.body ?? {};
    const ship = validateShipping(b.shipping);
    const priced = priceCart(b.items, b.coupon);

    if (priced.issues.length) {
        fail(priced.issues[0].message, 409, { issues: priced.issues });
    }
    if (text(b.coupon, 30) && priced.couponError) fail(priced.couponError);

    const create = db.transaction(() => {
        const dec = db.prepare("UPDATE products SET stock = stock - ? WHERE id = ? AND active = 1 AND stock >= ?");
        for (const l of priced.items) {
            if (dec.run(l.quantity, l.id, l.quantity).changes === 0) {
                fail(`Sorry, "${l.name}" just went out of stock.`, 409);
            }
        }
        const orderId = db
            .prepare(
                `INSERT INTO orders (user_id, subtotal, discount, shipping, total, coupon_code, payment_method,
                                     ship_name, ship_phone, ship_address, ship_city, ship_state, ship_pincode)
                 VALUES (?, ?, ?, ?, ?, ?, 'COD', ?, ?, ?, ?, ?, ?)`
            )
            .run(
                req.user.id, priced.subtotal, priced.discount, priced.shipping, priced.total,
                priced.coupon ? priced.coupon.code : null,
                ship.name, ship.phone, ship.address, ship.city, ship.state, ship.pincode
            ).lastInsertRowid;

        const addItem = db.prepare(
            "INSERT INTO order_items (order_id, product_id, name, image, size, price, quantity) VALUES (?, ?, ?, ?, ?, ?, ?)"
        );
        for (const l of priced.items) addItem.run(orderId, l.id, l.name, l.image, l.size, l.price, l.quantity);
        return orderId;
    });

    res.status(201).json({ order: getOrder(create()) });
});

router.get("/orders", auth, (req, res) => {
    const rows = db.prepare("SELECT id FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 100").all(req.user.id);
    res.json({ orders: rows.map((r) => getOrder(r.id)) });
});

router.get("/orders/:id", auth, (req, res) => {
    const order = getOrder(toInt(req.params.id, 0));
    if (!order || (order.user_id !== req.user.id && req.user.role !== "admin")) fail("Order not found.", 404);
    res.json({ order });
});

function changeStatus(orderId, next) {
    db.transaction(() => {
        const o = db.prepare("SELECT id, status FROM orders WHERE id = ?").get(orderId);
        if (!o) fail("Order not found.", 404);
        if (o.status === next) return;
        if (o.status === "Cancelled") fail("A cancelled order can't be reopened.", 409);
        if (o.status === "Delivered") fail("A delivered order can't be changed.", 409);
        if (next === "Cancelled") {
            const items = db.prepare("SELECT product_id, quantity FROM order_items WHERE order_id = ?").all(orderId);
            const restock = db.prepare("UPDATE products SET stock = stock + ? WHERE id = ?");
            for (const i of items) restock.run(i.quantity, i.product_id);
        }
        db.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").run(next, orderId);
    })();
}

router.post("/orders/:id/cancel", auth, (req, res) => {
    const id = toInt(req.params.id, 0);
    const order = db.prepare("SELECT user_id, status FROM orders WHERE id = ?").get(id);
    if (!order || order.user_id !== req.user.id) fail("Order not found.", 404);
    if (order.status !== "Pending") fail("Only orders that are still Pending can be cancelled.", 409);
    changeStatus(id, "Cancelled");
    res.json({ order: getOrder(id) });
});

// ----------------------------- ADMIN ---------------------------------------

router.get("/admin/stats", requireAdmin, (req, res) => {
    const one = (sql, ...p) => db.prepare(sql).get(...p);
    const byStatus = {};
    for (const s of STATUSES) byStatus[s] = 0;
    for (const r of db.prepare("SELECT status, COUNT(*) AS c FROM orders GROUP BY status").all()) byStatus[r.status] = r.c;

    res.json({
        revenue: round2(one("SELECT COALESCE(SUM(total), 0) AS v FROM orders WHERE status != 'Cancelled'").v),
        orders: one("SELECT COUNT(*) AS v FROM orders").v,
        customers: one("SELECT COUNT(*) AS v FROM users WHERE role = 'customer'").v,
        products: one("SELECT COUNT(*) AS v FROM products WHERE active = 1").v,
        byStatus,
        lowStock: db
            .prepare("SELECT id, name, image, stock FROM products WHERE active = 1 AND stock <= 5 ORDER BY stock, id LIMIT 10")
            .all(),
        recentOrders: db
            .prepare(
                `SELECT o.id, o.status, o.total, o.created_at, u.name AS customer
                 FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.id DESC LIMIT 8`
            )
            .all()
    });
});

// ---- products ----

function validateProduct(src) {
    const name = text(src.name, 120);
    if (name.length < 2) fail("Product name must be at least 2 characters.");

    const price = Number(src.price);
    if (!Number.isFinite(price) || price <= 0 || price > 10000000) fail("Enter a valid price greater than 0.");

    const stock = Number(src.stock);
    if (!Number.isInteger(stock) || stock < 0 || stock > 1000000) fail("Stock must be a whole number (0 or more).");

    const image = text(src.image, 300);
    if (!IMG_RE.test(image) || image.includes("..")) {
        fail("Image must be a path like img/products/f1.jpg or an https:// URL.");
    }

    let sizes = Array.isArray(src.sizes) ? src.sizes.join(",") : src.sizes;
    sizes = text(typeof sizes === "string" ? sizes : "", 200)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    if (sizes.length > 12 || sizes.some((s) => s.length > 12)) fail("Use up to 12 sizes, each 12 characters or fewer.");

    const rating = Number(src.rating ?? 5);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail("Rating must be between 1 and 5.");

    return {
        name,
        brand: text(src.brand, 60),
        category: text(src.category, 50) || "General",
        description: text(src.description, 2000),
        price: round2(price),
        stock,
        image,
        sizes: sizes.join(","),
        rating,
        featured: flag(src.featured),
        active: src.active === undefined ? 1 : flag(src.active)
    };
}

router.get("/admin/products", requireAdmin, (req, res) => {
    res.json(searchProducts({ ...req.query, limit: req.query.limit || 100 }, { includeInactive: true }));
});

router.post("/admin/products", requireAdmin, (req, res) => {
    const p = validateProduct(req.body ?? {});
    const id = db
        .prepare(
            `INSERT INTO products (name, brand, category, description, price, stock, image, sizes, rating, featured, active)
             VALUES (@name, @brand, @category, @description, @price, @stock, @image, @sizes, @rating, @featured, @active)`
        )
        .run(p).lastInsertRowid;
    res.status(201).json({ product: mapProduct(db.prepare("SELECT * FROM products WHERE id = ?").get(id)) });
});

router.put("/admin/products/:id", requireAdmin, (req, res) => {
    const id = toInt(req.params.id, 0);
    const cur = db.prepare("SELECT * FROM products WHERE id = ?").get(id);
    if (!cur) fail("Product not found.", 404);
    const p = validateProduct({ ...mapProduct(cur), ...(req.body ?? {}) });
    db.prepare(
        `UPDATE products SET name=@name, brand=@brand, category=@category, description=@description, price=@price,
                stock=@stock, image=@image, sizes=@sizes, rating=@rating, featured=@featured, active=@active
         WHERE id=@id`
    ).run({ ...p, id });
    res.json({ product: mapProduct(db.prepare("SELECT * FROM products WHERE id = ?").get(id)) });
});

// Products that appear in past orders are never deleted - they are hidden instead.
router.delete("/admin/products/:id", requireAdmin, (req, res) => {
    const id = toInt(req.params.id, 0);
    if (!db.prepare("SELECT 1 FROM products WHERE id = ?").get(id)) fail("Product not found.", 404);
    db.prepare("UPDATE products SET active = 0 WHERE id = ?").run(id);
    res.json({ ok: true });
});

// ---- orders ----

router.get("/admin/orders", requireAdmin, (req, res) => {
    const status = text(req.query.status, 20);
    const q = text(req.query.q, 80);
    const where = [];
    const params = [];
    if (STATUSES.includes(status)) {
        where.push("o.status = ?");
        params.push(status);
    }
    if (q) {
        const like = "%" + q.replace(/[\\%_]/g, "\\$&") + "%";
        where.push("(CAST(o.id AS TEXT) = ? OR u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')");
        params.push(q.replace(/^elv-0*/i, ""), like, like);
    }
    const clause = where.length ? "WHERE " + where.join(" AND ") : "";
    const rows = db
        .prepare(
            `SELECT o.id, o.status, o.total, o.created_at, o.payment_method,
                    u.name AS customer, u.email AS customer_email,
                    (SELECT COALESCE(SUM(quantity), 0) FROM order_items WHERE order_id = o.id) AS item_count
             FROM orders o JOIN users u ON u.id = o.user_id ${clause}
             ORDER BY o.id DESC LIMIT 200`
        )
        .all(...params);
    res.json({ orders: rows, statuses: STATUSES });
});

router.get("/admin/orders/:id", requireAdmin, (req, res) => {
    const order = getOrder(toInt(req.params.id, 0));
    if (!order) fail("Order not found.", 404);
    order.customer = db.prepare("SELECT id, name, email, phone FROM users WHERE id = ?").get(order.user_id);
    res.json({ order });
});

router.put("/admin/orders/:id/status", requireAdmin, (req, res) => {
    const id = toInt(req.params.id, 0);
    const status = text((req.body ?? {}).status, 20);
    if (!STATUSES.includes(status)) fail("Invalid status.");
    changeStatus(id, status);
    res.json({ order: getOrder(id) });
});

// ---- users ----

router.get("/admin/users", requireAdmin, (req, res) => {
    const users = db
        .prepare(
            `SELECT u.id, u.name, u.email, u.phone, u.role, u.active, u.created_at,
                    (SELECT COUNT(*) FROM orders WHERE user_id = u.id) AS order_count
             FROM users u ORDER BY u.id DESC LIMIT 500`
        )
        .all();
    res.json({ users });
});

router.put("/admin/users/:id", requireAdmin, (req, res) => {
    const id = toInt(req.params.id, 0);
    if (id === req.user.id) fail("You can't change your own role or status.", 409);
    const cur = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    if (!cur) fail("User not found.", 404);
    const b = req.body ?? {};
    const role = b.role === undefined ? cur.role : b.role;
    if (!["customer", "admin"].includes(role)) fail("Invalid role.");
    const active = b.active === undefined ? cur.active : flag(b.active);
    db.prepare("UPDATE users SET role = ?, active = ? WHERE id = ?").run(role, active, id);
    res.json({ user: publicUser(db.prepare("SELECT * FROM users WHERE id = ?").get(id)) });
});

// ----------------------------- fallbacks -----------------------------------

router.use((req, res) => res.status(404).json({ error: "Not found." }));

router.use((err, req, res, next) => {
    if (err instanceof HttpError) {
        return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
    }
    if (err && err.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON body." });
    if (err && err.type === "entity.too.large") return res.status(413).json({ error: "Request too large." });
    console.error(err);
    res.status(500).json({ error: "Something went wrong. Please try again." });
});

module.exports = router;
