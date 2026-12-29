export function formatUptime(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safeSeconds / 86_400);
  const hours = Math.floor((safeSeconds % 86_400) / 3_600);
  const minutes = Math.floor((safeSeconds % 3_600) / 60);
  const seconds = safeSeconds % 60;

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function apiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL ?? '/api';
  return configured.replace(/\/+$/, '');
}

export function repoUrl(): string {
  return import.meta.env.VITE_REPO_URL ?? 'https://github.com/yusuf-fasahte-10/devtrack';
}
