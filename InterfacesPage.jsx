import React, { useEffect, useState } from "react";
import { RefreshCw, Network, ArrowDownToLine, ArrowUpFromLine, CheckCircle2, XCircle, Clock3, Eye, X } from "lucide-react";
import api from "./api.js";

const fmt = value => Number(value || 0).toLocaleString();

const formatDate = value => {
  if (!value) return "—";
  const parsed = new Date(String(value).replace(" ", "T") + "Z");
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
};

const statusClass = value =>
  `notification-priority priority-${String(value || "pending").toLowerCase()}`;

function Metric({ label, value, note, icon: Icon }) {
  return (
    <div className="stat-card">
      <div>
        <span>{label}</span>
        <strong>{fmt(value)}</strong>
        <small>{note}</small>
      </div>
      <div className="stat-icon">
        <Icon size={21} />
      </div>
    </div>
  );
}

export default function InterfacesPage() {
  const [summary, setSummary] = useState(null);
  const [configs, setConfigs] = useState([]);
  const [messages, setMessages] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1, limit: 20, total: 0, totalPages: 0
  });
  const [status, setStatus] = useState("");
  const [direction, setDirection] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [logs, setLogs] = useState([]);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = async (page = 1) => {
    try {
      setLoading(true);
      setError("");

      const params = { page, limit: 20 };
      if (status) params.status = status;
      if (direction) params.direction = direction;

      const [summaryRes, configsRes, messagesRes] = await Promise.all([
        api.get("/interfaces/summary"),
        api.get("/interfaces/configs"),
        api.get("/interfaces/messages", { params })
      ]);

      setSummary(summaryRes.data);
      setConfigs(configsRes.data.configs || []);
      setMessages(messagesRes.data.messages || []);
      setPagination(messagesRes.data.pagination || {
        page: 1, limit: 20, total: 0, totalPages: 0
      });
    } catch (err) {
      setError(
        err.response?.data?.message ||
        "Unable to load interface monitoring data."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(1);
  }, [status, direction]);

  const openDetails = async message => {
    setSelected({ ...message, loading: true });
    setDetailLoading(true);
    setLogs([]);

    try {
      const [detailRes, logsRes] = await Promise.all([
        api.get(`/interfaces/messages/${message.id}`),
        api.get(`/interfaces/messages/${message.id}/logs`)
      ]);

      const detail = detailRes.data.message || detailRes.data;
      setSelected({ ...detail, loading: false });
      setLogs(logsRes.data.logs || []);
    } catch (err) {
      setSelected(current => current ? { ...current, loading: false } : null);
      setError(
        err.response?.data?.message ||
        "Unable to load message details."
      );
    } finally {
      setDetailLoading(false);
    }
  };

  const closeDetails = () => {
    setSelected(null);
    setLogs([]);
  };

  const totalMessages = summary?.totalMessages || 0;
  const enabledInterfaces = summary?.enabledInterfaces || 0;
  const statusCounts = summary?.statuses || [];
  const countFor = key => {
    const item = statusCounts.find(
      item => String(item.status).toUpperCase() === key
    );
    return item?.count || 0;
  };

  return (
    <div>
      <div className="page-title">
        <div>
          <h1>Interface Monitor</h1>
          <p>Monitor inbound and outbound data exchange between WareNex and external systems.</p>
        </div>
        <button
          className="secondary"
          onClick={() => load(pagination.page)}
          disabled={loading}
        >
          <RefreshCw size={15} />
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="stats-grid">
        <Metric
          label="Total Messages"
          value={totalMessages}
          note="Recorded interface messages"
          icon={Network}
        />
        <Metric
          label="Enabled Interfaces"
          value={enabledInterfaces}
          note="Configured and enabled"
          icon={CheckCircle2}
        />
        <Metric
          label="Successful Messages"
          value={countFor("SUCCESS")}
          note="Successfully processed"
          icon={CheckCircle2}
        />
        <Metric
          label="Failed Messages"
          value={countFor("FAILED")}
          note="Require investigation"
          icon={XCircle}
        />
      </div>

      <div className="panel">
        <div className="panel-heading">
          <div>
            <h2>Configured interfaces</h2>
            <p className="muted">External-system integration definitions currently registered in WareNex.</p>
          </div>
        </div>

        {loading && !configs.length ? (
          <p className="muted">Loading interface configurations...</p>
        ) : configs.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Interface</th>
                  <th>External system</th>
                  <th>Direction</th>
                  <th>Protocol</th>
                  <th>Messages</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {configs.map(config => (
                  <tr key={config.id}>
                    <td>
                      <strong>{config.name}</strong>
                      <div className="muted">{config.interface_key}</div>
                      <small className="muted">{config.description}</small>
                    </td>
                    <td>{config.system_name}</td>
                    <td>
                      <span className="actions">
                        {config.direction === "INBOUND" ? (
                          <ArrowDownToLine size={15} />
                        ) : (
                          <ArrowUpFromLine size={15} />
                        )}
                        {config.direction}
                      </span>
                    </td>
                    <td>{config.protocol}</td>
                    <td>{fmt(config.total_messages)}</td>
                    <td>
                      <span className={statusClass(config.is_enabled ? "SUCCESS" : "FAILED")}>
                        {config.is_enabled ? "ENABLED" : "DISABLED"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">No interface configurations found.</p>
        )}
      </div>

      <div className="panel">
        <div className="panel-heading">
          <div>
            <h2>Interface message history</h2>
            <p className="muted">Review inbound and outbound messages and their processing status.</p>
          </div>
        </div>

        <div className="toolbar">
          <div className="field">
            <label htmlFor="interface-status-filter">Message status</label>
            <select
              id="interface-status-filter"
              value={status}
              onChange={e => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              {["RECEIVED", "QUEUED", "PROCESSING", "SUCCESS", "FAILED", "RETRYING"].map(value => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="interface-direction-filter">Direction</label>
            <select
              id="interface-direction-filter"
              value={direction}
              onChange={e => setDirection(e.target.value)}
            >
              <option value="">All directions</option>
              <option value="INBOUND">INBOUND</option>
              <option value="OUTBOUND">OUTBOUND</option>
            </select>
          </div>

          <span className="muted tiny">
            {fmt(pagination.total)} messages
          </span>
        </div>

        {loading ? (
          <p className="muted">Loading messages...</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Message key</th>
                  <th>Type</th>
                  <th>Direction</th>
                  <th>External reference</th>
                  <th>Status</th>
                  <th>Attempts</th>
                  <th>Received</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {messages.length ? messages.map(message => (
                  <tr key={message.id}>
                    <td><strong>{message.message_key}</strong></td>
                    <td>{message.message_type || "—"}</td>
                    <td>{message.direction}</td>
                    <td>{message.external_reference || "—"}</td>
                    <td>
                      <span className={statusClass(message.status)}>
                        {message.status}
                      </span>
                    </td>
                    <td>{fmt(message.attempts)} / {fmt(message.max_attempts)}</td>
                    <td>{formatDate(message.received_at || message.created_at)}</td>
                    <td>
                      <button
                        className="secondary"
                        onClick={() => openDetails(message)}
                      >
                        <Eye size={14} /> View
                      </button>
                    </td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan="8" className="empty">
                      No interface messages found. Messages will appear here when interface processing is implemented.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        <div className="toolbar">
          <span className="muted tiny">
            Page {pagination.page} of {pagination.totalPages || 1}
          </span>
          <div className="actions">
            <button
              className="secondary"
              disabled={loading || pagination.page <= 1}
              onClick={() => load(pagination.page - 1)}
            >
              Previous
            </button>
            <button
              className="secondary"
              disabled={loading || pagination.page >= pagination.totalPages}
              onClick={() => load(pagination.page + 1)}
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {selected && (
        <div className="modal-backdrop" onMouseDown={e => {
          if (e.target === e.currentTarget) closeDetails();
        }}>
          <div className="modal">
            <div className="modal-head">
              <div>
                <h3>Interface message details</h3>
                <small className="muted">{selected.message_key}</small>
              </div>
              <button className="icon-btn" onClick={closeDetails}>
                <X size={18} />
              </button>
            </div>

            {detailLoading ? (
              <p className="muted">Loading message details...</p>
            ) : (
              <div className="form-grid">
                <div className="field">
                  <label>Status</label>
                  <span className={statusClass(selected.status)}>{selected.status}</span>
                </div>
                <div className="field">
                  <label>Direction</label>
                  <strong>{selected.direction || "—"}</strong>
                </div>
                <div className="field">
                  <label>Message type</label>
                  <strong>{selected.message_type || "—"}</strong>
                </div>
                <div className="field">
                  <label>External reference</label>
                  <strong>{selected.external_reference || "—"}</strong>
                </div>
                <div className="field">
                  <label>Attempts</label>
                  <strong>{fmt(selected.attempts)} / {fmt(selected.max_attempts)}</strong>
                </div>
                <div className="field">
                  <label>Processed at</label>
                  <strong>{formatDate(selected.processed_at)}</strong>
                </div>

                {selected.error_message && (
                  <div className="field full-field">
                    <label>Error message</label>
                    <p className="error">{selected.error_message}</p>
                  </div>
                )}

                <div className="field full-field">
                  <label>Payload</label>
                  <pre className="interface-json">{selected.payload_json || "No payload recorded."}</pre>
                </div>

                <div className="field full-field">
                  <label>Response</label>
                  <pre className="interface-json">{selected.response_json || "No response recorded."}</pre>
                </div>

                <div className="field full-field">
                  <label>Processing logs</label>
                  {logs.length ? (
                    <div className="interface-logs">
                      {logs.map(log => (
                        <div className="interface-log" key={log.id}>
                          <div>
                            <strong>{log.action}</strong>
                            <span className={statusClass(log.log_level === "ERROR" ? "FAILED" : "SUCCESS")}>
                              {log.log_level}
                            </span>
                          </div>
                          <p>{log.details || "—"}</p>
                          <small className="muted">{formatDate(log.created_at)}</small>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No processing logs recorded.</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
