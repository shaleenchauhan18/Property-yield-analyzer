const STORAGE_KEY = 'pya.savedProperties.v1';
const API = '/api/properties';

const newClientId = () =>
  crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

function loadLocal() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocal(list) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* storage full or disabled: server copy still exists */
  }
}

async function request(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.details?.join('; ') || data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const toPayload = ({ id, pendingSync, createdAt, ...rest }) => ({ ...rest, clientId: rest.clientId || id });

export async function loadProperties() {
  const local = loadLocal();
  try {
    const { storage, properties: remote } = await request(API);
    const known = new Set(remote.flatMap((p) => [p.id, p.clientId]).filter(Boolean));
    const toUpload = local
      .filter((p) => !known.has(p.clientId || p.id) && (storage === 'memory' || p.pendingSync))
      .reverse();

    const uploaded = [];
    for (const item of toUpload) {
      try {
        const { property } = await request(API, { method: 'POST', body: JSON.stringify(toPayload(item)) });
        uploaded.push(property);
      } catch (err) {
        if (err.status !== 400) uploaded.push(item);
      }
    }

    const merged = [...uploaded, ...remote].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    saveLocal(merged);
    return { storage, properties: merged };
  } catch {
    return { storage: 'offline', properties: local };
  }
}

export async function saveProperty(payload) {
  const draft = { ...payload, clientId: newClientId() };
  const local = loadLocal();
  try {
    const { storage, property } = await request(API, { method: 'POST', body: JSON.stringify(draft) });
    saveLocal([property, ...local.filter((p) => p.clientId !== property.clientId)]);
    return { storage, property };
  } catch (err) {
    if (err.status && err.status < 500) throw err;
    const property = { ...draft, id: draft.clientId, pendingSync: true, createdAt: new Date().toISOString() };
    saveLocal([property, ...local]);
    return { storage: 'offline', property };
  }
}

export async function deleteProperty(property) {
  const matches = (p) => p.id === property.id || (property.clientId && p.clientId === property.clientId);
  const removeLocal = () => saveLocal(loadLocal().filter((p) => !matches(p)));

  if (property.pendingSync) {
    removeLocal();
    return;
  }

  try {
    await request(`${API}/${encodeURIComponent(property.id)}`, { method: 'DELETE' });
  } catch (err) {
    if (err.status !== 404) throw err;
  }
  removeLocal();
}
