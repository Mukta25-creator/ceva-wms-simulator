import React, { useEffect, useState } from "react";
import api from "./api.js";

const fmt = value => Number(value || 0).toLocaleString();

const date = value => value
  ? new Date(String(value).replace(" ", "T") + "Z").toLocaleString()
  : "—";

const intervalLabel = seconds => {
  if (seconds % 3600 === 0) return `${seconds / 3600} hour(s)`;
  if (seconds % 60 === 0) return `${seconds / 60} minute(s)`;
  return `${seconds} seconds`;
};

export default function JobsPage() {
  const [jobs, setJobs] = useState([]);
  const [intervals, setIntervals] = useState({});
  const [histories, setHistories] = useState({});
  const [expanded, setExpanded] = useState({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const { data } = await api.get("/jobs");
      setJobs(data.jobs || []);
      setIntervals(current => {
        const next = { ...current };
        (data.jobs || []).forEach(job => {
          if (next[job.id] === undefined) {
            next[job.id] = String(job.interval_seconds);
          }
        });
        return next;
      });
    } catch (err) {
      setError(err.response?.data?.message || "Unable to load scheduled jobs.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const loadHistory = async id => {
    try {
      const { data } = await api.get(`/jobs/${id}/runs`, {
        params: { page: 1, limit: 10 }
      });
      setHistories(current => ({ ...current, [id]: data }));
    } catch (err) {
      setError(err.response?.data?.message || "Unable to load execution history.");
    }
  };

  const runNow = async job => {
    setBusy(current => ({ ...current, [job.id]: "run" }));
    setMessage("");
    setError("");
    try {
      const { data } = await api.post(`/jobs/${job.id}/run`);
      setMessage(`${job.name} completed successfully in ${fmt(data.duration_ms)} ms.`);
      await load();
      if (expanded[job.id]) await loadHistory(job.id);
    } catch (err) {
      setError(err.response?.data?.error || err.response?.data?.message || "Job execution failed.");
      await load();
    } finally {
      setBusy(current => ({ ...current, [job.id]: "" }));
    }
  };

  const toggleJob = async job => {
    setBusy(current => ({ ...current, [job.id]: "status" }));
    setMessage("");
    setError("");
    try {
      const enabled = !Boolean(job.is_enabled);
      const { data } = await api.patch(`/jobs/${job.id}/status`, { enabled });
      setMessage(data.message);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Could not update job status.");
    } finally {
      setBusy(current => ({ ...current, [job.id]: "" }));
    }
  };

  const saveSchedule = async job => {
    const interval = Number(intervals[job.id]);
    if (!Number.isInteger(interval) || interval < 60 || interval > 86400) {
      setError("Interval must be between 60 and 86,400 seconds.");
      return;
    }

    setBusy(current => ({ ...current, [job.id]: "schedule" }));
    setMessage("");
    setError("");
    try {
      await api.put(`/jobs/${job.id}/schedule`, {
        interval_seconds: interval
      });
      setMessage(`Schedule updated for ${job.name}.`);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Could not update schedule.");
    } finally {
      setBusy(current => ({ ...current, [job.id]: "" }));
    }
  };

  const toggleHistory = async id => {
    const opening = !expanded[id];
    setExpanded(current => ({ ...current, [id]: opening }));
    if (opening) await loadHistory(id);
  };

  const enabled = jobs.filter(job => job.is_enabled).length;
  const totalRuns = jobs.reduce((sum, job) => sum + Number(job.total_runs || 0), 0);
  const failed = jobs.filter(job => job.last_status === "FAILED").length;

  return (
    <div>
      <div className="page-title">
        <div>
          <h1>Jobs Management</h1>
          <p>Scheduled background tasks, execution controls and job history.</p>
        </div>
        <div className="actions">
          <button className="secondary" onClick={load} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card"><div><span>Scheduled Jobs</span><strong>{fmt(jobs.length)}</strong><small>Configured tasks</small></div></div>
        <div className="stat-card"><div><span>Enabled Jobs</span><strong>{fmt(enabled)}</strong><small>Eligible to run</small></div></div>
        <div className="stat-card"><div><span>Total Executions</span><strong>{fmt(totalRuns)}</strong><small>Recorded job runs</small></div></div>
        <div className="stat-card"><div><span>Latest Failures</span><strong>{fmt(failed)}</strong><small>Jobs with last status FAILED</small></div></div>
      </div>

      {message && <p className="success">{message}</p>}
      {error && <p className="error">{error}</p>}

      <div className="panel">
        <h2>Scheduled jobs</h2>
        <p className="muted">The background scheduler checks for due jobs every 10 seconds.</p>

        {loading && !jobs.length ? (
          <p className="muted">Loading jobs...</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Schedule</th>
                  <th>Last execution</th>
                  <th>Runs</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map(job => (
                  <React.Fragment key={job.id}>
                    <tr>
                      <td>
                        <strong>{job.name}</strong>
                        <div className="muted">{job.description}</div>
                        <small className="muted">{job.job_key}</small>
                      </td>
                      <td>
                        <strong>{intervalLabel(job.interval_seconds)}</strong>
                        <div className="muted">{job.interval_seconds} seconds</div>
                      </td>
                      <td>{date(job.last_finished_at || job.last_run_at)}</td>
                      <td>{fmt(job.total_runs)}</td>
                      <td>
                        <span className={`notification-priority priority-${String(job.last_status || "pending").toLowerCase()}`}>
                          {job.last_status || "PENDING"}
                        </span>
                        <div className="muted">{job.is_enabled ? "Enabled" : "Disabled"}</div>
                      </td>
                      <td>
                        <div className="actions">
                          <button className="primary" onClick={() => runNow(job)} disabled={!job.is_enabled || Boolean(busy[job.id])}>
                            {busy[job.id] === "run" ? "Running..." : "Run now"}
                          </button>
                          <button className="secondary" onClick={() => toggleJob(job)} disabled={Boolean(busy[job.id])}>
                            {job.is_enabled ? "Disable" : "Enable"}
                          </button>
                          <button className="secondary" onClick={() => toggleHistory(job.id)}>
                            {expanded[job.id] ? "Hide history" : "History"}
                          </button>
                        </div>
                      </td>
                    </tr>
                    <tr>
                      <td colSpan="6">
                        <div className="toolbar">
                          <div className="field">
                            <label htmlFor={`interval-${job.id}`}>Update interval (seconds)</label>
                            <input
                              id={`interval-${job.id}`}
                              type="number"
                              min="60"
                              max="86400"
                              step="60"
                              value={intervals[job.id] ?? job.interval_seconds}
                              onChange={e => setIntervals(current => ({
                                ...current,
                                [job.id]: e.target.value
                              }))}
                            />
                          </div>
                          <div className="form-actions">
                            <button className="secondary" onClick={() => saveSchedule(job)} disabled={Boolean(busy[job.id])}>
                              {busy[job.id] === "schedule" ? "Saving..." : "Save schedule"}
                            </button>
                            <small className="muted">Allowed: 60–86,400 seconds</small>
                          </div>
                        </div>
                      </td>
                    </tr>
                    {expanded[job.id] && (
                      <tr>
                        <td colSpan="6">
                          <h3>Execution history — {job.name}</h3>
                          {!histories[job.id] ? (
                            <p className="muted">Loading history...</p>
                          ) : histories[job.id].runs?.length ? (
                            <div className="table-wrap">
                              <table>
                                <thead>
                                  <tr>
                                    <th>Run ID</th><th>Started</th><th>Finished</th>
                                    <th>Duration</th><th>Status</th><th>Result / Error</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {histories[job.id].runs.map(run => {
                                    let result = "—";
                                    try {
                                      if (run.result_json) result = JSON.stringify(JSON.parse(run.result_json));
                                    } catch {
                                      result = run.result_json;
                                    }
                                    return (
                                      <tr key={run.id}>
                                        <td>#{run.id}</td>
                                        <td>{date(run.started_at)}</td>
                                        <td>{date(run.finished_at)}</td>
                                        <td>{run.duration_ms == null ? "—" : `${fmt(run.duration_ms)} ms`}</td>
                                        <td><span className={`notification-priority priority-${String(run.status).toLowerCase()}`}>{run.status}</span></td>
                                        <td>{run.error_message || result}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          ) : (
                            <p className="muted">No execution history available.</p>
                          )}
                          <div className="form-actions">
                            <button className="secondary" onClick={() => loadHistory(job.id)}>Refresh history</button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
