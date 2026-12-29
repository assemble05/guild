// Acha o celular: pelo cabo se estiver ligado, senao pelo Wi-Fi (endereco em wifi.txt).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ADB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'platform-tools', 'adb.exe');
const roda = (...a) => { try { return execFileSync(ADB, a, { encoding: 'utf8', windowsHide: true, timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };

export function aparelho() {
  const ligados = roda('devices').split('\n').map((l) => /^(\S+)\s+device\s*$/.exec(l)?.[1]).filter(Boolean);
  const cabo = ligados.find((s) => !s.includes(':') && !s.startsWith('emulator-'));
  if (cabo) return cabo;
  let wifi = '';
  try { wifi = fs.readFileSync(new URL('./wifi.txt', import.meta.url), 'utf8').trim(); } catch { return 'nenhum'; }
  if (ligados.includes(wifi)) return wifi;
  roda('disconnect', wifi); roda('connect', wifi);
  return wifi;
}
