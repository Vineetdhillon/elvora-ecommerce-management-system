/* =====================================================
   admin.js - Admin dashboard (dashboard, products, orders, users)
   Needs store.js (loaded first). Access is enforced by the server:
   every /api/admin/* call requires an admin login.
   ===================================================== */
(function () {
  "use strict";

  const { api, esc, money, toast, openModal, busy, showMsg, fmtDate, orderNo, getUser, getToken, setSession } = window.Elvora;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  const root = $("#admin-root");
  if (!root) return;

  const STATUSES = ["Pending", "Processing", "Shipped", "Delivered", "Cancelled"];
  const TABS = [
    ["dashboard", "Dashboard"],
    ["products", "Products"],
    ["orders", "Orders"],
    ["users", "Users"]
  ];

  function denied(msg, loginLink) {
    root.innerHTML = `<div class="empty-box">${esc(msg)}<br><br>${
      loginLink ? '<a href="login.html?next=admin.html">Log in as admin &rarr;</a>' : '<a href="index.html">Back to home</a>'
    }</div>`;
  }

  async function start() {
    if (!getToken()) return denied("Please log in with an admin account to see this page.", true);
    try {
      const { user } = await api("/auth/me");
      setSession(getToken(), user);
      if (user.role !== "admin") return denied("This page is for administrators only.");
    } catch (e) {
      return denied(e.status === 401 ? "Your session has expired." : e.message, e.status === 401);
    }

    root.innerHTML = `
      <div class="tabs" id="admin-tabs">
        ${TABS.map(([k, label]) => `<button type="button" data-tab="${k}">${label}</button>`).join("")}
      </div>
      <div id="admin-view"></div>`;

    $$("#admin-tabs button").forEach((b) => b.addEventListener("click", () => go(b.dataset.tab)));
    window.addEventListener("hashchange", () => go(location.hash.slice(1), false));
    go(location.hash.slice(1) || "dashboard", false);
  }

  const views = { dashboard, products, orders, users };

  function go(tab, setHash = true) {
    if (!views[tab]) tab = "dashboard";
    if (setHash) history.replaceState(null, "", "#" + tab);
    $$("#admin-tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    const view = $("#admin-view");
    view.innerHTML = '<div class="empty-box">Loading...</div>';
    views[tab](view).catch((e) => {
      view.innerHTML = `<div class="empty-box">${esc(e.message)}</div>`;
    });
  }

  const statusChip = (s) => `<span class="status ${esc(s)}">${esc(s)}</span>`;

  // ---------------------------------------------------------------- dashboard

  async function dashboard(view) {
    const s = await api("/admin/stats");
    view.innerHTML = `
      <div class="stats">
        <div class="stat-card"><span>Revenue</span><strong>${money(s.revenue)}</strong></div>
        <div class="stat-card"><span>Orders</span><strong>${s.orders}</strong></div>
        <div class="stat-card"><span>Pending orders</span><strong>${s.byStatus.Pending}</strong></div>
        <div class="stat-card"><span>Active products</span><strong>${s.products}</strong></div>
        <div class="stat-card"><span>Customers</span><strong>${s.customers}</strong></div>
      </div>
      <div class="admin-grid">
        <div class="admin-box">
          <h4>Recent orders</h4>
          ${
            s.recentOrders.length
              ? `<table class="data"><tbody>${s.recentOrders
                  .map(
                    (o) => `<tr><td>${orderNo(o.id)}</td><td>${esc(o.customer)}</td><td>${money(o.total)}</td><td>${statusChip(o.status)}</td></tr>`
                  )
                  .join("")}</tbody></table>`
              : '<p class="muted">No orders yet.</p>'
          }
        </div>
        <div>
          <div class="admin-box" style="margin-bottom:24px">
            <h4>Orders by status</h4>
            <div class="status-bars">${STATUSES.map((k) => `<div>${statusChip(k)}<strong>${s.byStatus[k]}</strong></div>`).join("")}</div>
          </div>
          <div class="admin-box">
            <h4>Low stock (5 or fewer)</h4>
            ${
              s.lowStock.length
                ? `<table class="data"><tbody>${s.lowStock
                    .map((p) => `<tr><td>${esc(p.name)} <span class="muted">#${p.id}</span></td><td class="${p.stock === 0 ? "zero" : "low"}">${p.stock === 0 ? "Out of stock" : p.stock + " left"}</td></tr>`)
                    .join("")}</tbody></table>`
                : '<p class="muted">All products are well stocked.</p>'
            }
          </div>
        </div>
      </div>`;
  }

  // ----------------------------------------------------------------- products

  async function products(view) {
    let list = (await api("/admin/products?limit=100&sort=newest")).products;

    view.innerHTML = `
      <div class="toolbar">
        <input type="search" id="p-filter" placeholder="Filter by name, brand or category...">
        <span class="spacer"></span>
        <button class="normal btn-green" id="p-add" type="button">+ Add product</button>
      </div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>ID</th><th></th><th>Name</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody id="p-body"></tbody></table></div>`;

    const body = $("#p-body", view);

    function draw() {
      const f = $("#p-filter", view).value.trim().toLowerCase();
      const rows = list.filter((p) => !f || [p.name, p.brand, p.category].join(" ").toLowerCase().includes(f));
      body.innerHTML = rows.length
        ? rows
            .map(
              (p) => `<tr class="${p.active ? "" : "inactive"}" data-id="${p.id}">
          <td>${p.id}</td>
          <td><img src="${esc(p.image)}" alt=""></td>
          <td><strong>${esc(p.name)}</strong><br><span class="muted">${esc(p.brand)}</span></td>
          <td>${esc(p.category)}</td>
          <td>${money(p.price)}</td>
          <td class="${p.stock === 0 ? "zero" : p.stock <= 5 ? "low" : ""}">${p.stock}</td>
          <td>${p.active ? "Visible" : "Hidden"}${p.featured ? " &middot; Featured" : ""}</td>
          <td class="actions">
            <button class="normal btn-ghost btn-sm" data-act="edit" type="button">Edit</button>
            <button class="normal btn-ghost btn-sm" data-act="toggle" type="button">${p.active ? "Hide" : "Show"}</button>
          </td></tr>`
            )
            .join("")
        : '<tr><td colspan="8" class="muted" style="text-align:center;padding:30px">No products found.</td></tr>';
    }
    draw();

    $("#p-filter", view).addEventListener("input", draw);
    $("#p-add", view).addEventListener("click", () => productForm(null, saved));

    body.addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-act]");
      if (!btn) return;
      const p = list.find((x) => x.id === parseInt(btn.closest("tr").dataset.id, 10));
      if (btn.dataset.act === "edit") return productForm(p, saved);
      try {
        const { product } = await busy(btn, () => api(`/admin/products/${p.id}`, { method: "PUT", body: { active: !p.active } }));
        saved(product);
        toast(product.active ? "Product is visible again" : "Product hidden from the shop");
      } catch (ex) { toast(ex.message, "err"); }
    });

    function saved(product) {
      const i = list.findIndex((x) => x.id === product.id);
      if (i >= 0) list[i] = product; else list.unshift(product);
      draw();
    }
  }

  function productForm(p, onSaved) {
    const isNew = !p;
    p = p || { name: "", brand: "", category: "", description: "", price: "", stock: 0, image: "img/products/", sizes: [], rating: 5, featured: false, active: true };
    const m = openModal(
      `<h3>${isNew ? "Add product" : "Edit product #" + p.id}</h3>
      <div class="form-error" id="pf-err"></div>
      <form id="pf" novalidate>
        <div class="field"><label>Name</label><input name="name" maxlength="120" value="${esc(p.name)}"></div>
        <div class="field-row">
          <div class="field"><label>Brand</label><input name="brand" maxlength="60" value="${esc(p.brand)}"></div>
          <div class="field"><label>Category</label><input name="category" maxlength="50" value="${esc(p.category)}" placeholder="e.g. T-Shirts"></div>
        </div>
        <div class="field-row">
          <div class="field"><label>Price (&#8377;)</label><input name="price" type="number" min="1" step="0.01" value="${esc(p.price)}"></div>
          <div class="field"><label>Stock</label><input name="stock" type="number" min="0" step="1" value="${esc(p.stock)}"></div>
          <div class="field"><label>Rating (1-5)</label><input name="rating" type="number" min="1" max="5" step="1" value="${esc(p.rating)}"></div>
        </div>
        <div class="field"><label>Image path or URL</label><input name="image" maxlength="300" value="${esc(p.image)}" placeholder="img/products/f1.jpg"></div>
        <div class="field"><label>Sizes (comma separated, leave empty if not needed)</label><input name="sizes" maxlength="200" value="${esc(p.sizes.join(", "))}" placeholder="Small, Medium, Large"></div>
        <div class="field"><label>Description</label><textarea name="description" maxlength="2000">${esc(p.description)}</textarea></div>
        <label class="checkbox"><input type="checkbox" name="featured" ${p.featured ? "checked" : ""}> Featured (shown under "Featured products" on the home page)</label>
        <label class="checkbox"><input type="checkbox" name="active" ${p.active ? "checked" : ""}> Visible in the shop</label>
        <div class="modal-actions">
          <button type="button" class="normal btn-ghost" id="pf-cancel">Cancel</button>
          <button type="submit" class="normal btn-green">${isNew ? "Add product" : "Save changes"}</button>
        </div>
      </form>`,
      { wide: true }
    );
    $("#pf-cancel", m.el).addEventListener("click", m.close);
    $("#pf", m.el).addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.target.elements;
      const body = {
        name: f.name.value, brand: f.brand.value, category: f.category.value,
        price: f.price.value, stock: f.stock.value, rating: f.rating.value,
        image: f.image.value, sizes: f.sizes.value, description: f.description.value,
        featured: f.featured.checked, active: f.active.checked
      };
      try {
        const res = await busy($("button[type=submit]", e.target), () =>
          isNew
            ? api("/admin/products", { method: "POST", body })
            : api(`/admin/products/${p.id}`, { method: "PUT", body })
        );
        onSaved(res.product);
        m.close();
        toast(isNew ? "Product added" : "Product saved");
      } catch (ex) { showMsg($("#pf-err", m.el), ex.message); }
    });
  }

  // ------------------------------------------------------------------- orders

  async function orders(view) {
    view.innerHTML = `
      <div class="toolbar">
        <input type="search" id="o-q" placeholder="Search order no., customer name or email...">
        <select id="o-status"><option value="">All statuses</option>${STATUSES.map((s) => `<option>${s}</option>`).join("")}</select>
      </div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th><th></th></tr></thead>
        <tbody id="o-body"></tbody></table></div>`;

    const body = $("#o-body", view);
    let seq = 0;

    async function load() {
      const my = ++seq;
      const qs = new URLSearchParams();
      if ($("#o-q", view).value.trim()) qs.set("q", $("#o-q", view).value.trim());
      if ($("#o-status", view).value) qs.set("status", $("#o-status", view).value);
      let data;
      try { data = await api("/admin/orders?" + qs); }
      catch (e) { body.innerHTML = `<tr><td colspan="7" class="muted" style="padding:30px;text-align:center">${esc(e.message)}</td></tr>`; return; }
      if (my !== seq) return;
      body.innerHTML = data.orders.length
        ? data.orders
            .map(
              (o) => `<tr data-id="${o.id}">
            <td><strong>${orderNo(o.id)}</strong></td>
            <td>${esc(fmtDate(o.created_at))}</td>
            <td>${esc(o.customer)}<br><span class="muted">${esc(o.customer_email)}</span></td>
            <td>${o.item_count}</td>
            <td>${money(o.total)}</td>
            <td>${statusSelect(o)}</td>
            <td class="actions"><button class="normal btn-ghost btn-sm" data-act="view" type="button">View</button></td></tr>`
            )
            .join("")
        : '<tr><td colspan="7" class="muted" style="text-align:center;padding:30px">No orders found.</td></tr>';
    }

    function statusSelect(o) {
      const locked = o.status === "Cancelled" || o.status === "Delivered";
      return `<select data-act="status" ${locked ? "disabled" : ""} data-prev="${esc(o.status)}">${STATUSES.map(
        (s) => `<option${s === o.status ? " selected" : ""}>${s}</option>`
      ).join("")}</select>`;
    }

    let timer;
    $("#o-q", view).addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(load, 300); });
    $("#o-status", view).addEventListener("change", load);

    body.addEventListener("change", async (e) => {
      const sel = e.target.closest("select[data-act=status]");
      if (!sel) return;
      const id = parseInt(sel.closest("tr").dataset.id, 10);
      const next = sel.value;
      if (next === "Cancelled" && !confirm("Cancel this order? Stock will be returned to the shop.")) {
        sel.value = sel.dataset.prev;
        return;
      }
      try {
        await api(`/admin/orders/${id}/status`, { method: "PUT", body: { status: next } });
        toast(`${orderNo(id)} is now ${next}`);
        load();
      } catch (ex) {
        toast(ex.message, "err");
        sel.value = sel.dataset.prev;
      }
    });

    body.addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-act=view]");
      if (!btn) return;
      try {
        const { order: o } = await api("/admin/orders/" + btn.closest("tr").dataset.id);
        openModal(
          `<h3>Order ${orderNo(o.id)} ${statusChip(o.status)}</h3>
          <div class="detail-grid">
            <div><h5>Customer</h5>${esc(o.customer.name)}<br>${esc(o.customer.email)}<br>${esc(o.customer.phone || "")}</div>
            <div><h5>Deliver to</h5>${esc(o.ship_name)}, ${esc(o.ship_phone)}<br>${esc(o.ship_address)}<br>${esc(o.ship_city)}, ${esc(o.ship_state)} ${esc(o.ship_pincode)}</div>
            <div><h5>Placed</h5>${esc(fmtDate(o.created_at))}</div>
            <div><h5>Payment</h5>${o.payment_method === "COD" ? "Cash on Delivery" : esc(o.payment_method)}</div>
          </div>
          <div class="table-wrap"><table class="data"><thead><tr><th></th><th>Item</th><th>Size</th><th>Price</th><th>Qty</th><th>Total</th></tr></thead><tbody>
          ${o.items
            .map((i) => `<tr><td><img src="${esc(i.image)}" alt=""></td><td>${esc(i.name)}</td><td>${esc(i.size || "-")}</td><td>${money(i.price)}</td><td>${i.quantity}</td><td>${money(i.price * i.quantity)}</td></tr>`)
            .join("")}
          </tbody></table></div>
          <p style="text-align:right;margin:16px 0 0;line-height:24px">Subtotal ${money(o.subtotal)}<br>${
            o.discount ? `Discount (${esc(o.coupon_code)}) -${money(o.discount)}<br>` : ""
          }Shipping Free<br><strong>Total ${money(o.total)}</strong></p>`,
          { wide: true }
        );
      } catch (ex) { toast(ex.message, "err"); }
    });

    await load();
  }

  // -------------------------------------------------------------------- users

  async function users(view) {
    const me = getUser();
    let list = (await api("/admin/users")).users;

    view.innerHTML = `
      <div class="toolbar"><input type="search" id="u-filter" placeholder="Filter by name or email..."></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Orders</th><th>Joined</th><th>Role</th><th>Status</th></tr></thead>
        <tbody id="u-body"></tbody></table></div>`;
    const body = $("#u-body", view);

    function draw() {
      const f = $("#u-filter", view).value.trim().toLowerCase();
      const rows = list.filter((u) => !f || (u.name + " " + u.email).toLowerCase().includes(f));
      body.innerHTML = rows
        .map((u) => {
          const self = me && u.id === me.id;
          return `<tr data-id="${u.id}" class="${u.active ? "" : "inactive"}">
          <td>${u.id}</td><td>${esc(u.name)}${self ? ' <span class="muted">(you)</span>' : ""}</td>
          <td>${esc(u.email)}</td><td>${u.order_count}</td><td>${esc(fmtDate(u.created_at))}</td>
          <td><select data-field="role" ${self ? "disabled" : ""}>
            <option value="customer"${u.role === "customer" ? " selected" : ""}>Customer</option>
            <option value="admin"${u.role === "admin" ? " selected" : ""}>Admin</option></select></td>
          <td><select data-field="active" ${self ? "disabled" : ""}>
            <option value="1"${u.active ? " selected" : ""}>Active</option>
            <option value="0"${u.active ? "" : " selected"}>Deactivated</option></select></td></tr>`;
        })
        .join("");
    }
    draw();
    $("#u-filter", view).addEventListener("input", draw);

    body.addEventListener("change", async (e) => {
      const sel = e.target.closest("select[data-field]");
      if (!sel) return;
      const id = parseInt(sel.closest("tr").dataset.id, 10);
      const field = sel.dataset.field;
      const value = field === "active" ? sel.value === "1" : sel.value;
      if (field === "role" && value === "admin" && !confirm("Give this user full admin access?")) { draw(); return; }
      try {
        const { user } = await api("/admin/users/" + id, { method: "PUT", body: { [field]: value } });
        const i = list.findIndex((x) => x.id === id);
        list[i] = { ...list[i], ...user };
        toast("User updated");
        draw();
      } catch (ex) { toast(ex.message, "err"); draw(); }
    });
  }

  start();
})();
