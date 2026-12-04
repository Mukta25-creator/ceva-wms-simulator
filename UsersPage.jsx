import React, { useEffect, useState } from "react";
import api from "./api.js";

const emptyForm = {
  name: "",
  email: "",
  password: "",
  role: "OPERATOR"
};

export default function UsersPage() {
  const [rows, setRows] = useState([]);
  const [roles, setRoles] = useState([]);
  const [access, setAccess] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const isAdmin = access?.role === "ADMIN";

  async function loadData() {
    setLoading(true);
    setError("");

    try {
      const [usersRes, rolesRes, accessRes] = await Promise.all([
        api.get("/users"),
        api.get("/access/roles"),
        api.get("/access/me")
      ]);

      setRows(usersRes.data);
      setRoles(rolesRes.data);
      setAccess(accessRes.data);
    } catch (err) {
      setError(
        err.response?.data?.message ||
        "Unable to load user management information."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  function openCreate() {
    setNotice("");
    setForm(emptyForm);
    setModal({ type: "create" });
    setError("");
  }

  function openEdit(user) {
    setNotice("");
    setForm({
      name: user.name,
      email: user.email,
      role: user.role,
      password: ""
    });
    setModal({ type: "edit", user });
    setError("");
  }

  function openReset(user) {
    setNotice("");
    setForm({ ...emptyForm, password: "" });
    setModal({ type: "reset", user });
    setError("");
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");

    let successMessage = "";

    try {
      if (modal.type === "create") {
        await api.post("/users", form);
        successMessage = "User account created successfully.";
      } else if (modal.type === "edit") {
        await api.put(`/users/${modal.user.id}`, {
          name: form.name,
          email: form.email,
          role: form.role
        });
        successMessage = "User details updated successfully.";
      } else if (modal.type === "reset") {
        await api.post(`/users/${modal.user.id}/reset-password`, {
          password: form.password
        });
        successMessage = "User password reset successfully.";
      }

      setModal(null);
      await loadData();
      setNotice(successMessage);
    } catch (err) {
      setError(
        err.response?.data?.message ||
        "The requested operation could not be completed."
      );
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(user) {
    const nextActive = user.active ? false : true;
    const action = nextActive ? "activate" : "deactivate";

    if (!window.confirm(`Are you sure you want to ${action} ${user.name}?`)) {
      return;
    }

    setError("");
    setNotice("");

    try {
      await api.patch(`/users/${user.id}/status`, {
        active: nextActive
      });
      setNotice(`User ${nextActive ? "activated" : "deactivated"} successfully.`);
      await loadData();
    } catch (err) {
      setError(
        err.response?.data?.message ||
        "Unable to update user status."
      );
    }
  }

  function closeModal() {
    if (!saving) setModal(null);
  }

  return (
    <>
      <div className="page-title">
        <div>
          <h1>User &amp; Access Management</h1>
          <p>Manage user accounts, warehouse roles and system access.</p>
        </div>
        {isAdmin && (
          <button className="primary" onClick={openCreate}>
            + Add User
          </button>
        )}
      </div>

      {notice && <div className="success">{notice}</div>}
      {error && <div className="error">{error}</div>}

      {loading ? (
        <div className="panel">Loading user management...</div>
      ) : error && !access ? (
        <div className="panel">
          <h3>Access unavailable</h3>
          <p className="muted">
            Your account may not have permission to view this section.
            Contact an administrator if you need access.
          </p>
        </div>
      ) : (
        <>
          <div className="panel">
            <div className="panel-head">
              <div>
                <h3>Registered Users</h3>
                <p>{rows.length} user accounts</p>
              </div>
              <button className="secondary" onClick={loadData}>
                Refresh
              </button>
            </div>

            <div style={{ overflowX: "auto" }}>
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Created</th>
                    {isAdmin && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(user => (
                    <tr key={user.id}>
                      <td>{user.name}</td>
                      <td>{user.email}</td>
                      <td>{user.role}</td>
                      <td>
                        <span className={`status ${user.active ? "success" : "muted"}`}>
                          {user.active ? "ACTIVE" : "INACTIVE"}
                        </span>
                      </td>
                      <td>
                        {user.created_at
                          ? new Date(user.created_at).toLocaleDateString()
                          : "—"}
                      </td>
                      {isAdmin && (
                        <td>
                          <div className="actions">
                            <button className="secondary" onClick={() => openEdit(user)}>
                              Edit
                            </button>
                            <button className="secondary" onClick={() => openReset(user)}>
                              Reset Password
                            </button>
                            <button
                              className="secondary"
                              onClick={() => toggleStatus(user)}
                              disabled={access.user_id === user.id}
                            >
                              {user.active ? "Deactivate" : "Activate"}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={isAdmin ? 6 : 5}>No user accounts found.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel" style={{ marginTop: 20 }}>
            <div className="panel-head">
              <div>
                <h3>Role Definitions</h3>
                <p>Configured roles and their access levels.</p>
              </div>
            </div>

            <div className="stats-grid">
              {roles.map(role => (
                <div className="stat-card" key={role.code}>
                  <h3>{role.label}</h3>
                  <p className="muted">{role.description}</p>
                  <strong>
                    {role.permissions.includes("*")
                      ? "All permissions"
                      : `${role.permissions.length} permissions`}
                  </strong>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {modal && (
        <div className="modal-backdrop" onMouseDown={e => {
          if (e.target === e.currentTarget) closeModal();
        }}>
          <div className="modal">
            <div className="modal-head">
              <h3>
                {modal.type === "create" && "Create User"}
                {modal.type === "edit" && "Edit User"}
                {modal.type === "reset" && `Reset Password — ${modal.user.name}`}
              </h3>
              <button className="icon-btn" onClick={closeModal}>×</button>
            </div>

            <form className="form-grid" onSubmit={handleSubmit}>
              {modal.type !== "reset" ? (
                <>
                  <div className="field full-field">
                    <label>Full Name</label>
                    <input
                      required
                      minLength={2}
                      maxLength={100}
                      value={form.name}
                      onChange={e => setForm({ ...form, name: e.target.value })}
                      placeholder="Enter full name"
                    />
                  </div>

                  <div className="field full-field">
                    <label>Email Address</label>
                    <input
                      type="email"
                      required
                      value={form.email}
                      onChange={e => setForm({ ...form, email: e.target.value })}
                      placeholder="name@example.com"
                    />
                  </div>

                  {modal.type === "create" && (
                    <div className="field full-field">
                      <label>Initial Password</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        maxLength={128}
                        autoComplete="new-password"
                        value={form.password}
                        onChange={e => setForm({ ...form, password: e.target.value })}
                        placeholder="Minimum 8 characters"
                      />
                    </div>
                  )}

                  <div className="field full-field">
                    <label>Assigned Role</label>
                    <select
                      value={form.role}
                      onChange={e => setForm({ ...form, role: e.target.value })}
                    >
                      {roles.map(role => (
                        <option key={role.code} value={role.code}>
                          {role.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              ) : (
                <div className="field full-field">
                  <label>New Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    value={form.password}
                    onChange={e => setForm({ ...form, password: e.target.value })}
                    placeholder="Enter new password (minimum 8 characters)"
                  />
                </div>
              )}

              {error && <div className="error full-field">{error}</div>}

              <div className="form-actions">
                <button type="button" className="secondary" onClick={closeModal}>
                  Cancel
                </button>
                <button type="submit" className="primary" disabled={saving}>
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
