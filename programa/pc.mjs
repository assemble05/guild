// Uso do PC (memoria, processador, disco) e botoes manuais de WSL e Docker.
import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';

const DOCKER = 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe';
const roda = (cmd, args, timeout = 8000) => new Promise((ok) => execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 4e6, env: { ...process.env, WSL_UTF8: '1' } },
  (e, s, erro) => ok({ certo: !e, texto: String(s || '').replace(/\0/g, ''), erro: String(erro || e?.message || '').replace(/\0/g, '').trim() })));

// Processador: media entre duas leituras, com 3 s de folga.
const soma = () => os.cpus().reduce((a, c) => { const t = c.times; a.livre += t.idle; a.total += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { livre: 0, total: 0 });
let antes = soma(), cpu = 0;
setInterval(() => { const d = soma(), t = d.total - antes.total; if (t > 0) cpu = Math.round(100 * (1 - (d.livre - antes.livre) / t)); antes = d; }, 3000).unref();

const NOMES = { vmmemWSL: 'WSL (Linux)', vmmem: 'WSL (Linux)', claude: 'Claude', node: 'Node', chrome: 'Chrome', msedge: 'Edge', msedgewebview2: 'Edge (dentro de apps)', Code: 'VS Code', Unity: 'Unity', blender: 'Blender', explorer: 'Windows Explorer', MsMpEng: 'Antivírus do Windows', codex: 'Codex' };
let lento = { em: 0, apps: [], wsl: [], docker: false, conteineres: null }, lendo = null;

async function ler() {
  const [t, w] = await Promise.all([roda('tasklist.exe', ['/fo', 'csv', '/nh']), roda('wsl.exe', ['-l', '-v'])]);
  const grupos = new Map();
  let docker = false;
  for (const l of t.texto.split('\n')) {
    const m = /^"([^"]+)","(\d+)","[^"]*","\d+","([\d.,\s]+)/.exec(l);
    if (!m) continue;
    if (/^com\.docker\.backend/i.test(m[1])) docker = true;
    const cru = m[1].replace(/\.exe$/i, ''), nome = NOMES[cru] || cru, g = grupos.get(nome) || { nome, kb: 0, n: 0 };
    g.kb += +m[3].replace(/\D/g, ''); g.n++; grupos.set(nome, g);
  }
  // Pergunta ao Docker so com ele aberto.
  let conteineres = null;
  if (docker) { const c = await roda(DOCKER, ['ps', '--format', '{{.Names}}']); if (c.certo) conteineres = c.texto.split('\n').map((s) => s.trim()).filter(Boolean); }
  const wsl = w.texto.split('\n').map((l) => /^[*\s]\s*(\S+)\s+(Running|Stopped|\S+)\s+\d/.exec(l)).filter(Boolean).map((m) => ({ nome: m[1], ligado: m[2] === 'Running' }));
  lento = { em: Date.now(), apps: [...grupos.values()].sort((a, b) => b.kb - a.kb).slice(0, 8), wsl, docker, conteineres };
}
const atualiza = () => (lendo ||= ler().finally(() => { lendo = null; }));

let acao = null; // { qual, passo, desde, fim, certo }
export async function pc() {
  if (Date.now() - lento.em > (acao && !acao.fim ? 4000 : 12000)) { const p = atualiza(); if (!lento.em) await p; }
  const d = fs.statfsSync('C:\\');
  return {
    ram: { total: os.totalmem(), usada: os.totalmem() - os.freemem() }, cpu, nucleos: os.cpus().length,
    disco: { total: d.blocks * d.bsize, livre: d.bavail * d.bsize }, ligado: os.uptime() * 1000,
    ...lento, acao: acao && (!acao.fim || Date.now() - acao.fim < 60000) ? acao : null,
  };
}

async function pararDocker(passo) {
  await atualiza();
  if (!lento.docker) return;
  const c = await roda(DOCKER, ['ps', '-q'], 15000), ids = c.texto.split('\n').map((s) => s.trim()).filter(Boolean);
  if (ids.length) { passo(`Parando ${ids.length} contêiner${ids.length > 1 ? 'es' : ''}`); await roda(DOCKER, ['stop', '-t', '20', ...ids], 120000); }
  passo('Fechando o Docker');
  const r = await roda(DOCKER, ['desktop', 'stop'], 180000);
  await ler();
  if (lento.docker) throw Error(r.erro || 'O Docker não fechou.');
}
const ACOES = {
  docker: async (passo) => { await pararDocker(passo); return 'Docker desligado'; },
  wsl: async (passo) => {
    await pararDocker(passo);
    passo('Desligando o WSL');
    const r = await roda('wsl.exe', ['--shutdown'], 90000);
    await ler();
    if (lento.wsl.some((w) => w.ligado)) throw Error(r.erro || 'O WSL continua ligado.');
    return 'WSL desligado';
  },
  'docker-liga': async (passo) => {
    passo('Abrindo o Docker, leva cerca de um minuto');
    const r = await roda(DOCKER, ['desktop', 'start'], 240000);
    await ler();
    if (!lento.docker) throw Error(r.erro || 'O Docker não abriu.');
    return 'Docker ligado';
  },
};
export function acaoPc(qual, ensaio) {
  if (!Object.hasOwn(ACOES, qual)) throw Error('Ação desconhecida.');
  if (acao && !acao.fim) throw Error('Já tem uma ação em andamento. Espere terminar.');
  const esta = acao = { qual, passo: 'Começando', desde: Date.now(), fim: 0, certo: null };
  const passo = (t) => { esta.passo = t; };
  const faz = ensaio ? async () => { passo('Ensaio, nada é desligado'); await new Promise((ok) => setTimeout(ok, 6000)); return 'Ensaio terminado'; } : ACOES[qual];
  faz(passo).then((t) => { passo(t); esta.certo = true; }, (e) => { passo(String(e.message).slice(0, 160)); esta.certo = false; }).finally(() => { esta.fim = Date.now(); });
  return { ok: true };
}
