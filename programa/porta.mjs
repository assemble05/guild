// Porta local do OpenBot. A chave e lida do disco a cada chamada e nunca sai daqui.
import fs from 'node:fs';
import path from 'node:path';

export async function porta(caminho, corpo) {
  const ler = (f) => fs.readFileSync(path.join(process.env.APPDATA, 'OpenBot', 'automation', f), 'utf8').trim();
  let r;
  try {
    r = await fetch(ler('url') + caminho, {
      method: corpo ? 'POST' : 'GET', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${ler('token')}`, ...(corpo && { 'Content-Type': 'application/json' }) },
      body: corpo && JSON.stringify(corpo),
    });
  } catch { throw new Error('O OpenBot está fechado ou não respondeu.'); }
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  const motivo = { 403: 'Ligue "Local scripts" neste agente.', 409: 'Agora não dá: ocupado ou já respondido.', 429: 'Limite de mensagens por hora atingido.' }[r.status];
  throw new Error(motivo || `O OpenBot recusou (${r.status}). ${j.error || ''}`);
}
