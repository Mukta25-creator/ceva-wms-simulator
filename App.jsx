import React, { useEffect, useMemo, useState } from "react";
import { Routes, Route, Navigate, NavLink, useNavigate } from "react-router-dom";
import Operations from "./Operations.jsx";
import Exceptions from "./Exceptions.jsx";
import UsersPage from "./UsersPage.jsx";
import AuditTrail from "./AuditTrail.jsx";
import Notifications from "./Notifications.jsx";
import JobsPage from "./JobsPage.jsx";
import InterfacesPage from "./InterfacesPage.jsx";

import { LayoutDashboard, Warehouse, Package, MapPin, Boxes, ClipboardList, Users, LogOut, Menu, Search, Plus, RefreshCw, X, Truck, ShieldCheck, Activity, AlertTriangle, Bell, Timer, Network } from "lucide-react";
/* import api from "./services/api"; */
import api from "./api.js";

const moneyless = n => Number(n || 0).toLocaleString();
function Login({ onLogin }) {
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function submit(e) { e.preventDefault(); setBusy(true); setError(""); try { const { data } = await api.post("/auth/login", { email, password }); localStorage.setItem("wms_token", data.token); onLogin(data.user); } catch (err) { setError(err.response?.data?.message || "Unable to sign in. Check the API is running."); } finally { setBusy(false); } }
  return <div className="login-shell"><div className="login-card"><div className="brand-mark">W</div><p className="eyebrow">WAREHOUSE MANAGEMENT PLATFORM</p><h2 className="brand-name">WareNex</h2><p className="brand-tagline">Manage. Track. Fulfil. Optimise.</p><h1>Welcome back</h1><p className="muted">Sign in to your WMS workspace.</p><form onSubmit={submit}><label>Email address</label><input type="email" value={email} onChange={e => setEmail(e.target.value)} required /><label>Password</label><input type="password" value={password} onChange={e => setPassword(e.target.value)} required /><button className="primary full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>{error && <p className="error">{error}</p>}</form><p className="tiny muted">Warehouse Management · WareNex</p></div></div>;
}
function App() {
  const [user, setUser] = useState(null), [checking, setChecking] = useState(true);
  useEffect(() => { const token = localStorage.getItem("wms_token"); if (!token) { setChecking(false); return; } api.get("/auth/me").then(r => setUser(r.data)).catch(() => localStorage.removeItem("wms_token")).finally(() => setChecking(false)); }, []);
  if (checking) return <div className="loading">Loading WMS…</div>;
  if (!user) return <Login onLogin={setUser} />;
  return <div className="app-shell"><Sidebar user={user} onLogout={() => { localStorage.removeItem("wms_token"); setUser(null); }} /><main className="main"><header className="topbar"><div><span className="eyebrow">WAREHOUSE MANAGEMENT</span><h2>Operations workspace</h2></div><div className="user-pill"><span className="avatar">{user.name?.[0] || "U"}</span><span><b>{user.name}</b><small>{user.role}</small></span></div></header><div className="content"><Routes><Route path="/" element={<Dashboard />} /><Route path="/warehouses" element={<MasterPage title="Warehouse Management" endpoint="warehouses" fields={[["code", "Warehouse code"], ["name", "Warehouse name"], ["address", "Address"], ["status", "Status", "select", "ACTIVE,INACTIVE"]]} />} /><Route path="/skus" element={<MasterPage title="SKU / Item Master" endpoint="skus" fields={[["code", "SKU code"], ["description", "Description"], ["barcode", "Barcode"], ["uom", "Unit of measure"], ["category", "Category"], ["status", "Status", "select", "ACTIVE,INACTIVE"]]} />} /><Route path="/locations" element={<Locations />} /><Route path="/inventory" element={<Inventory />} /><Route path="/orders" element={<Orders />} /> <Route path="/inbound" element={<Inbound />} /><Route path="/users" element={<UsersPage />} /><Route path="/audit-trail" element={<AuditTrail />} /><Route path="/operations" element={<Operations />} /><Route path="/exceptions" element={<Exceptions />} /><Route path="/notifications" element={<Notifications />} /> <Route path="/jobs" element={user.role === "ADMIN" ? <JobsPage /> : <Navigate to="/" replace />} /> <Route path="/interfaces" element={user.role === "ADMIN" ? <InterfacesPage /> : <Navigate to="/" replace />} /></Routes></div><footer>WareNex WMS</footer></main></div>;
}
const nav = [
  ["/", "Dashboard", LayoutDashboard],
  ["/operations", "Operations Console", Activity],
  ["/exceptions", "Exception Management", AlertTriangle],
  ["/notifications", "Notifications", Bell],
  ["/jobs", "Jobs Management", Timer],
  ["/interfaces", "Interface Monitor", Network],
  ["/warehouses", "Warehouses", Warehouse],
  ["/skus", "SKU / Item Master", Package],
  ["/locations", "Locations", MapPin],
  ["/inventory", "Inventory", Boxes],
  ["/inbound", "Inbound / ASN", Truck],
  ["/orders", "Orders", ClipboardList],
  ["/users", "Users", Users],
  ["/audit-trail", "Audit Trail", ShieldCheck]
];
function Sidebar({ user, onLogout }) {
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    let active = true;

    const loadUnreadCount = async () => {
      try {
        const { data } = await api.get("/notifications/unread-count");
        if (active) setUnreadCount(Number(data.unreadCount || 0));
      } catch (err) {
        console.error("Unread notification count failed:", err);
      }
    };

    loadUnreadCount();
    const interval = setInterval(loadUnreadCount, 60000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  const visibleNav = nav.filter(([to]) => {
    if (to === "/audit-trail") return ["ADMIN", "SUPERVISOR"].includes(user?.role);
    if (to === "/jobs") return user?.role === "ADMIN";
    if (to === "/interfaces") return user?.role === "ADMIN";
    return true;
  });

  return (
    <>
      <button className="mobile-menu" onClick={() => setOpen(!open)}>
        <Menu />
      </button>

      <aside className={`sidebar ${open ? "show" : ""}`}>
        <div className="logo">
          <div className="logo-icon">W</div>
          <div>
            <b>WareNex</b>
            <small>MANAGE · TRACK · FULFIL · OPTIMISE</small>
          </div>
        </div>

        <div className="site-label">WORKSPACE</div>

        <nav>
          {visibleNav.map(([to, label, Icon]) => (
            <NavLink
              onClick={() => setOpen(false)}
              end={to === "/"}
              key={to}
              to={to}
            >
              <Icon size={18} />
              {label}
              {to === "/notifications" && unreadCount > 0 && (
                <span className="notification-badge">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="side-bottom">
          <div className="environment">
            <span className="green-dot" /> SYSTEM ONLINE
          </div>

          <button className="logout" onClick={onLogout}>
            <LogOut size={17} /> Sign out
          </button>

          <small className="muted">Signed in as {user.role}</small>
        </div>
      </aside>
    </>
  );
}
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

      const [analyticsResponse, ordersResponse] = await Promise.all([
        api.get("/analytics/overview"),
        api.get("/orders")
      ]);

      setData(analyticsResponse.data);
      setOrders(ordersResponse.data.slice(0, 5));
    } catch (err) {
      console.error("Dashboard refresh failed:", err);
      setError("Could not load warehouse analytics. Please try again.");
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
        title="Operations Dashboard"
        sub="Live visibility across your warehouse network."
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

      {loading && !data && (
        <div className="panel">
          Loading warehouse analytics...
        </div>
      )}

      {data && (
        <>
          <div className="dashboard-section-heading">
            <div>
              <h3>Network overview</h3>
              <p>Your key warehouse performance indicators</p>
            </div>
            <span className="live-indicator">
              <span className="green-dot" /> LIVE DATA
            </span>
          </div>

          <div className="stats-grid">
            <Stat
              label="Active warehouses"
              value={data.warehouses}
              icon={Warehouse}
            />
            <Stat
              label="Active SKUs"
              value={data.activeSkus}
              icon={Package}
              accent="purple"
            />
            <Stat
              label="Inventory units"
              value={data.inventory?.totalUnits}
              icon={Boxes}
              accent="orange"
            />
            <Stat
              label="Available units"
              value={data.inventory?.availableUnits}
              icon={Truck}
              accent="green"
            />
            <Stat
              label="Open orders"
              value={data.orders?.open}
              icon={ClipboardList}
              accent="orange"
            />
            <Stat
              label="Shipped orders"
              value={data.orders?.shipped}
              icon={Truck}
              accent="purple"
            />
          </div>

          <div className="dashboard-section-heading">
            <div>
              <h3>Operational performance</h3>
              <p>Inbound, outbound and inventory activity</p>
            </div>
          </div>

          <div className="dashboard-operations-grid">
            <div className="panel operation-card">
              <div className="operation-card-heading">
                <div className="operation-icon inventory-icon">
                  <Boxes size={20} />
                </div>
                <span className="operation-label">INVENTORY</span>
              </div>
              <strong>{moneyless(data.inventory?.availableUnits)}</strong>
              <p>Available stock units</p>
              <div className="operation-detail">
                <span>Total units</span>
                <b>{moneyless(data.inventory?.totalUnits)}</b>
              </div>
              <div className="operation-detail">
                <span>Allocated units</span>
                <b>{moneyless(data.inventory?.allocatedUnits)}</b>
              </div>
              <NavLink className="text-link" to="/inventory">
                View inventory →
              </NavLink>
            </div>

            <div className="panel operation-card">
              <div className="operation-card-heading">
                <div className="operation-icon inbound-icon">
                  <Warehouse size={20} />
                </div>
                <span className="operation-label">INBOUND</span>
              </div>
              <strong>{moneyless(data.inbound?.totalAsns)}</strong>
              <p>Total advance shipment notices</p>
              <div className="operation-detail">
                <span>Open ASNs</span>
                <b>{moneyless(data.inbound?.openAsns)}</b>
              </div>
              <div className="operation-detail">
                <span>Completed putaway tasks</span>
                <b>{moneyless(data.inbound?.completedPutawayTasks)}</b>
              </div>
              <span className="operation-footer">Receiving & putaway</span>
            </div>

            <div className="panel operation-card">
              <div className="operation-card-heading">
                <div className="operation-icon returns-icon">
                  <Package size={20} />
                </div>
                <span className="operation-label">RETURNS</span>
              </div>
              <strong>{moneyless(data.returns?.total)}</strong>
              <p>Total customer returns</p>
              <div className="operation-detail">
                <span>Dispositioned returns</span>
                <b>{moneyless(data.returns?.dispositioned)}</b>
              </div>
              <div className="operation-detail">
                <span>Received units</span>
                <b>{moneyless(data.returns?.receivedUnits)}</b>
              </div>
              <span className="operation-footer">Returns management</span>
            </div>
          </div>

          <div className="dashboard-bottom-grid">
            <div className="panel">
              <div className="panel-head">
                <div>
                  <h3>Recent customer orders</h3>
                  <p>Latest orders and fulfilment status</p>
                </div>
                <NavLink className="text-link" to="/orders">
                  View all orders →
                </NavLink>
              </div>
              <OrderTable rows={orders} />
            </div>

            <div className="panel quick-actions-panel">
              <div className="panel-head">
                <div>
                  <h3>Quick actions</h3>
                  <p>Navigate to key operations</p>
                </div>
              </div>
              <div className="quick-actions">
                <NavLink to="/orders">
                  <ClipboardList size={18} />
                  <span>Manage orders</span>
                  <span className="quick-arrow">→</span>
                </NavLink>
                <NavLink to="/inventory">
                  <Boxes size={18} />
                  <span>View inventory</span>
                  <span className="quick-arrow">→</span>
                </NavLink>
                <NavLink to="/locations">
                  <MapPin size={18} />
                  <span>Warehouse locations</span>
                  <span className="quick-arrow">→</span>
                </NavLink>
                <NavLink to="/warehouses">
                  <Warehouse size={18} />
                  <span>Manage warehouses</span>
                  <span className="quick-arrow">→</span>
                </NavLink>
              </div>
            </div>
          </div>
        </>
      )}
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

function Inbound() {
  const [rows, setRows] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [skus, setSkus] = useState([]);
  const [locations, setLocations] = useState([]);
  const [showCreate, setShowCreate] = useState(false);
  const [selected, setSelected] = useState(null);
  const [details, setDetails] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      setError("");

      const [asnResponse, warehouseResponse, skuResponse, locationResponse] =
        await Promise.all([
          api.get("/asns"),
          api.get("/warehouses"),
          api.get("/skus"),
          api.get("/locations")
        ]);

      setRows(asnResponse.data.asns || []);
      setWarehouses(warehouseResponse.data || []);
      setSkus(skuResponse.data || []);
      setLocations(locationResponse.data || []);
    } catch (err) {
      setError(err.response?.data?.error || "Unable to load inbound records.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  async function refreshDetails() {
    if (!selected) return;
    const response = await api.get(`/asns/${selected.id}`);
    setDetails(response.data);
  }

  async function createAsn(e) {
    e.preventDefault();
    const f = new FormData(e.target);

    try {
      setBusy(true);
      await api.post("/asns", {
        supplier_name: f.get("supplier_name"),
        warehouse_id: Number(f.get("warehouse_id")),
        expected_arrival: f.get("expected_arrival"),
        reference: f.get("reference")
      });

      setShowCreate(false);
      setNotice("ASN created successfully.");
      setError("");
      await load();
    } catch (err) {
      setError(err.response?.data?.error || "ASN creation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function openDetails(row) {
    try {
      setError("");
      setNotice("");
      const response = await api.get(`/asns/${row.id}`);
      setSelected(row);
      setDetails(response.data);
    } catch (err) {
      setError(err.response?.data?.error || "Unable to load ASN details.");
    }
  }

  async function addLine(e) {
    e.preventDefault();
    const f = new FormData(e.target);

    try {
      setBusy(true);
      await api.post(`/asns/${selected.id}/lines`, {
        sku_id: Number(f.get("sku_id")),
        expected_qty: Number(f.get("expected_qty"))
      });

      await refreshDetails();
      await load();
      setNotice("SKU line added successfully.");
      e.target.reset();
    } catch (err) {
      setError(err.response?.data?.error || "Unable to add ASN line.");
    } finally {
      setBusy(false);
    }
  }

  async function startReceiving() {
    if (!selected) return;

    try {
      setBusy(true);
      const response = await api.post(`/asns/${selected.id}/receive`);
      setNotice(response.data.message || "Receiving started successfully.");
      setError("");
      await load();
      await refreshDetails();
    } catch (err) {
      setError(err.response?.data?.error || "Unable to start receiving.");
    } finally {
      setBusy(false);
    }
  }

  async function recordReceiptLine(e, line) {
    e.preventDefault();
    const f = new FormData(e.target);

    try {
      setBusy(true);
      await api.post(
        `/inbound-receipts/${details.receipt.id}/lines/${line.id}`,
        {
          received_qty: Number(f.get("received_qty")),
          damaged_qty: Number(f.get("damaged_qty"))
        }
      );

      await refreshDetails();
      setNotice(`Receiving quantities saved for ${line.sku_code}.`);
      setError("");
    } catch (err) {
      setError(err.response?.data?.error || "Unable to save received quantities.");
    } finally {
      setBusy(false);
    }
  }

  async function completeReceiving() {
    if (!details?.receipt) return;

    try {
      setBusy(true);
      const response = await api.post(
        `/inbound-receipts/${details.receipt.id}/complete`
      );

      setNotice(
        `${response.data.message || "Receiving completed."} ` +
        `${response.data.putaway_tasks_created || 0} putaway task(s) created.`
      );
      setError("");
      await load();
      await refreshDetails();
    } catch (err) {
      setError(err.response?.data?.error || "Unable to complete receiving.");
    } finally {
      setBusy(false);
    }
  }

  async function assignPutaway(e, task) {
    e.preventDefault();
    const f = new FormData(e.target);
    const destinationId = Number(f.get("destination_location_id"));

    if (!destinationId) {
      setError("Select a destination location.");
      return;
    }

    try {
      setBusy(true);
      await api.post(`/putaway/tasks/${task.id}/assign`, {
        destination_location_id: destinationId
      });

      await refreshDetails();
      setNotice(`Putaway task ${task.task_number} assigned successfully.`);
      setError("");
    } catch (err) {
      setError(err.response?.data?.error || "Unable to assign putaway task.");
    } finally {
      setBusy(false);
    }
  }

  async function completePutaway(task) {
    try {
      setBusy(true);
      const response = await api.post(`/putaway/tasks/${task.id}/complete`);

      setNotice(
        response.data.message ||
        `Putaway task ${task.task_number} completed successfully.`
      );
      setError("");
      await load();
      await refreshDetails();
    } catch (err) {
      setError(err.response?.data?.error || "Unable to complete putaway.");
    } finally {
      setBusy(false);
    }
  }

  const receiptLines = details?.receiptLines || [];
  const putawayTasks = details?.putawayTasks || [];
  const receiptCounted =
    receiptLines.length > 0 &&
    receiptLines.every(line =>
      line.received_qty !== null && line.received_qty !== undefined
    );

  const availableDestinations = locations.filter(location =>
    Number(location.warehouse_id) === Number(details?.asn?.warehouse_id) &&
    location.status === "ACTIVE" &&
    location.type !== "RECEIVING"
  );

  return (
    <>
      <PageTitle
        title="Inbound & ASN Management"
        sub="Manage supplier deliveries, receiving verification and warehouse putaway."
        action={
          <div className="actions">
            <button className="secondary" onClick={load} disabled={loading || busy}>
              <RefreshCw size={16} /> Refresh
            </button>
            <button className="primary" onClick={() => setShowCreate(true)}>
              <Plus size={16} /> Create ASN
            </button>
          </div>
        }
      />

      {error && <p className="error">{error}</p>}
      {notice && <p className="success">{notice}</p>}

      <div className="stats-grid">
        <Stat label="Total ASNs" value={rows.length} icon={Truck} />
        <Stat
          label="Open / Receiving"
          value={rows.filter(r => ["OPEN", "RECEIVING"].includes(r.status)).length}
          icon={ClipboardList}
          accent="orange"
        />
        <Stat
          label="Received ASNs"
          value={rows.filter(r => r.status === "RECEIVED").length}
          icon={Package}
          accent="green"
        />
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>Advance shipment notices</h3>
            <p>Supplier deliveries registered against warehouses</p>
          </div>
        </div>

        {loading ? (
          <p className="muted">Loading inbound records...</p>
        ) : (
          <Table
            rows={rows}
            columns={[
              { label: "ASN number", key: "asn_number" },
              { label: "Supplier", key: "supplier_name" },
              { label: "Warehouse", key: "warehouse_code" },
              { label: "Expected arrival", key: "expected_arrival" },
              { label: "SKU lines", key: "line_count" },
              { label: "Expected units", key: "expected_units" },
              { label: "Received units", key: "received_units" },
              { label: "Status", render: r => <Status value={r.status} /> },
              {
                label: "Action",
                render: r => (
                  <button onClick={() => openDetails(r)}>View details</button>
                )
              }
            ]}
          />
        )}
      </div>

      {showCreate && (
        <Modal
          title="Create advance shipment notice"
          onClose={() => setShowCreate(false)}
        >
          <form className="form-grid" onSubmit={createAsn}>
            <div className="field full-field">
              <label>Supplier name</label>
              <input name="supplier_name" required />
            </div>

            <div className="field full-field">
              <label>Destination warehouse</label>
              <select name="warehouse_id" required defaultValue="">
                <option value="" disabled>Select warehouse</option>
                {warehouses.map(w => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label>Expected arrival</label>
              <input name="expected_arrival" type="datetime-local" />
            </div>

            <div className="field">
              <label>Supplier reference</label>
              <input name="reference" placeholder="PO or delivery reference" />
            </div>

            <div className="form-actions">
              <button type="button" className="secondary" onClick={() => setShowCreate(false)}>
                Cancel
              </button>
              <button className="primary" disabled={busy}>Create ASN</button>
            </div>
          </form>
        </Modal>
      )}

      {details && selected && (
        <Modal
          title={`ASN Details — ${details.asn.asn_number}`}
          onClose={() => {
            setDetails(null);
            setSelected(null);
            setError("");
            setNotice("");
          }}
        >
          <div className="panel">
            <div className="operation-detail">
              <span>Supplier</span>
              <b>{details.asn.supplier_name || "—"}</b>
            </div>
            <div className="operation-detail">
              <span>Warehouse</span>
              <b>{details.asn.warehouse_code || "—"} — {details.asn.warehouse_name || ""}</b>
            </div>
            <div className="operation-detail">
              <span>ASN status</span>
              <Status value={details.asn.status || "UNKNOWN"} />
            </div>
            <div className="operation-detail">
              <span>Expected arrival</span>
              <b>{details.asn.expected_arrival || "—"}</b>
            </div>
          </div>

          <h3>Expected SKU lines</h3>
          <Table
            rows={details.lines || []}
            columns={[
              { label: "SKU", key: "sku_code" },
              { label: "Description", key: "sku_description" },
              { label: "Expected", key: "expected_qty" },
              { label: "Received", key: "received_qty" }
            ]}
          />

          {details.asn.status === "OPEN" && (
            <>
              <h3>Add SKU line</h3>
              <form className="form-grid" onSubmit={addLine}>
                <div className="field full-field">
                  <label>SKU</label>
                  <select name="sku_id" required defaultValue="">
                    <option value="" disabled>Select SKU</option>
                    {skus.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {s.description}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label>Expected quantity</label>
                  <input name="expected_qty" type="number" min="1" required />
                </div>

                <div className="form-actions">
                  <button className="primary" disabled={busy}>Add SKU line</button>
                </div>
              </form>

              <div className="form-actions">
                <button
                  className="secondary"
                  onClick={startReceiving}
                  disabled={busy || !(details.lines || []).length}
                >
                  Start receiving
                </button>
              </div>
              {!(details.lines || []).length && (
                <p className="muted">Add at least one SKU line before starting receiving.</p>
              )}
            </>
          )}

          {details.receipt && (
            <>
              <h3>Inbound receipt</h3>
              <div className="panel">
                <div className="operation-detail">
                  <span>Receipt number</span>
                  <b>{details.receipt.receipt_number}</b>
                </div>
                <div className="operation-detail">
                  <span>Receipt status</span>
                  <Status value={details.receipt.status} />
                </div>
                <div className="operation-detail">
                  <span>Receipt date</span>
                  <b>{details.receipt.created_at || "—"}</b>
                </div>
              </div>

              <h3>Receiving verification</h3>
              {receiptLines.length ? receiptLines.map(line => (
                <div className="panel" key={line.id}>
                  <div className="operation-detail">
                    <span>SKU</span>
                    <b>{line.sku_code} — {line.sku_description}</b>
                  </div>
                  <div className="operation-detail">
                    <span>Expected quantity</span>
                    <b>{line.expected_qty}</b>
                  </div>

                  {details.receipt.status === "OPEN" ? (
                    <form className="form-grid" onSubmit={e => recordReceiptLine(e, line)}>
                      <div className="field">
                        <label>Received quantity</label>
                        <input
                          name="received_qty"
                          type="number"
                          min="0"
                          defaultValue={line.received_qty ?? ""}
                          required
                        />
                      </div>
                      <div className="field">
                        <label>Damaged quantity</label>
                        <input
                          name="damaged_qty"
                          type="number"
                          min="0"
                          max={line.received_qty ?? undefined}
                          defaultValue={line.damaged_qty ?? 0}
                          required
                        />
                      </div>
                      <div className="form-actions">
                        <button className="primary" disabled={busy}>
                          Save quantities
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="operation-detail">
                      <span>Received / Damaged / Accepted</span>
                      <b>
                        {line.received_qty ?? 0} / {line.damaged_qty ?? 0} / {line.accepted_qty ?? 0}
                      </b>
                    </div>
                  )}
                  {line.status && (
                    <div className="operation-detail">
                      <span>Line status</span>
                      <Status value={line.status} />
                    </div>
                  )}
                </div>
              )) : <p className="muted">No receipt lines found.</p>}

              {details.receipt.status === "OPEN" && (
                <div className="form-actions">
                  <button
                    className="primary"
                    onClick={completeReceiving}
                    disabled={busy || !receiptCounted}
                  >
                    Complete receiving
                  </button>
                  {!receiptCounted && (
                    <span className="muted">Record received quantities for every line first.</span>
                  )}
                </div>
              )}
            </>
          )}

          {putawayTasks.length > 0 && (
            <>
              <h3>Putaway tasks</h3>
              {putawayTasks.map(task => (
                <div className="panel" key={task.id}>
                  <div className="operation-detail">
                    <span>Task number</span>
                    <b>{task.task_number}</b>
                  </div>
                  <div className="operation-detail">
                    <span>SKU</span>
                    <b>{task.sku_code} — {task.sku_description}</b>
                  </div>
                  <div className="operation-detail">
                    <span>Quantity</span>
                    <b>{task.quantity}</b>
                  </div>
                  <div className="operation-detail">
                    <span>Source location</span>
                    <b>{task.source_location_code || "Receiving"}</b>
                  </div>
                  <div className="operation-detail">
                    <span>Task status</span>
                    <Status value={task.status} />
                  </div>

                  {task.status === "PENDING" && (
                    <form className="form-grid" onSubmit={e => assignPutaway(e, task)}>
                      <div className="field full-field">
                        <label>Destination location</label>
                        <select name="destination_location_id" required defaultValue="">
                          <option value="" disabled>Select active destination</option>
                          {availableDestinations
                            .filter(location => Number(location.id) !== Number(task.source_location_id))
                            .map(location => (
                              <option key={location.id} value={location.id}>
                                {location.code} — {location.type} (Capacity: {location.capacity})
                              </option>
                            ))}
                        </select>
                      </div>
                      <div className="form-actions">
                        <button className="primary" disabled={busy}>Assign putaway</button>
                      </div>
                    </form>
                  )}

                  {task.status === "ASSIGNED" && (
                    <>
                      <div className="operation-detail">
                        <span>Destination location</span>
                        <b>{task.destination_location_code || "Assigned"}</b>
                      </div>
                      <div className="form-actions">
                        <button
                          className="primary"
                          onClick={() => completePutaway(task)}
                          disabled={busy}
                        >
                          Complete putaway
                        </button>
                      </div>
                    </>
                  )}

                  {task.status === "COMPLETED" && (
                    <div className="operation-detail">
                      <span>Moved quantity</span>
                      <b>{task.moved_qty ?? task.quantity} units</b>
                    </div>
                  )}
                </div>
              ))}
            </>
          )}

          {details.receipt?.status === "COMPLETED" && putawayTasks.length === 0 && (
            <p className="muted">Receiving is complete. No putaway tasks were generated for this receipt.</p>
          )}
        </Modal>
      )}
    </>
  );
}
function OrderTable({ rows }) { return <Table rows={rows} columns={[{ label: "Order number", key: "order_number" }, { label: "Customer", key: "customer_name" }, { label: "Warehouse", key: "warehouse_code" }, { label: "Lines", key: "line_count" }, { label: "Status", render: r => <Status value={r.status} /> }]} />; }
export default App;
