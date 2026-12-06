import React, { useEffect, useState } from "react";
import api from "./api.js";

const moneyless = n => Number(n || 0).toLocaleString();

export default function Notifications() {
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pagination, setPagination] = useState({});
  const [type, setType] = useState("");
  const [priority, setPriority] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const params = { page, limit: 25 };
      if (type) params.type = type;
      if (priority) params.priority = priority;
      if (status) params.status = status;

      const { data } = await api.get("/notifications", { params });
      setItems(data.items || []);
      setPagination(data.pagination || {});
      setUnreadCount(data.unreadCount || 0);
    } catch (err) {
      setError(err.response?.data?.message || "Unable to load notifications.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [page, type, priority, status]);

  const markRead = async id => {
    try {
      await api.patch(`/notifications/${id}/read`);
      setMessage("Notification marked as read.");
      load();
    } catch (err) {
      setError(err.response?.data?.message || "Could not update notification.");
    }
  };

  const markAllRead = async () => {
    try {
      const { data } = await api.patch("/notifications/read-all");
      setMessage(`${moneyless(data.updatedCount)} notification(s) marked as read.`);
      load();
    } catch (err) {
      setError(err.response?.data?.message || "Could not mark notifications as read.");
    }
  };

  const generateAlerts = async () => {
    try {
      setGenerating(true);
      setMessage("");
      setError("");
      const { data } = await api.post("/notifications/generate");
      setMessage(
        `Alert scan completed. ${data.summary?.created || 0} new alert(s) created; ${data.summary?.updated || 0} updated.`
      );
      setPage(1);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Automatic alert generation failed.");
    } finally {
      setGenerating(false);
    }
  };

  const priorityClass = value =>
    `notification-priority priority-${String(value || "").toLowerCase()}`;

  return (
    <div>
      <div className="page-title">
        <div>
          <h1>Notification Centre</h1>
          <p>Warehouse alerts, operational updates and action tracking.</p>
        </div>
        <div className="actions">
          <button className="secondary" onClick={load} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
          <button className="primary" onClick={generateAlerts} disabled={generating}>
            {generating ? "Scanning..." : "Generate Alerts"}
          </button>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div><span>Unread Notifications</span><strong>{moneyless(unreadCount)}</strong><small>Requires attention</small></div>
        </div>
        <div className="stat-card">
          <div><span>Total Notifications</span><strong>{moneyless(pagination.total)}</strong><small>Matching current filters</small></div>
        </div>
        <div className="stat-card">
          <div><span>Current Page</span><strong>{moneyless(page)}</strong><small>Of {moneyless(pagination.totalPages || 0)}</small></div>
        </div>
      </div>

      {message && <p className="success">{message}</p>}
      {error && <p className="error">{error}</p>}

      <div className="panel">
        <div className="toolbar">
          <div className="field">
            <label>Notification type</label>
            <select value={type} onChange={e => { setType(e.target.value); setPage(1); }}>
              <option value="">All types</option>
              <option value="LOW_STOCK">Low stock</option>
              <option value="REPLENISHMENT">Replenishment</option>
              <option value="INBOUND_DELAY">Inbound delay</option>
              <option value="ORDER_DELAY">Order delay</option>
              <option value="EXCEPTION">Exception</option>
            </select>
          </div>

          <div className="field">
            <label>Priority</label>
            <select value={priority} onChange={e => { setPriority(e.target.value); setPage(1); }}>
              <option value="">All priorities</option>
              <option value="CRITICAL">Critical</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>
          </div>

          <div className="field">
            <label>Status</label>
            <select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>
              <option value="">All statuses</option>
              <option value="unread">Unread</option>
              <option value="read">Read</option>
            </select>
          </div>

          <div className="form-actions">
            <button className="secondary" onClick={markAllRead} disabled={!unreadCount}>
              Mark all as read
            </button>
          </div>
        </div>

        {loading ? (
          <p className="muted">Loading notifications...</p>
        ) : items.length === 0 ? (
          <p className="muted">No notifications found for the selected filters.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Notification</th>
                  <th>Type</th>
                  <th>Priority</th>
                  <th>Warehouse</th>
                  <th>Reference</th>
                  <th>Date</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map(item => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.title}</strong>
                      <div className="muted">{item.message}</div>
                    </td>
                    <td>{String(item.notification_type).replaceAll("_", " ")}</td>
                    <td><span className={priorityClass(item.priority)}>{item.priority}</span></td>
                    <td>{item.warehouse_name || "All warehouses"}</td>
                    <td>{item.reference || "—"}</td>
                    <td>{item.created_at ? new Date(item.created_at.replace(" ", "T") + (item.created_at.endsWith("Z") ? "" : "Z")).toLocaleString() : "—"}</td>
                    <td>{item.is_read ? "Read" : "Unread"}</td>
                    <td>
                      {!item.is_read && (
                        <button className="secondary" onClick={() => markRead(item.id)}>
                          Mark read
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="form-actions">
          <button className="secondary" disabled={page <= 1 || loading} onClick={() => setPage(p => p - 1)}>
            Previous
          </button>
          <span className="muted">Page {page} of {pagination.totalPages || 0}</span>
          <button className="secondary" disabled={page >= (pagination.totalPages || 0) || loading} onClick={() => setPage(p => p + 1)}>
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
