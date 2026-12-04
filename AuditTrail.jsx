
import React, { useEffect, useState } from "react";
import {
  Activity,
  Search,
  RefreshCw,
  Eye,
  X,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  CalendarDays,
  FileSearch
} from "lucide-react";
import api from "./api.js";

export default function AuditTrail() {
  const [access, setAccess] = useState(null);
  const [users, setUsers] = useState([]);
  const [activities, setActivities] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 25,
    total: 0,
    totalPages: 0
  });

  const [filters, setFilters] = useState({
    user_id: "",
    module: "",
    action: "",
    from: "",
    to: ""
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedEvent, setSelectedEvent] = useState(null);

  const isAuthorized =
    access?.role === "ADMIN" || access?.role === "SUPERVISOR";

  async function loadAudit(page = 1, selectedFilters = filters) {
    try {
      setLoading(true);
      setError("");

      const params = {
        page,
        limit: 25
      };

      Object.entries(selectedFilters).forEach(([key, value]) => {
        if (value !== "") params[key] = value;
      });

      const response = await api.get("/audit-trail", { params });

      setActivities(response.data.activities || []);
      setPagination(response.data.pagination);
    } catch (err) {
      setError(
        err.response?.data?.message ||
        "Unable to load audit records."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    async function initialize() {
      try {
        setLoading(true);
        setError("");

        const accessResponse = await api.get("/access/me");
        const currentAccess = accessResponse.data;

        setAccess(currentAccess);

        if (
          currentAccess.role !== "ADMIN" &&
          currentAccess.role !== "SUPERVISOR"
        ) {
          setError("You do not have permission to view the audit trail.");
          setLoading(false);
          return;
        }

        const usersResponse = await api.get("/users");
        setUsers(usersResponse.data || []);

        await loadAudit(1, {
          user_id: "",
          module: "",
          action: "",
          from: "",
          to: ""
        });
      } catch (err) {
        setError(
          err.response?.data?.message ||
          "Unable to verify access or load audit records."
        );
        setLoading(false);
      }
    }

    initialize();
  }, []);

  function updateFilter(key, value) {
    setFilters(previous => ({
      ...previous,
      [key]: value
    }));
  }

  function applyFilters(e) {
    e.preventDefault();

    if (filters.from && filters.to && filters.from > filters.to) {
      setError("The start date cannot be after the end date.");
      return;
    }

    loadAudit(1, filters);
  }

  function clearFilters() {
    const emptyFilters = {
      user_id: "",
      module: "",
      action: "",
      from: "",
      to: ""
    };

    setFilters(emptyFilters);
    loadAudit(1, emptyFilters);
  }

  async function openDetails(id) {
    try {
      const response = await api.get(`/audit-trail/${id}`);
      setSelectedEvent(response.data.activity);
    } catch (err) {
      setError(
        err.response?.data?.message ||
        "Unable to retrieve event details."
      );
    }
  }

  function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value.replace(" ", "T") + "Z");

    if (Number.isNaN(date.getTime())) return value;

    return date.toLocaleString();
  }

  function statusClass(action = "") {
    if (/DELETE|DEACTIVAT|FAILED|REJECT/i.test(action)) {
      return "audit-status danger";
    }

    if (/CREATE|COMPLETE|DISPATCH|ACTIVAT|RELEASE/i.test(action)) {
      return "audit-status success";
    }

    return "audit-status neutral";
  }

  if (!access && loading) {
    return <div className="panel" style={{ padding: 25 }}>Verifying audit access...</div>;
  }

  if (!isAuthorized) {
    return (
      <div className="panel" style={{ padding: 30 }}>
        <ShieldCheck size={30} color="#d88b30" />
        <h3>Restricted access</h3>
        <p className="muted">
          Audit Trail is available only to administrators and warehouse supervisors.
        </p>
        {error && <p className="error">{error}</p>}
      </div>
    );
  }

  return (
    <>
      <div className="page-title">
        <div>
          <h1>Audit Trail</h1>
          <p>Monitor user actions and maintain operational accountability.</p>
        </div>

        <button
          className="secondary"
          onClick={() => loadAudit(pagination.page)}
          disabled={loading}
        >
          <RefreshCw size={15} />
          Refresh
        </button>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div>
            <span>Total audit events</span>
            <strong>{Number(pagination.total || 0).toLocaleString()}</strong>
            <small>All recorded activities</small>
          </div>
          <div className="stat-icon">
            <Activity size={21} />
          </div>
        </div>

        <div className="stat-card">
          <div>
            <span>Events on this page</span>
            <strong>{activities.length}</strong>
            <small>Current result set</small>
          </div>
          <div className="stat-icon green">
            <FileSearch size={21} />
          </div>
        </div>

        <div className="stat-card">
          <div>
            <span>Total pages</span>
            <strong>{pagination.totalPages || 0}</strong>
            <small>25 records per page</small>
          </div>
          <div className="stat-icon purple">
            <CalendarDays size={21} />
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>Activity filters</h3>
            <p>Find events by user, module, action or date.</p>
          </div>
        </div>

        <form onSubmit={applyFilters} className="form-grid">
          <div className="field">
            <label>User</label>
            <select
              value={filters.user_id}
              onChange={e => updateFilter("user_id", e.target.value)}
            >
              <option value="">All users</option>
              {users.map(user => (
                <option key={user.id} value={user.id}>
                  {user.name} ({user.email})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Module</label>
            <select
              value={filters.module}
              onChange={e => updateFilter("module", e.target.value)}
            >
              <option value="">All modules</option>
              {[
                "USER_MANAGEMENT",
                "INVENTORY",
                "INBOUND",
                "OUTBOUND",
                "PICKING",
                "PACKING",
                "SHIPPING",
                "RETURNS",
                "EXCEPTIONS"
              ].map(module => (
                <option key={module} value={module}>{module}</option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Action</label>
            <input
              type="text"
              placeholder="e.g. USER_CREATED"
              value={filters.action}
              onChange={e => updateFilter("action", e.target.value)}
            />
          </div>

          <div className="field">
            <label>From date</label>
            <input
              type="date"
              value={filters.from}
              onChange={e => updateFilter("from", e.target.value)}
            />
          </div>

          <div className="field">
            <label>To date</label>
            <input
              type="date"
              value={filters.to}
              onChange={e => updateFilter("to", e.target.value)}
            />
          </div>

          <div className="field" style={{ alignSelf: "end" }}>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="primary" type="submit" disabled={loading}>
                <Search size={14} /> Apply
              </button>
              <button
                className="secondary"
                type="button"
                onClick={clearFilters}
              >
                Clear
              </button>
            </div>
          </div>
        </form>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>System activity history</h3>
            <p>
              Showing {activities.length} of{" "}
              {Number(pagination.total || 0).toLocaleString()} events
            </p>
          </div>
          <span className="live-indicator">
            <span className="green-dot" /> AUDIT MONITOR
          </span>
        </div>

        {loading ? (
          <div style={{ padding: 25 }}>Loading audit records...</div>
        ) : activities.length === 0 ? (
          <div style={{ padding: 30, textAlign: "center" }}>
            <FileSearch size={28} color="#8490a3" />
            <p>No matching audit events found.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Event ID</th>
                  <th>Performed by</th>
                  <th>Module</th>
                  <th>Action</th>
                  <th>Reference</th>
                  <th>Date & time</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {activities.map(event => (
                  <tr key={event.id}>
                    <td>#{event.id}</td>
                    <td>
                      <strong>{event.performed_by || "System"}</strong>
                      <br />
                      <small>{event.user_email || "System process"}</small>
                    </td>
                    <td>{event.module}</td>
                    <td>
                      <span className={statusClass(event.action)}>
                        {event.action}
                      </span>
                    </td>
                    <td>{event.reference || "—"}</td>
                    <td>{formatDate(event.created_at)}</td>
                    <td>
                      <button
                        className="secondary"
                        style={{ padding: "6px 9px" }}
                        onClick={() => openDetails(event.id)}
                        title="View event details"
                      >
                        <Eye size={14} /> View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div style={{
          padding: 16,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12
        }}>
          <small className="muted">
            Page {pagination.page} of {pagination.totalPages || 1}
          </small>

          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="secondary"
              disabled={loading || pagination.page <= 1}
              onClick={() => loadAudit(pagination.page - 1)}
            >
              <ChevronLeft size={15} /> Previous
            </button>

            <button
              className="secondary"
              disabled={
                loading ||
                pagination.page >= pagination.totalPages
              }
              onClick={() => loadAudit(pagination.page + 1)}
            >
              Next <ChevronRight size={15} />
            </button>
          </div>
        </div>
      </div>

      {selectedEvent && (
        <div
          className="modal-backdrop"
          onClick={() => setSelectedEvent(null)}
        >
          <div
            className="modal"
            onClick={e => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <h3>Audit event #{selectedEvent.id}</h3>
                <p className="muted">Complete event information</p>
              </div>
              <button
                className="icon-btn"
                onClick={() => setSelectedEvent(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: 22, display: "grid", gap: 15 }}>
              {[
                ["Event ID", selectedEvent.id],
                ["Performed by", selectedEvent.performed_by || "System"],
                ["User email", selectedEvent.user_email || "System process"],
                ["User ID", selectedEvent.user_id ?? "—"],
                ["Module", selectedEvent.module],
                ["Action", selectedEvent.action],
                ["Reference", selectedEvent.reference || "—"],
                ["Date & time", formatDate(selectedEvent.created_at)]
              ].map(([label, value]) => (
                <div key={label}>
                  <small className="muted">{label}</small>
                  <div style={{ fontWeight: 700, marginTop: 4 }}>
                    {String(value)}
                  </div>
                </div>
              ))}

              <div>
                <small className="muted">Event details</small>
                <p style={{
                  background: "#f6f8fb",
                  padding: 13,
                  borderRadius: 7,
                  fontSize: 12,
                  lineHeight: 1.6,
                  whiteSpace: "pre-wrap",
                  overflowWrap: "anywhere"
                }}>
                  {selectedEvent.details || "No additional details recorded."}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}