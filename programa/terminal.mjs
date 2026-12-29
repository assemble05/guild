// Claude Code aberto no terminal ou no VS Code (Windows e WSL).
// Le o registro de sessoes do proprio Claude: <pasta .claude>/sessions/<pid>.json
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';

const roda = (cmd, args, env) => new Promise((ok) => execFile(cmd, args, { windowsHide: true, timeout: 8000, env: { ...process.env, ...env } }, (e, s) => ok(e ? '' : String(s))));

// Só distribuições já ligadas: abrir o caminho de uma desligada a acordaria.
let distros = [], vivos = new Set();
async function sondar() {
  const d = await roda('wsl.exe', ['-l', '-q', '--running'], { WSL_UTF8: '1' });
  distros = d.replace(/\0/g, '').split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('docker-'));
  const t = await roda('tasklist.exe', ['/fo', 'csv', '/nh']);
  vivos = new Set(t.split('\n').map((l) => /^"(claude|node)\.exe","(\d+)"/i.exec(l)?.[2]).filter(Boolean).map(Number));
}
sondar();
setInterval(sondar, 10000).unref();

const listar = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
const ler = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const nasceu = (raiz, pid) => { try { const s = fs.readFileSync(path.join(raiz, 'proc', String(pid), 'stat'), 'utf8'); return s.slice(s.lastIndexOf(')') + 2).split(' ')[19]; } catch { return ''; } };

function pastas() {
  const fora = [{ onde: 'Windows', dir: path.join(os.homedir(), '.claude') }];
  for (const d of distros) {
    const raiz = `\\\\wsl.localhost\\${d}`;
    for (const casa of [...listar(path.join(raiz, 'home')).map((n) => path.join(raiz, 'home', n)), path.join(raiz, 'root')]) fora.push({ onde: d, raiz, dir: path.join(casa, '.claude') });
  }
  return fora;
}

export function sessoes() {
  const fora = [];
  for (const p of pastas()) {
    for (const f of listar(path.join(p.dir, 'sessions'))) {
      if (!f.endsWith('.json')) continue;
      const s = ler(path.join(p.dir, 'sessions', f));
      if (!s || !['cli', 'claude-vscode'].includes(s.entrypoint)) continue;
      // Mesmo pid e mesma hora de nascimento: um pid reaproveitado não revive sessão morta.
      if (p.raiz ? nasceu(p.raiz, s.pid) !== String(s.procStart) : !vivos.has(s.pid)) continue;
      const pasta = String(s.cwd || '').split(/[\\/]/).filter(Boolean).pop() || '';
      fora.push({
        id: `t-${p.onde}-${s.pid}`, nome: s.name || pasta, raia: pasta, titulo: `Claude no ${p.onde}${s.entrypoint === 'claude-vscode' ? ' (VS Code)' : ''}`,
        estado: s.status === 'waiting' ? 'voce' : s.status === 'idle' || !s.status ? 'parado' : 'trabalhando',
        desde: s.statusUpdatedAt || s.updatedAt || 0, motivo: String(s.waitingFor || ''), terminal: true, dir: p.dir, sessao: String(s.sessionId || ''),
      });
    }
  }
  const peso = { voce: 0, trabalhando: 1, parado: 2 };
  return fora.sort((a, b) => peso[a.estado] - peso[b.estado] || b.desde - a.desde);
}

function registro(s) {
  if (!/^[a-z0-9-]+$/i.test(s.sessao)) return [];
  const arquivo = listar(path.join(s.dir, 'projects')).map((n) => path.join(s.dir, 'projects', n, `${s.sessao}.jsonl`)).find((f) => fs.existsSync(f));
  if (!arquivo) return [];
  const fd = fs.openSync(arquivo, 'r');
  let texto;
  try {
    const tam = fs.fstatSync(fd).size, n = Math.min(tam, 600000), b = Buffer.alloc(n);
    fs.readSync(fd, b, 0, n, tam - n);
    texto = b.toString('utf8');
  } finally { fs.closeSync(fd); }
  return texto.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// Fim do registro da conversa: só o que o usuário e o Claude escreveram.
export function conversaTerminal(s) {
  const fora = [];
  for (const m of registro(s)) {
    if (!['user', 'assistant'].includes(m.type) || m.isMeta || m.isSidechain || m.isCompactSummary) continue;
    const c = m.message?.content;
    const t = (typeof c === 'string' ? c : (c || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n')).trim();
    if (!t || t.startsWith('<') || t.startsWith('[Request interrupted')) continue;
    fora.push({ autor: m.type, texto: t.slice(0, 2000), quando: Date.parse(m.timestamp) || 0 });
  }
  return fora.slice(-20);
}

// O que a sessao parada esta pedindo, quando o pedido nasceu antes de o celular ser ligado.
export function ultimoPedido(s) {
  const feitos = new Set(), usos = [];
  for (const m of registro(s)) for (const c of Array.isArray(m.message?.content) ? m.message.content : []) {
    if (c.type === 'tool_result') feitos.add(c.tool_use_id);
    if (c.type === 'tool_use' && !m.isSidechain) usos.push(c);
  }
  const u = usos.filter((c) => !feitos.has(c.id)).pop();
  if (u) return { ferramenta: u.name, entrada: u.input };
  const fim = conversaTerminal(s).filter((m) => m.autor === 'assistant').pop();
  return fim ? { texto: fim.texto } : null;
}

// Ponte com o gancho.sh: uma pasta por sessao em .claude/telefone.
const pasta = (s) => path.join(s.dir, 'telefone', s.sessao);
const seguro = (s) => /^[a-z0-9-]+$/i.test(s.sessao);
const grava = (f, t) => { fs.writeFileSync(f + '.tmp', t); fs.renameSync(f + '.tmp', f); };
const idade = (f) => { try { return Date.now() - fs.statSync(f).mtimeMs; } catch { return 0; } };

export function pedidos(s) {
  if (!seguro(s)) return [];
  const fora = [];
  for (const f of listar(pasta(s))) {
    const nome = /^(pedido-\d+)\.json$/.exec(f)?.[1];
    if (!nome) continue;
    const arq = path.join(pasta(s), f);
    if (fs.existsSync(path.join(pasta(s), nome + '.resposta'))) continue;
    // Sessao que ja nao espera: foi respondido no terminal. Apagar encerra o gancho.
    if (s.estado !== 'voce') { if (idade(arq) > 8000 && Date.now() - s.desde > 3000) try { fs.unlinkSync(arq); } catch {} continue; }
    const e = ler(arq);
    if (e) fora.push({ nome, ferramenta: String(e.tool_name || ''), entrada: e.tool_input || {} });
  }
  return fora;
}

export function responder(s, nome, decisao) {
  if (!pedidos(s).some((p) => p.nome === nome)) throw new Error('Esse pedido já foi respondido.');
  grava(path.join(pasta(s), nome + '.resposta'), JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: decisao } }));
}

export const ligada = (s) => seguro(s) && fs.existsSync(path.join(pasta(s), 'vigia'));
export const naFila = (s) => seguro(s) && fs.existsSync(path.join(pasta(s), 'recado'));
export function recado(s, texto) {
  if (!ligada(s)) throw new Error('Sessão do terminal é só para acompanhar. Responda no terminal.');
  const arq = path.join(pasta(s), 'recado');
  let antes = ''; try { antes = fs.readFileSync(arq, 'utf8') + '\n\n'; } catch {}
  grava(arq, antes + texto);
}
