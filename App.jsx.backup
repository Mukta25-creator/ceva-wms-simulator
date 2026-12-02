import React, { useEffect, useMemo, useState } from "react";
import { Routes, Route, Navigate, NavLink, useNavigate } from "react-router-dom";
import { LayoutDashboard, Warehouse, Package, MapPin, Boxes, ClipboardList, Users, LogOut, Menu, Search, Plus, RefreshCw, X, Truck, ShieldCheck } from "lucide-react";
/* import api from "./services/api"; */
import api from "./api.js";

const moneyless = n => Number(n || 0).toLocaleString();
function Login({ onLogin }) {
  const [email, setEmail] = useState("admin@wms.local"), [password, setPassword] = useState("Admin@123"), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function submit(e) { e.preventDefault(); setBusy(true); setError(""); try { const { data } = await api.post("/auth/login", { email, password }); localStorage.setItem("wms_token", data.token); onLogin(data.user); } catch (err) { setError(err.response?.data?.message || "Unable to sign in. Check the API is running."); } finally { setBusy(false); } }
  return <div className="login-shell"><div className="login-card"><div className="brand-mark">W</div><p className="eyebrow">WAREHOUSE OPERATIONS PLATFORM</p><h1>Welcome back</h1><p className="muted">Sign in to your WMS workspace.</p><form onSubmit={submit}><label>Email address</label><input type="email" value={email} onChange={e => setEmail(e.target.value)} required /><label>Password</label><input type="password" value={password} onChange={e => setPassword(e.target.value)} required /><button className="primary full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>{error && <p className="error">{error}</p>}</form><div className="demo-note"><ShieldCheck size={16} /> Demo: admin@wms.local / Admin@123</div><p className="tiny muted">Independent training simulator · Phase 1</p></div></div>;
}
function App() {
  const [user, setUser] = useState(null), [checking, setChecking] = useState(true);
  useEffect(() => { const token = localStorage.getItem("wms_token"); if (!token) { setChecking(false); return; } api.get("/auth/me").then(r => setUser(r.data)).catch(() => localStorage.removeItem("wms_token")).finally(() => setChecking(false)); }, []);
  if (checking) return <div className="loading">Loading WMS…</div>;
  if (!user) return <Login onLogin={setUser} />;
  return <div className="app-shell"><Sidebar user={user} onLogout={() => { localStorage.removeItem("wms_token"); setUser(null); }} /><main className="main"><header className="topbar"><div><span className="eyebrow">WAREHOUSE MANAGEMENT</span><h2>Operations workspace</h2></div><div className="user-pill"><span className="avatar">{user.name?.[0] || "U"}</span><span><b>{user.name}</b><small>{user.role}</small></span></div></header><div className="content"><Routes><Route path="/" element={<Dashboard />} /><Route path="/warehouses" element={<MasterPage title="Warehouse Management" endpoint="warehouses" fields={[["code", "Warehouse code"], ["name", "Warehouse name"], ["address", "Address"], ["status", "Status", "select", "ACTIVE,INACTIVE"]]} />} /><Route path="/skus" element={<MasterPage title="SKU / Item Master" endpoint="skus" fields={[["code", "SKU code"], ["description", "Description"], ["barcode", "Barcode"], ["uom", "Unit of measure"], ["category", "Category"], ["status", "Status", "select", "ACTIVE,INACTIVE"]]} />} /><Route path="/locations" element={<Locations />} /><Route path="/inventory" element={<Inventory />} /><Route path="/orders" element={<Orders />} /><Route path="/users" element={<UsersPage />} /><Route path="*" element={<Navigate to="/" replace />} /></Routes></div><footer>WareNex WMS</footer></main></div>;
}
const nav = [["/", "Dashboard", LayoutDashboard], ["/warehouses", "Warehouses", Warehouse], ["/skus", "SKU / Item Master", Package], ["/locations", "Locations", MapPin], ["/inventory", "Inventory", Boxes], ["/orders", "Orders", ClipboardList], ["/users", "Users", Users]];
function Sidebar({ user, onLogout }) { const [open, setOpen] = useState(false); return <><button className="mobile-menu" onClick={() => setOpen(!open)}><Menu /></button><aside className={`sidebar ${open ? "show" : ""}`}><div className="logo"><div className="logo-icon">W</div><div><b>WMS SIMULATOR</b><small>WAREHOUSE OPERATIONS</small></div></div><div className="site-label">WORKSPACE</div><nav>{nav.map(([to, label, Icon]) => <NavLink onClick={() => setOpen(false)} end={to === "/"} key={to} to={to}><Icon size={18} />{label}</NavLink>)}</nav><div className="side-bottom"><div className="environment"><span className="green-dot" /> LOCAL ENVIRONMENT</div><button className="logout" onClick={onLogout}><LogOut size={17} /> Sign out</button><small className="muted">Signed in as {user.role}</small></div></aside></>; }
function PageTitle({ title, sub, action }) { return <div className="page-title"><div><h1>{title}</h1><p>{sub}</p></div>{action}</div> }
function Stat({ label, value, icon: Icon, accent }) { return <div className="stat-card"><div><span>{label}</span><strong>{moneyless(value)}</strong><small>Current system records</small></div><div className={`stat-icon ${accent || ""}`}><Icon size={21} /></div></div> }


function Dashboard() {
  const [data, setData] = useState(null);
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      setLoading(true);
      setError("");

      const [dashboardResponse, ordersResponse] = await Promise.all([
        api.get("/dashboard"),
        api.get("/orders")
      ]);

      setData(dashboardResponse.data);
      setOrders(ordersResponse.data.slice(0, 5));
    } catch (err) {
      console.error("Dashboard refresh failed:", err);
      setError("Could not refresh dashboard data. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <>
      <PageTitle
        title="Dashboard"
        sub="A live overview of your warehouse operations."
        action={
          <button
            className="secondary"
            onClick={load}
            disabled={loading}
          >
            <RefreshCw size={16} />
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        }
      />

      {error && <p className="error">{error}</p>}

      <div className="stats-grid">
        {data && (
          <>
            <Stat
              label="Active warehouses"
              value={data.warehouses}
              icon={Warehouse}
            />

            <Stat
              label="Active SKUs"
              value={data.skus}
              icon={Package}
              accent="purple"
            />

            <Stat
              label="Inventory units"
              value={data.inventoryUnits}
              icon={Boxes}
              accent="orange"
            />

            <Stat
              label="Available units"
              value={data.availableUnits}
              icon={Truck}
              accent="green"
            />

            <Stat
              label="Total orders"
              value={data.totalOrders}
              icon={ClipboardList}
            />

            <Stat
              label="Pending orders"
              value={data.pendingOrders}
              icon={ClipboardList}
              accent="orange"
            />
          </>
        )}
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>Recent customer orders</h3>
            <p>Latest orders created in the system</p>
          </div>

          <NavLink className="text-link" to="/orders">
            View all orders →
          </NavLink>
        </div>

        <OrderTable rows={orders} />
      </div>
    </>
  );
}

function Table({ columns, rows, empty = "No records found." }) { return <div className="table-wrap"><table><thead><tr>{columns.map(c => <th key={c.label}>{c.label}</th>)}</tr></thead><tbody>{rows.length ? rows.map((r, i) => <tr key={r.id || i}>{columns.map(c => <td key={c.label}>{c.render ? c.render(r) : r[c.key] ?? "—"}</td>)}</tr>) : <tr><td className="empty" colSpan={columns.length}>{empty}</td></tr>}</tbody></table></div> }
function Status({ value }) { return <span className={`status ${String(value).toLowerCase()}`}>{value}</span> }
function Modal({ title, onClose, children }) { return <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}><div className="modal"><div className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose}><X size={18} /></button></div>{children}</div></div> }
function MasterPage({ title, endpoint, fields }) { const [rows, setRows] = useState([]), [show, setShow] = useState(false), [edit, setEdit] = useState(null), [search, setSearch] = useState(""), [error, setError] = useState(""); const load = () => api.get("/" + endpoint).then(r => setRows(r.data)).catch(() => setError("Unable to load records.")); useEffect(() => { load(); }, [endpoint]); const filtered = rows.filter(r => fields.some(f => String(r[f[0]] ?? "").toLowerCase().includes(search.toLowerCase()))); async function save(e) { e.preventDefault(); const form = new FormData(e.target), body = Object.fromEntries(fields.map(f => [f[0], form.get(f[0])])); try { if (edit) await api.put(`/${endpoint}/${edit.id}`, body); else await api.post("/" + endpoint, body); setShow(false); setEdit(null); load(); setError(""); } catch (err) { setError(err.response?.data?.message || "Save failed."); } } async function remove(row) { if (!confirm(`Delete ${row.code}?`)) return; try { await api.delete(`/${endpoint}/${row.id}`); load(); } catch (err) { setError(err.response?.data?.message || "Delete failed."); } } const columns = fields.map(f => ({ label: f[1], key: f[0], render: f[0] === "status" ? r => <Status value={r.status} /> : undefined })); columns.push({ label: "Actions", render: r => <div className="actions"><button onClick={() => { setEdit(r); setShow(true); }}>Edit</button><button className="danger-text" onClick={() => remove(r)}>Delete</button></div> }); return <><PageTitle title={title} sub={`Create, view and maintain ${title.toLowerCase()} records.`} action={<button className="primary" onClick={() => { setEdit(null); setShow(true); }}><Plus size={16} /> Add new</button>} />{error && <p className="error">{error}</p>}<div className="panel"><div className="toolbar"><div className="searchbox"><Search size={16} /><input placeholder="Search records…" value={search} onChange={e => setSearch(e.target.value)} /></div><span className="muted tiny">{filtered.length} records</span></div><Table columns={columns} rows={filtered} /></div>{show && <Modal title={edit ? "Edit record" : "Create record"} onClose={() => setShow(false)}><form className="form-grid" onSubmit={save}>{fields.map(f => <div className="field" key={f[0]}><label>{f[1]}</label>{f[2] === "select" ? <select name={f[0]} defaultValue={edit?.[f[0]] || "ACTIVE"}>{f[3].split(",").map(x => <option key={x}>{x}</option>)}</select> : <input name={f[0]} defaultValue={edit?.[f[0]] || ""} required={["code", "name", "description", "uom"].includes(f[0])} />}</div>)}<div className="form-actions"><button type="button" className="secondary" onClick={() => setShow(false)}>Cancel</button><button className="primary">Save record</button></div></form></Modal>}</>; }
function Locations() { const [rows, setRows] = useState([]), [warehouses, setWarehouses] = useState([]), [show, setShow] = useState(false), [error, setError] = useState(""); const load = () => Promise.all([api.get("/locations"), api.get("/warehouses")]).then(([a, b]) => { setRows(a.data); setWarehouses(b.data); }).catch(() => setError("Unable to load locations.")); useEffect(() => { load(); }, []); async function save(e) { e.preventDefault(); const f = new FormData(e.target); try { await api.post("/locations", { warehouse_id: f.get("warehouse_id"), code: f.get("code"), type: f.get("type"), capacity: f.get("capacity"), status: f.get("status") }); setShow(false); load(); } catch (err) { setError(err.response?.data?.message || "Save failed."); } } return <><PageTitle title="Location Management" sub="Maintain pick faces, bulk storage and staging locations." action={<button className="primary" onClick={() => setShow(true)}><Plus size={16} /> Add location</button>} />{error && <p className="error">{error}</p>}<div className="panel"><Table rows={rows} columns={[{ label: "Location", key: "code" }, { label: "Warehouse", key: "warehouse_code" }, { label: "Type", key: "type" }, { label: "Capacity", key: "capacity" }, { label: "Status", render: r => <Status value={r.status} /> }]} /></div>{show && <Modal title="Create location" onClose={() => setShow(false)}><form className="form-grid" onSubmit={save}><div className="field full-field"><label>Warehouse</label><select name="warehouse_id" required>{warehouses.map(w => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}</select></div><div className="field"><label>Location code</label><input name="code" placeholder="PICK-002" required /></div><div className="field"><label>Location type</label><select name="type"><option>PICK</option><option>BULK</option><option>STAGING</option></select></div><div className="field"><label>Capacity</label><input name="capacity" type="number" min="0" defaultValue="100" /></div><div className="field"><label>Status</label><select name="status"><option>ACTIVE</option><option>INACTIVE</option></select></div><div className="form-actions"><button type="button" className="secondary" onClick={() => setShow(false)}>Cancel</button><button className="primary">Save location</button></div></form></Modal>}</>; }

function Inventory() {
  const [rows, setRows] = useState([]);
  const [show, setShow] = useState(false);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      setLoading(true);
      setError("");

      const response = await api.get("/inventory");

      setRows(response.data);
    } catch (err) {
      console.error("Inventory loading failed:", err);
      setError("Unable to load inventory. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  async function adjust(e) {
    e.preventDefault();

    const f = new FormData(e.target);

    try {
      await api.post("/inventory/adjust", {
        inventory_id: selected,
        quantity_change: Number(f.get("quantity_change")),
        reason: f.get("reason")
      });

      setShow(false);
      setSelected(null);

      await load();

    } catch (err) {
      setError(
        err.response?.data?.message || "Adjustment failed."
      );
    }
  }

  return (
    <>
      <PageTitle
        title="Inventory Management"
        sub="View stock by SKU, warehouse, location and pallet."
        action={
          <button
            className="secondary"
            onClick={load}
            disabled={loading}
          >
            <RefreshCw
              size={16}
              className={loading ? "refresh-spinning" : ""}
            />
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        }
      />

      {error && <p className="error">{error}</p>}

      <div className="panel">
        <Table
          rows={rows}
          columns={[
            { label: "SKU", key: "sku_code" },
            { label: "Description", key: "sku_description" },
            { label: "Warehouse", key: "warehouse_code" },
            { label: "Location", key: "location_code" },
            { label: "Pallet ID", key: "pallet_id" },
            { label: "On hand", key: "quantity" },
            { label: "Allocated", key: "allocated_qty" },
            {
              label: "Available",
              render: r => <b>{r.available_qty}</b>
            },
            {
              label: "Status",
              render: r => <Status value={r.status} />
            },
            {
              label: "Action",
              render: r => (
                <button
                  onClick={() => {
                    setSelected(r.id);
                    setShow(true);
                  }}
                >
                  Adjust
                </button>
              )
            }
          ]}
        />
      </div>

      {show && (
        <Modal
          title="Inventory adjustment"
          onClose={() => setShow(false)}
        >
          <form className="form-grid" onSubmit={adjust}>
            <p className="muted full-field">
              Enter a positive number to add stock or a negative
              number to reduce stock. The change is recorded in
              the inventory transaction history.
            </p>

            <div className="field full-field">
              <label>Quantity change</label>
              <input
                name="quantity_change"
                type="number"
                step="1"
                placeholder="e.g. 10 or -2"
                required
              />
            </div>

            <div className="field full-field">
              <label>Reason / reference</label>
              <input
                name="reason"
                placeholder="Cycle count correction"
                required
              />
            </div>

            <div className="form-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setShow(false)}
              >
                Cancel
              </button>

              <button className="primary">
                Apply adjustment
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}


function Orders() {
  const [rows, setRows] = useState([]), [warehouses, setWarehouses] = useState([]), [skus, setSkus] = useState([]), [show, setShow] = useState(false), [error, setError] = useState(""); const load = () => api.get("/orders").then(r => setRows(r.data)).catch(() => setError("Unable to load orders.")); useEffect(() => { load(); Promise.all([api.get("/warehouses"), api.get("/skus")]).then(([a, b]) => { setWarehouses(a.data); setSkus(b.data); }); }, []);

  async function create(e) {
    e.preventDefault();

    const f = new FormData(e.target);

    const payload = {
      order_number: f.get("order_number"),
      customer_name: f.get("customer_name"),
      warehouse_id: Number(f.get("warehouse_id")),
      notes: f.get("notes"),
      lines: [
        {
          sku_id: Number(f.get("sku_id")),
          quantity: Number(f.get("ordered_qty"))
        }
      ]
    };

    try {
      await api.post("/orders", payload);
      setShow(false);
      load();
      setError("");
    } catch (err) {
      setError(err.response?.data?.message || "Order creation failed.");
    }
  }

  async function changeStatus(id, status) { try { await api.put(`/orders/${id}/status`, { status }); load(); } catch (err) { setError(err.response?.data?.message || "Status update failed."); } } return <><PageTitle title="Order Management" sub="Create customer orders and monitor their Phase 1 status." action={<button className="primary" onClick={() => setShow(true)}><Plus size={16} /> Create order</button>} />{error && <p className="error">{error}</p>}<div className="panel"><Table rows={rows} columns={[{ label: "Order number", key: "order_number" }, { label: "Customer", key: "customer_name" }, { label: "Warehouse", key: "warehouse_code" }, { label: "Lines", key: "line_count" }, { label: "Created", key: "created_at" }, { label: "Status", render: r => <Status value={r.status} /> }, { label: "Update status", render: r => <select value={r.status} onChange={e => changeStatus(r.id, e.target.value)}><option>CREATED</option><option>RELEASED</option><option>ON_HOLD</option><option>CANCELLED</option></select> }]} /></div>{show && <Modal title="Create customer order" onClose={() => setShow(false)}><form className="form-grid" onSubmit={create}><div className="field"><label>Order number</label><input name="order_number" placeholder="ORD-10002" required /></div><div className="field"><label>Customer name</label><input name="customer_name" required /></div><div className="field full-field"><label>Warehouse</label><select name="warehouse_id" required>{warehouses.map(w => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}</select></div><div className="field full-field"><label>SKU</label><select name="sku_id" required>{skus.map(s => <option key={s.id} value={s.id}>{s.code} — {s.description}</option>)}</select></div><div className="field"><label>Ordered quantity</label><input name="ordered_qty" type="number" min="1" defaultValue="1" required /></div><div className="field"><label>Notes</label><input name="notes" /></div><p className="tiny muted full-field">The starter order form creates one line per order. Multi-line editing can be added in a later iteration.</p><div className="form-actions"><button type="button" className="secondary" onClick={() => setShow(false)}>Cancel</button><button className="primary">Create order</button></div></form></Modal>}</>;
}
function UsersPage() { const [rows, setRows] = useState([]); useEffect(() => { api.get("/users").then(r => setRows(r.data)); }, []); return <><PageTitle title="User Management" sub="View registered simulator users and their assigned roles." /><div className="panel"><Table rows={rows} columns={[{ label: "Name", key: "name" }, { label: "Email", key: "email" }, { label: "Role", key: "role" }, { label: "Active", render: r => <Status value={r.active ? "ACTIVE" : "INACTIVE"} /> }, { label: "Created", key: "created_at" }]} /></div><p className="tiny muted">User creation and role administration are planned for a subsequent security iteration. The seeded administrator is available for local testing.</p></>; }
function OrderTable({ rows }) { return <Table rows={rows} columns={[{ label: "Order number", key: "order_number" }, { label: "Customer", key: "customer_name" }, { label: "Warehouse", key: "warehouse_code" }, { label: "Lines", key: "line_count" }, { label: "Status", render: r => <Status value={r.status} /> }]} />; }
export default App;
