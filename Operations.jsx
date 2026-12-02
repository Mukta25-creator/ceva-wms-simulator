
import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Boxes,
  ClipboardCheck,
  RefreshCw,
  Truck,
  Warehouse,
  CheckCircle2,
  Clock3,
  Package
} from "lucide-react";
import api from "./api.js";

const number = value => Number(value || 0).toLocaleString();

function Operations() {
  const [overview, setOverview] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [exceptions, setExceptions] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [activities, setActivities] = useState([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    try {
      setLoading(true);
      setError("");

      const suffix = warehouseId
        ? `?warehouse_id=${warehouseId}`
        : "";

      const [o, t, e, w, a] = await Promise.all([
        api.get(`/operations/overview${suffix}`),
        api.get(`/operations/tasks${suffix}`),
        api.get(`/operations/exceptions${suffix}`),
        api.get(`/operations/performance${suffix}`),
        api.get("/operations/activity?limit=20")
      ]);

      setOverview(o.data);
      setTasks(t.data.tasks || []);
      setExceptions(e.data.exceptions || []);
      setWarehouses(w.data.warehouses || []);
      setActivities(a.data.activities || []);
    } catch (err) {
      console.error("Operations console loading failed:", err);
      setError(
        err.response?.data?.message ||
        "Unable to load operations data. Please check the API connection."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [warehouseId]);

  if (loading && !overview) {
    return <div className="loading">Loading Operations Console...</div>;
  }

  if (error && !overview) {
    return (
      <div className="operations-page">
        <div className="error">{error}</div>
        <button className="primary" onClick={load}>
          <RefreshCw size={16} /> Retry
        </button>
      </div>
    );
  }

  const stats = overview ? [
    {
      label: "Warehouses",
      value: overview.warehouses,
      icon: Warehouse,
      accent: "blue"
    },
    {
      label: "Inventory units",
      value: overview.inventory.totalUnits,
      icon: Boxes,
      accent: "purple"
    },
    {
      label: "Open orders",
      value: overview.orders.open,
      icon: Package,
      accent: "orange"
    },
    {
      label: "Shipped orders",
      value: overview.orders.shipped,
      icon: Truck,
      accent: "green"
    },
    {
      label: "Active tasks",
      value: overview.activeTasks,
      icon: ClipboardCheck,
      accent: "blue"
    },
    {
      label: "Exceptions",
      value: overview.exceptions,
      icon: AlertTriangle,
      accent: "red"
    }
  ] : [];

  return (
    <div className="operations-page">
      <div className="page-title">
        <div>
          <h1>Operations Control Tower</h1>
          <p>Real-time visibility across warehouse operations</p>
        </div>

        <div className="operations-toolbar">
          <select
            value={warehouseId}
            onChange={e => setWarehouseId(e.target.value)}
            aria-label="Filter by warehouse"
          >
            <option value="">All warehouses</option>
            {warehouses.map(w => (
              <option key={w.warehouse_id} value={w.warehouse_id}>
                {w.warehouse_code} · {w.warehouse_name}
              </option>
            ))}
          </select>

          <button className="secondary" onClick={load} disabled={loading}>
            <RefreshCw size={15} />
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {error && <div className="error">{error}</div>}

      <div className="operations-status">
        <span><i className="green-dot" /> Operations data connected</span>
        <small>Read-only monitoring dashboard</small>
      </div>

      <div className="operations-kpi-grid">
        {stats.map(item => {
          const Icon = item.icon;
          return (
            <div className="operations-kpi" key={item.label}>
              <div>
                <span>{item.label}</span>
                <strong>{number(item.value)}</strong>
              </div>
              <div className={`operations-kpi-icon ${item.accent}`}>
                <Icon size={21} />
              </div>
            </div>
          );
        })}
      </div>

      <div className="operations-section-grid">
        <section className="panel operations-panel">
          <div className="operations-panel-heading">
            <div>
              <h3>Inventory position</h3>
              <p>Current stock visibility</p>
            </div>
            <Boxes size={20} />
          </div>

          <div className="operations-metric">
            <span>Total units</span>
            <strong>{number(overview?.inventory.totalUnits)}</strong>
          </div>
          <div className="operations-metric">
            <span>Available units</span>
            <strong>{number(overview?.inventory.availableUnits)}</strong>
          </div>
          <div className="operations-metric">
            <span>Quarantined units</span>
            <strong>{number(overview?.inventory.quarantinedUnits)}</strong>
          </div>
        </section>

        <section className="panel operations-panel">
          <div className="operations-panel-heading">
            <div>
              <h3>Order fulfilment</h3>
              <p>Outbound operational status</p>
            </div>
            <Truck size={20} />
          </div>

          <div className="operations-metric">
            <span>Total orders</span>
            <strong>{number(overview?.orders.total)}</strong>
          </div>
          <div className="operations-metric">
            <span>Open orders</span>
            <strong>{number(overview?.orders.open)}</strong>
          </div>
          <div className="operations-metric">
            <span>On-hold orders</span>
            <strong>{number(overview?.orders.onHold)}</strong>
          </div>
        </section>

        <section className="panel operations-panel">
          <div className="operations-panel-heading">
            <div>
              <h3>Inbound status</h3>
              <p>ASN and receiving visibility</p>
            </div>
            <Package size={20} />
          </div>

          <div className="operations-metric">
            <span>Total ASNs</span>
            <strong>{number(overview?.inbound.total)}</strong>
          </div>
          <div className="operations-metric">
            <span>Open ASNs</span>
            <strong>{number(overview?.inbound.open)}</strong>
          </div>
          <div className="operations-metric">
            <span>Active tasks</span>
            <strong>{number(overview?.activeTasks)}</strong>
          </div>
        </section>
      </div>

      <div className="operations-data-grid">
        <section className="panel operations-table-panel">
          <div className="operations-panel-heading">
            <div>
              <h3>Warehouse performance</h3>
              <p>Operational comparison by facility</p>
            </div>
            <Warehouse size={20} />
          </div>

          <div className="table-wrap">
            <table className="operations-table">
              <thead>
                <tr>
                  <th>Warehouse</th>
                  <th>Orders</th>
                  <th>Shipped</th>
                  <th>Inventory</th>
                  <th>Pick tasks</th>
                  <th>Putaway</th>
                </tr>
              </thead>
              <tbody>
                {warehouses.map(w => (
                  <tr key={w.warehouse_id}>
                    <td>
                      <strong>{w.warehouse_code}</strong>
                      <small>{w.warehouse_name}</small>
                    </td>
                    <td>{number(w.total_orders)}</td>
                    <td>{number(w.shipped_orders)}</td>
                    <td>{number(w.inventory_units)}</td>
                    <td>{number(w.completed_picks)}</td>
                    <td>{number(w.completed_putaway)}</td>
                  </tr>
                ))}
                {!warehouses.length && (
                  <tr><td colSpan="6">No warehouse records found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel operations-table-panel">
          <div className="operations-panel-heading">
            <div>
              <h3>Exception monitor</h3>
              <p>Items requiring operational attention</p>
            </div>
            <AlertTriangle color="#d97706" size={20} />
          </div>

          <div className="operations-exception-list">
            {exceptions.map((item, index) => (
              <div className="operations-exception" key={`${item.reference}-${index}`}>
                <div className="exception-icon">
                  <AlertTriangle size={17} />
                </div>
                <div className="exception-content">
                  <strong>{item.exception_type.replaceAll("_", " ")}</strong>
                  <p>{item.description}</p>
                  <small>
                    {item.warehouse_code || "Warehouse"} · {item.sku_code || "N/A"} · Qty {number(item.quantity)}
                  </small>
                  <small>Ref: {item.reference}</small>
                </div>
              </div>
            ))}
            {!exceptions.length && (
              <div className="operations-empty">
                <CheckCircle2 size={22} />
                <p>No exceptions found for this selection.</p>
              </div>
            )}
          </div>
        </section>
      </div>

      <div className="operations-data-grid">
        <section className="panel operations-table-panel">
          <div className="operations-panel-heading">
            <div>
              <h3>Active task monitor</h3>
              <p>Picking, putaway, replenishment and cycle-count work</p>
            </div>
            <ClipboardCheck size={20} />
          </div>

          <div className="table-wrap">
            <table className="operations-table">
              <thead>
                <tr>
                  <th>Task type</th>
                  <th>Reference</th>
                  <th>Warehouse</th>
                  <th>Status</th>
                  <th>Assigned to</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task, index) => (
                  <tr key={`${task.task_type}-${task.id || index}`}>
                    <td>{task.task_type}</td>
                    <td>{task.reference}</td>
                    <td>{task.warehouse_code || "—"}</td>
                    <td><span className="operations-status-tag">{task.status}</span></td>
                    <td>{task.assigned_to || "Unassigned"}</td>
                  </tr>
                ))}
                {!tasks.length && (
                  <tr>
                    <td colSpan="5">
                      <div className="operations-empty">
                        <CheckCircle2 size={20} />
                        No active tasks currently.
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel operations-table-panel">
          <div className="operations-panel-heading">
            <div>
              <h3>Recent activity</h3>
              <p>Latest recorded warehouse events</p>
            </div>
            <Activity size={20} />
          </div>

          <div className="operations-activity-list">
            {activities.slice(0, 12).map(item => (
              <div className="operations-activity" key={item.id}>
                <div className="activity-marker"><Clock3 size={15} /></div>
                <div>
                  <strong>{item.action.replaceAll("_", " ")}</strong>
                  <p>{item.details}</p>
                  <small>
                    {item.module} · {item.user_name || "System"} · {item.created_at}
                  </small>
                </div>
              </div>
            ))}
            {!activities.length && (
              <div className="operations-empty">No recent activity found.</div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export default Operations;
