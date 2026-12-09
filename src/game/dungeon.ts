export function moduleFromPath(file?: string, cwd?: string): string {
  if (!file) return '';
  let text = file.replace(/\\/g, '/');
  const root = (cwd ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (root && (text === root || text.startsWith(`${root}/`))) text = text.slice(root.length + 1);
  const absolute = text.startsWith('/');
  const parts = text.replace(/^\.\//, '').replace(/^\/+/, '').split('/').filter(Boolean);
  if (!parts.length) return '';
  const last = parts[parts.length - 1];
  const dirs = last.includes('.') ? parts.slice(0, -1) : parts;
  if (!dirs.length) return '.';
  return (absolute ? dirs.slice(-2) : dirs.slice(0, 2)).join('/');
}

export function projectName(cwd?: string): string {
  if (!cwd) return '';
  const parts = cwd.replace(/\\/g, '/').split('/').filter(Boolean);
  const name = parts[parts.length - 1] ?? '';
  if (!name || name === '.' || name === '..') return '';
  return name.slice(0, 32);
}

export function moduleFromCommand(command?: string): string {
  if (!command) return '';
  const tokens = command.split(/[\s"'`;|&<>()]+/).slice(0, 48);
  for (const token of tokens) {
    const cleaned = token.replace(/^>+/, '');
    if (!cleaned || cleaned.startsWith('-') || cleaned.includes('://') || cleaned.length > 180) continue;
    if (/^s\/.+\//.test(cleaned)) continue;
    if (!cleaned.includes('/') && !/\.[a-z0-9]{1,6}$/i.test(cleaned)) continue;
    const mod = moduleFromPath(cleaned.replace(/^~\/?/, ''));
    if (mod && mod !== '.') return mod;
  }
  return '';
}

export function commandWrites(command?: string): boolean {
  if (!command) return false;
  if (/\bsed\b/.test(command) && /(^|\s)-i(\s|$)|--in-place/.test(command)) return true;
  if (/\btee(\s|$)/.test(command)) return true;
  if (/\b(mv|cp)(\s|$)/.test(command)) return true;
  if (/(?:^|[^\d&])>{1,2}\s*[^\s&]/.test(command)) return true;
  if (/\d>{1,2}\s*[^\s&]/.test(command)) return true;
  return false;
}
