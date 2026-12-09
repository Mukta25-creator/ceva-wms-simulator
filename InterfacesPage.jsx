import React, { useEffect, useState } from "react";
import { RefreshCw, Network, ArrowDownToLine, ArrowUpFromLine, CheckCircle2, XCircle, Eye, X, Plus, Trash2 } from "lucide-react";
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

  const [showImport, setShowImport] = useState(false);
  const [warehouses, setWarehouses] = useState([]);
  const [skus, setSkus] = useState([]);
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState("");
  const [importSuccess, setImportSuccess] = useState("");
  const [importForm, setImportForm] = useState({
    external_order_id: "",
    order_number: "",
    customer_name: "",
    warehouse_code: "",
    notes: ""
  });
  const [lines, setLines] = useState([
    { id: 1, sku_code: "", quantity: 1 }
  ]);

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

  const openImport = async () => {
    setImportError("");
    setImportSuccess("");
    setImportLoading(true);

    const reference = Date.now();

    setImportForm({
      external_order_id: `ERP-DEMO-${reference}`,
      order_number: `ERP-WMS-${reference}`,
      customer_name: "",
      warehouse_code: "",
      notes: ""
    });
    setLines([{ id: reference, sku_code: "", quantity: 1 }]);
    setShowImport(true);

    try {
      const [warehouseRes, skuRes] = await Promise.all([
        api.get("/warehouses"),
        api.get("/skus")
      ]);

      setWarehouses(
        (Array.isArray(warehouseRes.data) ? warehouseRes.data : [])
          .filter(item => String(item.status || "ACTIVE").toUpperCase() === "ACTIVE")
      );
      setSkus(
        (Array.isArray(skuRes.data) ? skuRes.data : [])
          .filter(item => String(item.status || "ACTIVE").toUpperCase() === "ACTIVE")
      );
    } catch (err) {
      setImportError(
        err.response?.data?.message ||
        "Unable to load warehouse and SKU master data."
      );
    } finally {
      setImportLoading(false);
    }
  };

  const updateImportField = (field, value) => {
    setImportForm(current => ({ ...current, [field]: value }));
  };

  const updateLine = (id, field, value) => {
    setLines(current =>
      current.map(line => line.id === id ? { ...line, [field]: value } : line)
    );
  };

  const addLine = () => {
    setLines(current => [
      ...current,
      { id: Date.now() + current.length, sku_code: "", quantity: 1 }
    ]);
  };

  const removeLine = id => {
    setLines(current =>
      current.length > 1 ? current.filter(line => line.id !== id) : current
    );
  };

  const submitImport = async event => {
    event.preventDefault();
    setImportError("");
    setImportSuccess("");

    const payload = {
      ...importForm,
      lines: lines.map(line => ({
        sku_code: line.sku_code,
        quantity: Number(line.quantity)
      }))
    };

    setImportLoading(true);

    try {
      const response = await api.post(
        "/interfaces/inbound/erp-orders",
        payload
      );

      const orderNumber =
        response.data?.order?.order_number || importForm.order_number;

      setShowImport(false);
      setImportSuccess(
        response.data?.message ||
        `ERP order ${orderNumber} imported successfully.`
      );
      await load(1);
    } catch (err) {
      setImportError(
        err.response?.data?.message ||
        err.response?.data?.error ||
        "ERP order import failed. Please review the details and try again."
      );
    } finally {
      setImportLoading(false);
    }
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
        <div className="actions">
          <button
            className="primary"
            onClick={openImport}
            disabled={importLoading}
          >
            <Plus size={15} /> Import ERP Order
          </button>
          <button
            className="secondary"
            onClick={() => load(pagination.page)}
            disabled={loading}
          >
            <RefreshCw size={15} />
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {importSuccess && <p className="success">{importSuccess}</p>}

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
                      No interface messages found. Submit an ERP order import to see message activity.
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

      {showImport && (
        <div
          className="modal-backdrop"
          onMouseDown={e => {
            if (e.target === e.currentTarget && !importLoading) {
              setShowImport(false);
              setImportError("");
            }
          }}
        >
          <div className="modal">
            <div className="modal-head">
              <div>
                <h3>Import ERP Order</h3>
                <small className="muted">
                  Simulate an inbound ERP order message into WareNex
                </small>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setShowImport(false);
                  setImportError("");
                }}
                disabled={importLoading}
              >
                <X size={18} />
              </button>
            </div>

            {importError && <p className="error">{importError}</p>}

            {importLoading && !warehouses.length && !skus.length ? (
              <p className="muted">Loading warehouse and SKU master data...</p>
            ) : (
              <form onSubmit={submitImport}>
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="erp-external-id">External order ID</label>
                    <input
                      id="erp-external-id"
                      value={importForm.external_order_id}
                      onChange={e => updateImportField("external_order_id", e.target.value)}
                      maxLength={100}
                      required
                    />
                  </div>

                  <div className="field">
                    <label htmlFor="erp-order-number">WMS order number</label>
                    <input
                      id="erp-order-number"
                      value={importForm.order_number}
                      onChange={e => updateImportField("order_number", e.target.value)}
                      maxLength={80}
                      required
                    />
                  </div>

                  <div className="field">
                    <label htmlFor="erp-customer">Customer name</label>
                    <input
                      id="erp-customer"
                      value={importForm.customer_name}
                      onChange={e => updateImportField("customer_name", e.target.value)}
                      maxLength={120}
                      required
                    />
                  </div>

                  <div className="field">
                    <label htmlFor="erp-warehouse">Warehouse</label>
                    <select
                      id="erp-warehouse"
                      value={importForm.warehouse_code}
                      onChange={e => updateImportField("warehouse_code", e.target.value)}
                      required
                    >
                      <option value="">Select warehouse</option>
                      {warehouses.map(warehouse => (
                        <option key={warehouse.id} value={warehouse.code}>
                          {warehouse.code} — {warehouse.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field full-field">
                    <label htmlFor="erp-notes">Order notes (optional)</label>
                    <textarea
                      id="erp-notes"
                      value={importForm.notes}
                      onChange={e => updateImportField("notes", e.target.value)}
                      maxLength={500}
                      rows={2}
                    />
                  </div>

                  <div className="field full-field">
                    <div className="panel-heading">
                      <div>
                        <h3>Order lines</h3>
                        <p className="muted">Select SKUs and enter the ordered quantities.</p>
                      </div>
                      <button
                        type="button"
                        className="secondary"
                        onClick={addLine}
                        disabled={importLoading}
                      >
                        <Plus size={14} /> Add line
                      </button>
                    </div>

                    {lines.map((line, index) => (
                      <div className="form-grid" key={line.id}>
                        <div className="field">
                          <label htmlFor={`erp-sku-${line.id}`}>SKU — Line {index + 1}</label>
                          <select
                            id={`erp-sku-${line.id}`}
                            value={line.sku_code}
                            onChange={e => updateLine(line.id, "sku_code", e.target.value)}
                            required
                          >
                            <option value="">Select SKU</option>
                            {skus.map(sku => (
                              <option key={sku.id} value={sku.code}>
                                {sku.code} — {sku.description}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="field">
                          <label htmlFor={`erp-quantity-${line.id}`}>Quantity</label>
                          <div className="actions">
                            <input
                              id={`erp-quantity-${line.id}`}
                              type="number"
                              min="1"
                              max="1000000"
                              step="1"
                              value={line.quantity}
                              onChange={e => updateLine(line.id, "quantity", e.target.value)}
                              required
                            />
                            <button
                              type="button"
                              className="secondary"
                              title="Remove line"
                              aria-label={`Remove line ${index + 1}`}
                              onClick={() => removeLine(line.id)}
                              disabled={lines.length === 1}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="form-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setShowImport(false);
                      setImportError("");
                    }}
                    disabled={importLoading}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="primary"
                    disabled={importLoading || !warehouses.length || !skus.length}
                  >
                    {importLoading ? "Submitting..." : "Submit ERP Order"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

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
