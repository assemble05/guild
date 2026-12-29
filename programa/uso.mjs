// Uso das IAs: limites oficiais do Claude (comando /usage, sem gastar modelo)
// e do Codex (ultima leitura gravada nos registros dele).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const roda = (cmd, args, env = {}) => new Promise((ok) => {
  const p = execFile(cmd, args, { windowsHide: true, timeout: 45000, cwd: os.tmpdir(), env: { ...process.env, ...env } }, (e, s, erro) => ok(`${s || ''}\n${erro || ''}`));
  p.stdin?.end();
});
const listar = (d) => { try { return fs.readdirSync(d); } catch { return []; } };

const CLAUDE = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
const PEDE = ['-p', '/usage', '--no-session-persistence', '--strict-mcp-config'];
const MESES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "Jan 3, 2027, 8am" ou "Dec 28, 6:30pm" para milissegundos.
function quando(t) {
  const m = /([A-Z][a-z]{2}) (\d{1,2}),(?: (\d{4}),)? (\d{1,2})(?::(\d\d))?(am|pm)/.exec(t || '');
  if (!m) return null;
  return new Date(+(m[3] || new Date().getFullYear()), MESES.indexOf(m[1]), +m[2], (+m[4] % 12) + (m[6] === 'pm' ? 12 : 0), +(m[5] || 0)).getTime();
}

const PLANO = { pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise', free: 'grátis' };

// Uma fonte e um lugar onde ha um login: o email vem do "auth status", os limites do "/usage".
async function fonte(onde, roda1, id) {
  const [status, saida] = await Promise.all([roda1(['auth', 'status']), roda1(PEDE)]);
  const barras = [...saida.matchAll(/^Current (session|week)(?: \(([^)]*)\))?: (\d+)% used.*?resets ([^(\n]+)/gm)].map((m) => ({
    nome: m[1] === 'session' ? 'Janela de 5 h' : m[2] && m[2] !== 'all models' ? `Semana ${m[2]}` : 'Semana',
    pct: +m[3], volta: quando(m[4]),
  }));
  if (!barras.length) return null;
  let a = {};
  try { a = JSON.parse(status.slice(status.indexOf('{'), status.lastIndexOf('}') + 1)); } catch { /* sem email */ }
  const vence = Date.parse(a.loginExpiresAt);
  return {
    chave: `${a.email}|${a.orgId}` , marca: 'Claude', email: a.email || 'conta sem email',
    plano: [PLANO[a.subscriptionType] || a.subscriptionType, a.subscriptionType === 'team' ? a.orgName : ''].filter(Boolean).join(' · '),
    onde: [onde], ids: id ? [id] : [], barras,
    avisos: vence - Date.now() < 10 * 86400000 ? [`Login no ${onde} vence ${new Date(vence).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`] : [],
  };
}

const contas = path.join(process.env.APPDATA || '', 'OpenBot', 'provider-accounts');
// CLAUDE_CONFIG_DIR vazio: quem abriu o servidor pode ter deixado a conta do OpenBot no ambiente.
const win = (dir) => (args) => roda(CLAUDE, args, { CLAUDE_CONFIG_DIR: dir });
// Uma conta do OpenBot so, pelo id.
export const fonteConta = (id) => fonte('OpenBot', win(path.join(contas, id)), id);

async function contasClaude() {
  const fontes = [
    ...listar(contas).map(fonteConta),
    fonte('Windows', win(undefined), 'default'),
  ];
  const distros = (await roda('wsl.exe', ['-l', '-q', '--running'], { WSL_UTF8: '1' })).replace(/\0/g, '').split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('docker-'));
  for (const d of distros) fontes.push(fonte(d, (args) => roda('wsl.exe', ['-d', d, '--exec', 'sh', '-c', `"$HOME/.local/bin/claude" ${args.join(' ')}`])));
  const fora = [];
  for (const c of await Promise.all(fontes)) {
    if (!c) continue;
    const igual = fora.find((o) => o.chave === c.chave);
    if (!igual) { fora.push(c); continue; }
    if (!igual.onde.includes(c.onde[0])) igual.onde.push(c.onde[0]);
    igual.ids.push(...c.ids);
    igual.avisos.push(...c.avisos);
  }
  return fora.map(({ chave, ...c }) => c);
}

function emailCodex() {
  try {
    // So o email sai daqui; o resto do arquivo de login nao e guardado nem enviado.
    const t = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.codex', 'auth.json'), 'utf8')).tokens.id_token;
    return JSON.parse(Buffer.from(t.split('.')[1], 'base64url')).email || 'conta sem email';
  } catch { return 'conta sem email'; }
}

function contaCodex() {
  const raiz = path.join(os.homedir(), '.codex', 'sessions');
  const recentes = (d, n) => listar(d).sort().reverse().slice(0, n).map((f) => path.join(d, f));
  const arquivos = recentes(raiz, 2).flatMap((a) => recentes(a, 2)).flatMap((m) => recentes(m, 7)).flatMap((d) => recentes(d, 50))
    .map((f) => ({ f, t: fs.statSync(f).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const { f, t } of arquivos.slice(0, 15)) {
    const linha = fs.readFileSync(f, 'utf8').split('\n').reverse().find((l) => l.includes('"rate_limits":{'));
    if (!linha) continue;
    let r;
    try { r = JSON.parse(linha).payload?.rate_limits; } catch { continue; }
    const barras = [r?.primary, r?.secondary].filter(Boolean).map((b) => ({
      nome: b.window_minutes >= 40000 ? 'Mês' : b.window_minutes >= 10000 ? 'Semana' : `Janela de ${Math.round(b.window_minutes / 60)} h`,
      pct: b.resets_at * 1000 < Date.now() ? 0 : Math.round(b.used_percent), volta: b.resets_at * 1000,
    }));
    if (barras.length) return { marca: 'Codex', email: emailCodex(), plano: PLANO[r.plan_type] || r.plan_type || '', onde: ['Windows'], barras, avisos: [], lido: t };
  }
  return null;
}

let guardado = null, lendo = null;
async function le() {
  const contas = await contasClaude();
  try { const c = contaCodex(); if (c) contas.push(c); } catch { /* sem registro do Codex */ }
  guardado = { contas, em: Date.now() };
  lendo = null;
  return guardado;
}

// Responde na hora com o que ja tem e renova por tras quando passa de 2 minutos.
export async function uso() {
  if (!guardado || Date.now() - guardado.em > 120000) lendo ||= le();
  return guardado || lendo;
}

// Sem esperar: o que ja foi lido (ou null), renovando por tras a cada 5 minutos.
export function usoJa() {
  if (!guardado || Date.now() - guardado.em > 300000) lendo ||= le();
  return guardado;
}
