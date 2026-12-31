import { apiUrl } from './components/data-grid/useGridData';

export interface AuthSession {
  token: string;
  user: string;
  displayName: string;
  roles: string[];
}

export const DEMO_USERS = [
  { username: 'manager', password: 'manager123', label: 'Yönetici (tüm yetkiler)' },
  { username: 'operator', password: 'operator123', label: 'Operatör (rezerve / düzenle)' },
  { username: 'viewer', password: 'viewer123', label: 'İzleyici (salt okunur)' },
] as const;

const STORAGE_KEY = 'dg_demo_session';

export function loadStoredSession(): AuthSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AuthSession) : null;
  } catch {
    return null;
  }
}

export async function loginDemo(username: string, password: string): Promise<AuthSession> {
  const r = await fetch(apiUrl('/api/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error ?? `Oturum açılamadı (${r.status})`);
  const session: AuthSession = {
    token: d.token,
    user: d.user,
    displayName: d.displayName ?? d.user,
    roles: d.roles ?? [],
  };
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session)); } catch { /* ignore */ }
  return session;
}

export async function verifySession(token: string): Promise<{ user: string; roles: string[] } | null> {
  try {
    const r = await fetch(apiUrl('/api/auth/me'), { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}
