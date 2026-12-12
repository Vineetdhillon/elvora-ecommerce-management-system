/* =====================================================
   store.js - front-end logic for the store features:
   login / register / account, products from the database,
   search, cart, checkout and orders.
   It leaves the existing HTML/CSS design untouched: it only
   fills the existing containers with the same markup.
   ===================================================== */
(function () {
  "use strict";

  // ---------- config & tiny helpers ----------

  // Same API address your chatbot already uses (script.js -> localhost:3000)
  const API =
    location.protocol.startsWith("http") && location.port === "3000" ? "" : "http://localhost:3000";

  const TOKEN_KEY = "elvora_token";
  const USER_KEY = "elvora_user";
  const CART_KEY = "elvora_cart";
  const COUPON_KEY = "elvora_coupon";

  const PAGE = (location.pathname.split("/").pop() || "index.html").toLowerCase();

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const money = (n) => {
    n = Number(n) || 0;
    return "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  };

  const orderNo = (id) => "ELV-" + String(id).padStart(6, "0");

  const fmtDate = (s) => {
    if (!s) return "";
    const d = new Date(String(s).replace(" ", "T") + "Z"); // SQLite stores UTC
    return isNaN(d) ? s : d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  };

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
  };

  // ---------- session ----------

  const getToken = () => store.get(TOKEN_KEY);
  function getUser() {
    try { return JSON.parse(store.get(USER_KEY)); } catch { return null; }
  }
  function setSession(token, user) {
    store.set(TOKEN_KEY, token);
    store.set(USER_KEY, JSON.stringify(user));
  }
  function clearSession() {
    store.del(TOKEN_KEY);
    store.del(USER_KEY);
  }

  // Only allow redirects to local .html pages (prevents open-redirects)
  function safeNext(def) {
    const n = new URLSearchParams(location.search).get("next") || "";
    return /^[A-Za-z0-9_\-]+\.html(\?[A-Za-z0-9_=&%.\-]*)?$/.test(n) ? n : def;
  }

  // ---------- API ----------

  class ApiError extends Error {
    constructor(message, status, data) {
      super(message);
      this.status = status;
      this.data = data;
    }
  }

  async function api(path, { method = "GET", body, auth = true } = {}) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const token = getToken();
    if (token && auth) headers.Authorization = "Bearer " + token;

    let res;
    try {
      res = await fetch(API + "/api" + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch {
      throw new ApiError("Can't reach the server. Start it with: node server.js", 0);
    }
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }

    if (!res.ok) {
      if (res.status === 401 && token && auth) {
        clearSession();
        buildNav();
      }
      throw new ApiError((data && data.error) || "Request failed.", res.status, data);
    }
    return data;
  }

  // ---------- UI helpers ----------

  function toast(msg, type) {
    let box = $("#toast-box");
    if (!box) {
      box = document.createElement("div");
      box.id = "toast-box";
      document.body.appendChild(box);
    }
    const t = document.createElement("div");
    t.className = "toast" + (type === "err" ? " err" : "");
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.classList.add("show"), 10);
    setTimeout(() => {
      t.classList.remove("show");
      setTimeout(() => t.remove(), 300);
    }, 3400);
  }

  function showMsg(el, msg, kind) {
    if (!el) return;
    el.textContent = msg || "";
    el.classList.toggle("show", !!msg);
    if (kind) el.dataset.kind = kind;
  }

  function openModal(html, { wide = false, onClose } = {}) {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `<div class="modal${wide ? " wide" : ""}" role="dialog" aria-modal="true">
        <button class="x" type="button" aria-label="Close">&times;</button>
        <div class="modal-body">${html}</div></div>`;
    document.body.appendChild(overlay);
    document.body.style.overflow = "hidden";

    const close = () => {
      overlay.remove();
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
      if (onClose) onClose();
    };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    $(".x", overlay).addEventListener("click", close);
    overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });
    return { el: $(".modal-body", overlay), close };
  }

  async function busy(btn, fn) {
    if (!btn) return fn();
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Please wait...";
    try { return await fn(); }
    finally { btn.disabled = false; btn.textContent = label; }
  }

  // ---------- cart (browser storage; prices are always re-checked by the server) ----------

  function readCart() {
    try {
      const c = JSON.parse(store.get(CART_KEY));
      return Array.isArray(c) ? c.filter((i) => i && Number.isInteger(i.id) && Number.isInteger(i.qty) && i.qty > 0) : [];
    } catch { return []; }
  }
  function writeCart(c) {
    store.set(CART_KEY, JSON.stringify(c));
    updateBadge();
  }
  function addToCart(id, qty, size) {
    const cart = readCart();
    const found = cart.find((i) => i.id === id && (i.size || "") === (size || ""));
    if (found) found.qty = Math.min(99, found.qty + qty);
    else cart.push({ id, qty, size: size || "" });
    writeCart(cart);
  }
  function updateBadge() {
    const count = readCart().reduce((n, i) => n + i.qty, 0);
    $$('#navbar a[href="cart.html"]').forEach((a) => {
      const li = a.closest("li");
      let b = $(".cart-badge", li);
      if (!count) { if (b) b.remove(); return; }
      if (!b) {
        b = document.createElement("span");
        b.className = "cart-badge";
        li.appendChild(b);
      }
      b.textContent = count > 99 ? "99+" : count;
    });
  }

  // ---------- navbar / footer wiring ----------

  function buildNav() {
    const nav = $("#navbar");
    if (!nav) return;
    $$(".nav-dyn", nav).forEach((n) => n.remove());
    const cartLink = $('a[href="cart.html"]', nav);
    const cartLi = cartLink && cartLink.closest("li");
    const user = getUser();

    const make = (href, label) => {
      const li = document.createElement("li");
      li.className = "nav-dyn";
      const a = document.createElement("a");
      a.href = href;
      a.textContent = label;
      if (PAGE === href) a.classList.add("active");
      li.appendChild(a);
      return li;
    };

    const items = user
      ? [...(user.role === "admin" ? [make("admin.html", "Admin")] : []), make("account.html", "Account")]
      : [make("login.html", "Login")];
    items.forEach((li) => nav.insertBefore(li, cartLi || null));
    updateBadge();
  }

  function wireFooter() {
    const user = getUser();
    const map = {
      "about us": "about.html",
      "contact us": "contact.html",
      "sign in": user ? "account.html" : "login.html",
      "view cart": "cart.html",
      "track my order": user ? "account.html" : "login.html?next=account.html"
    };
    $$("footer a").forEach((a) => {
      const key = a.textContent.trim().toLowerCase();
      if (map[key] && a.getAttribute("href") === "#") a.setAttribute("href", map[key]);
      if (key === "sign in" && user) a.textContent = "My Account";
    });
  }

  function wireButtons() {
    if (PAGE !== "index.html") return;
    $$("#hero button, #banner button, #sm-banner button").forEach((b) =>
      b.addEventListener("click", () => (location.href = "shop.html"))
    );
  }

  // Keeps the stored user (role etc.) in sync with the server
  async function refreshSession() {
    if (!getToken()) return;
    try {
      const { user } = await api("/auth/me");
      setSession(getToken(), user);
      buildNav();
    } catch { /* offline or expired: api() already handled 401 */ }
  }

  // ---------- product cards ----------

  const PRODUCTS = new Map();

  const stars = (n) => '<i class="fas fa-star"></i>'.repeat(Math.min(5, Math.max(1, n | 0)));

  function cardHTML(p) {
    PRODUCTS.set(p.id, p);
    const out = p.stock < 1;
    return `<div class="pro${out ? " sold-out" : ""}" data-id="${p.id}">
        <img src="${esc(p.image)}" alt="${esc(p.name)}">
        ${out ? '<span class="stock-tag">Out of stock</span>' : ""}
        <div class="des">
            <span>${esc(p.brand)}</span>
            <h5>${esc(p.name)}</h5>
            <div class="star">${stars(p.rating)}</div>
            <h4>${money(p.price)}</h4>
        </div>
        <a href="#"><i class="fas fa-shopping-cart cart"></i></a>
    </div>`;
  }

  // Capture phase so it runs before the older handlers in script.js
  document.addEventListener(
    "click",
    (e) => {
      const cartBtn = e.target.closest(".cart");
      if (cartBtn) {
        e.preventDefault();
        e.stopPropagation();
        const card = cartBtn.closest(".pro");
        const id = card && parseInt(card.dataset.id, 10);
        const p = id && PRODUCTS.get(id);
        if (!p) { toast("Products aren't loaded - start the server (node server.js) and refresh.", "err"); return; }
        if (p.stock < 1) { toast("Sorry, this item is out of stock.", "err"); return; }
        if (p.sizes.length) {
          toast("Please choose a size first.");
          setTimeout(() => (location.href = "sproduct.html?id=" + p.id), 700);
          return;
        }
        addToCart(p.id, 1, "");
        toast("Added to cart");
        return;
      }
      const card = e.target.closest("#product1 .pro[data-id]");
      if (card && !e.target.closest("a")) location.href = "sproduct.html?id=" + card.dataset.id;
    },
    true
  );

  // ---------- home page ----------

  async function initHome() {
    const grids = $$("#product1 .pro-container");
    if (grids.length < 2) return;
    try {
      const [feat, fresh] = await Promise.all([
        api("/products?featured=1&limit=8&sort=id", { auth: false }),
        api("/products?featured=0&limit=8&sort=id", { auth: false })
      ]);
      if (feat.products.length) grids[0].innerHTML = feat.products.map(cardHTML).join("");
      if (fresh.products.length) grids[1].innerHTML = fresh.products.map(cardHTML).join("");
    } catch (e) {
      console.warn("[store] using static products:", e.message);
    }
  }

  // ---------- shop page (search / filter / sort / pagination) ----------

  async function initShop() {
    const section = $("#product1");
    if (!section) return;
    const grids = $$(".pro-container", section);
    const grid = grids[0];
    if (!grid) return;

    const params = new URLSearchParams(location.search);
    const state = {
      q: params.get("q") || "",
      category: params.get("category") || "",
      sort: params.get("sort") || "default",
      page: parseInt(params.get("page"), 10) || 1
    };

    const tools = document.createElement("section");
    tools.id = "shop-tools";
    tools.className = "section-p1";
    tools.innerHTML = `
      <form id="shop-search" role="search">
        <input type="search" id="shop-q" placeholder="Search products..." maxlength="80" value="${esc(state.q)}">
        <select id="shop-cat"><option value="">All categories</option></select>
        <select id="shop-sort">
          <option value="default">Featured</option>
          <option value="newest">Newest</option>
          <option value="price_asc">Price: low to high</option>
          <option value="price_desc">Price: high to low</option>
          <option value="name">Name: A to Z</option>
        </select>
        <button class="normal" type="submit">Search</button>
      </form>
      <p id="shop-count"></p>`;
    section.parentNode.insertBefore(tools, section);

    const qEl = $("#shop-q"), catEl = $("#shop-cat"), sortEl = $("#shop-sort");
    sortEl.value = state.sort;

    try {
      const { categories } = await api("/categories", { auth: false });
      catEl.innerHTML =
        '<option value="">All categories</option>' +
        categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
      catEl.value = state.category;
    } catch { /* server offline: static products stay */ }

    let seq = 0;
    async function load() {
      const my = ++seq;
      const qs = new URLSearchParams({ limit: "8", page: String(state.page), sort: state.sort });
      if (state.q) qs.set("q", state.q);
      if (state.category) qs.set("category", state.category);
      let data;
      try {
        data = await api("/products?" + qs, { auth: false });
      } catch (e) {
        console.warn("[store] using static products:", e.message);
        $("#shop-count").textContent = "";
        return;
      }
      if (my !== seq) return; // a newer search is running
      state.page = data.page;

      grids.slice(1).forEach((g) => g.remove()); // everything goes into the first grid
      grid.innerHTML = data.products.length
        ? data.products.map(cardHTML).join("")
        : '<p class="empty-note">No products match your search.</p>';
      $("#shop-count").textContent = data.total
        ? `${data.total} product${data.total === 1 ? "" : "s"} found`
        : "";

      const pg = $("#pagination");
      if (pg) {
        pg.innerHTML =
          data.pages > 1
            ? Array.from({ length: data.pages }, (_, i) => i + 1)
                .map((n) => `<a href="#" data-page="${n}"${n === data.page ? ' class="current"' : ""}>${n}</a>`)
                .join(" ") +
              (data.page < data.pages
                ? ` <a href="#" data-page="${data.page + 1}"><i class="fas fa-arrow-right"></i></a>`
                : "")
            : "";
      }

      const url = new URLSearchParams();
      if (state.q) url.set("q", state.q);
      if (state.category) url.set("category", state.category);
      if (state.sort !== "default") url.set("sort", state.sort);
      if (state.page > 1) url.set("page", state.page);
      history.replaceState(null, "", location.pathname + (url.toString() ? "?" + url : ""));
    }

    function apply() {
      state.q = qEl.value.trim();
      state.category = catEl.value;
      state.sort = sortEl.value;
      state.page = 1;
      load();
    }

    let timer;
    qEl.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(apply, 300); });
    catEl.addEventListener("change", apply);
    sortEl.addEventListener("change", apply);
    $("#shop-search").addEventListener("submit", (e) => { e.preventDefault(); apply(); });

    const pg = $("#pagination");
    if (pg) {
      pg.addEventListener("click", (e) => {
        const a = e.target.closest("a[data-page]");
        if (!a) { e.preventDefault(); return; }
        e.preventDefault();
        state.page = parseInt(a.dataset.page, 10);
        load().then(() => tools.scrollIntoView({ behavior: "smooth" }));
      });
    }

    load();
  }

  // ---------- single product page ----------

  async function initProduct() {
    const id = parseInt(new URLSearchParams(location.search).get("id"), 10);
    if (!id) { location.replace("shop.html"); return; }

    const det = $(".single-pro-details");
    if (!det) return;
    let p;
    try {
      p = (await api("/products/" + id, { auth: false })).product;
    } catch (e) {
      toast(e.status === 404 ? "That product could not be found." : e.message, "err");
      if (e.status === 404) setTimeout(() => location.replace("shop.html"), 1500);
      return;
    }

    document.title = p.name + " - Ecommerce";
    const img = $("#mainimg");
    img.src = p.image;
    img.alt = p.name;
    $("h6", det).textContent = "Home/" + p.category;
    $("h4", det).textContent = p.name;
    $("h2", det).textContent = "₹" + p.price.toFixed(2);
    $("span", det).textContent = p.description;

    const sel = $("select", det);
    const qty = $('input[type="number"]', det);
    const btn = $("button.normal", det);

    if (p.sizes.length) {
      sel.innerHTML = '<option value="">Select Size</option>' + p.sizes.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("");
    } else {
      sel.style.display = "none";
    }

    qty.min = 1;
    qty.max = Math.max(1, Math.min(p.stock, 99));
    qty.value = 1;

    const note = document.createElement("p");
    note.className = "stock-note" + (p.stock < 1 ? " out" : p.stock <= 5 ? " low" : "");
    note.textContent = p.stock < 1 ? "Out of stock" : p.stock <= 5 ? `Only ${p.stock} left in stock` : "In stock";
    btn.insertAdjacentElement("afterend", note);
    if (p.stock < 1) { btn.disabled = true; btn.textContent = "Out of stock"; }

    btn.addEventListener("click", () => {
      const size = p.sizes.length ? sel.value : "";
      if (p.sizes.length && !size) return toast("Please select a size.", "err");
      let q = parseInt(qty.value, 10) || 1;
      q = Math.max(1, Math.min(q, p.stock));
      qty.value = q;
      addToCart(p.id, q, size);
      toast("Added to cart");
    });

    // "Featured Products" strip below
    const strip = $("#product1 .pro-container");
    if (strip) {
      try {
        const { products } = await api("/products?featured=1&limit=5&sort=id", { auth: false });
        const list = products.filter((x) => x.id !== p.id).slice(0, 4);
        if (list.length) strip.innerHTML = list.map(cardHTML).join("");
      } catch { /* keep static */ }
    }
  }

  // ---------- cart page ----------

  async function initCart() {
    const tbody = $("#cart tbody");
    const totals = $("#subtotal table");
    const checkoutBtn = $("#subtotal button");
    const couponInput = $("#coupon input");
    const couponBtn = $("#coupon button");
    if (!tbody || !totals) return;

    let coupon = store.get(COUPON_KEY) || "";
    let state = null;
    if (couponInput) couponInput.value = coupon;

    const section = $("#cart");
    let issuesBox = $(".cart-issues");
    if (!issuesBox) {
      issuesBox = document.createElement("div");
      issuesBox.className = "cart-issues";
      issuesBox.style.display = "none";
      section.insertBefore(issuesBox, section.firstChild);
    }

    function renderEmpty() {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Your cart is empty. <a href="shop.html" style="color:#088178;font-weight:700">Continue shopping</a></td></tr>';
      totals.innerHTML = `<tr><td>Cart Subtotal</td><td>₹0</td></tr>
        <tr><td>Shipping</td><td>Free</td></tr>
        <tr><td><strong>Total</strong></td><td><strong>₹0</strong></td></tr>`;
      issuesBox.style.display = "none";
      if (checkoutBtn) checkoutBtn.disabled = true;
    }

    async function refresh() {
      const cart = readCart();
      if (!cart.length) { state = null; renderEmpty(); return; }
      try {
        state = await api("/cart/validate", { method: "POST", body: { items: cart, coupon }, auth: false });
      } catch (e) {
        toast(e.message, "err");
        return;
      }

      // drop products that no longer exist / invalid sizes
      const gone = state.issues.filter((i) => i.remove);
      if (gone.length) {
        writeCart(readCart().filter((c) => !gone.some((g) => g.id === c.id && (g.size || "") === (c.size || ""))));
        toast(gone[0].message, "err");
        return refresh();
      }
      if (state.couponError && coupon) {
        coupon = "";
        store.del(COUPON_KEY);
        if (couponInput) couponInput.value = "";
        toast(state.couponError, "err");
      }
      render();
    }

    function render() {
      if (!state.items.length) { renderEmpty(); return; }
      tbody.innerHTML = state.items
        .map((l) => {
          const short = l.quantity > l.stock;
          return `<tr data-id="${l.id}" data-size="${esc(l.size)}">
            <td><a href="#" class="rm" aria-label="Remove"><i class="fas fa-times-circle"></i></a></td>
            <td><img src="${esc(l.image)}" alt=""></td>
            <td>${esc(l.name)}${l.size ? `<br><small>Size: ${esc(l.size)}</small>` : ""}${
              short ? `<span class="cart-note">${l.stock < 1 ? "Out of stock" : "Only " + l.stock + " left"}</span>` : ""
            }</td>
            <td>${money(l.price)}</td>
            <td><input type="number" min="1" max="99" value="${l.quantity}"></td>
            <td>${money(l.subtotal)}</td>
          </tr>`;
        })
        .join("");

      totals.innerHTML =
        `<tr><td>Cart Subtotal</td><td>${money(state.subtotal)}</td></tr>` +
        (state.coupon
          ? `<tr><td>Discount (${esc(state.coupon.code)} - ${state.coupon.percent}%)</td><td>-${money(state.discount)}</td></tr>`
          : "") +
        `<tr><td>Shipping</td><td>Free</td></tr>
         <tr><td><strong>Total</strong></td><td><strong>${money(state.total)}</strong></td></tr>`;

      if (state.issues.length) {
        issuesBox.innerHTML = state.issues.map((i) => esc(i.message)).join("<br>");
        issuesBox.style.display = "block";
      } else {
        issuesBox.style.display = "none";
      }
      if (checkoutBtn) checkoutBtn.disabled = state.issues.length > 0;
    }

    tbody.addEventListener("click", (e) => {
      const rm = e.target.closest(".rm");
      if (!rm) return;
      e.preventDefault();
      const tr = rm.closest("tr");
      const id = parseInt(tr.dataset.id, 10), size = tr.dataset.size || "";
      writeCart(readCart().filter((c) => !(c.id === id && (c.size || "") === size)));
      refresh();
    });

    tbody.addEventListener("change", (e) => {
      if (!e.target.matches('input[type="number"]')) return;
      const tr = e.target.closest("tr");
      const id = parseInt(tr.dataset.id, 10), size = tr.dataset.size || "";
      const q = Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1));
      writeCart(readCart().map((c) => (c.id === id && (c.size || "") === size ? { ...c, qty: q } : c)));
      refresh();
    });

    if (couponBtn) {
      couponBtn.addEventListener("click", async () => {
        const code = (couponInput.value || "").trim().toUpperCase();
        if (!code) { toast("Enter a coupon code.", "err"); return; }
        if (!readCart().length) { toast("Your cart is empty.", "err"); return; }
        coupon = code;
        try {
          const res = await api("/cart/validate", { method: "POST", body: { items: readCart(), coupon }, auth: false });
          if (res.couponError) {
            toast(res.couponError, "err");
            coupon = "";
            store.del(COUPON_KEY);
            return;
          }
          store.set(COUPON_KEY, coupon);
          toast(`Coupon ${coupon} applied`);
          refresh();
        } catch (e) {
          toast(e.message, "err");
        }
      });
    }

    if (checkoutBtn) {
      checkoutBtn.addEventListener("click", () => {
        if (!state || !state.items.length) return toast("Your cart is empty.", "err");
        if (state.issues.length) return toast(state.issues[0].message, "err");
        if (!getToken()) {
          toast("Please log in to checkout.");
          setTimeout(() => (location.href = "login.html?next=cart.html"), 700);
          return;
        }
        openCheckout(state, coupon, () => {
          writeCart([]);
          store.del(COUPON_KEY);
          coupon = "";
          if (couponInput) couponInput.value = "";
          refresh();
        });
      });
    }

    refresh();
  }

  async function openCheckout(state, coupon, onPlaced) {
    const user = getUser() || {};
    const m = openModal(`
      <h3>Checkout</h3>
      <div class="sum-box"><span>${state.items.reduce((n, i) => n + i.quantity, 0)} item(s) &middot; Cash on Delivery</span><strong>${money(state.total)}</strong></div>
      <div class="form-error" id="co-error"></div>
      <form id="co-form" novalidate>
        <div class="field-row">
          <div class="field"><label for="co-name">Full name</label><input id="co-name" maxlength="80" value="${esc(user.name || "")}"></div>
          <div class="field"><label for="co-phone">Phone</label><input id="co-phone" maxlength="15" inputmode="tel" value="${esc(user.phone || "")}"></div>
        </div>
        <div class="field"><label for="co-address">Address</label><textarea id="co-address" maxlength="300" placeholder="House no., street, area"></textarea></div>
        <div class="field-row">
          <div class="field"><label for="co-city">City</label><input id="co-city" maxlength="60"></div>
          <div class="field"><label for="co-state">State</label><input id="co-state" maxlength="60"></div>
          <div class="field"><label for="co-pin">PIN code</label><input id="co-pin" maxlength="6" inputmode="numeric"></div>
        </div>
        <div class="modal-actions">
          <button type="button" class="normal btn-ghost" id="co-cancel">Cancel</button>
          <button type="submit" class="normal btn-green" id="co-place">Place order</button>
        </div>
      </form>`);

    // Pre-fill with the address from the last order, if any
    api("/orders").then(({ orders }) => {
      const o = orders[0];
      if (!o) return;
      const set = (id, v) => { const el = $(id, m.el); if (el && !el.value) el.value = v; };
      set("#co-name", o.ship_name); set("#co-phone", o.ship_phone); set("#co-address", o.ship_address);
      set("#co-city", o.ship_city); set("#co-state", o.ship_state); set("#co-pin", o.ship_pincode);
    }).catch(() => {});

    $("#co-cancel", m.el).addEventListener("click", m.close);
    $("#co-form", m.el).addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = $("#co-error", m.el);
      showMsg(err, "");
      const shipping = {
        name: $("#co-name", m.el).value, phone: $("#co-phone", m.el).value,
        address: $("#co-address", m.el).value, city: $("#co-city", m.el).value,
        state: $("#co-state", m.el).value, pincode: $("#co-pin", m.el).value
      };
      try {
        const { order } = await busy($("#co-place", m.el), () =>
          api("/orders", { method: "POST", body: { items: readCart(), coupon, shipping, payment: "COD" } })
        );
        onPlaced();
        m.el.innerHTML = `<div class="success-box">
            <div class="tick"><i class="fas fa-check"></i></div>
            <h3>Order placed!</h3>
            <p>Thank you. Your order <strong>${orderNo(order.id)}</strong> for <strong>${money(order.total)}</strong> has been received.<br>Pay in cash when it is delivered.</p>
            <div class="modal-actions">
              <button class="normal btn-ghost" id="co-more">Continue shopping</button>
              <button class="normal btn-green" id="co-view">View my orders</button>
            </div></div>`;
        $("#co-more", m.el).addEventListener("click", () => (location.href = "shop.html"));
        $("#co-view", m.el).addEventListener("click", () => (location.href = "account.html"));
      } catch (ex) {
        if (ex.status === 401) { location.href = "login.html?next=cart.html"; return; }
        showMsg(err, ex.message);
        if (ex.status === 409) { toast(ex.message, "err"); setTimeout(() => location.reload(), 1200); }
      }
    });
  }

  // ---------- login / register ----------

  function initLogin() {
    if (getToken() && getUser()) { location.replace(safeNext("account.html")); return; }
    const form = $("#login-form");
    if (!form) return;
    const err = $("#form-error");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      showMsg(err, "");
      try {
        const { token, user } = await busy($("button[type=submit]", form), () =>
          api("/auth/login", {
            method: "POST", auth: false,
            body: { email: $("#login-email").value, password: $("#login-password").value }
          })
        );
        setSession(token, user);
        location.href = safeNext(user.role === "admin" ? "admin.html" : "account.html");
      } catch (ex) {
        showMsg(err, ex.message);
      }
    });
  }

  function initRegister() {
    if (getToken() && getUser()) { location.replace("account.html"); return; }
    const form = $("#register-form");
    if (!form) return;
    const err = $("#form-error");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      showMsg(err, "");
      const password = $("#reg-password").value;
      if (password !== $("#reg-confirm").value) return showMsg(err, "Passwords do not match.");
      try {
        const { token, user } = await busy($("button[type=submit]", form), () =>
          api("/auth/register", {
            method: "POST", auth: false,
            body: {
              name: $("#reg-name").value, email: $("#reg-email").value,
              phone: $("#reg-phone").value, password
            }
          })
        );
        setSession(token, user);
        location.href = safeNext("account.html");
      } catch (ex) {
        showMsg(err, ex.message);
      }
    });
  }

  // ---------- account ----------

  async function initAccount() {
    const root = $("#account-root");
    if (!root) return;
    if (!getToken()) { location.replace("login.html?next=account.html"); return; }

    let user;
    try {
      user = (await api("/auth/me")).user;
      setSession(getToken(), user);
      buildNav();
    } catch (e) {
      if (e.status === 401) { location.replace("login.html?next=account.html"); return; }
      root.innerHTML = `<div class="empty-box">${esc(e.message)}</div>`;
      return;
    }

    root.innerHTML = `
      <div class="account-head">
        <div><h3>Hello, ${esc(user.name)}</h3><p>${esc(user.email)}</p></div>
        <button class="normal btn-ghost btn-sm" id="logout-btn" type="button">Log out</button>
      </div>
      <div class="tabs" role="tablist">
        <button type="button" data-tab="orders" class="active">My Orders</button>
        <button type="button" data-tab="profile">Profile</button>
        <button type="button" data-tab="password">Password</button>
        ${user.role === "admin" ? '<span class="spacer"></span><button type="button" data-href="admin.html">Admin dashboard &rarr;</button>' : ""}
      </div>
      <div id="tab-orders"></div>
      <div id="tab-profile" class="panel" style="display:none">
        <div class="form-ok" id="profile-ok"></div><div class="form-error" id="profile-err"></div>
        <form id="profile-form" novalidate>
          <div class="field"><label for="pf-name">Name</label><input id="pf-name" maxlength="80" value="${esc(user.name)}"></div>
          <div class="field"><label for="pf-email">Email</label><input id="pf-email" value="${esc(user.email)}" readonly></div>
          <div class="field"><label for="pf-phone">Phone</label><input id="pf-phone" maxlength="15" value="${esc(user.phone)}"></div>
          <button type="submit" class="normal btn-green">Save changes</button>
        </form>
      </div>
      <div id="tab-password" class="panel" style="display:none">
        <div class="form-ok" id="pw-ok"></div><div class="form-error" id="pw-err"></div>
        <form id="pw-form" novalidate>
          <div class="field"><label for="pw-cur">Current password</label><input id="pw-cur" type="password" autocomplete="current-password"></div>
          <div class="field"><label for="pw-new">New password</label><input id="pw-new" type="password" autocomplete="new-password"></div>
          <div class="field"><label for="pw-conf">Confirm new password</label><input id="pw-conf" type="password" autocomplete="new-password"></div>
          <button type="submit" class="normal btn-green">Update password</button>
        </form>
      </div>`;

    $("#logout-btn").addEventListener("click", () => { clearSession(); location.href = "index.html"; });

    $$(".tabs button", root).forEach((b) =>
      b.addEventListener("click", () => {
        if (b.dataset.href) { location.href = b.dataset.href; return; }
        $$(".tabs button[data-tab]", root).forEach((x) => x.classList.toggle("active", x === b));
        ["orders", "profile", "password"].forEach((t) => {
          $("#tab-" + t).style.display = t === b.dataset.tab ? "" : "none";
        });
      })
    );

    $("#profile-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      showMsg($("#profile-ok"), ""); showMsg($("#profile-err"), "");
      try {
        const res = await busy($("button", e.target), () =>
          api("/auth/me", { method: "PUT", body: { name: $("#pf-name").value, phone: $("#pf-phone").value } })
        );
        setSession(getToken(), res.user);
        showMsg($("#profile-ok"), "Profile updated.");
      } catch (ex) { showMsg($("#profile-err"), ex.message); }
    });

    $("#pw-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      showMsg($("#pw-ok"), ""); showMsg($("#pw-err"), "");
      if ($("#pw-new").value !== $("#pw-conf").value) return showMsg($("#pw-err"), "New passwords do not match.");
      try {
        await busy($("button", e.target), () =>
          api("/auth/password", { method: "PUT", body: { current: $("#pw-cur").value, password: $("#pw-new").value } })
        );
        e.target.reset();
        showMsg($("#pw-ok"), "Password updated.");
      } catch (ex) { showMsg($("#pw-err"), ex.message); }
    });

    loadOrders();
  }

  async function loadOrders() {
    const box = $("#tab-orders");
    box.innerHTML = '<div class="empty-box">Loading your orders...</div>';
    let orders;
    try {
      orders = (await api("/orders")).orders;
    } catch (e) {
      box.innerHTML = `<div class="empty-box">${esc(e.message)}</div>`;
      return;
    }
    if (!orders.length) {
      box.innerHTML = '<div class="empty-box">You haven\'t placed any orders yet.<br><br><a href="shop.html">Start shopping &rarr;</a></div>';
      return;
    }

    box.innerHTML = orders
      .map(
        (o) => `<div class="order-card" data-id="${o.id}">
        <div class="order-top">
          <div><strong>Order ${orderNo(o.id)}</strong><small>Placed ${esc(fmtDate(o.created_at))}</small></div>
          <div><span class="status ${esc(o.status)}">${esc(o.status)}</span></div>
        </div>
        ${o.items
          .map(
            (i) => `<div class="order-line">
              <img src="${esc(i.image)}" alt="">
              <div class="grow">${esc(i.name)}<small>${i.size ? "Size: " + esc(i.size) + " &middot; " : ""}Qty ${i.quantity} &times; ${money(i.price)}</small></div>
              <div>${money(i.price * i.quantity)}</div></div>`
          )
          .join("")}
        <div class="order-bottom">
          <address><strong>Deliver to</strong><br>${esc(o.ship_name)}, ${esc(o.ship_phone)}<br>${esc(o.ship_address)}, ${esc(o.ship_city)}, ${esc(o.ship_state)} ${esc(o.ship_pincode)}</address>
          <div class="sum">
            Subtotal ${money(o.subtotal)}<br>
            ${o.discount ? `Discount (${esc(o.coupon_code)}) -${money(o.discount)}<br>` : ""}
            Shipping Free<br>Total <b>${money(o.total)}</b>
            ${o.status === "Pending" ? '<br><br><button class="normal btn-danger btn-sm cancel-order" type="button">Cancel order</button>' : ""}
          </div>
        </div></div>`
      )
      .join("");

    $$(".cancel-order", box).forEach((btn) =>
      btn.addEventListener("click", async () => {
        const id = btn.closest(".order-card").dataset.id;
        if (!confirm("Cancel this order?")) return;
        try {
          await busy(btn, () => api(`/orders/${id}/cancel`, { method: "POST" }));
          toast("Order cancelled");
          loadOrders();
        } catch (ex) { toast(ex.message, "err"); }
      })
    );
  }

  // ---------- shared with admin.js ----------

  window.Elvora = {
    api, esc, money, toast, openModal, busy, showMsg, fmtDate, orderNo,
    getUser, getToken, setSession, clearSession, PAGE
  };

  // ---------- boot ----------

  function boot() {
    buildNav();
    wireFooter();
    wireButtons();
    refreshSession();

    switch (PAGE) {
      case "index.html": initHome(); break;
      case "shop.html": initShop(); break;
      case "sproduct.html": initProduct(); break;
      case "cart.html": initCart(); break;
      case "login.html": initLogin(); break;
      case "register.html": initRegister(); break;
      case "account.html": initAccount(); break;
      default: break;
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
