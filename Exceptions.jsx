import React, { useEffect, useState } from "react";
import {
  AlertTriangle, RefreshCw, Search, UserRound, Clock3,
  CheckCircle2, ClipboardList, X, Plus, History,
  MessageSquare, ShieldAlert
} from "lucide-react";
import api from "./api.js";

const number = value => Number(value || 0).toLocaleString();

const formatLabel = value =>
  String(value || "").replaceAll("_", " ");

function Exceptions() {
  const [summary, setSummary] = useState({});
  const [exceptions, setExceptions] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [users, setUsers] = useState([]);
  const [selected, setSelected] = useState(null);
  const [history, setHistory] = useState([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [search, setSearch] = useState("");
  const [note, setNote] = useState("");
  const [resolutionNote, setResolutionNote] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newPriority, setNewPriority] = useState("MEDIUM");
  const [newWarehouse, setNewWarehouse] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function load() {
    try {
      setLoading(true);
      setError("");

      const params = new URLSearchParams();
      if (warehouseId) params.set("warehouse_id", warehouseId);
      if (status) params.set("status", status);
      if (priority) params.set("priority", priority);
      if (search.trim()) params.set("search", search.trim());

      const suffix = params.toString() ? `?${params.toString()}` : "";

      const [s, e, w, u] = await Promise.all([
        api.get("/exceptions/summary"),
        api.get(`/exceptions${suffix}`),
        api.get("/warehouses"),
        api.get("/users")
      ]);

      setSummary(s.data.summary || {});
      setExceptions(e.data.exceptions || []);
      setWarehouses(w.data || []);
      setUsers((u.data || []).filter(user => user.active));
    } catch (err) {
      setError(
        err.response?.data?.message ||
        `Request failed: ${err.config?.url || "unknown endpoint"} | HTTP ${err.response?.status || "network error"} | ${err.response?.data?.message || err.message}`
      );
    } finally {
      setLoading(false);
    }
  }

  async function openException(id) {
    try {
      setError("");
      const [detail, audit] = await Promise.all([
        api.get(`/exceptions/${id}`),
        api.get(`/exceptions/${id}/history`)
      ]);
      setSelected(detail.data.exception);
      setHistory(audit.data.history || []);
      setNote("");
      setResolutionNote(detail.data.exception.resolution_note || "");
    } catch (err) {
      setError(err.response?.data?.message || "Unable to load exception details.");
    }
  }

  async function refreshSelected() {
    if (selected) await openException(selected.id);
    await load();
  }

  async function assignException(value) {
    if (!selected) return;
    try {
      setSaving(true);
      setError("");
      await api.put(`/exceptions/${selected.id}/assign`, {
        assigned_to: value ? Number(value) : null
      });
      setMessage("Exception assignment updated.");
      await refreshSelected();
    } catch (err) {
      setError(err.response?.data?.message || "Assignment failed.");
    } finally {
      setSaving(false);
    }
  }

  async function addNote() {
    if (!selected || !note.trim()) return;
    try {
      setSaving(true);
      setError("");
      await api.post(`/exceptions/${selected.id}/notes`, {
        note: note.trim()
      });
      setMessage("Investigation note added.");
      setNote("");
      await refreshSelected();
    } catch (err) {
      setError(err.response?.data?.message || "Unable to add note.");
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(nextStatus) {
    if (!selected) return;

    if (
      ["RESOLVED", "CLOSED"].includes(nextStatus) &&
      !resolutionNote.trim()
    ) {
      setError("Enter a resolution note before resolving or closing this exception.");
      return;
    }

    try {
      setSaving(true);
      setError("");
      await api.put(`/exceptions/${selected.id}/status`, {
        status: nextStatus,
        ...( ["RESOLVED", "CLOSED"].includes(nextStatus)
          ? { resolution_note: resolutionNote.trim() }
          : {})
      });
      setMessage(`Exception status changed to ${formatLabel(nextStatus)}.`);
      await refreshSelected();
    } catch (err) {
      setError(err.response?.data?.message || "Unable to update exception status.");
    } finally {
      setSaving(false);
    }
  }

  async function createException(event) {
    event.preventDefault();
    if (!newWarehouse || !newDescription.trim()) {
      setError("Select a warehouse and enter an exception description.");
      return;
    }

    try {
      setSaving(true);
      setError("");
      await api.post("/exceptions", {
        warehouse_id: Number(newWarehouse),
        description: newDescription.trim(),
        priority: newPriority
      });
      setMessage("Manual exception created successfully.");
      setNewDescription("");
      setNewPriority("MEDIUM");
      setShowCreate(false);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Unable to create exception.");
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    load();
  }, [warehouseId, status, priority]);

  useEffect(() => {
    const timer = setTimeout(() => load(), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const stats = [
    ["Total exceptions", summary.total, ClipboardList, "blue"],
    ["New", summary.new_count, AlertTriangle, "orange"],
    ["In progress", summary.in_progress, Clock3, "purple"],
    ["Resolved", summary.resolved, CheckCircle2, "green"],
    ["Closed", summary.closed, ShieldAlert, "gray"],
    ["Assigned", summary.assigned, UserRound, "blue"]
  ];

  if (loading && !exceptions.length) {
    return <div className="loading">Loading Exceptions Management...</div>;
  }

  return (
    <div className="operations-page exceptions-page">
      <div className="page-title">
        <div>
          <h1>Exception Management</h1>
          <p>Identify, investigate, assign and resolve warehouse exceptions</p>
        </div>
        <div className="operations-toolbar">
          <button className="primary" onClick={() => setShowCreate(true)}>
            <Plus size={16} /> Create Exception
          </button>
          <button className="secondary" onClick={load} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      {error && <div className="error">{error}</div>}
      {message && (
        <div className="exceptions-message">
          <CheckCircle2 size={16} /> {message}
          <button onClick={() => setMessage("")} aria-label="Dismiss message">
            <X size={15} />
          </button>
        </div>
      )}

      <div className="operations-status">
        <span><i className="green-dot" /> Exception service connected</span>
        <small>Live exception register and audit tracking</small>
      </div>

      <div className="operations-kpi-grid exceptions-kpi-grid">
        {stats.map(([label, value, Icon, accent]) => (
          <div className="operations-kpi" key={label}>
            <div>
              <span>{label}</span>
              <strong>{number(value)}</strong>
            </div>
            <div className={`operations-kpi-icon ${accent}`}>
              <Icon size={21} />
            </div>
          </div>
        ))}
      </div>

      <section className="panel operations-table-panel">
        <div className="operations-panel-heading">
          <div>
            <h3>Exception register</h3>
            <p>Search and filter detected warehouse issues</p>
          </div>
          <AlertTriangle size={20} />
        </div>

        <div className="exceptions-filters">
          <div className="exceptions-search">
            <Search size={17} />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search reference, SKU or description..."
            />
          </div>

          <select value={warehouseId} onChange={e => setWarehouseId(e.target.value)}>
            <option value="">All warehouses</option>
            {warehouses.map(w => (
              <option key={w.id} value={w.id}>
                {w.code} · {w.name}
              </option>
            ))}
          </select>

          <select value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {["NEW", "IN_PROGRESS", "RESOLVED", "CLOSED"].map(v => (
              <option key={v} value={v}>{formatLabel(v)}</option>
            ))}
          </select>

          <select value={priority} onChange={e => setPriority(e.target.value)}>
            <option value="">All priorities</option>
            {["CRITICAL", "HIGH", "MEDIUM", "LOW"].map(v => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
        </div>

        <div className="table-wrap">
          <table className="operations-table exceptions-table">
            <thead>
              <tr>
                <th>Exception</th>
                <th>Reference / SKU</th>
                <th>Warehouse</th>
                <th>Qty</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Assigned to</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {exceptions.map(item => (
                <tr key={item.id}>
                  <td>
                    <strong>#{item.id} · {formatLabel(item.source_type)}</strong>
                    <small>{item.description}</small>
                  </td>
                  <td>
                    <strong>{item.reference || "Manual"}</strong>
                    <small>{item.sku_code || "—"}</small>
                  </td>
                  <td>
                    <strong>{item.warehouse_code}</strong>
                    <small>{item.warehouse_name}</small>
                  </td>
                  <td>{number(item.quantity)}</td>
                  <td>
                    <span className={`exception-priority ${String(item.priority).toLowerCase()}`}>
                      {item.priority}
                    </span>
                  </td>
                  <td>
                    <span className={`exception-status ${String(item.status).toLowerCase()}`}>
                      {formatLabel(item.status)}
                    </span>
                  </td>
                  <td>{item.assigned_to_name || "Unassigned"}</td>
                  <td>
                    <button className="secondary exceptions-view" onClick={() => openException(item.id)}>
                      View details
                    </button>
                  </td>
                </tr>
              ))}
              {!exceptions.length && (
                <tr><td colSpan="8">No exceptions match the selected filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selected && (
        <div className="exceptions-overlay" onClick={() => setSelected(null)}>
          <section className="exceptions-drawer" onClick={e => e.stopPropagation()}>
            <div className="exceptions-drawer-heading">
              <div>
                <span className="eyebrow">EXCEPTION #{selected.id}</span>
                <h2>{formatLabel(selected.source_type)}</h2>
                <p>{selected.reference || "Manual exception"} · {selected.warehouse_code}</p>
              </div>
              <button className="secondary" onClick={() => setSelected(null)}>
                <X size={17} />
              </button>
            </div>

            <div className="exceptions-detail-grid">
              <div><small>SKU</small><strong>{selected.sku_code || "—"}</strong></div>
              <div><small>Quantity</small><strong>{number(selected.quantity)}</strong></div>
              <div><small>Priority</small><strong>{selected.priority}</strong></div>
              <div><small>Status</small><strong>{formatLabel(selected.status)}</strong></div>
              <div><small>Warehouse</small><strong>{selected.warehouse_name}</strong></div>
              <div><small>Detected</small><strong>{selected.detected_at}</strong></div>
            </div>

            <div className="exceptions-detail-block">
              <h3>Description</h3>
              <p>{selected.description}</p>
            </div>

            <div className="exceptions-detail-block">
              <h3>Assignment</h3>
              <select
                value={selected.assigned_to || ""}
                disabled={saving}
                onChange={e => assignException(e.target.value)}
              >
                <option value="">Unassigned</option>
                {users.map(user => (
                  <option key={user.id} value={user.id}>
                    {user.name} · {user.role}
                  </option>
                ))}
              </select>
            </div>

            <div className="exceptions-detail-block">
              <h3>Investigation notes</h3>
              <textarea
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="Record investigation findings..."
                rows="3"
              />
              <button className="primary" onClick={addNote} disabled={saving || !note.trim()}>
                <MessageSquare size={15} /> Add note
              </button>
            </div>

            <div className="exceptions-detail-block">
              <h3>Status and resolution</h3>
              <textarea
                value={resolutionNote}
                onChange={e => setResolutionNote(e.target.value)}
                placeholder="Enter resolution remarks before resolving or closing..."
                rows="3"
              />
              <div className="exceptions-status-actions">
                {selected.status === "NEW" && (
                  <button className="primary" disabled={saving} onClick={() => changeStatus("IN_PROGRESS")}>
                    Start investigation
                  </button>
                )}
                {selected.status === "IN_PROGRESS" && (
                  <button className="primary" disabled={saving} onClick={() => changeStatus("RESOLVED")}>
                    Mark resolved
                  </button>
                )}
                {selected.status === "RESOLVED" && (
                  <button className="primary" disabled={saving} onClick={() => changeStatus("CLOSED")}>
                    Close exception
                  </button>
                )}
              </div>
              {selected.resolved_by_name && (
                <p className="tiny muted">
                  Resolved by {selected.resolved_by_name} · {selected.resolved_at}
                </p>
              )}
            </div>

            <div className="exceptions-detail-block">
              <h3><History size={17} /> Audit history</h3>
              <div className="exceptions-history">
                {history.map(item => (
                  <div className="exceptions-history-item" key={item.id}>
                    <span className="history-dot" />
                    <div>
                      <strong>{formatLabel(item.action)}</strong>
                      <p>{item.note}</p>
                      <small>{item.user_name || "System"} · {item.created_at}</small>
                    </div>
                  </div>
                ))}
                {!history.length && <p>No audit history available.</p>}
              </div>
            </div>
          </section>
        </div>
      )}

      {showCreate && (
        <div className="exceptions-overlay" onClick={() => setShowCreate(false)}>
          <section className="exceptions-create-modal" onClick={e => e.stopPropagation()}>
            <div className="exceptions-drawer-heading">
              <div>
                <span className="eyebrow">WAREHOUSE OPERATIONS</span>
                <h2>Create manual exception</h2>
              </div>
              <button className="secondary" onClick={() => setShowCreate(false)}>
                <X size={17} />
              </button>
            </div>

            <form onSubmit={createException}>
              <label>Warehouse</label>
              <select value={newWarehouse} onChange={e => setNewWarehouse(e.target.value)} required>
                <option value="">Select warehouse</option>
                {warehouses.map(w => (
                  <option key={w.id} value={w.id}>{w.code} · {w.name}</option>
                ))}
              </select>

              <label>Priority</label>
              <select value={newPriority} onChange={e => setNewPriority(e.target.value)}>
                {["LOW", "MEDIUM", "HIGH", "CRITICAL"].map(v => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>

              <label>Description</label>
              <textarea
                value={newDescription}
                onChange={e => setNewDescription(e.target.value)}
                placeholder="Describe the warehouse exception..."
                rows="4"
                required
              />

              <button className="primary" type="submit" disabled={saving}>
                <Plus size={16} /> {saving ? "Creating..." : "Create exception"}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

export default Exceptions;
