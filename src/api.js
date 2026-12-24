import { track } from "./track.js";

async function request(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: options.body ? { "Content-Type": "application/json", ...options.headers } : options.headers,
    ...options,
  });

  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "请求失败");
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

// The request as it was, with the action reported once it has succeeded.
async function tracked(action, path, options) {
  const data = await request(path, options);
  track(action);
  return data;
}

export const getSession = () => request("/api/session");
export const login = (username) =>
  request("/api/login", { method: "POST", body: JSON.stringify({ username }) });
export const logout = () => request("/api/logout", { method: "POST" });
export const createUser = (user) =>
  tracked("create_user", "/api/users", { method: "POST", body: JSON.stringify(user) });
export const getKnots = (limit = 100) => request(`/api/knots?limit=${limit}`);
export const getKnotNames = (limit) =>
  request(limit ? `/api/knot-names?limit=${limit}` : "/api/knot-names");
export const createKnotName = (name) =>
  tracked("create_knot_name", "/api/knot-names", { method: "POST", body: JSON.stringify({ name }) });
export const renameKnotName = (nameId, name) =>
  tracked("rename_knot_name", `/api/knot-names/${nameId}`, { method: "PATCH", body: JSON.stringify({ name }) });
export const deleteKnotName = (nameId) => tracked("delete_knot_name", `/api/knot-names/${nameId}`, { method: "DELETE" });
export const getKnotNameStats = (nameId) => tracked("view_knot_stats", `/api/knot-names/${nameId}/stats`);
export const createKnot = (knot) =>
  tracked("record_knot", "/api/knots", { method: "POST", body: JSON.stringify(knot) });
export const updateKnotTime = (knotId, time) =>
  tracked("edit_knot_time", `/api/knots/${knotId}`, { method: "PATCH", body: JSON.stringify({ time }) });
export const deleteKnot = (knotId) => tracked("delete_knot", `/api/knots/${knotId}`, { method: "DELETE" });
