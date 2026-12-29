// Guild no celular: pagina servida so em 127.0.0.1 e levada ao aparelho pelo cabo (adb reverse).
// Le o OpenBot em modo somente leitura; mensagens e permissoes vao pela porta oficial "Local scripts".
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { ADB, aparelho } from './aparelho.mjs';
import { fileURLToPath } from 'node:url';
import { sessoes, conversaTerminal, ultimoPedido, pedidos, responder, ligada, naFila, recado } from './terminal.mjs';
import { resumo } from './resumo.mjs';
import { uso, usoJa } from './uso.mjs';
import { porta } from './porta.mjs';
import { pc, acaoPc } from './pc.mjs';
const enviados = new Map();
const PEDE = { Bash: 'quer rodar um comando', PowerShell: 'quer rodar um comando', Write: 'quer escrever um arquivo', Edit: 'quer mudar um arquivo', WebFetch: 'quer abrir uma página', ExitPlanMode: 'quer seu OK no plano', AskUserQuestion: 'tem uma pergunta' };
function corpoDoPedido(f, e) {
  if (f === 'Bash' || f === 'PowerShell') return [e.command, e.description].filter(Boolean).join('\n');
  if (f === 'Write') return [e.file_path, e.content].join('\n');
  if (f === 'Edit') return `${e.file_path}\n--- sai\n${e.old_string}\n+++ entra\n${e.new_string}`;
  if (f === 'ExitPlanMode') return String(e.plan || '');
  if (f === 'WebFetch') return String(e.url || '');
  if (f === 'AskUserQuestion') return (e.questions || []).map((q) => [q.question, ...(q.options || []).map((o) => `• ${o.label}: ${o.description || ''}`)].join('\n')).join('\n\n');
  return JSON.stringify(e, null, 2);
}
// Decisoes das sessoes de terminal: as que o gancho publicou dao para responder; as outras, so ler.
function doTerminal(term) {
  const fora = [];
  for (const s of term) {
    const base = { agente: s.id, projeto: 'Terminal', desde: s.desde || Date.now() };
    const abertos = pedidos(s);
    for (const p of abertos) {
      const texto = corpoDoPedido(p.ferramenta, p.entrada).slice(0, 8000);
      const d = { ...base, id: `${s.id}.${p.nome}`, pergunta: `${s.nome}: ${PEDE[p.ferramenta] || 'quer usar ' + p.ferramenta}.`, contexto: texto, resumo: resumo(texto), opcoes: [] };
      if (p.ferramenta === 'AskUserQuestion') fora.push({ ...d, tipo: 'pergunta', perguntas: (p.entrada.questions || []).map((q) => ({ texto: q.question, varias: !!q.multiSelect, opcoes: (q.options || []).map((o) => ({ nome: o.label, efeito: o.description || '' })) })) });
      else fora.push({ ...d, tipo: 'permissao', primeira: texto.split('\n')[0].slice(0, 300), opcoes: [{ nome: 'Permitir', efeito: 'A sessão segue com a ação' }, { nome: 'Negar', efeito: 'A sessão não faz' }] });
    }
    if (!abertos.length && s.estado === 'voce') {
      const u = ultimoPedido(s);
      const texto = u ? (u.ferramenta ? corpoDoPedido(u.ferramenta, u.entrada) : u.texto).slice(0, 8000) : '';
      fora.push({ ...base, id: `${s.id}-${s.desde}`, tipo: 'terminal', pergunta: `${s.nome}: ${PEDE[u?.ferramenta] || (s.motivo.includes('permission') ? 'pede sua permissão' : 'está esperando você')}.`, contexto: texto, resumo: resumo(texto), nota: 'Este pedido abriu antes de o celular ser ligado a ele. Responda no terminal; os próximos dão para responder daqui.', opcoes: [] });
    }
  }
  return fora;
}
const semMarca = (t) => String(t).replace(/\*\*|__|`|^#+\s*/gm, '');

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const APPDATA = process.env.APPDATA;
const PORTA = Number(process.env.GUILDA_PORTA || 8770);
const CHAVE = path.join(AQUI, 'chave.txt');
if (!fs.existsSync(CHAVE)) fs.writeFileSync(CHAVE, crypto.randomBytes(24).toString('hex'));
const chave = fs.readFileSync(CHAVE, 'utf8').trim();

const db = new DatabaseSync(path.join(APPDATA, 'OpenBot', 'openbot.db'), { readOnly: true });
db.exec('PRAGMA busy_timeout=500');

const SQL = {
  prompt: db.prepare(`SELECT json_extract(message_json,'$.questionPrompt') q, created_at quando FROM projection_thread_messages WHERE thread_id=? AND turn_id=?
    AND item_type='question_prompt' AND json_extract(message_json,'$.questionPrompt.resolution') IS NULL ORDER BY ordinal LIMIT 1`),
  agentes: db.prepare(`SELECT agent_id id, json_extract(agent_json,'$.name') nome, json_extract(agent_json,'$.title') titulo,
    CAST(json_extract(agent_json,'$.avatarHue') AS INTEGER) hue, json_extract(agent_json,'$.hiddenAt') IS NOT NULL oculto
    FROM projection_agents ORDER BY sort_order`),
  // Turno ativo, nao status: quando a conta troca no meio, o OpenBot deixa o turno como interrompido e o agente segue.
  rodando: db.prepare(`SELECT p.agent_id id, t.thread_id conversa, t.turn_id turno, unixepoch(t.started_at)*1000 desde
    FROM projection_turns t JOIN projection_threads p ON p.thread_id = t.thread_id
    LEFT JOIN projection_agent_threads a ON a.thread_id = t.thread_id
    WHERE t.turn_id = p.active_turn_id AND a.archived_at IS NULL`),
  pergunta: db.prepare(`SELECT 1 FROM projection_thread_messages WHERE thread_id=? AND turn_id=? AND item_type='question_prompt'
    AND json_extract(message_json,'$.questionPrompt.resolution') IS NULL LIMIT 1`),
  passo: db.prepare(`SELECT json_extract(message_json,'$.text') texto FROM projection_thread_messages WHERE thread_id=? AND turn_id=?
    AND author='assistant' AND item_type IN ('commentary','agentMessage','final_answer') ORDER BY ordinal DESC LIMIT 1`),
  // A pergunta continua aberta depois que o turno do agente acaba.
  perguntou: db.prepare(`SELECT thread_id conversa, max(created_at) quando FROM projection_thread_messages WHERE item_type='question_prompt' AND created_at > ? GROUP BY thread_id`),
  conversa: db.prepare(`SELECT author autor, json_extract(message_json,'$.text') texto, json_extract(message_json,'$.attachments') anexos, created_at quando FROM projection_thread_messages
    WHERE thread_id=? AND (author='user' AND item_type IS NULL OR author='assistant' AND item_type IN ('commentary','agentMessage','final_answer','agent_attachment'))
    AND (coalesce(json_extract(message_json,'$.text'),'') <> '' OR message_json LIKE '%"kind":"image"%') ORDER BY ordinal DESC LIMIT 20`),
  anexo: db.prepare('SELECT path, name FROM projection_attachments WHERE attachment_id=?'),
  comFoto: db.prepare(`SELECT json_extract(message_json,'$.attachments') anexos FROM projection_thread_messages WHERE thread_id=? AND author='assistant' AND message_json LIKE '%"kind":"image"%' ORDER BY ordinal DESC LIMIT 1`),
  ultimo: db.prepare('SELECT max(unixepoch(t.started_at))*1000 q FROM projection_turns t JOIN projection_threads p ON p.thread_id = t.thread_id WHERE p.agent_id=?'),
  // Chat principal e threads que o dono usa: a que tem a mensagem mais nova.
  fios: db.prepare(`SELECT p.thread_id id, a.title titulo FROM projection_threads p
    LEFT JOIN projection_agent_threads a ON a.thread_id = p.thread_id
    WHERE p.agent_id=? AND a.archived_at IS NULL AND a.routine_id IS NULL AND (a.thread_id IS NULL OR a.origin='user')
    ORDER BY (SELECT max(m.created_at) FROM projection_thread_messages m WHERE m.thread_id=p.thread_id AND m.author='user' AND m.item_type IS NULL) DESC LIMIT 4`),
};

const imagens = (anexos) => { try { return (JSON.parse(anexos) || []).filter((a) => a.kind === 'image').map((a) => ({ id: a.id, nome: String(a.name).replace(/\.\w+$/, '').replace(/[_-]+/g, ' ') })); } catch { return []; } };
export function herois() {
  const turnos = new Map();
  for (const t of SQL.rodando.all()) {
    const espera = !!SQL.pergunta.get(t.conversa, t.turno);
    const velho = turnos.get(t.id);
    if (!velho || (espera && !velho.espera)) turnos.set(t.id, { ...t, espera });
  }
  return SQL.agentes.all().map((a) => {
    const t = turnos.get(a.id);
    if (a.oculto && !t?.espera) return null;
    return {
      id: a.id, nome: a.nome, titulo: a.titulo || '', hue: a.hue ?? 210, classe: 'ladino', time: false,
      estado: t ? (t.espera ? 'voce' : 'trabalhando') : 'parado', desde: t?.desde || 0,
      passo: t ? String(SQL.passo.get(t.conversa, t.turno)?.texto || '').slice(0, 400) : '',
    };
  }).filter(Boolean);
}

// Projetos = secoes da barra lateral do OpenBot. Decisoes = o que espera o dono.
const lerJson = (f, padrao) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return padrao; } };
const vistos = new Map();
// Muda quando a tela muda: o app aberto compara com a sua e se recarrega.
const TELA = path.join(AQUI, 'guilda-celular.html');
const versao = () => String(Math.round(fs.statSync(TELA).mtimeMs));

// Cada secao vira um projeto; o primeiro agente dela e o principal. Quem esta fora de secao cai em "Agentes".
function organiza() {
  const barra = lerJson(path.join(APPDATA, 'OpenBot', 'openbot-sidebar-layout-v1.json'), {});
  const todos = new Map(herois().map((h) => [h.id, h])), donde = barra.agentAssignments || {}, secoes = barra.sections || [];
  const grupo = (nome, l) => ({ nome, representante: l[0].id, quadro: false, agentes: l.map((h, i) => ({ ...h, raia: '', nivel: i ? 'coordenador' : 'lider', chefe: i ? l[0].id : '' })) });
  const de = (id) => [...todos.values()].filter((h) => donde[h.id] === id);
  const soltos = [...todos.values()].filter((h) => !secoes.some((s) => s.id === donde[h.id]));
  const usados = new Set();
  const projetos = [...secoes.map((s) => [s.name, de(s.id)]), ['Agentes', soltos]].filter(([, l]) => l.length).map(([nome, l]) => {
    let n = nome; for (let i = 2; usados.has(n) || n === 'Terminal'; i++) n = nome + ' ' + i;
    usados.add(n); return grupo(n, l);
  });
  return { cfg: { nome: 'Guild' }, todos, projetos };
}

export async function estado() {
  const { cfg, todos, projetos } = organiza();
  const term = sessoes();
  if (term.length) projetos.push({ nome: 'Terminal', representante: term[0].id, agentes: term.map(({ dir, sessao, ...a }) => a), quadro: false, terminal: true });
  const decisoes = doTerminal(term);
  const olhar = SQL.rodando.all();
  for (const y of SQL.perguntou.all(new Date(Date.now() - 14 * 864e5).toISOString())) {
    const id = y.conversa.replace(/^openbot-thread-/, ''), ativo = olhar.find((t) => t.id === id && t.conversa === y.conversa);
    if (ativo) ativo.perguntou = Date.parse(y.quando);
    if (todos.has(id) && !olhar.some((t) => t.id === id)) olhar.push({ id, conversa: y.conversa, turno: null, desde: Date.parse(y.quando) || Date.now() });
  }
  const abertos = await Promise.all(olhar.map((t) => porta(`/v1/agents/${t.id}/pending`).catch(() => ({}))));
  for (const [i, t] of olhar.entries()) {
    const projeto = projetos.find((p) => p.agentes.some((a) => a.id === t.id));
    if (!projeto) continue;
    const base = { agente: t.id, projeto: projeto.nome };
    const linha = t.turno && SQL.prompt.get(t.conversa, t.turno), p = abertos[i];
    const daqui = (p.prompts || []).filter((y) => !y.requiresOpenBot && y.questions?.length && !decisoes.some((d) => d.id === String(y.requestId)));
    for (const y of daqui) {
      const id = String(y.requestId), qs = y.questions;
      if (!vistos.has(id)) vistos.set(id, Date.parse(linha?.quando) || t.perguntou || (t.turno ? Date.now() : t.desde));
      const daTarefa = { fotos: imagens(SQL.comFoto.get(t.conversa)?.anexos) };
      decisoes.push({ ...base, ...daTarefa, segue: !linha, id, tipo: 'pergunta', desde: vistos.get(id), pergunta: semMarca(qs[0].question), explica: semMarca(qs.map((q) => q.detail).filter(Boolean).join('\n')), opcoes: [],
        perguntas: qs.map((q) => ({ texto: semMarca(q.question), varias: !!q.multiSelect, opcoes: (q.options || []).map((o) => ({ nome: o.label, efeito: o.description || '' })) })) });
    }
    if (linha && !(p.prompts || []).some((y) => !y.requiresOpenBot)) {
      const q = JSON.parse(linha.q), x = q.questions?.[0] || {};
      const texto = [x.question, ...(x.options || []).map((o) => `• ${o.label}: ${o.description || ''}`)].join('\n');
      decisoes.push({ ...base, id: String(q.requestId), tipo: 'pergunta', desde: Date.parse(linha.quando) || t.desde, pergunta: 'Pergunta esperando você.', contexto: semMarca(texto), resumo: resumo(semMarca(texto)), nota: 'Responda no PC, ou fale com o agente.', opcoes: (x.options || []).map((o) => ({ nome: o.label, efeito: o.description || '' })) });
    }
    try {
      for (const a of p.approvals || []) {
        const id = String(a.requestId);
        if (!vistos.has(id)) vistos.set(id, Date.now());
        const texto = [a.reason, a.command, a.grantRoot, a.cwd, a.permissions && JSON.stringify(a.permissions)].filter(Boolean).join('\n');
        decisoes.push({ ...base, id, tipo: 'permissao', desde: vistos.get(id), pergunta: 'Permitir esta ação?', contexto: texto, resumo: resumo(texto), primeira: String(a.command || '').slice(0, 300), opcoes: [{ nome: 'Permitir', efeito: 'O agente segue com a ação' }, { nome: 'Negar', efeito: 'O agente não faz' }] });
      }
      for (const x of p.browserTakeovers || []) decisoes.push({ ...base, id: String(x.requestId), tipo: 'navegador', desde: t.desde, pergunta: 'Precisa de você no navegador.', contexto: 'Abra o OpenBot no PC.', opcoes: [] });
    } catch {}
  }
  // Aprovar o que ja foi feito nao segura ninguem: vem depois do que trava o time.
  decisoes.sort((a, b) => (a.tipo === 'aprovacao') - (b.tipo === 'aprovacao') || a.desde - b.desde);
  for (const p of projetos) {
    for (const a of p.agentes) if (decisoes.some((d) => d.agente === a.id && d.tipo !== 'aprovacao' && (d.tipo !== 'quadro' && !d.segue || a.estado !== 'trabalhando'))) a.estado = 'voce';
    if (!p.terminal) try { p.mana = mana(p); } catch {}
    const suas = decisoes.filter((d) => d.projeto === p.nome && d.tipo !== 'aprovacao');
    p.trabalhando = p.agentes.filter((a) => a.estado === 'trabalhando').length;
    p.paradoDesde = !p.terminal && suas.length && !p.trabalhando ? suas[0].desde : 0;
  }
  return { nome: cfg.nome, projetos, decisoes, versao: versao() };
}

// Mana = o que sobra na conta que o projeto usa. Vale a barra mais apertada (5 h ou semana).
function sobra(c) {
  const b = c.barras.map((x) => ({ livre: x.volta && x.volta < Date.now() ? 100 : Math.max(0, 100 - x.pct), volta: x.volta, nome: x.nome })).sort((a, z) => a.livre - z.livre || (z.volta || 0) - (a.volta || 0))[0];
  return { id: c.ids.find((i) => i !== 'default') || 'default', email: c.email, plano: c.plano, ...b };
}
const linhaAgente = db.prepare('SELECT agent_json j FROM projection_agents WHERE agent_id=?');
function mana(p) {
  const contas = (usoJa()?.contas || []).filter((c) => c.marca === 'Claude');
  const js = p.agentes.map((a) => linhaAgente.get(a.id)).filter(Boolean).map((l) => JSON.parse(l.j));
  // De onde vem a mana de quem trabalha agora: o OpenBot cai no Codex sozinho quando as contas do Claude acabam.
  const ativos = p.agentes.filter((a) => a.estado === 'trabalhando').map((a) => linhaAgente.get(a.id)).filter(Boolean).map((l) => JSON.parse(l.j));
  const usa = new Map();
  for (const j of js) { const d = j.usageLimitReturn || j; if (d.provider === 'claude' && !d.model.startsWith('cc/')) { const id = d.providerAccountId || 'default'; usa.set(id, (usa.get(id) || 0) + 1); } }
  const id = [...usa].sort((a, b) => b[1] - a[1])[0]?.[0], dona = contas.find((c) => c.ids.includes(id));
  const principal = dona ? sobra(dona) : null;
  return { principal, reserva: null, noCodex: ativos.filter((j) => j.provider === 'codex' && j.usageLimitReturn).length, naEmprestada: 0, acabou: !!principal && principal.livre <= 0 };
}

const conhecido = (id) => { if (!herois().some((h) => h.id === id)) throw new Error('Agente desconhecido.'); return id; };
const adb = (...a) => new Promise((ok) => execFile(ADB, ['-s', aparelho(), ...a], { timeout: 15000, windowsHide: true }, (e) => ok(!e)));

export async function api(rota, q, corpo) {
  if (rota === '/api/estado') return estado();
  if (rota === '/api/herois') return { herois: [...herois(), ...sessoes().map(({ dir, sessao, ...a }) => a)] };
  if (rota === '/api/uso') return uso();
  if (rota === '/api/pc') return corpo ? acaoPc(String(corpo.acao), !!corpo.ensaio) : pc();
  if (rota === '/api/heroi') {
    const s = String(q.get('id')).startsWith('t-') && sessoes().find((x) => x.id === q.get('id'));
    if (s) {
      const meus = (enviados.get(s.sessao) || []).map((m, i, t) => ({ ...m, texto: m.texto + (i === t.length - 1 && naFila(s) ? '\n\n_na fila: a sessão ainda não pegou_' : '') }));
      return { conversa: [...conversaTerminal(s), ...meus].sort((a, b) => a.quando - b.quando).slice(-24), pendentes: [], aviso: '', ligada: ligada(s) };
    }
    const id = conhecido(q.get('id'));
    const fios = SQL.fios.all(id).map((f) => ({ id: f.id, nome: f.titulo || 'Principal' }));
    const fio = fios.find((f) => f.id === q.get('fio')) || fios[0];
    const conversa = SQL.conversa.all(fio?.id || `openbot-thread-${id}`).reverse().map((m) => ({ autor: m.autor, texto: String(m.texto).slice(0, 2000), quando: Date.parse(m.quando) || 0, fotos: imagens(m.anexos) }));
    let pendentes = [], aviso = '';
    try {
      const p = await porta(`/v1/agents/${id}/pending`);
      pendentes = [
        ...(p.approvals || []).map((a) => ({ id: String(a.requestId), tipo: 'permissao', texto: [a.reason, a.command, a.grantRoot, a.cwd, a.permissions && JSON.stringify(a.permissions)].filter(Boolean).join('\n') })),
        ...[...(p.prompts || []), ...(p.browserTakeovers || [])].map((x) => ({ id: String(x.requestId), tipo: 'pc', texto: (x.questions || []).map((y) => y.question).join('\n') || 'Precisa de você no navegador.' })),
      ];
    } catch (e) { aviso = e.message; }
    return { conversa, pendentes, aviso, fios, fio: fio?.id || '' };
  }
  if (rota === '/api/mensagem' && corpo) {
    const texto = String(corpo.texto || '').trim();
    if (!texto || texto.length > 8000) throw new Error('Mensagem vazia ou longa demais.');
    if (String(corpo.id).startsWith('t-')) {
      const s = sessoes().find((x) => x.id === corpo.id);
      if (!s) throw new Error('Essa sessão já acabou.');
      recado(s, texto);
      enviados.set(s.sessao, [...(enviados.get(s.sessao) || []), { autor: 'user', texto, quando: Date.now() }].slice(-6));
      return { ok: true };
    }
    await porta(`/v1/agents/${conhecido(corpo.id)}/messages`, { clientMessageId: `guilda-cel-${String(corpo.envio).slice(0, 40)}`, text: texto });
    return { ok: true };
  }
  if (rota === '/api/permissao' && corpo && String(corpo.id).startsWith('t-')) {
    const s = sessoes().find((x) => x.id === corpo.id), nome = String(corpo.pedido).split('.').pop();
    if (!s) throw new Error('Essa sessão já acabou.');
    const p = pedidos(s).find((x) => x.nome === nome);
    if (!p) throw new Error('Esse pedido já foi respondido.');
    if (p.ferramenta === 'AskUserQuestion') {
      const answers = {};
      for (const q of p.entrada.questions || []) {
        const validas = (corpo.respostas?.[q.question] || []).filter((n) => q.options.some((o) => o.label === n));
        const livre = String(corpo.livres?.[q.question] || '').trim().slice(0, 2000);
        if (livre) validas.push(livre);
        if (!validas.length) throw new Error('Falta escolher uma resposta.');
        answers[q.question] = validas.join(', ');
      }
      responder(s, nome, { behavior: 'allow', updatedInput: { ...p.entrada, answers } });
    } else {
      if (!['accept', 'decline'].includes(corpo.decisao)) throw new Error('Decisão inválida.');
      responder(s, nome, corpo.decisao === 'accept' ? { behavior: 'allow' } : { behavior: 'deny', message: 'O usuário negou pelo celular.' });
    }
    return { ok: true };
  }
  // Pergunta aberta na conversa de um agente do OpenBot: responde pela porta oficial.
  if (rota === '/api/permissao' && corpo?.respostas) {
    const id = conhecido(corpo.id), y = ((await porta(`/v1/agents/${id}/pending`)).prompts || []).find((z) => String(z.requestId) === corpo.pedido);
    if (!y) throw new Error('Essa pergunta já foi respondida.');
    if (y.requiresOpenBot) throw new Error('Esta só dá para responder no PC.');
    const answers = {};
    for (const q of y.questions) {
      const nome = semMarca(q.question), livre = String(corpo.livres?.[nome] || '').trim().slice(0, 2000);
      const dadas = (corpo.respostas[nome] || []).filter((n) => (q.options || []).some((o) => o.label === n));
      if (livre) dadas.push(livre);
      if (!dadas.length) throw new Error('Falta escolher uma resposta.');
      answers[q.id] = dadas;
    }
    if (corpo.ensaio) return { ensaio: true, answers };
    await porta(`/v1/agents/${id}/prompts/${encodeURIComponent(corpo.pedido)}/answer`, { answers });
    return { ok: true };
  }
  if (rota === '/api/permissao' && corpo) {
    if (!['accept', 'decline'].includes(corpo.decisao)) throw new Error('Decisão inválida.');
    await porta(`/v1/agents/${conhecido(corpo.id)}/approvals/${encodeURIComponent(corpo.pedido)}/respond`, { decision: corpo.decisao });
    return { ok: true };
  }
  throw new Error('Rota desconhecida.');
}

export function servidor() {
  return http.createServer(async (req, res) => {
    const responde = (status, corpo, tipo = 'application/json') => { res.writeHead(status, { 'Content-Type': `${tipo}; charset=utf-8`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); res.end(typeof corpo === 'string' ? corpo : JSON.stringify(corpo)); };
    const porto = req.socket.localPort;
    if (![`localhost:${porto}`, `127.0.0.1:${porto}`].includes(req.headers.host)) return responde(403, { erro: 'host' });
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname === '/') return responde(200, fs.readFileSync(TELA, 'utf8').replace('__VERSAO__', versao()), 'text/html');
    // Imagens e letras do design: so arquivos dessas duas pastas, pelo nome.
    const estatico = /^\/(arte|fontes)\/([a-z0-9-]+\.(png|jpg|woff2))$/.exec(u.pathname);
    if (estatico) {
      try {
        const dados = fs.readFileSync(path.join(AQUI, estatico[1], estatico[2]));
        res.writeHead(200, { 'Content-Type': { png: 'image/png', jpg: 'image/jpeg', woff2: 'font/woff2' }[estatico[3]], 'Cache-Control': 'max-age=86400' });
        return res.end(dados);
      } catch { return responde(404, { erro: 'sem arquivo' }); }
    }
    // Imagem que um agente anexou na conversa: so pelo codigo do anexo, nunca por caminho.
    if (u.pathname === '/anexo' && u.searchParams.get('k') === chave) {
      try {
        const a = SQL.anexo.get(u.searchParams.get('id') || ''), tipo = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }[path.extname(a.path).toLowerCase()];
        if (!tipo) throw new Error('tipo');
        const dados = fs.readFileSync(a.path);
        res.writeHead(200, { 'Content-Type': tipo, 'Cache-Control': 'private, max-age=3600', 'Referrer-Policy': 'no-referrer' });
        return res.end(dados);
      } catch { return responde(404, { erro: 'sem foto' }); }
    }
    if (req.headers['x-k'] !== chave) return responde(401, { erro: 'Abra pelo atalho "Abrir Guild no celular", no PC.' });
    try {
      let corpo;
      if (req.method === 'POST') {
        let s = '';
        for await (const p of req) { s += p; if (s.length > 40000) throw new Error('Grande demais.'); }
        corpo = JSON.parse(s || '{}');
      }
      // Registro de quem respondeu o que: serve para conferir uma aprovacao depois.
      if (u.pathname === '/api/permissao') fs.appendFileSync(path.join(AQUI, 'respostas.log'), [new Date().toISOString(), req.headers['user-agent'], corpo.id, corpo.pedido, corpo.decisao || 'resposta'].join(' | ') + '\n');
      responde(200, await api(u.pathname, u.searchParams, corpo));
    } catch (e) { responde(400, { erro: e.message }); }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  servidor().listen(PORTA, '127.0.0.1', () => console.log('Guild no celular em', PORTA));
  const ligar = () => adb('reverse', `tcp:${PORTA}`, `tcp:${PORTA}`);
  if (!process.env.GUILDA_SEM_CELULAR) { ligar(); setInterval(ligar, 15000); }
}
