// ==========================================================================
// Speed+ (SpeedMais) — Gestão de Inventário de TI (Versão Portfólio)
// Módulo Principal: Estado, Sandbox Fictício, Supabase REST, NLP/Gemini e PDF
// ==========================================================================

// ==================== PUBLIC PORTFOLIO CONFIG (ZERO HARDCODED KEYS) ====================
const DEFAULT_SUPABASE_URL = '';
const DEFAULT_SUPABASE_ANON_KEY = '';
const DEFAULT_GEMINI_API_KEY = '';
const GEMINI_MODEL = 'gemini-3-flash-preview';
const GEMINI_KEY_STORAGE = 'speedmais_portfolio_gemini_key_v1';

const TABLE_ASSETS = 'inventario_ativos_demo';
const TABLE_HISTORY = 'historico_movimentacoes_demo';
const LOCAL_STORAGE_KEY = 'speedmais_portfolio_assets_v1';
const LOCAL_HISTORY_KEY = 'speedmais_portfolio_history_v1';
const CONTRACT_COSTS_KEY = 'speedmais_portfolio_contract_costs_v1';
const CUSTOM_HIST_TABLE_KEY = 'speedmais_portfolio_custom_hist_table_v1';

// Fictional Operations Map
const CALL_OPERATIONS = {
  'Call 1': 'Telecom Sul',
  'Call 2': 'Banco Aurora',
  'Call 3': 'Telecom Sul',
  'Call 4': 'Saúde Vital',
  'Call 5': 'Varejo Express',
  'Call 6': 'Energia Norte'
};

function formatSectorWithOp(sector) {
  const s = String(sector || '').trim();
  return CALL_OPERATIONS[s] ? `${s} — ${CALL_OPERATIONS[s]}` : s;
}

function getSupabaseCreds() {
  const url = (localStorage.getItem('speedmais_portfolio_sb_url') || DEFAULT_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const key = (localStorage.getItem('speedmais_portfolio_sb_key') || DEFAULT_SUPABASE_ANON_KEY || '').trim();
  return { url, key };
}

// ==================== STATE ====================
let allRecords = [];
let assets = [];
let stockItems = [];
let headsets = [];
let notes = [];
let historyLogs = [];
let activeHistoryTable = localStorage.getItem(CUSTOM_HIST_TABLE_KEY) || TABLE_HISTORY;
let isCloudConnected = false;
let currentPage = 1;
let headsetCurrentPage = 1;
const PAGE_SIZE = 25;
let pendingDeleteId = null;
let pendingImportRows = [];
let activeDashboardOp = '';
let activeNoteFolder = 'Todas';
let selectedNoteColor = 'default';
let chartPcInstance = null;
let chartMonInstance = null;
let chartSectorsInstance = null;

// ==================== HELPERS ====================
function escapeHTML(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'success') {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const styles = {
    success: 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200',
    error: 'bg-red-950/95 border-red-500/50 text-red-200',
    info: 'bg-zinc-900/95 border-zinc-600 text-zinc-200'
  };
  const el = document.createElement('div');
  el.className = `pointer-events-auto px-4 py-3 rounded-xl border text-xs font-bold shadow-2xl backdrop-blur transition-all duration-200 ${styles[type] || styles.info}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

function setCloudStatus(connected, label, sub) {
  isCloudConnected = connected;
  const dot = document.getElementById('cloudStatusDot');
  const mobileDot = document.getElementById('mobileCloudDot');
  const text = document.getElementById('cloudStatusText');
  const subEl = document.getElementById('cloudStatusSub');
  const dotClass = connected ? 'w-2.5 h-2.5 rounded-full bg-emerald-400' : 'w-2.5 h-2.5 rounded-full bg-sky-400';
  if (dot) dot.className = dotClass;
  if (mobileDot) mobileDot.className = dotClass;
  if (text) text.textContent = label;
  if (subEl && sub !== undefined) subEl.textContent = sub;
}

function isNoteRecord(r) {
  return (
    r.area === 'Anotacao' ||
    String(r.status || '').toLowerCase() === 'nota' ||
    String(r.tipo || '').toLowerCase() === 'keep ti'
  );
}

function isHeadsetRecord(r) {
  return (
    r.area === 'Headset' ||
    String(r.tipo || '').toLowerCase() === 'headset'
  );
}

function isStockRecord(r) {
  if (isNoteRecord(r) || isHeadsetRecord(r)) return false;
  return (
    r.area === 'Estoque' ||
    String(r.setor || '').toLowerCase().includes('estoque') ||
    String(r.status || '').toLowerCase() === 'em estoque'
  );
}

// Internal prefix for headset positions avoids unique (setor, posicao) collisions in relational DBs
const HEADSET_POS_PREFIX = 'HS::';
function encodeHeadsetPos(pos) {
  const clean = String(pos || '').trim().replace(/^HS::/i, '');
  return `${HEADSET_POS_PREFIX}${clean}`;
}
function decodeHeadsetPos(pos) {
  return String(pos || '').trim().replace(/^HS::/i, '');
}

function getOperationForRecord(r) {
  if (CALL_OPERATIONS[r.setor]) return CALL_OPERATIONS[r.setor];
  return r.area === 'Operação' ? 'Outras Operações' : 'Administrativo / Apoio';
}

function getContractCosts() {
  try {
    const raw = localStorage.getItem(CONTRACT_COSTS_KEY);
    if (!raw) {
      return { CMTech: 185, Positivo: 195, Lenovo: 240, ByteOS: 175, Dell: 260 };
    }
    const parsed = JSON.parse(raw);
    return {
      CMTech: Number(parsed.CMTech) || 0,
      Positivo: Number(parsed.Positivo) || 0,
      Lenovo: Number(parsed.Lenovo) || 0,
      ByteOS: Number(parsed.ByteOS) || 0,
      Dell: Number(parsed.Dell) || 0
    };
  } catch (_) {
    return { CMTech: 0, Positivo: 0, Lenovo: 0, ByteOS: 0, Dell: 0 };
  }
}

function hasConfiguredCosts(costs) {
  return Object.values(costs).some(v => v > 0);
}

function formatBRL(val) {
  return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function normalizePcBrandGroup(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (!s || s === 'sem pc' || s === 'n tem' || s === 'nenhum' || s === '-' || s === '—') return null;
  if (s.includes('cmtech')) return 'CMTech';
  if (s.includes('positivo')) return 'Positivo';
  if (s.includes('lenovo')) return 'Lenovo';
  if (s.includes('byte')) return 'ByteOS';
  if (s.includes('dell')) return 'Dell';
  return 'Outros';
}

function normalizeMonitorBrand(token) {
  const s = String(token || '').toLowerCase().trim();
  if (!s || s.includes('sem monitor') || s.includes('integrado') || s.includes('notebook') || s === 'nenhum' || s === '-') return null;
  if (s.includes('philips')) return 'Philips';
  if (s.includes('positivo')) return 'Positivo';
  if (s.includes('lenovo')) return 'Lenovo';
  if (s.includes('dell')) return 'Dell';
  if (s.includes('hp')) return 'HP';
  if (s.includes('lg')) return 'LG';
  if (s.includes('samsung')) return 'Samsung';
  if (s.includes('aoc')) return 'AOC';
  if (s.includes('byte')) return 'ByteOS';
  return 'Outros';
}

function countPhysicalMonitors(raw) {
  const str = String(raw || '').trim();
  if (!str) return [];
  const low = str.toLowerCase();
  if (low.includes('sem monitor') || low.includes('integrado') || low === 'n/a' || low === '-') return [];

  const parenMatch = str.match(/2\s*monitores?\s*\(([^)]+)\)/i);
  if (parenMatch) {
    const inner = parenMatch[1].split(/[\/+,]|\be\b/i).map(t => normalizeMonitorBrand(t)).filter(Boolean);
    if (inner.length) return inner;
  }

  const result = [];
  const cleaned = str.replace(/\((byte|lote novo|novo)\)/gi, '').trim();
  const parts = cleaned.split(/[+,\/]|\s+e\s+/i).map(p => p.trim()).filter(Boolean);

  parts.forEach(part => {
    let qty = 1;
    let label = part;
    const mParenQty = label.match(/^(.+?)\s*\((\d+)\s*x\)$/i);
    const mPrefix = label.match(/^(\d+)\s*x?\s+(.+)$/i);
    const mSuffix = label.match(/^(.+?)\s*[x×]?\s*(\d+)$/i);
    if (mParenQty && Number(mParenQty[2]) > 0 && Number(mParenQty[2]) <= 6) {
      qty = Number(mParenQty[2]);
      label = mParenQty[1];
    } else if (mPrefix && Number(mPrefix[1]) > 0 && Number(mPrefix[1]) <= 6) {
      qty = Number(mPrefix[1]);
      label = mPrefix[2];
    } else if (mSuffix && Number(mSuffix[2]) > 0 && Number(mSuffix[2]) <= 6) {
      qty = Number(mSuffix[2]);
      label = mSuffix[1];
    }
    const brand = normalizeMonitorBrand(label);
    if (brand) {
      for (let i = 0; i < qty; i++) result.push(brand);
    }
  });

  return result;
}

function compressNumberList(nums) {
  const sorted = [...new Set(nums)].sort((a, b) => a - b);
  if (!sorted.length) return '';
  const ranges = [];
  let start = sorted[0], prev = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i];
    } else {
      ranges.push(start === prev ? String(start).padStart(2, '0') : `${String(start).padStart(2, '0')}–${String(prev).padStart(2, '0')}`);
      start = sorted[i];
      prev = sorted[i];
    }
  }
  return ranges.join(', ');
}

function summarizePositions(items) {
  const paNums = [];
  const supNums = [];
  const posNums = [];
  const others = [];
  items.forEach(it => {
    const p = String(it.posicao || '').trim();
    const mPa = p.match(/^PA\s*(\d+)$/i);
    const mSup = p.match(/^Sup\s*(\d+)$/i);
    const mPos = p.match(/^Posi[cç][aã]o\s*(\d+)$/i);
    if (mPa) paNums.push(parseInt(mPa[1], 10));
    else if (mSup) supNums.push(parseInt(mSup[1], 10));
    else if (mPos) posNums.push(parseInt(mPos[1], 10));
    else if (p) others.push(p);
  });
  const parts = [];
  if (paNums.length) parts.push(`PA ${compressNumberList(paNums)} (${paNums.length})`);
  if (supNums.length) parts.push(`Sup ${compressNumberList(supNums)} (${supNums.length})`);
  if (posNums.length) parts.push(`Pos. ${compressNumberList(posNums)} (${posNums.length})`);
  if (others.length) {
    parts.push(others.length <= 3 ? others.join(', ') : `${others.length} postos especiais`);
  }
  return parts.join(' • ') || `${items.length} postos`;
}

function getBrandBadgeClass(pc) {
  const g = normalizePcBrandGroup(pc);
  if (g === 'CMTech') return 'bg-red-500/15 text-red-300 border-red-500/30';
  if (g === 'Positivo') return 'bg-blue-500/15 text-blue-300 border-blue-500/30';
  if (g === 'Lenovo') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  if (g === 'ByteOS') return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  if (g === 'Dell') return 'bg-violet-500/15 text-violet-300 border-violet-500/30';
  return 'bg-zinc-700/40 text-zinc-400 border-zinc-600/40';
}

// ==================== FICTIONAL SANITIZED DATASET GENERATOR ====================
function generateFictionalDemoData() {
  const list = [];
  let seqId = 1;
  let snCounter = 1001;

  const makeSn = (prefix) => `${prefix}-${snCounter++}`;
  const makeMac = (idx) => {
    const b4 = ((idx >> 8) & 0xFF).toString(16).padStart(2, '0').toUpperCase();
    const b5 = (idx & 0xFF).toString(16).padStart(2, '0').toUpperCase();
    return `02:42:AC:11:${b4}:${b5}`;
  };

  const push = (area, setor, posicao, pc_marca, monitor_marca, lote = 'Padrão', tipo = 'Operação', obs = '', status = 'Mapeado') => {
    const idx = seqId++;
    const hasPc = normalizePcBrandGroup(pc_marca) !== null;
    list.push({
      id: `demo-${idx}`,
      area,
      setor,
      posicao,
      pc_marca,
      monitor_marca,
      lote,
      tipo,
      status,
      observacoes: obs,
      numero_serie: hasPc ? makeSn('SM') : '',
      mac_address: hasPc ? makeMac(idx) : ''
    });
  };

  // --- CALL 1 (Telecom Sul - 49 postos) ---
  for (let i = 1; i <= 45; i++) {
    const pc = i % 9 === 0 ? 'ByteOS' : 'CMTech';
    const mon = i % 7 === 0 ? 'LG' : 'Philips';
    push('Operação', 'Call 1', `PA ${String(i).padStart(2, '0')}`, pc, mon, 'Contrato A', 'Operação');
  }
  push('Operação', 'Call 1', 'Sup 1', 'Lenovo 16G', 'Lenovo', 'Contrato B', 'Supervisão');
  push('Operação', 'Call 1', 'Sup 2', 'ByteOS', 'Philips', 'Contrato A', 'Supervisão');
  push('Operação', 'Call 1', 'Sup 3', 'Dell', 'Dell', 'Contrato C', 'Supervisão');
  push('Operação', 'Call 1', 'Coord', 'Dell', 'Lenovo + Dell', 'Contrato C', 'Coordenação', 'Estação dual-monitor');

  // --- CALL 2 (Banco Aurora - 34 postos) ---
  for (let i = 1; i <= 32; i++) {
    const pc = i <= 20 ? 'CMTech' : (i <= 28 ? 'Positivo' : 'ByteOS');
    push('Operação', 'Call 2', `PA ${String(i).padStart(2, '0')}`, pc, 'Philips', 'Contrato A', 'Operação');
  }
  push('Operação', 'Call 2', 'Sup 1', 'Positivo', 'Positivo', 'Lote Novo', 'Supervisão');
  push('Operação', 'Call 2', 'Sup 2', 'Sem PC', 'Philips + LG', 'Contrato A', 'Supervisão', 'Aguardando CPU reserva');

  // --- CALL 3 (Telecom Sul - 42 postos) ---
  for (let i = 1; i <= 40; i++) {
    const pc = i <= 22 ? 'Dell' : (i <= 32 ? 'Lenovo' : 'ByteOS');
    const mon = pc === 'Dell' ? 'Dell' : (pc === 'Lenovo' ? 'Lenovo' : 'Philips');
    push('Operação', 'Call 3', `PA ${String(i).padStart(2, '0')}`, pc, mon, 'Contrato C', 'Operação');
  }
  push('Operação', 'Call 3', 'Sup 1', 'Dell', 'Dell', 'Contrato C', 'Supervisão');
  push('Operação', 'Call 3', 'Sup 2', 'Lenovo', 'Lenovo', 'Contrato B', 'Supervisão');

  // --- CALL 4 (Saúde Vital - 53 postos) ---
  for (let i = 1; i <= 50; i++) {
    const pc = i <= 24 ? 'Positivo' : (i <= 40 ? 'ByteOS' : 'CMTech');
    const mon = pc === 'Positivo' ? 'Positivo' : 'Philips';
    push('Operação', 'Call 4', `PA ${String(i).padStart(2, '0')}`, pc, mon, 'Lote Novo', 'Operação');
  }
  push('Operação', 'Call 4', 'Sup 1', 'Positivo', 'Positivo', 'Lote Novo', 'Supervisão');
  push('Operação', 'Call 4', 'Sup 2', 'Positivo', 'Lenovo', 'Lote Novo', 'Supervisão');
  push('Operação', 'Call 4', 'Sup 3', 'ByteOS', 'Positivo', 'Contrato A', 'Supervisão');

  // --- CALL 5 (Varejo Express - 25 postos) ---
  for (let i = 1; i <= 25; i++) {
    const pc = i <= 19 ? 'Positivo' : 'Lenovo';
    push('Operação', 'Call 5', `PA ${String(i).padStart(2, '0')}`, pc, 'Positivo', 'Lote Novo', 'Operação');
  }

  // --- CALL 6 (Energia Norte - 32 postos) ---
  for (let i = 1; i <= 30; i++) {
    const pc = i <= 12 ? 'Lenovo 16G' : (i <= 22 ? 'ByteOS' : 'Positivo');
    const mon = pc.includes('Lenovo') ? 'Lenovo' : 'Positivo';
    push('Operação', 'Call 6', `PA ${String(i).padStart(2, '0')}`, pc, mon, 'Contrato B', 'Operação');
  }
  push('Operação', 'Call 6', 'Sup 1', 'Lenovo 16G', 'Lenovo', 'Contrato B', 'Supervisão');
  push('Operação', 'Call 6', 'Sup 2', 'ByteOS', 'Philips', 'Contrato A', 'Supervisão');

  // --- ADMINISTRATIVO / APOIO (80 postos) ---
  push('Administrativo', 'Coordenação', 'Posição 01', 'Dell', 'Dell', 'Contrato C', 'Coordenação');
  for (let i = 2; i <= 4; i++) push('Administrativo', 'Coordenação', `Posição 0${i}`, 'Positivo', 'Positivo', 'Lote Novo', 'Coordenação');

  for (let i = 1; i <= 4; i++) push('Administrativo', 'SESMT', `Posição 0${i}`, 'Positivo', 'Positivo', 'Lote Novo', 'Administrativo');

  for (let i = 1; i <= 4; i++) push('Administrativo', 'RH', `Notebook 0${i}`, 'Notebook Lenovo', 'Sem Monitor', 'Contrato B', 'Administrativo', 'Mobilidade RH');
  for (let i = 1; i <= 4; i++) push('Administrativo', 'RH', `Integrado 0${i}`, 'Positivo Integrado', 'Sem Monitor', 'Lote Novo', 'Administrativo', 'All-in-One');

  for (let i = 1; i <= 8; i++) push('Administrativo', 'Instrutoria', `Posição ${String(i).padStart(2, '0')}`, 'Positivo', 'Positivo', 'Lote Novo', 'Treinamento');

  for (let i = 1; i <= 3; i++) push('Administrativo', 'Infraestrutura', `Integrado 0${i}`, 'Positivo Integrado', 'Sem Monitor', 'Lote Novo', 'Administrativo', 'All-in-One');
  for (let i = 1; i <= 2; i++) push('Administrativo', 'Infraestrutura', `Estação 0${i}`, 'Positivo', 'Positivo', 'Lote Novo', 'Administrativo');

  push('Administrativo', 'Sala Diretoria', 'Posição 01', 'Lenovo', 'Lenovo', 'Contrato B', 'Diretoria');
  push('Administrativo', 'Sala Diretoria', 'Posição 02', 'Lenovo', 'Lenovo + Dell', 'Contrato B', 'Diretoria', 'Dual Monitor');
  push('Administrativo', 'Sala Diretoria', 'Posição 03', 'Lenovo', 'Lenovo', 'Contrato B', 'Diretoria');

  for (let i = 1; i <= 14; i++) {
    const dual = i <= 6 ? 'Lenovo + Dell' : 'Lenovo';
    push('Administrativo', 'Planejamento', `Posição ${String(i).padStart(2, '0')}`, 'Lenovo', dual, 'Contrato B', 'Administrativo');
  }

  for (let i = 1; i <= 14; i++) {
    push('Administrativo', 'Qualidade', `Posição ${String(i).padStart(2, '0')}`, 'Lenovo', 'Lenovo', 'Contrato B', 'Administrativo');
  }

  for (let i = 1; i <= 4; i++) push('Administrativo', 'TI', `Notebook 0${i}`, 'Notebook Lenovo', 'Dell', 'Contrato B', 'TI');
  for (let i = 1; i <= 6; i++) push('Administrativo', 'TI', `Estação 0${i}`, 'Positivo', 'Positivo + Dell', 'Lote Novo', 'TI', 'Dual Monitor');

  for (let i = 1; i <= 10; i++) {
    const pc = i <= 4 ? 'Positivo' : (i <= 7 ? 'Dell' : 'ByteOS');
    push('Administrativo', 'Supervisor Home Office', `Posição ${String(i).padStart(2, '0')}`, pc, 'Positivo', 'Lote Novo', 'Home Office');
  }

  // --- ESTOQUE TI (35 unidades) ---
  for (let i = 1; i <= 18; i++) {
    push('Estoque', 'Estoque TI', `EST-${String(i).padStart(3, '0')}`, 'ByteOS', 'Sem Monitor', 'Estoque', 'Estoque', 'Pronto para deploy', 'Em Estoque');
  }
  for (let i = 19; i <= 30; i++) {
    push('Estoque', 'Estoque TI', `EST-${String(i).padStart(3, '0')}`, 'CMTech', 'Sem Monitor', 'Estoque', 'Estoque', 'Pronto para deploy', 'Em Estoque');
  }
  for (let i = 31; i <= 35; i++) {
    push('Estoque', 'Estoque TI', `EST-${String(i).padStart(3, '0')}`, 'Lenovo', 'Sem Monitor', 'Estoque', 'Estoque', 'Reserva Supervisão', 'Em Estoque');
  }

  // --- HEADSETS DEMO (38 unidades mapeadas) ---
  const addHeadsetDemo = (originArea, setor, posicao, model, conn, serial, condition, status, obs = '') => {
    list.push({
      id: `demo-hs-${seqId++}`,
      area: 'Headset',
      setor,
      posicao: encodeHeadsetPos(posicao),
      pc_marca: model,
      monitor_marca: conn,
      numero_serie: serial,
      mac_address: originArea,
      lote: condition,
      tipo: 'Headset',
      status,
      observacoes: obs
    });
  };

  for (let i = 1; i <= 14; i++) {
    addHeadsetDemo('Operação', 'Call 1', `PA ${String(i).padStart(2, '0')}`, 'Intelbras THS 55', 'USB', `HS-2026-${String(i).padStart(3, '0')}`, i === 12 ? 'Defeito' : 'Bom', i === 12 ? 'Manutenção' : 'Em Uso', i === 12 ? 'Microfone com ruído' : '');
  }
  for (let i = 1; i <= 10; i++) {
    addHeadsetDemo('Operação', 'Call 2', `PA ${String(i).padStart(2, '0')}`, 'Felitron Epko Plus', 'USB', `HS-2026-${String(i + 20).padStart(3, '0')}`, 'Novo', 'Em Uso');
  }
  for (let i = 1; i <= 4; i++) {
    addHeadsetDemo('Administrativo', 'RH', `Notebook 0${i}`, 'Plantronics Blackwire', 'USB', `HS-2026-${String(i + 40).padStart(3, '0')}`, 'Bom', 'Em Uso');
  }
  for (let i = 1; i <= 6; i++) {
    addHeadsetDemo('Administrativo', 'TI', `Estação 0${i}`, 'Jabra Evolve', 'Bluetooth', `HS-2026-${String(i + 50).padStart(3, '0')}`, 'Novo', 'Em Uso');
  }
  for (let i = 1; i <= 4; i++) {
    addHeadsetDemo('Estoque', 'Estoque TI', `HS-RES-0${i}`, 'Intelbras THS 55', 'USB', `HS-2026-90${i}`, 'Novo', 'Reserva / Estoque', 'Caixa lacrada');
  }

  // --- ANOTAÇÕES KEEP TI DEMO (4 notas) ---
  const addNoteDemo = (tech, title, tag, color, pinned, body, minsAgo) => {
    list.push({
      id: `demo-note-${seqId++}`,
      area: 'Anotacao',
      setor: tech,
      posicao: title,
      pc_marca: color,
      monitor_marca: pinned ? '1' : '0',
      numero_serie: new Date(Date.now() - minsAgo * 60000).toISOString(),
      mac_address: '',
      lote: tag,
      tipo: 'Keep TI',
      status: 'Nota',
      observacoes: body
    });
  };

  addNoteDemo(
    'Lucas Andrade',
    'Ronda Preventiva — Call 1 e Call 2',
    'Call 1 • Operação',
    'amber',
    true,
    '- Substituído cabo de rede da PA 14 do Call 1.\n- PA 12 do Call 1 teve headset separado para manutenção.\n- Call 2 Sup 2 aguardando liberação de gabinete reserva do estoque.',
    35
  );
  addNoteDemo(
    'Mariana Costa',
    'Expansão Turma Nova — Saúde Vital',
    'Call 4 • PA 45–50',
    'sky',
    true,
    'Call 4 PA 45 a PA 50 headset Intelbras THS 55 USB novo\nConferir pontos de rede e etiquetas patrimoniais antes da integração de segunda-feira.',
    120
  );
  addNoteDemo(
    'Rafael Souza',
    'Conferência Estoque TI & Dell',
    'Estoque TI',
    'emerald',
    false,
    '- 18 ByteOS e 12 CMTech higienizados e testados na bancada.\n- Separar 2 notebooks Lenovo para o treinamento do RH.',
    310
  );
  addNoteDemo(
    'Lucas Andrade',
    'Checklist Monitores Duplos Planejamento',
    'Planejamento',
    'violet',
    false,
    '- Posições 01 a 06 operando com kit Lenovo + Dell.\n- Cabos DisplayPort padronizados.',
    600
  );

  return list;
}

function generateFictionalHistory() {
  const now = Date.now();
  return [
    {
      id: 'demo-hist-1',
      data_hora: new Date(now - 25 * 60000).toISOString(),
      acao: 'Alocação Estoque',
      setor: 'Call 2',
      posicao: 'PA 18',
      antes: 'CMTech / Philips',
      depois: 'ByteOS (vindo de EST-004)',
      analista: 'Lucas Andrade (TI)',
      chamado_glpi: '#40912',
      motivo: 'Falha na placa-mãe do equipamento anterior'
    },
    {
      id: 'demo-hist-2',
      data_hora: new Date(now - 95 * 60000).toISOString(),
      acao: 'Cadastro Headset IA',
      setor: 'Call 1',
      posicao: 'PA 14',
      antes: 'Sem Headset',
      depois: 'Intelbras THS 55 / USB',
      analista: 'Mariana Costa (TI)',
      chamado_glpi: '#40898',
      motivo: 'Mapeamento em lote via assistente'
    },
    {
      id: 'demo-hist-3',
      data_hora: new Date(now - 240 * 60000).toISOString(),
      acao: 'Edição / Troca',
      setor: 'Planejamento',
      posicao: 'Posição 04',
      antes: 'Lenovo / Lenovo',
      depois: 'Lenovo / Lenovo + Dell',
      analista: 'Rafael Souza (TI)',
      chamado_glpi: '#40850',
      motivo: 'Adicionado segundo monitor para análise de indicadores'
    },
    {
      id: 'demo-hist-4',
      data_hora: new Date(now - 540 * 60000).toISOString(),
      acao: 'Entrada Estoque IA',
      setor: 'Estoque TI',
      posicao: 'EST-035',
      antes: '—',
      depois: 'Lenovo / Sem Monitor',
      analista: 'Lucas Andrade (TI)',
      chamado_glpi: '#40811',
      motivo: 'Recebimento de lote reserva'
    }
  ];
}

// ==================== SUPABASE REST API + LOCAL SANDBOX ====================
async function sbFetch(path, options = {}) {
  const { url, key } = getSupabaseCreds();
  if (!url || !key) throw new Error('NO_CREDS');
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  const res = await fetch(`${url}/rest/v1/${path}`, { ...options, headers });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`HTTP ${res.status}: ${txt}`);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function saveLocalCache() {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(allRecords));
    localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(historyLogs));
  } catch (_) {}
}

function splitRecords() {
  notes = allRecords.filter(r => isNoteRecord(r));
  headsets = allRecords.filter(r => !isNoteRecord(r) && isHeadsetRecord(r));
  stockItems = allRecords.filter(r => !isNoteRecord(r) && !isHeadsetRecord(r) && isStockRecord(r));
  assets = allRecords.filter(r => !isNoteRecord(r) && !isHeadsetRecord(r) && !isStockRecord(r));
}

function updateHistoryTableBanner() {
  const statusEl = document.getElementById('historyTableStatus');
  const inputEl = document.getElementById('customHistoryTableInput');
  if (statusEl) {
    statusEl.textContent = isCloudConnected
      ? `${activeHistoryTable} (${historyLogs.length} registros)`
      : `Sandbox Portfólio (${historyLogs.length} registros)`;
  }
  if (inputEl && !inputEl.value) {
    inputEl.value = activeHistoryTable;
  }
}

async function logHistory(acao, setor, posicao, antes, depois, analista = 'Lucas Andrade (TI)', chamado_glpi = '', motivo = '') {
  const nowIso = new Date().toISOString();
  const entry = {
    id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    data_hora: nowIso,
    acao,
    setor,
    posicao,
    antes,
    depois,
    analista,
    chamado_glpi,
    motivo
  };
  historyLogs.unshift(entry);
  if (isCloudConnected && activeHistoryTable) {
    try {
      const { id, ...payload } = entry;
      await sbFetch(activeHistoryTable, { method: 'POST', body: JSON.stringify(payload) });
    } catch (err) {
      console.warn('Falha ao gravar histórico no Supabase:', err);
    }
  }
  saveLocalCache();
  renderHistoryTable();
  updateHistoryTableBanner();
  document.getElementById('navHistoryCount').textContent = historyLogs.length;
}

async function loadAllData() {
  const { url, key } = getSupabaseCreds();
  if (url && key) {
    try {
      setCloudStatus(false, 'Conectando...', 'Sincronizando Supabase');
      const rows = await sbFetch(`${TABLE_ASSETS}?select=*&order=id.asc&limit=5000`);
      allRecords = Array.isArray(rows) ? rows : [];
      try {
        const hist = await sbFetch(`${activeHistoryTable}?select=*&limit=400`);
        historyLogs = Array.isArray(hist) ? hist : [];
      } catch (_) {
        historyLogs = [];
      }
      setCloudStatus(true, 'Online (Supabase)', `${allRecords.length} registros na nuvem`);
      saveLocalCache();
    } catch (err) {
      console.warn('Fallback para Sandbox Local:', err);
      loadFromLocalOrSeed();
      setCloudStatus(false, 'Modo Portfólio (Demo)', 'Falha no Supabase — usando sandbox');
    }
  } else {
    loadFromLocalOrSeed();
    setCloudStatus(false, 'Modo Portfólio (Demo)', 'Dados fictícios • Salvo no navegador');
  }

  splitRecords();
  refreshAllUI();
}

function loadFromLocalOrSeed() {
  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
    const cachedHist = localStorage.getItem(LOCAL_HISTORY_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) {
        allRecords = parsed;
        historyLogs = cachedHist ? JSON.parse(cachedHist) : generateFictionalHistory();
        return;
      }
    }
  } catch (_) {}
  allRecords = generateFictionalDemoData();
  historyLogs = generateFictionalHistory();
  saveLocalCache();
}

async function persistCreate(record) {
  if (isCloudConnected) {
    const { id, ...payload } = record;
    const created = await sbFetch(TABLE_ASSETS, {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(payload)
    });
    const saved = Array.isArray(created) ? created[0] : created;
    allRecords.push(saved);
    return saved;
  } else {
    const saved = { ...record, id: record.id || `demo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` };
    allRecords.push(saved);
    saveLocalCache();
    return saved;
  }
}

async function persistUpdate(id, patch) {
  if (isCloudConnected) {
    await sbFetch(`${TABLE_ASSETS}?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
  }
  const idx = allRecords.findIndex(r => String(r.id) === String(id));
  if (idx !== -1) allRecords[idx] = { ...allRecords[idx], ...patch };
  saveLocalCache();
}

async function persistDelete(id) {
  if (isCloudConnected) {
    await sbFetch(`${TABLE_ASSETS}?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  allRecords = allRecords.filter(r => String(r.id) !== String(id));
  saveLocalCache();
}

// ==================== OPERATION & FINANCIAL SUMMARIES ====================
function buildOperationSummaries() {
  const costs = getContractCosts();
  const opOrder = ['Telecom Sul', 'Saúde Vital', 'Banco Aurora', 'Energia Norte', 'Varejo Express', 'Administrativo / Apoio'];
  const groups = {};

  assets.forEach(a => {
    const op = getOperationForRecord(a);
    if (!groups[op]) {
      groups[op] = {
        op,
        items: [],
        sectors: {},
        brands: { CMTech: 0, Positivo: 0, Lenovo: 0, ByteOS: 0, Dell: 0, Outros: 0 },
        totalPcs: 0,
        totalMonitors: 0,
        monthlyCost: 0
      };
    }
    const g = groups[op];
    g.items.push(a);
    if (!g.sectors[a.setor]) g.sectors[a.setor] = [];
    g.sectors[a.setor].push(a);

    const b = normalizePcBrandGroup(a.pc_marca);
    if (b) {
      g.totalPcs++;
      if (g.brands[b] !== undefined) g.brands[b]++;
      else g.brands.Outros++;
      g.monthlyCost += (costs[b] || 0);
    }
    g.totalMonitors += countPhysicalMonitors(a.monitor_marca).length;
  });

  const list = Object.values(groups).map(g => {
    const sectorNames = Object.keys(g.sectors).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const sectorRanges = sectorNames.map(s => `${s}: ${summarizePositions(g.sectors[s])}`).join(' | ');
    return {
      ...g,
      totalPostos: g.items.length,
      sharePct: assets.length ? ((g.items.length / assets.length) * 100) : 0,
      sectorNames,
      sectorRanges
    };
  });

  return list.sort((a, b) => {
    const ia = opOrder.indexOf(a.op);
    const ib = opOrder.indexOf(b.op);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return b.totalPostos - a.totalPostos;
  });
}

function getDashboardAssets() {
  if (!activeDashboardOp) return assets;
  return assets.filter(a => getOperationForRecord(a) === activeDashboardOp);
}

window.selectDashboardOperation = (opName) => {
  activeDashboardOp = (activeDashboardOp === opName) ? '' : opName;
  const sel = document.getElementById('dashboardOpSelect');
  if (sel) sel.value = activeDashboardOp;
  updateKPIs();
  updateCharts();
  renderOperationCardsAndFinanceTable();
};

// ==================== DASHBOARD KPIs, CHARTS & FINANCE ====================
function updateKPIs() {
  const scoped = getDashboardAssets();
  const opCount = scoped.filter(a => a.area === 'Operação').length;
  const admCount = scoped.length - opCount;

  const pcCounts = {};
  let totalPcs = 0;
  let totalMonitors = 0;
  let dualCount = 0;
  let noExtMonCount = 0;

  scoped.forEach(a => {
    const pcG = normalizePcBrandGroup(a.pc_marca);
    if (pcG) {
      totalPcs++;
      pcCounts[pcG] = (pcCounts[pcG] || 0) + 1;
    }
    const mons = countPhysicalMonitors(a.monitor_marca);
    totalMonitors += mons.length;
    if (mons.length >= 2) dualCount++;
    if (mons.length === 0) noExtMonCount++;
  });

  const topPc = Object.entries(pcCounts).sort((a, b) => b[1] - a[1])[0];

  document.getElementById('kpiTotalPostos').textContent = scoped.length;
  document.getElementById('kpiPostosBreakdown').textContent = activeDashboardOp
    ? `Filtro ativo: ${activeDashboardOp}`
    : `${opCount} Operação • ${admCount} Adm/Apoio`;
  document.getElementById('kpiTotalPcs').textContent = totalPcs;
  document.getElementById('kpiTopBrand').textContent = topPc ? `Líder: ${topPc[0]} (${topPc[1]})` : 'Líder: —';
  document.getElementById('kpiTotalMonitors').textContent = totalMonitors;
  document.getElementById('kpiMonitorsDetail').textContent = `${dualCount} mesas c/ 2+ telas • ${noExtMonCount} sem tela ext.`;

  const stockCounts = {};
  stockItems.forEach(s => {
    const g = normalizePcBrandGroup(s.pc_marca) || 'Outros';
    stockCounts[g] = (stockCounts[g] || 0) + 1;
  });
  const stockText = Object.entries(stockCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(' • ');
  document.getElementById('kpiStockCount').textContent = stockItems.length;
  document.getElementById('kpiStockBreakdown').textContent = stockText || 'Nenhum item em estoque';

  document.getElementById('navInventoryCount').textContent = assets.length;
  document.getElementById('navHeadsetsCount').textContent = headsets.length;
  document.getElementById('navStockCount').textContent = stockItems.length;
  document.getElementById('navNotesCount').textContent = notes.length;
  document.getElementById('navHistoryCount').textContent = historyLogs.length;

  const banner = document.getElementById('opFilterBanner');
  const bannerText = document.getElementById('opFilterBannerText');
  if (activeDashboardOp) {
    banner.classList.remove('hidden');
    bannerText.textContent = `${activeDashboardOp}: ${scoped.length} postos`;
  } else {
    banner.classList.add('hidden');
  }
}

function updateCharts() {
  if (typeof Chart === 'undefined') return;
  const scoped = getDashboardAssets();

  const pcMap = {};
  scoped.forEach(a => {
    const g = normalizePcBrandGroup(a.pc_marca);
    if (g) pcMap[g] = (pcMap[g] || 0) + 1;
  });
  const pcEntries = Object.entries(pcMap).sort((a, b) => b[1] - a[1]);

  const pcColors = {
    CMTech: '#C83E3B',
    Positivo: '#3B82F6',
    Lenovo: '#10B981',
    ByteOS: '#F59E0B',
    Dell: '#8B5CF6',
    Outros: '#71717A'
  };

  if (chartPcInstance) chartPcInstance.destroy();
  chartPcInstance = new Chart(document.getElementById('chartPcBrands'), {
    type: 'bar',
    data: {
      labels: pcEntries.map(e => e[0]),
      datasets: [{
        label: 'PCs Ativos',
        data: pcEntries.map(e => e[1]),
        backgroundColor: pcEntries.map(e => pcColors[e[0]] || '#71717A'),
        borderRadius: 8
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: '#A1A1AA', font: { size: 11, weight: 'bold' } }, grid: { display: false } },
        y: { ticks: { color: '#71717A', font: { size: 11 } }, grid: { color: '#27272A' } }
      }
    }
  });

  const monMap = {};
  scoped.forEach(a => {
    countPhysicalMonitors(a.monitor_marca).forEach(m => {
      monMap[m] = (monMap[m] || 0) + 1;
    });
  });
  const monEntries = Object.entries(monMap).sort((a, b) => b[1] - a[1]);
  const monPalette = ['#10B981', '#3B82F6', '#F59E0B', '#8B5CF6', '#EC4899', '#14B8A6', '#71717A'];

  if (chartMonInstance) chartMonInstance.destroy();
  chartMonInstance = new Chart(document.getElementById('chartMonitorBrands'), {
    type: 'doughnut',
    data: {
      labels: monEntries.map(e => `${e[0]} (${e[1]})`),
      datasets: [{
        data: monEntries.map(e => e[1]),
        backgroundColor: monEntries.map((_, i) => monPalette[i % monPalette.length]),
        borderColor: '#18181B',
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: { position: 'right', labels: { color: '#D4D4D8', font: { size: 11 }, boxWidth: 12 } }
      }
    }
  });

  const secMap = {};
  scoped.forEach(a => {
    if (!secMap[a.setor]) secMap[a.setor] = { count: 0, area: a.area };
    secMap[a.setor].count++;
  });
  const secEntries = Object.entries(secMap).sort((a, b) => b[1].count - a[1].count);

  if (chartSectorsInstance) chartSectorsInstance.destroy();
  chartSectorsInstance = new Chart(document.getElementById('chartSectors'), {
    type: 'bar',
    data: {
      labels: secEntries.map(([s]) => formatSectorWithOp(s)),
      datasets: [{
        label: 'Postos',
        data: secEntries.map(([, v]) => v.count),
        backgroundColor: secEntries.map(([, v]) => v.area === 'Operação' ? '#C83E3B' : '#0EA5E9'),
        borderRadius: 6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: '#A1A1AA', font: { size: 10 } }, grid: { display: false } },
        y: { ticks: { color: '#71717A', font: { size: 11 } }, grid: { color: '#27272A' } }
      }
    }
  });
}

function renderOperationCardsAndFinanceTable() {
  const summaries = buildOperationSummaries();
  const costs = getContractCosts();
  const showCost = hasConfiguredCosts(costs);
  const totalMonthly = summaries.reduce((acc, s) => acc + s.monthlyCost, 0);

  ['CMTech', 'Positivo', 'Lenovo', 'ByteOS', 'Dell'].forEach(b => {
    const inp = document.getElementById(`cost${b}`);
    if (inp && document.activeElement !== inp) inp.value = costs[b] > 0 ? costs[b] : '';
  });

  const badge = document.getElementById('financeTotalMonthlyBadge');
  const thCost = document.getElementById('thFinanceCostCol');
  if (showCost) {
    badge.classList.remove('hidden');
    badge.textContent = `Custo Mensal Total: ${formatBRL(totalMonthly)}`;
    thCost.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
    thCost.classList.add('hidden');
  }

  const grid = document.getElementById('operationCardsGrid');
  grid.innerHTML = summaries.map(s => {
    const active = activeDashboardOp === s.op;
    const brandPills = Object.entries(s.brands)
      .filter(([, qty]) => qty > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([b, qty]) => `<span class="px-1.5 py-0.5 rounded bg-[#27272A] text-[10px] font-bold text-zinc-200">${b}: ${qty}</span>`)
      .join('');
    return `
      <button type="button" data-op="${escapeHTML(s.op)}" class="text-left p-4 rounded-xl border transition cursor-pointer ${active ? 'bg-[#C83E3B]/15 border-[#C83E3B] shadow-lg shadow-red-950/30' : 'bg-[#111113] hover:bg-[#1A1A1F] border-[#27272A]'}">
        <div class="flex items-start justify-between gap-2">
          <div class="font-extrabold text-xs text-white leading-snug">${escapeHTML(s.op)}</div>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-black ${active ? 'bg-[#C83E3B] text-white' : 'bg-[#27272A] text-zinc-300'}">${s.totalPostos} postos</span>
        </div>
        <p class="text-[11px] text-zinc-400 mt-1.5 line-clamp-2">${escapeHTML(s.sectorRanges)}</p>
        <div class="flex flex-wrap gap-1 mt-2.5">${brandPills}</div>
        <div class="mt-2.5 pt-2 border-t border-[#27272A] flex items-center justify-between text-[10px] font-bold">
          <span class="text-zinc-400">${s.sharePct.toFixed(1)}% da base • ${s.totalMonitors} mon.</span>
          ${showCost ? `<span class="text-emerald-300">${formatBRL(s.monthlyCost)}/mês</span>` : `<span class="text-[#ff8f8d]">${active ? 'Filtrado ✓' : 'Filtrar →'}</span>`}
        </div>
      </button>
    `;
  }).join('');

  const tbody = document.getElementById('financeOpsTableBody');
  const rowsHtml = summaries.map(s => {
    const active = activeDashboardOp === s.op;
    return `
      <tr data-op="${escapeHTML(s.op)}" class="cursor-pointer transition ${active ? 'bg-[#C83E3B]/15' : 'hover:bg-[#1D1D22]'}">
        <td class="px-4 py-3 font-extrabold text-white whitespace-nowrap">${escapeHTML(s.op)}</td>
        <td class="px-4 py-3 text-[11px] text-zinc-400 max-w-xs">${escapeHTML(s.sectorRanges)}</td>
        <td class="px-3 py-3 text-center font-bold ${s.brands.CMTech ? 'text-red-300' : 'text-zinc-600'}">${s.brands.CMTech || '—'}</td>
        <td class="px-3 py-3 text-center font-bold ${s.brands.Positivo ? 'text-blue-300' : 'text-zinc-600'}">${s.brands.Positivo || '—'}</td>
        <td class="px-3 py-3 text-center font-bold ${s.brands.Lenovo ? 'text-emerald-300' : 'text-zinc-600'}">${s.brands.Lenovo || '—'}</td>
        <td class="px-3 py-3 text-center font-bold ${s.brands.ByteOS ? 'text-amber-300' : 'text-zinc-600'}">${s.brands.ByteOS || '—'}</td>
        <td class="px-3 py-3 text-center font-bold ${s.brands.Dell ? 'text-violet-300' : 'text-zinc-600'}">${s.brands.Dell || '—'}</td>
        <td class="px-3 py-3 text-center font-black text-white">${s.totalPostos}</td>
        <td class="px-3 py-3 text-right font-bold text-zinc-300">${s.sharePct.toFixed(1)}%</td>
        ${showCost ? `<td class="px-4 py-3 text-right font-extrabold text-emerald-300 whitespace-nowrap">${formatBRL(s.monthlyCost)}</td>` : ''}
      </tr>
    `;
  }).join('');

  const totals = summaries.reduce((acc, s) => {
    acc.CMTech += s.brands.CMTech;
    acc.Positivo += s.brands.Positivo;
    acc.Lenovo += s.brands.Lenovo;
    acc.ByteOS += s.brands.ByteOS;
    acc.Dell += s.brands.Dell;
    acc.total += s.totalPostos;
    acc.cost += s.monthlyCost;
    return acc;
  }, { CMTech: 0, Positivo: 0, Lenovo: 0, ByteOS: 0, Dell: 0, total: 0, cost: 0 });

  tbody.innerHTML = rowsHtml + `
    <tr class="bg-[#141417] font-black text-white border-t-2 border-[#27272A]">
      <td class="px-4 py-3">TOTAL CONSOLIDADO</td>
      <td class="px-4 py-3 text-[11px] text-zinc-400 font-semibold">${assets.length} postos ativos • ${stockItems.length} em Estoque TI</td>
      <td class="px-3 py-3 text-center text-red-300">${totals.CMTech}</td>
      <td class="px-3 py-3 text-center text-blue-300">${totals.Positivo}</td>
      <td class="px-3 py-3 text-center text-emerald-300">${totals.Lenovo}</td>
      <td class="px-3 py-3 text-center text-amber-300">${totals.ByteOS}</td>
      <td class="px-3 py-3 text-center text-violet-300">${totals.Dell}</td>
      <td class="px-3 py-3 text-center">${totals.total}</td>
      <td class="px-3 py-3 text-right">100,0%</td>
      ${showCost ? `<td class="px-4 py-3 text-right text-emerald-300">${formatBRL(totals.cost)}</td>` : ''}
    </tr>
  `;
}

// ==================== INVENTORY TABLE ====================
function populateSectorFilter() {
  const sel = document.getElementById('filterSector');
  const current = sel.value;
  const sectors = [...new Set(assets.map(a => a.setor))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  sel.innerHTML = '<option value="">Todos os Setores</option>' + sectors.map(s => `<option value="${escapeHTML(s)}">${escapeHTML(formatSectorWithOp(s))}</option>`).join('');
  if (sectors.includes(current)) sel.value = current;
}

function getFilteredInventory() {
  const q = document.getElementById('filterSearch').value.trim().toLowerCase();
  const op = document.getElementById('filterOperation').value;
  const area = document.getElementById('filterArea').value;
  const sector = document.getElementById('filterSector').value;
  const pcBrand = document.getElementById('filterPcBrand').value;

  return assets.filter(a => {
    if (op && getOperationForRecord(a) !== op) return false;
    if (area && a.area !== area) return false;
    if (sector && a.setor !== sector) return false;
    if (pcBrand) {
      if (pcBrand === 'Sem PC') {
        if (normalizePcBrandGroup(a.pc_marca) !== null) return false;
      } else if (normalizePcBrandGroup(a.pc_marca) !== pcBrand) {
        return false;
      }
    }
    if (q) {
      const hay = `${a.setor} ${CALL_OPERATIONS[a.setor] || ''} ${a.posicao} ${a.pc_marca} ${a.monitor_marca} ${a.numero_serie || ''} ${a.mac_address || ''} ${a.lote || ''} ${a.observacoes || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderInventoryTable() {
  const filtered = getFilteredInventory();
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  const start = (currentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(start, start + PAGE_SIZE);

  const tbody = document.getElementById('inventoryTableBody');
  if (!pageItems.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="px-4 py-10 text-center text-xs text-zinc-500">Nenhuma máquina encontrada com os filtros atuais.</td></tr>`;
  } else {
    tbody.innerHTML = pageItems.map(a => {
      const op = CALL_OPERATIONS[a.setor];
      return `
        <tr class="hover:bg-[#1E1E24] transition">
          <td class="px-4 py-3 whitespace-nowrap">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-extrabold text-white">${escapeHTML(a.setor)}</span>
              <span class="text-[#C83E3B] font-black">• ${escapeHTML(a.posicao)}</span>
              ${op ? `<span class="px-1.5 py-0.5 rounded bg-[#C83E3B]/15 border border-[#C83E3B]/35 text-[10px] font-bold text-[#ff8f8d]">${escapeHTML(op)}</span>` : ''}
            </div>
            <div class="text-[11px] text-zinc-500 mt-0.5">${escapeHTML(a.area)} • ${escapeHTML(a.tipo || 'Padrão')}</div>
          </td>
          <td class="px-4 py-3 whitespace-nowrap">
            <div class="flex items-center gap-1.5">
              <button type="button" data-action="edit-asset" data-id="${escapeHTML(a.id)}" class="px-3 py-1.5 rounded-lg bg-[#C83E3B]/20 hover:bg-[#C83E3B]/35 border border-[#C83E3B]/40 text-[#ff8f8d] text-xs font-bold cursor-pointer">Editar / Troca</button>
              <button type="button" data-action="delete-record" data-id="${escapeHTML(a.id)}" class="px-2.5 py-1.5 rounded-lg bg-[#27272A] hover:bg-red-900/50 text-zinc-300 hover:text-red-200 text-xs font-semibold cursor-pointer">Excluir</button>
            </div>
          </td>
          <td class="px-4 py-3 whitespace-nowrap">
            <span class="px-2.5 py-1 rounded-lg border text-xs font-bold ${getBrandBadgeClass(a.pc_marca)}">${escapeHTML(a.pc_marca || 'Sem PC')}</span>
          </td>
          <td class="px-4 py-3 text-xs text-zinc-200 whitespace-nowrap">${escapeHTML(a.monitor_marca || 'Sem Monitor')}</td>
          <td class="px-4 py-3 text-[11px] font-mono whitespace-nowrap">
            <div class="text-zinc-300"><span class="text-zinc-500">S/N:</span> ${escapeHTML(a.numero_serie || '—')}</div>
            <div class="text-zinc-400"><span class="text-zinc-500">MAC:</span> ${escapeHTML(a.mac_address || '—')}</div>
          </td>
          <td class="px-4 py-3 text-xs text-zinc-400 whitespace-nowrap">${escapeHTML(a.lote || 'Padrão')}</td>
          <td class="px-4 py-3 text-xs text-zinc-400 max-w-xs truncate" title="${escapeHTML(a.observacoes || '')}">${escapeHTML(a.observacoes || '—')}</td>
        </tr>
      `;
    }).join('');
  }

  document.getElementById('inventoryPaginationInfo').textContent = `Mostrando ${pageItems.length} de ${filtered.length} registros`;
  document.getElementById('currentPageLabel').textContent = `${currentPage} / ${totalPages}`;
  document.getElementById('btnPrevPage').disabled = currentPage <= 1;
  document.getElementById('btnNextPage').disabled = currentPage >= totalPages;
}

// ==================== HEADSETS TAB (PAs + ADMINISTRATIVO) ====================
function populateHeadsetSectorFilter() {
  const sel = document.getElementById('headsetFilterSector');
  const datalist = document.getElementById('headsetSectorSuggestions');
  if (!sel) return;
  const current = sel.value;
  const sectors = [...new Set([
    ...assets.map(a => a.setor),
    ...headsets.map(h => h.setor)
  ].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));

  sel.innerHTML = '<option value="">Todos os Setores</option>' + sectors.map(s => `<option value="${escapeHTML(s)}">${escapeHTML(formatSectorWithOp(s))}</option>`).join('');
  if (sectors.includes(current)) sel.value = current;

  if (datalist) {
    datalist.innerHTML = sectors.map(s => `<option value="${escapeHTML(s)}"></option>`).join('');
  }
}

function updateHeadsetPositionSuggestions(sectorName) {
  const dl = document.getElementById('headsetPosSuggestions');
  if (!dl) return;
  const clean = String(sectorName || '').trim().toLowerCase();
  const positions = [...new Set(
    assets
      .filter(a => !clean || String(a.setor || '').toLowerCase() === clean)
      .map(a => a.posicao)
      .filter(Boolean)
  )];
  dl.innerHTML = positions.slice(0, 150).map(p => `<option value="${escapeHTML(p)}"></option>`).join('');
}

function getNextHeadsetCode(offset = 0) {
  let maxNum = 0;
  headsets.forEach(h => {
    const m = decodeHeadsetPos(h.posicao).match(/HS-(\d+)/i);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  });
  return `HS-${String(maxNum + 1 + offset).padStart(3, '0')}`;
}

function getMergedHeadsetRows() {
  const headsetMap = new Map();
  headsets.forEach(h => {
    const cleanPos = decodeHeadsetPos(h.posicao);
    const key = `${String(h.setor || '').toLowerCase()}|${cleanPos.toLowerCase()}`;
    headsetMap.set(key, h);
  });

  const usedKeys = new Set();
  const rows = assets.map(a => {
    const key = `${String(a.setor || '').toLowerCase()}|${String(a.posicao || '').toLowerCase()}`;
    const hs = headsetMap.get(key) || null;
    if (hs) usedKeys.add(key);
    return {
      originArea: a.area || 'Operação',
      setor: a.setor,
      posicao: a.posicao,
      tipoPosto: a.tipo || a.area || 'Padrão',
      headset: hs
    };
  });

  headsets.forEach(h => {
    const cleanPos = decodeHeadsetPos(h.posicao);
    const key = `${String(h.setor || '').toLowerCase()}|${cleanPos.toLowerCase()}`;
    if (!usedKeys.has(key)) {
      const originArea = h.mac_address || (String(h.setor || '').toLowerCase().includes('estoque') ? 'Estoque' : (CALL_OPERATIONS[h.setor] ? 'Operação' : 'Administrativo'));
      rows.unshift({
        originArea,
        setor: h.setor,
        posicao: cleanPos,
        tipoPosto: h.status === 'Reserva / Estoque' ? 'Reserva' : originArea,
        headset: h
      });
    }
  });

  return rows;
}

function getHeadsetStatusBadge(status) {
  const s = String(status || '').toLowerCase();
  if (s.includes('manuten') || s.includes('defeito')) return 'bg-red-500/15 text-red-300 border-red-500/35';
  if (s.includes('reserva') || s.includes('estoque')) return 'bg-sky-500/15 text-sky-300 border-sky-500/35';
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
}

function renderHeadsetsTable() {
  const allRows = getMergedHeadsetRows();
  const totalSlots = assets.length;
  const opSlots = assets.filter(a => a.area === 'Operação').length;
  const admSlots = totalSlots - opSlots;
  const mappedOnSlots = allRows.filter(r => r.headset && r.originArea !== 'Estoque').length;
  const pendingSlots = Math.max(0, totalSlots - mappedOnSlots);
  const maintCount = headsets.filter(h => /manuten|defeito/i.test(`${h.status} ${h.lote}`)).length;
  const reserveCount = headsets.filter(h => /reserva|estoque/i.test(`${h.status} ${h.mac_address} ${h.setor}`)).length;
  const coveragePct = totalSlots ? ((mappedOnSlots / totalSlots) * 100).toFixed(1) : '0.0';

  document.getElementById('kpiHeadsetTotalSlots').textContent = totalSlots;
  document.getElementById('kpiHeadsetSlotsSub').textContent = `${opSlots} Operação • ${admSlots} Adm`;
  document.getElementById('kpiHeadsetMapped').textContent = headsets.length;
  document.getElementById('kpiHeadsetCoverage').textContent = `${coveragePct}% das PAs/Adm mapeadas`;
  document.getElementById('kpiHeadsetPending').textContent = pendingSlots;
  document.getElementById('kpiHeadsetMaintReserve').textContent = `${maintCount} / ${reserveCount}`;

  const q = (document.getElementById('headsetSearch')?.value || '').trim().toLowerCase();
  const fArea = document.getElementById('headsetFilterArea')?.value || '';
  const fSector = document.getElementById('headsetFilterSector')?.value || '';
  const fStatus = document.getElementById('headsetFilterStatus')?.value || '';

  const filtered = allRows.filter(r => {
    if (fArea && r.originArea !== fArea) return false;
    if (fSector && r.setor !== fSector) return false;
    if (fStatus === 'mapped' && !r.headset) return false;
    if (fStatus === 'unmapped' && r.headset) return false;
    if (fStatus && fStatus !== 'mapped' && fStatus !== 'unmapped') {
      if (!r.headset || r.headset.status !== fStatus) return false;
    }
    if (q) {
      const hs = r.headset || {};
      const hay = `${r.setor} ${CALL_OPERATIONS[r.setor] || ''} ${r.posicao} ${r.originArea} ${hs.pc_marca || ''} ${hs.monitor_marca || ''} ${hs.numero_serie || ''} ${hs.lote || ''} ${hs.status || ''} ${hs.observacoes || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (headsetCurrentPage > totalPages) headsetCurrentPage = totalPages;
  const start = (headsetCurrentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(start, start + PAGE_SIZE);

  const tbody = document.getElementById('headsetsTableBody');
  if (!pageItems.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="px-4 py-10 text-center text-xs text-zinc-500">Nenhuma posição ou headset encontrado com os filtros atuais.</td></tr>`;
  } else {
    tbody.innerHTML = pageItems.map(r => {
      const op = CALL_OPERATIONS[r.setor];
      const hs = r.headset;
      return `
        <tr class="hover:bg-[#1E1E24] transition">
          <td class="px-4 py-3 whitespace-nowrap">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-extrabold text-white">${escapeHTML(r.setor)}</span>
              <span class="text-violet-400 font-black">• ${escapeHTML(r.posicao)}</span>
              ${op ? `<span class="px-1.5 py-0.5 rounded bg-[#C83E3B]/15 border border-[#C83E3B]/35 text-[10px] font-bold text-[#ff8f8d]">${escapeHTML(op)}</span>` : ''}
            </div>
            <div class="text-[11px] text-zinc-500 mt-0.5">${escapeHTML(r.originArea)} • ${escapeHTML(r.tipoPosto)}</div>
          </td>
          <td class="px-4 py-3 whitespace-nowrap">
            ${hs ? `
              <div class="flex items-center gap-1.5">
                <button type="button" data-action="edit-headset" data-id="${escapeHTML(hs.id)}" class="px-3 py-1.5 rounded-lg bg-violet-500/20 hover:bg-violet-500/35 border border-violet-500/40 text-violet-200 text-xs font-bold cursor-pointer">Editar</button>
                <button type="button" data-action="delete-record" data-id="${escapeHTML(hs.id)}" class="px-2.5 py-1.5 rounded-lg bg-[#27272A] hover:bg-red-900/50 text-zinc-300 hover:text-red-200 text-xs font-semibold cursor-pointer">Excluir</button>
              </div>
            ` : `
              <button type="button" data-action="link-headset" data-area="${escapeHTML(r.originArea)}" data-setor="${escapeHTML(r.setor)}" data-posicao="${escapeHTML(r.posicao)}" class="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 text-xs font-bold cursor-pointer">+ Vincular Headset</button>
            `}
          </td>
          <td class="px-4 py-3 whitespace-nowrap">
            ${hs
              ? `<span class="px-2.5 py-1 rounded-lg bg-violet-500/15 border border-violet-500/35 text-violet-200 text-xs font-bold">🎧 ${escapeHTML(hs.pc_marca)}</span>`
              : `<span class="text-xs italic text-zinc-500">Não mapeado</span>`}
          </td>
          <td class="px-4 py-3 text-xs text-zinc-300 whitespace-nowrap">${hs ? escapeHTML(hs.monitor_marca || 'USB') : '—'}</td>
          <td class="px-4 py-3 text-[11px] font-mono text-zinc-300 whitespace-nowrap">${hs ? escapeHTML(hs.numero_serie || '—') : '—'}</td>
          <td class="px-4 py-3 whitespace-nowrap">
            ${hs ? `
              <div class="flex items-center gap-1.5">
                <span class="px-2 py-0.5 rounded-md border text-[11px] font-bold ${getHeadsetStatusBadge(hs.status)}">${escapeHTML(hs.status || 'Em Uso')}</span>
                <span class="text-[11px] text-zinc-400">${escapeHTML(hs.lote || 'Bom')}</span>
              </div>
            ` : `<span class="px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-500 text-[10px] font-bold">Pendente</span>`}
          </td>
          <td class="px-4 py-3 text-xs text-zinc-400 max-w-xs truncate" title="${hs ? escapeHTML(hs.observacoes || '') : ''}">${hs ? escapeHTML(hs.observacoes || '—') : '—'}</td>
        </tr>
      `;
    }).join('');
  }

  document.getElementById('headsetsPaginationInfo').textContent = `Mostrando ${pageItems.length} de ${filtered.length} posições (${headsets.length} headsets cadastrados)`;
  document.getElementById('headsetCurrentPageLabel').textContent = `${headsetCurrentPage} / ${totalPages}`;
  document.getElementById('btnHeadsetPrevPage').disabled = headsetCurrentPage <= 1;
  document.getElementById('btnHeadsetNextPage').disabled = headsetCurrentPage >= totalPages;
}

const headsetModal = document.getElementById('headsetModal');
const closeHeadsetModalFn = () => { headsetModal.classList.add('hidden'); headsetModal.classList.remove('flex'); };

function openHeadsetModalBase(opts = {}) {
  document.getElementById('headsetModalTitle').textContent = opts.title || 'Cadastrar Headset';
  document.getElementById('editHeadsetId').value = opts.id || '';
  document.getElementById('hsFieldArea').value = opts.area || 'Operação';
  document.getElementById('hsFieldSetor').value = opts.setor || '';
  document.getElementById('hsFieldPosicao').value = opts.posicao || '';
  document.getElementById('hsFieldModel').value = opts.model || '';
  document.getElementById('hsFieldConn').value = opts.conn || 'USB';
  document.getElementById('hsFieldSerial').value = opts.serial || '';
  document.getElementById('hsFieldCondition').value = opts.condition || 'Bom';
  document.getElementById('hsFieldStatus').value = opts.status || (opts.area === 'Estoque' ? 'Reserva / Estoque' : 'Em Uso');
  document.getElementById('hsFieldObs').value = opts.obs || '';
  document.getElementById('hsFieldTicket').value = '';
  updateHeadsetPositionSuggestions(opts.setor || '');
  headsetModal.classList.remove('hidden');
  headsetModal.classList.add('flex');
}

window.openNewHeadsetForSlot = (area, setor, posicao) => {
  openHeadsetModalBase({
    title: `Vincular Headset — ${setor} • ${posicao}`,
    area,
    setor,
    posicao,
    status: area === 'Estoque' ? 'Reserva / Estoque' : 'Em Uso'
  });
};

window.openEditHeadsetModal = (id) => {
  const rec = headsets.find(h => String(h.id) === String(id));
  if (!rec) return;
  const cleanPos = decodeHeadsetPos(rec.posicao);
  openHeadsetModalBase({
    title: `Editar Headset — ${rec.setor} • ${cleanPos}`,
    id: rec.id,
    area: rec.mac_address || (CALL_OPERATIONS[rec.setor] ? 'Operação' : 'Administrativo'),
    setor: rec.setor,
    posicao: cleanPos,
    model: rec.pc_marca,
    conn: rec.monitor_marca || 'USB',
    serial: rec.numero_serie || '',
    condition: rec.lote || 'Bom',
    status: rec.status || 'Em Uso',
    obs: rec.observacoes || ''
  });
};

function exportHeadsetsCsv() {
  const rows = getMergedHeadsetRows();
  const sep = ';';
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    ['Area', 'Operacao / Cliente', 'Setor', 'PA / Posicao', 'Headset (Marca / Modelo)', 'Conexao', 'Patrimonio / S/N', 'Condicao', 'Status', 'Observacoes'].map(q).join(sep)
  ];
  rows.forEach(r => {
    const hs = r.headset;
    lines.push([
      r.originArea,
      CALL_OPERATIONS[r.setor] || (r.originArea === 'Estoque' ? 'Estoque TI' : 'Administrativo / Apoio'),
      r.setor,
      r.posicao,
      hs ? hs.pc_marca : 'Sem Headset',
      hs ? (hs.monitor_marca || '') : '',
      hs ? (hs.numero_serie || '') : '',
      hs ? (hs.lote || '') : '',
      hs ? (hs.status || '') : 'Pendente',
      hs ? (hs.observacoes || '') : ''
    ].map(q).join(sep));
  });
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Mapeamento_Headsets_SpeedMais_Portfolio_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast('Planilha CSV de Headsets exportada!', 'success');
}

// ==================== STOCK TABLE ====================
function renderStockTable() {
  const q = document.getElementById('stockSearch').value.trim().toLowerCase();
  const brand = document.getElementById('stockBrandFilter').value;

  const filtered = stockItems.filter(s => {
    if (brand && normalizePcBrandGroup(s.pc_marca) !== brand) return false;
    if (q) {
      const hay = `${s.posicao} ${s.pc_marca} ${s.monitor_marca} ${s.numero_serie || ''} ${s.mac_address || ''} ${s.observacoes || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const tbody = document.getElementById('stockTableBody');
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="px-4 py-10 text-center text-xs text-zinc-500">Nenhum item encontrado no Estoque TI.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(s => `
    <tr class="hover:bg-[#1E1E24] transition">
      <td class="px-4 py-3 whitespace-nowrap">
        <div class="font-extrabold text-sky-300">${escapeHTML(s.posicao)}</div>
        <div class="text-[11px] text-zinc-500">${escapeHTML(s.lote || 'Estoque')}</div>
      </td>
      <td class="px-4 py-3 whitespace-nowrap">
        <div class="flex items-center gap-1.5">
          <button type="button" data-action="alloc-stock" data-id="${escapeHTML(s.id)}" class="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 text-xs font-bold cursor-pointer">Alocar em PA</button>
          <button type="button" data-action="edit-asset" data-id="${escapeHTML(s.id)}" class="px-2.5 py-1.5 rounded-lg bg-[#27272A] hover:bg-zinc-700 text-zinc-200 text-xs font-bold cursor-pointer">Editar</button>
          <button type="button" data-action="delete-record" data-id="${escapeHTML(s.id)}" class="px-2.5 py-1.5 rounded-lg bg-[#27272A] hover:bg-red-900/50 text-zinc-400 hover:text-red-200 text-xs font-semibold cursor-pointer">Excluir</button>
        </div>
      </td>
      <td class="px-4 py-3 whitespace-nowrap">
        <span class="px-2.5 py-1 rounded-lg border text-xs font-bold ${getBrandBadgeClass(s.pc_marca)}">${escapeHTML(s.pc_marca || 'Sem PC')}</span>
      </td>
      <td class="px-4 py-3 text-xs text-zinc-300 whitespace-nowrap">${escapeHTML(s.monitor_marca || 'Sem Monitor')}</td>
      <td class="px-4 py-3 text-[11px] font-mono whitespace-nowrap">
        <div class="text-zinc-300"><span class="text-zinc-500">S/N:</span> ${escapeHTML(s.numero_serie || '—')}</div>
        <div class="text-zinc-400"><span class="text-zinc-500">MAC:</span> ${escapeHTML(s.mac_address || '—')}</div>
      </td>
      <td class="px-4 py-3 text-xs text-zinc-400">${escapeHTML(s.observacoes || '—')}</td>
    </tr>
  `).join('');
}

// ==================== HISTORY TABLE ====================
function renderHistoryTable() {
  updateHistoryTableBanner();
  const tbody = document.getElementById('historyTableBody');
  if (!historyLogs.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="px-4 py-10 text-center text-xs text-zinc-500">Nenhuma movimentação registrada ainda.</td></tr>`;
    return;
  }
  tbody.innerHTML = historyLogs.map(h => {
    const dt = h.data_hora ? new Date(h.data_hora).toLocaleString('pt-BR') : 'Agora';
    return `
      <tr class="hover:bg-[#1E1E24]">
        <td class="px-4 py-3 text-zinc-400 whitespace-nowrap">${escapeHTML(dt)}</td>
        <td class="px-4 py-3 whitespace-nowrap"><span class="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold">${escapeHTML(h.acao || 'Edição')}</span></td>
        <td class="px-4 py-3 font-bold text-white whitespace-nowrap">${escapeHTML(formatSectorWithOp(h.setor))}${h.posicao ? ` • ${escapeHTML(h.posicao)}` : ''}</td>
        <td class="px-4 py-3 text-zinc-300">
          <div>${escapeHTML(h.antes || '—')} → <span class="text-emerald-300 font-semibold">${escapeHTML(h.depois || '—')}</span></div>
          ${h.motivo ? `<div class="text-[11px] text-zinc-500 mt-0.5">Obs: ${escapeHTML(h.motivo)}</div>` : ''}
        </td>
        <td class="px-4 py-3 text-zinc-400 whitespace-nowrap">
          <div>${escapeHTML(h.analista || 'Equipe TI')}</div>
          ${h.chamado_glpi ? `<div class="text-[11px] text-sky-400">GLPI: ${escapeHTML(h.chamado_glpi)}</div>` : ''}
        </td>
      </tr>
    `;
  }).join('');
}

// ==================== TEAM NOTES (KEEP TI) ====================
const NOTE_COLOR_STYLES = {
  default: 'bg-[#18181B] border-[#27272A]',
  amber: 'bg-amber-950/35 border-amber-500/40',
  red: 'bg-red-950/35 border-red-500/40',
  emerald: 'bg-emerald-950/35 border-emerald-500/40',
  sky: 'bg-sky-950/35 border-sky-500/40',
  violet: 'bg-violet-950/35 border-violet-500/40'
};

function getNoteFolders() {
  const counts = {};
  notes.forEach(n => {
    const tech = (n.setor || 'Geral').trim();
    counts[tech] = (counts[tech] || 0) + 1;
  });
  return Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
}

window.selectNoteFolder = (folderName) => {
  activeNoteFolder = folderName;
  const techInput = document.getElementById('noteTechInput');
  if (techInput && folderName !== 'Todas') techInput.value = folderName;
  renderNotesView();
};

window.togglePinNote = async (id) => {
  const rec = notes.find(n => String(n.id) === String(id));
  if (!rec) return;
  const nextPin = rec.monitor_marca === '1' ? '0' : '1';
  try {
    await persistUpdate(rec.id, { monitor_marca: nextPin });
    splitRecords();
    renderNotesView();
    showToast(nextPin === '1' ? 'Anotação fixada no topo!' : 'Anotação desfixada.', 'info');
  } catch (err) {
    showToast(`Erro ao atualizar nota: ${err.message}`, 'error');
  }
};

window.sendNoteToAiImport = (id) => {
  const rec = notes.find(n => String(n.id) === String(id));
  if (!rec) return;
  document.getElementById('importRawText').value = rec.observacoes || '';
  document.getElementById('importAnalyst').value = `${rec.setor || 'Equipe'} (TI)`;
  switchTab('import');
  showToast('Anotação enviada para o Assistente! Clique em "Analisar Comando".', 'info');
};

const noteEditModal = document.getElementById('noteEditModal');
const closeNoteEditModalFn = () => { noteEditModal.classList.add('hidden'); noteEditModal.classList.remove('flex'); };

window.openEditNoteModal = (id) => {
  const rec = notes.find(n => String(n.id) === String(id));
  if (!rec) return;
  document.getElementById('editNoteId').value = rec.id;
  document.getElementById('editNoteTech').value = rec.setor || '';
  document.getElementById('editNoteTag').value = rec.lote && rec.lote !== 'Geral' ? rec.lote : '';
  document.getElementById('editNoteTitle').value = rec.posicao || '';
  document.getElementById('editNoteBody').value = rec.observacoes || '';
  document.getElementById('editNotePin').checked = rec.monitor_marca === '1';
  document.getElementById('editNoteColor').value = rec.pc_marca || 'default';
  noteEditModal.classList.remove('hidden');
  noteEditModal.classList.add('flex');
};

function renderNotesView() {
  const folders = getNoteFolders();
  const foldersBar = document.getElementById('noteFoldersBar');
  const datalist = document.getElementById('techFolderSuggestions');

  if (datalist) {
    datalist.innerHTML = folders.map(([name]) => `<option value="${escapeHTML(name)}"></option>`).join('');
  }

  if (activeNoteFolder !== 'Todas' && !folders.some(([name]) => name === activeNoteFolder)) {
    activeNoteFolder = 'Todas';
  }

  foldersBar.innerHTML = `
    <button type="button" data-folder="Todas" class="px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${activeNoteFolder === 'Todas' ? 'bg-amber-500 text-zinc-950 border-amber-400' : 'bg-[#111113] text-zinc-300 border-[#27272A] hover:bg-[#27272A]'}">
      📁 Todas (${notes.length})
    </button>
    ${folders.map(([name, qty]) => `
      <button type="button" data-folder="${escapeHTML(name)}" class="px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${activeNoteFolder === name ? 'bg-[#C83E3B] text-white border-[#C83E3B]' : 'bg-[#111113] text-zinc-300 border-[#27272A] hover:bg-[#27272A]'}">
        👤 ${escapeHTML(name)} <span class="opacity-75">(${qty})</span>
      </button>
    `).join('')}
  `;

  const q = (document.getElementById('notesSearch')?.value || '').trim().toLowerCase();
  const filtered = notes
    .filter(n => {
      if (activeNoteFolder !== 'Todas' && (n.setor || 'Geral').trim() !== activeNoteFolder) return false;
      if (q) {
        const hay = `${n.setor} ${n.posicao} ${n.lote} ${n.observacoes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const pinDiff = (b.monitor_marca === '1' ? 1 : 0) - (a.monitor_marca === '1' ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      const ta = a.numero_serie ? new Date(a.numero_serie).getTime() : 0;
      const tb = b.numero_serie ? new Date(b.numero_serie).getTime() : 0;
      return tb - ta;
    });

  const grid = document.getElementById('notesGrid');
  if (!filtered.length) {
    grid.innerHTML = `
      <div class="col-span-full p-10 rounded-2xl bg-[#18181B] border border-dashed border-[#27272A] text-center">
        <p class="text-sm font-bold text-zinc-300">Nenhuma anotação nesta pasta ainda</p>
        <p class="text-xs text-zinc-500 mt-1">Preencha o nome do técnico acima e salve uma nova anotação!</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(n => {
    const styleClass = NOTE_COLOR_STYLES[n.pc_marca] || NOTE_COLOR_STYLES.default;
    const isPinned = n.monitor_marca === '1';
    const dateText = n.numero_serie ? new Date(n.numero_serie).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    return `
      <div class="p-4 rounded-2xl border flex flex-col justify-between gap-3 transition hover:border-amber-500/50 ${styleClass}">
        <div class="space-y-2">
          <div class="flex items-start justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="px-2 py-0.5 rounded-md bg-black/35 border border-white/10 text-[10px] font-extrabold text-amber-300">👤 ${escapeHTML(n.setor || 'Geral')}</span>
              ${n.lote && n.lote !== 'Geral' ? `<span class="px-2 py-0.5 rounded-md bg-black/30 text-[10px] font-semibold text-zinc-300">${escapeHTML(n.lote)}</span>` : ''}
            </div>
            <button type="button" data-action="pin-note" data-id="${escapeHTML(n.id)}" class="text-sm cursor-pointer ${isPinned ? 'opacity-100' : 'opacity-35 hover:opacity-80'}" title="${isPinned ? 'Desfixar' : 'Fixar no topo'}">📌</button>
          </div>
          <h3 class="text-sm font-extrabold text-white leading-snug">${escapeHTML(n.posicao || 'Sem título')}</h3>
          <p class="text-xs text-zinc-200 whitespace-pre-wrap break-words leading-relaxed max-h-56 overflow-y-auto">${escapeHTML(n.observacoes || '')}</p>
        </div>

        <div class="pt-2.5 border-t border-white/10 flex items-center justify-between gap-2 text-[11px]">
          <span class="text-zinc-400">${escapeHTML(dateText)}</span>
          <div class="flex items-center gap-1.5">
            <button type="button" data-action="send-note-ai" data-id="${escapeHTML(n.id)}" class="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 text-amber-300 font-bold cursor-pointer" title="Enviar texto para Importar com IA">✨ IA</button>
            <button type="button" data-action="edit-note" data-id="${escapeHTML(n.id)}" class="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-200 font-bold cursor-pointer">Editar</button>
            <button type="button" data-action="delete-record" data-id="${escapeHTML(n.id)}" class="px-2 py-1 rounded-lg bg-red-500/15 hover:bg-red-500/30 text-red-300 font-bold cursor-pointer">Excluir</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function refreshAllUI() {
  populateSectorFilter();
  populateHeadsetSectorFilter();
  updateKPIs();
  updateCharts();
  renderOperationCardsAndFinanceTable();
  renderInventoryTable();
  renderHeadsetsTable();
  renderStockTable();
  renderNotesView();
  renderHistoryTable();
}

// ==================== NAVIGATION ====================
const TAB_META = {
  dashboard: ['Painel Executivo', 'Visão consolidada do parque de ativos de TI — SpeedMais • Unidade Modelo 01 (Portfólio)'],
  inventory: ['Inventário & PAs', 'Consulta rápida, edição/troca e controle de Série & MAC por PA'],
  headsets: ['Mapeamento de Headsets', 'Controle de headsets nas PAs da Operação e setores Administrativos'],
  stock: ['Estoque TI', 'Equipamentos reserva prontos para alocação imediata nas PAs'],
  import: ['Importar com IA ✨', 'Automação de mapeamento de PAs, Estoque TI e Headsets'],
  notes: ['Anotações da Equipe (Keep TI)', 'Bloco de notas por pasta de técnico com sincronização local/nuvem'],
  history: ['Histórico de Trocas', 'Registro de auditoria de todas as movimentações no inventário']
};

function closeMobileSidebar() {
  document.getElementById('sidebar').classList.add('-translate-x-full');
  document.getElementById('mobileOverlay').classList.add('hidden');
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-section').forEach(el => el.classList.add('hidden'));
  const target = document.getElementById(`tab-${tabName}`);
  if (target) target.classList.remove('hidden');

  document.querySelectorAll('.nav-btn').forEach(btn => {
    const active = btn.dataset.tab === tabName;
    btn.className = active
      ? 'nav-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer bg-[#C83E3B]/15 text-[#ff7b78] border border-[#C83E3B]/35'
      : 'nav-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold text-zinc-400 hover:text-zinc-100 hover:bg-[#1E1E22] border border-transparent transition cursor-pointer';
  });

  const meta = TAB_META[tabName] || TAB_META.dashboard;
  document.getElementById('pageTitle').textContent = meta[0];
  document.getElementById('pageSubtitle').textContent = meta[1];
  closeMobileSidebar();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ==================== MODALS (ASSET / DELETE / ALLOC) ====================
const assetModal = document.getElementById('assetModal');
const closeAssetModalFn = () => { assetModal.classList.add('hidden'); assetModal.classList.remove('flex'); };

function openNewAssetModal(isStock = false) {
  document.getElementById('assetModalTitle').textContent = isStock ? 'Novo Item no Estoque TI' : 'Nova Máquina / Posto';
  document.getElementById('editAssetId').value = '';
  document.getElementById('fieldArea').value = isStock ? 'Estoque' : 'Operação';
  document.getElementById('fieldSetor').value = isStock ? 'Estoque TI' : '';
  document.getElementById('fieldPosicao').value = isStock ? getNextStockCode(0) : '';
  document.getElementById('fieldPc').value = '';
  document.getElementById('fieldMonitor').value = isStock ? 'Sem Monitor' : '';
  document.getElementById('fieldSerial').value = '';
  document.getElementById('fieldMac').value = '';
  document.getElementById('fieldLote').value = isStock ? 'Estoque' : 'Padrão';
  document.getElementById('fieldTipo').value = isStock ? 'Estoque' : 'Operação';
  document.getElementById('fieldStatus').value = isStock ? 'Em Estoque' : 'Mapeado';
  document.getElementById('fieldObs').value = '';
  document.getElementById('fieldTicket').value = '';
  document.getElementById('fieldReason').value = '';
  assetModal.classList.remove('hidden');
  assetModal.classList.add('flex');
}

window.openEditAssetModal = (id) => {
  const rec = allRecords.find(r => String(r.id) === String(id));
  if (!rec) return;
  document.getElementById('assetModalTitle').textContent = `Editar / Troca — ${rec.setor} • ${rec.posicao}`;
  document.getElementById('editAssetId').value = rec.id;
  document.getElementById('fieldArea').value = rec.area || 'Operação';
  document.getElementById('fieldSetor').value = rec.setor || '';
  document.getElementById('fieldPosicao').value = rec.posicao || '';
  document.getElementById('fieldPc').value = rec.pc_marca || '';
  document.getElementById('fieldMonitor').value = rec.monitor_marca || '';
  document.getElementById('fieldSerial').value = rec.numero_serie || '';
  document.getElementById('fieldMac').value = rec.mac_address || '';
  document.getElementById('fieldLote').value = rec.lote || 'Padrão';
  document.getElementById('fieldTipo').value = rec.tipo || 'Operação';
  document.getElementById('fieldStatus').value = rec.status || 'Mapeado';
  document.getElementById('fieldObs').value = rec.observacoes || '';
  document.getElementById('fieldTicket').value = '';
  document.getElementById('fieldReason').value = '';
  assetModal.classList.remove('hidden');
  assetModal.classList.add('flex');
};

const deleteModal = document.getElementById('deleteModal');
const closeDeleteModal = () => { deleteModal.classList.add('hidden'); deleteModal.classList.remove('flex'); pendingDeleteId = null; };
window.openDeleteModal = (id) => {
  const rec = allRecords.find(r => String(r.id) === String(id));
  if (!rec) return;
  pendingDeleteId = rec.id;
  if (isHeadsetRecord(rec)) {
    document.getElementById('deleteModalText').textContent = `Deseja remover o headset "${rec.pc_marca}" vinculado a ${rec.setor} • ${decodeHeadsetPos(rec.posicao)}? O cadastro do PC e Monitor desta posição não será alterado.`;
  } else if (isNoteRecord(rec)) {
    document.getElementById('deleteModalText').textContent = `Deseja excluir a anotação "${rec.posicao}" da pasta ${rec.setor}?`;
  } else {
    document.getElementById('deleteModalText').textContent = `Deseja remover definitivamente ${rec.setor} • ${rec.posicao} (${rec.pc_marca} / ${rec.monitor_marca})?`;
  }
  deleteModal.classList.remove('hidden');
  deleteModal.classList.add('flex');
};

const allocModal = document.getElementById('allocModal');
const closeAllocModalFn = () => { allocModal.classList.add('hidden'); allocModal.classList.remove('flex'); };
window.openAllocModal = (id) => {
  const rec = stockItems.find(s => String(s.id) === String(id));
  if (!rec) return;
  document.getElementById('allocStockId').value = rec.id;
  document.getElementById('allocItemSubtitle').textContent = `${rec.posicao} • ${rec.pc_marca} / ${rec.monitor_marca || 'Sem Monitor'}`;
  document.getElementById('allocTargetSetor').value = '';
  document.getElementById('allocTargetPosicao').value = '';
  document.getElementById('allocTicket').value = '';
  allocModal.classList.remove('hidden');
  allocModal.classList.add('flex');
};

// ==================== SMART AI PARSER & OPTIONAL GEMINI API ====================
function getGeminiApiKey() {
  const inputEl = document.getElementById('geminiApiKey');
  const typed = inputEl ? inputEl.value.trim() : '';
  if (typed) return typed;
  return (localStorage.getItem(GEMINI_KEY_STORAGE) || DEFAULT_GEMINI_API_KEY || '').trim();
}

async function fetchWithTimeout(url, options, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (res.ok) return res;
    const errText = await res.text().catch(() => '');
    const err = new Error(`HTTP ${res.status}: ${errText.slice(0, 180)}`);
    err.status = res.status;
    throw err;
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutErr = new Error('Tempo limite de 10s excedido na API Gemini');
      timeoutErr.status = 408;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeKnownSector(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const mCall = s.match(/call\s*(\d+)/i);
  if (mCall) return `Call ${mCall[1]}`;
  const low = s.toLowerCase();
  if (low.includes('estoque')) return 'Estoque TI';
  if (low.includes('coordena')) return 'Coordenação';
  if (low === 'sesmt') return 'SESMT';
  if (low === 'rh' || low.includes('recursos humanos')) return 'RH';
  if (low.includes('instrutoria') || low.includes('treinamento')) return 'Instrutoria';
  if (low.includes('infra')) return 'Infraestrutura';
  if (low.includes('diretoria')) return 'Sala Diretoria';
  if (low.includes('planejamento')) return 'Planejamento';
  if (low.includes('qualidade')) return 'Qualidade';
  if (low === 'ti' || low === 't.i.') return 'TI';
  if (low.includes('home office')) return 'Supervisor Home Office';
  return s;
}

function normalizePositionLabel(rawPos, setor) {
  const p = String(rawPos || '').trim();
  if (!p) return '';
  const mPa = p.match(/^pa\s*(\d+)$/i);
  if (mPa) return `PA ${String(parseInt(mPa[1], 10)).padStart(2, '0')}`;
  const mSup = p.match(/^sup(?:ervisor)?\s*(\d+)$/i);
  if (mSup) return `Sup ${parseInt(mSup[1], 10)}`;
  const mPos = p.match(/^posi[cç][aã]o\s*(\d+)$/i);
  if (mPos) return `Posição ${String(parseInt(mPos[1], 10)).padStart(2, '0')}`;
  const mNote = p.match(/^notebook\s*(\d+)$/i);
  if (mNote) return `Notebook ${String(parseInt(mNote[1], 10)).padStart(2, '0')}`;
  const mEst = p.match(/^esta[cç][aã]o\s*(\d+)$/i);
  if (mEst) return `Estação ${String(parseInt(mEst[1], 10)).padStart(2, '0')}`;
  const mInt = p.match(/^integrado\s*(\d+)$/i);
  if (mInt) return `Integrado ${String(parseInt(mInt[1], 10)).padStart(2, '0')}`;
  if (/^\d+$/.test(p)) {
    const padded = String(parseInt(p, 10)).padStart(2, '0');
    return CALL_OPERATIONS[setor] ? `PA ${padded}` : `Posição ${padded}`;
  }
  return p;
}

async function callGeminiStructuredParse(rawText, defaultTarget) {
  const configuredKey = getGeminiApiKey();
  if (!configuredKey) throw new Error('NO_GEMINI_KEY');

  const knownSectors = [...new Set([...Object.keys(CALL_OPERATIONS), ...assets.map(a => a.setor), 'Estoque TI'])].join(', ');
  const systemPrompt = `Você é o assistente de automação de inventário de TI da SpeedMais (Unidade Modelo 01).
Converta comandos livres e listas em ações JSON estruturadas para "asset", "stock" ou "headset".
Setores existentes: ${knownSectors}. Destino padrão: "${defaultTarget || 'auto'}".
Expanda faixas como "PA 01 a PA 10" em registros individuais (PA 01..PA 10).`;

  const payload = {
    contents: [{ parts: [{ text: rawText }] }],
    systemInstruction: { parts: [{ text: systemPrompt }] },
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          summary: { type: 'STRING' },
          actions: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                targetType: { type: 'STRING', enum: ['asset', 'stock', 'headset'] },
                area: { type: 'STRING' },
                setor: { type: 'STRING' },
                posicao: { type: 'STRING' },
                quantity: { type: 'INTEGER' },
                pc_marca: { type: 'STRING' },
                monitor_marca: { type: 'STRING' },
                numero_serie: { type: 'STRING' },
                mac_address: { type: 'STRING' },
                lote: { type: 'STRING' },
                status: { type: 'STRING' },
                observacoes: { type: 'STRING' },
                preserveExistingPc: { type: 'BOOLEAN' },
                preserveExistingMonitor: { type: 'BOOLEAN' }
              },
              required: ['targetType', 'setor']
            }
          }
        },
        required: ['summary', 'actions']
      }
    }
  };

  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(configuredKey)}`;
  const response = await fetchWithTimeout(apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }, 10000);

  const result = await response.json();
  const text = result?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Resposta vazia do Gemini');

  const parsed = JSON.parse(text);
  const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
  const rows = [];
  let stockOffset = 0;
  let hsOffset = 0;

  for (const act of rawActions) {
    const qty = Math.min(200, Math.max(1, Number(act.quantity) || 1));

    if (act.targetType === 'headset') {
      const setor = normalizeKnownSector(act.setor || (defaultTarget !== 'auto' && defaultTarget !== 'Headsets' ? defaultTarget : 'Estoque TI'));
      const isReserve = /estoque|reserva/i.test(`${setor} ${act.status || ''} ${act.area || ''}`);
      const originArea = isReserve ? 'Estoque' : (CALL_OPERATIONS[setor] ? 'Operação' : (act.area === 'Operação' ? 'Operação' : 'Administrativo'));

      for (let i = 0; i < qty; i++) {
        const posicao = (qty > 1 || !act.posicao)
          ? getNextHeadsetCode(hsOffset++)
          : normalizePositionLabel(act.posicao, setor);
        const existing = headsets.find(h => h.setor.toLowerCase() === setor.toLowerCase() && decodeHeadsetPos(h.posicao).toLowerCase() === posicao.toLowerCase());
        rows.push({
          opType: existing ? 'headset_update' : 'headset_new',
          existingId: existing ? existing.id : null,
          beforeText: existing ? `${existing.pc_marca} (${existing.monitor_marca || 'USB'})` : 'Sem Headset',
          area: 'Headset',
          setor,
          posicao: encodeHeadsetPos(posicao),
          pc_marca: act.pc_marca || existing?.pc_marca || 'Headset Padrão',
          monitor_marca: act.monitor_marca || existing?.monitor_marca || 'USB',
          numero_serie: act.numero_serie || existing?.numero_serie || '',
          mac_address: originArea,
          lote: act.lote || existing?.lote || 'Bom',
          tipo: 'Headset',
          status: act.status || existing?.status || (isReserve ? 'Reserva / Estoque' : 'Em Uso'),
          observacoes: act.observacoes || existing?.observacoes || ''
        });
      }
      continue;
    }

    if (act.targetType === 'stock') {
      for (let i = 0; i < qty; i++) {
        rows.push({
          opType: 'stock',
          existingId: null,
          beforeText: 'Novo no Estoque',
          area: 'Estoque',
          setor: 'Estoque TI',
          posicao: getNextStockCode(stockOffset++),
          pc_marca: act.pc_marca || 'Positivo',
          monitor_marca: act.monitor_marca || 'Sem Monitor',
          numero_serie: qty === 1 ? (act.numero_serie || '') : '',
          mac_address: qty === 1 ? (act.mac_address || '') : '',
          lote: act.lote || 'Estoque',
          tipo: 'Estoque',
          status: 'Em Estoque',
          observacoes: act.observacoes || 'Adicionado via Gemini AI'
        });
      }
      continue;
    }

    const setor = normalizeKnownSector(act.setor || (defaultTarget !== 'auto' ? defaultTarget : 'Call 1'));
    const posicao = normalizePositionLabel(act.posicao, setor) || 'PA 01';
    const existing = assets.find(a => a.setor.toLowerCase() === setor.toLowerCase() && a.posicao.toLowerCase() === posicao.toLowerCase());
    const area = CALL_OPERATIONS[setor] ? 'Operação' : (act.area || existing?.area || 'Administrativo');

    rows.push({
      opType: existing ? 'update' : 'new',
      existingId: existing ? existing.id : null,
      beforeText: existing ? `${existing.pc_marca} / ${existing.monitor_marca}` : 'Novo posto',
      area,
      setor,
      posicao,
      pc_marca: (act.preserveExistingPc && existing) ? existing.pc_marca : (act.pc_marca || existing?.pc_marca || 'Positivo'),
      monitor_marca: (act.preserveExistingMonitor && existing) ? existing.monitor_marca : (act.monitor_marca || existing?.monitor_marca || 'Philips'),
      lote: act.lote || existing?.lote || 'Padrão',
      tipo: /sup/i.test(posicao) ? 'Supervisão' : (area === 'Operação' ? 'Operação' : (existing?.tipo || 'Administrativo')),
      status: act.status || 'Mapeado',
      numero_serie: act.numero_serie ? act.numero_serie.toUpperCase() : (existing?.numero_serie || ''),
      mac_address: act.mac_address ? act.mac_address.toUpperCase() : (existing?.mac_address || ''),
      observacoes: act.observacoes || existing?.observacoes || ''
    });
  }

  return {
    engine: 'gemini',
    summary: parsed.summary || `${rows.length} ação(ões) interpretada(s) pelo ${GEMINI_MODEL}.`,
    rows
  };
}

function getNextStockCode(offset = 0) {
  let maxNum = 0;
  stockItems.forEach(s => {
    const m = String(s.posicao || '').match(/EST-(\d+)/i);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  });
  return `EST-${String(maxNum + 1 + offset).padStart(3, '0')}`;
}

function normalizeSectorHeader(line) {
  const clean = line.replace(/[:\-–—]/g, ' ').trim();
  const mCall = clean.match(/^call\s*(\d+)$/i);
  if (mCall) return { area: 'Operação', setor: `Call ${mCall[1]}` };
  if (/^estoque(\s+ti)?$/i.test(clean)) return { area: 'Estoque', setor: 'Estoque TI' };
  const admMap = {
    coordenação: 'Coordenação', coordenacao: 'Coordenação', sesmt: 'SESMT', rh: 'RH',
    instrutoria: 'Instrutoria', infraestrutura: 'Infraestrutura', diretoria: 'Sala Diretoria',
    'sala diretoria': 'Sala Diretoria', planejamento: 'Planejamento', qualidade: 'Qualidade', ti: 'TI',
    'supervisor home office': 'Supervisor Home Office'
  };
  const k = clean.toLowerCase();
  if (admMap[k]) return { area: 'Administrativo', setor: admMap[k] };
  return null;
}

function extractStockEntriesFromLine(line) {
  const entries = [];
  const brandPattern = '(byte\\s*os|byteos|cmtech|positivos?|lenovos?|dells?|philips|hp|lg|samsung|aoc)';
  const midWords = '(?:\\s*(?:x|de|unid(?:ades?)?|pcs?|m[aá]quinas?|computadores?|desktops?|notebooks?|gabinetes?|cpus?|torres?|mini\\s*pcs?|all\\s*in\\s*ones?|monitores?|telas?))*';
  const re = new RegExp(`(\\d{1,3})${midWords}\\s+${brandPattern}`, 'gi');
  let match;
  while ((match = re.exec(line)) !== null) {
    const qty = Math.min(150, parseInt(match[1], 10));
    const rawBrand = match[2].toLowerCase();
    const isMon = /monitores?|telas?/i.test(match[0]) || /^(philips|hp|lg|samsung|aoc)$/i.test(rawBrand);
    let brand = 'Positivo';
    if (rawBrand.includes('byte')) brand = 'ByteOS';
    else if (rawBrand.includes('cmtech')) brand = 'CMTech';
    else if (rawBrand.includes('positivo')) brand = 'Positivo';
    else if (rawBrand.includes('lenovo')) brand = 'Lenovo';
    else if (rawBrand.includes('dell')) brand = 'Dell';
    else if (rawBrand.includes('philips')) brand = 'Philips';
    else if (rawBrand === 'hp') brand = 'HP';
    else if (rawBrand === 'lg') brand = 'LG';
    else if (rawBrand === 'samsung') brand = 'Samsung';
    else if (rawBrand === 'aoc') brand = 'AOC';
    entries.push({ qty, brand, isMon });
  }
  return entries;
}

function parseImportLocal(rawText, defaultTarget) {
  const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const results = [];
  let currentSector = defaultTarget && defaultTarget !== 'auto' && defaultTarget !== 'Headsets'
    ? { area: defaultTarget === 'Estoque TI' ? 'Estoque' : 'Operação', setor: defaultTarget }
    : null;
  let stockOffset = 0;
  let hsOffset = 0;

  for (const line of lines) {
    const header = normalizeSectorHeader(line);
    if (header && !/\d+\s*[-–]/.test(line) && !/pa\s*\d+/i.test(line)) {
      currentSector = header;
      continue;
    }

    if (defaultTarget === 'Headsets' || /\b(?:headset|fone|fono|auricular|ths\s*55|chs\s*40|felitron|plantronics|jabra|intelbras)\b/i.test(line)) {
      const mCall = line.match(/call\s*(\d+)/i);
      const setor = mCall ? `Call ${mCall[1]}` : (currentSector ? currentSector.setor : (/\brh\b/i.test(line) ? 'RH' : (/\bti\b/i.test(line) ? 'TI' : (/planejamento/i.test(line) ? 'Planejamento' : (/qualidade/i.test(line) ? 'Qualidade' : 'Estoque TI')))));
      const originArea = setor === 'Estoque TI' ? 'Estoque' : (CALL_OPERATIONS[setor] ? 'Operação' : 'Administrativo');
      const conn = /bluetooth/i.test(line) ? 'Bluetooth' : (/rj9|qd/i.test(line) ? 'RJ9 / QD' : (/p3/i.test(line) ? 'P3 (Combo)' : (/p2/i.test(line) ? 'P2 (Duplo)' : 'USB')));
      const isDef = /defeito|quebrad|manuten|falha/i.test(line);
      const cond = isDef ? 'Defeito' : (/novo/i.test(line) ? 'Novo' : (/desgast/i.test(line) ? 'Desgastado' : 'Bom'));
      const status = isDef ? 'Manutenção' : (originArea === 'Estoque' ? 'Reserva / Estoque' : 'Em Uso');
      const mModel = line.match(/(?:headset|fone)\s+([A-Za-z0-9\s\-+]+?)(?=\s+(?:usb|p2|p3|rj9|bluetooth|novo|bom|com|em|sn|patrim|$))/i);
      const model = (mModel ? mModel[1].trim() : '') || (/intelbras/i.test(line) ? 'Intelbras THS 55' : (/plantronics/i.test(line) ? 'Plantronics Blackwire' : (/felitron/i.test(line) ? 'Felitron Epko Plus' : (/jabra/i.test(line) ? 'Jabra Evolve' : 'Headset Padrão'))));

      const mRange = line.match(/\bpa\s*(\d+)\s*(?:a|at[eé]|-)\s*(?:pa\s*)?(\d+)\b/i);
      if (mRange) {
        const startN = parseInt(mRange[1], 10);
        const endN = Math.min(startN + 120, parseInt(mRange[2], 10));
        for (let n = startN; n <= endN; n++) {
          const posicao = `PA ${String(n).padStart(2, '0')}`;
          const existing = headsets.find(h => h.setor.toLowerCase() === setor.toLowerCase() && decodeHeadsetPos(h.posicao).toLowerCase() === posicao.toLowerCase());
          results.push({
            opType: existing ? 'headset_update' : 'headset_new',
            existingId: existing ? existing.id : null,
            beforeText: existing ? `${existing.pc_marca} (${existing.monitor_marca})` : 'Sem Headset',
            area: 'Headset', setor, posicao: encodeHeadsetPos(posicao), pc_marca: model, monitor_marca: conn,
            numero_serie: '', mac_address: originArea, lote: cond, tipo: 'Headset', status, observacoes: ''
          });
        }
        continue;
      }

      const mPosSingle = line.match(/\b(pa\s*\d+|sup\s*\d+|posi[cç][aã]o\s*\d+|notebook\s*\d+|esta[cç][aã]o\s*\d+)\b/i);
      const posicao = mPosSingle ? normalizePositionLabel(mPosSingle[1], setor) : getNextHeadsetCode(hsOffset++);
      const existing = headsets.find(h => h.setor.toLowerCase() === setor.toLowerCase() && decodeHeadsetPos(h.posicao).toLowerCase() === posicao.toLowerCase());
      results.push({
        opType: existing ? 'headset_update' : 'headset_new',
        existingId: existing ? existing.id : null,
        beforeText: existing ? `${existing.pc_marca} (${existing.monitor_marca})` : 'Sem Headset',
        area: 'Headset', setor, posicao: encodeHeadsetPos(posicao), pc_marca: model, monitor_marca: conn,
        numero_serie: '', mac_address: originArea, lote: cond, tipo: 'Headset', status, observacoes: ''
      });
      continue;
    }

    const isStockLine = /estoque|reserva|guardar|chegou|chegaram/i.test(line) || (currentSector && currentSector.area === 'Estoque') || (!/pa\s*\d+|sup\s*\d+|call\s*\d+/i.test(line) && /^\d+\s+/i.test(line));
    if (isStockLine) {
      const stockEntries = extractStockEntriesFromLine(line);
      if (stockEntries.length) {
        stockEntries.forEach(ent => {
          for (let i = 0; i < ent.qty; i++) {
            results.push({
              opType: 'stock',
              existingId: null,
              beforeText: 'Novo no Estoque',
              area: 'Estoque',
              setor: 'Estoque TI',
              posicao: getNextStockCode(stockOffset++),
              pc_marca: ent.isMon ? 'Sem PC' : ent.brand,
              monitor_marca: ent.isMon ? ent.brand : 'Sem Monitor',
              numero_serie: '',
              mac_address: '',
              lote: 'Estoque',
              tipo: 'Estoque',
              status: 'Em Estoque',
              observacoes: 'Adicionado via IA'
            });
          }
        });
        continue;
      }
    }

    const mCallInline = line.match(/call\s*(\d+)/i);
    const setor = mCallInline ? `Call ${mCallInline[1]}` : (currentSector ? currentSector.setor : 'Call 1');
    const area = CALL_OPERATIONS[setor] ? 'Operação' : (currentSector ? currentSector.area : 'Administrativo');

    const mPos = line.match(/\b(pa\s*\d+|sup\s*\d+|posi[cç][aã]o\s*\d+|notebook\s*\d+|esta[cç][aã]o\s*\d+)\b/i);
    if (!mPos) continue;
    const posicao = normalizePositionLabel(mPos[1], setor);
    const existing = assets.find(a => a.setor.toLowerCase() === setor.toLowerCase() && a.posicao.toLowerCase() === posicao.toLowerCase());

    const mSn = line.match(/\b(?:s\/?n|serie|s[eé]rie)[:\s#-]*([A-Z0-9\-]{4,})\b/i);
    const mMac = line.match(/\b(?:mac[:\s#-]*)?([0-9A-F]{2}(?:[:-][0-9A-F]{2}){5})\b/i);
    const foundSn = mSn ? mSn[1].toUpperCase() : (existing?.numero_serie || '');
    const foundMac = mMac ? mMac[1].toUpperCase() : (existing?.mac_address || '');

    const onlyMonitor = /\bmonitor\b/i.test(line) && !/\b(?:pc|cpu|gabinete|desktop|m[aá]quina)\b/i.test(line);
    const onlyPc = /\b(?:pc|cpu|gabinete|desktop|m[aá]quina)\b/i.test(line) && !/\bmonitor\b/i.test(line);

    const mBrandPc = line.match(/\b(cmtech|positivo|lenovo|byte\s*os|byteos|dell)\b/i);
    const mBrandMon = line.match(/\b(philips|positivo|lenovo|dell|hp|lg|samsung|aoc)\b/i);

    let pcMarca = existing ? existing.pc_marca : 'Positivo';
    let monMarca = existing ? existing.monitor_marca : 'Philips';

    if (!onlyMonitor && mBrandPc) {
      const b = mBrandPc[1].toLowerCase();
      pcMarca = b.includes('byte') ? 'ByteOS' : (b === 'cmtech' ? 'CMTech' : b.charAt(0).toUpperCase() + b.slice(1));
    }
    if (!onlyPc && mBrandMon && (onlyMonitor || !existing)) {
      const m = mBrandMon[1].toLowerCase();
      monMarca = m === 'hp' || m === 'lg' || m === 'aoc' ? m.toUpperCase() : m.charAt(0).toUpperCase() + m.slice(1);
    }

    results.push({
      opType: existing ? 'update' : 'new',
      existingId: existing ? existing.id : null,
      beforeText: existing ? `${existing.pc_marca} / ${existing.monitor_marca}` : 'Novo posto',
      area,
      setor,
      posicao,
      pc_marca: pcMarca,
      monitor_marca: monMarca,
      lote: existing?.lote || 'Padrão',
      tipo: /sup/i.test(posicao) ? 'Supervisão' : (area === 'Operação' ? 'Operação' : 'Administrativo'),
      status: 'Mapeado',
      numero_serie: foundSn,
      mac_address: foundMac,
      observacoes: existing?.observacoes || ''
    });
  }

  return results;
}

function renderImportPreview(rows, meta = {}) {
  pendingImportRows = rows;
  const box = document.getElementById('importPreviewBox');
  const body = document.getElementById('importPreviewBody');
  const summary = document.getElementById('importPreviewSummary');
  const aiBanner = document.getElementById('importAiStatusBanner');

  if (!rows.length) {
    box.classList.add('hidden');
    showToast('Não identifiquei itens válidos. Tente informar o setor/PA ou a marca e quantidade.', 'error');
    return;
  }

  if (aiBanner) {
    if (meta.engine === 'gemini') {
      aiBanner.classList.remove('hidden');
      aiBanner.innerHTML = `<span>✨ <strong>Gemini AI:</strong> ${escapeHTML(meta.summary || 'Análise concluída.')}</span><span class="px-2 py-0.5 rounded bg-violet-500/25 text-[10px] font-extrabold text-violet-200">IA Nuvem</span>`;
    } else {
      aiBanner.classList.remove('hidden');
      aiBanner.innerHTML = `<span>⚡ <strong>Motor Inteligente Local:</strong> ${escapeHTML(meta.summary || 'Comando interpretado instantaneamente.')}</span><span class="px-2 py-0.5 rounded bg-emerald-500/20 text-[10px] font-bold text-emerald-300">Offline Ready</span>`;
    }
  }

  const updates = rows.filter(r => r.opType === 'update').length;
  const stocks = rows.filter(r => r.opType === 'stock').length;
  const news = rows.filter(r => r.opType === 'new').length;
  const hsCount = rows.filter(r => r.opType === 'headset_new' || r.opType === 'headset_update').length;
  summary.textContent = `${rows.length} ações prontas • ${hsCount} headsets • ${updates} substituições • ${stocks} novos no Estoque • ${news} novos postos`;

  body.innerHTML = rows.map((r, idx) => {
    let badge = '<span class="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">+ Novo Posto</span>';
    if (r.opType === 'stock') badge = '<span class="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 font-bold">+ Estoque TI</span>';
    else if (r.opType === 'update') badge = '<span class="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">Atualizar PA</span>';
    else if (r.opType === 'headset_new') badge = '<span class="px-2 py-0.5 rounded bg-violet-500/25 text-violet-200 font-bold">🎧 + Headset</span>';
    else if (r.opType === 'headset_update') badge = '<span class="px-2 py-0.5 rounded bg-violet-500/25 text-amber-200 font-bold">🎧 Atualizar Headset</span>';

    const isHs = r.opType === 'headset_new' || r.opType === 'headset_update';
    const showBefore = r.opType === 'update' || r.opType === 'headset_update';
    return `
      <tr class="hover:bg-[#1E1E24]">
        <td class="p-3"><input type="checkbox" class="chk-import-row accent-amber-500" data-idx="${idx}" checked /></td>
        <td class="p-3 whitespace-nowrap">${badge}</td>
        <td class="p-3 font-bold text-white whitespace-nowrap">${escapeHTML(r.setor)} • ${escapeHTML(decodeHeadsetPos(r.posicao))}</td>
        <td class="p-3">
          ${showBefore ? `<span class="text-zinc-500 line-through mr-1">${escapeHTML(r.beforeText)}</span> → ` : ''}
          <span class="${isHs ? 'text-violet-300' : 'text-emerald-300'} font-bold">${escapeHTML(r.pc_marca)} / ${escapeHTML(r.monitor_marca)}</span>
        </td>
        <td class="p-3 text-zinc-400 font-mono">
          ${isHs
            ? `${escapeHTML(r.lote || 'Bom')} • ${escapeHTML(r.status || 'Em Uso')}`
            : `S/N: ${escapeHTML(r.numero_serie || '—')} • MAC: ${escapeHTML(r.mac_address || '—')} • ${escapeHTML(r.lote)}`}
        </td>
      </tr>
    `;
  }).join('');

  box.classList.remove('hidden');
}

// ==================== EXPORT GENERAL CSV ====================
function exportCsvFile() {
  const sep = ';';
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    ['Categoria', 'Area', 'Operacao', 'Setor', 'Posicao / Codigo', 'Marca PC / Headset', 'Monitor / Conexao', 'Numero de Serie', 'MAC / Origem', 'Lote / Condicao', 'Status', 'Observacoes'].map(q).join(sep)
  ];

  assets.forEach(a => {
    lines.push([
      'Estação / PA',
      a.area,
      getOperationForRecord(a),
      a.setor,
      a.posicao,
      a.pc_marca,
      a.monitor_marca,
      a.numero_serie || '',
      a.mac_address || '',
      a.lote || '',
      a.status || 'Mapeado',
      a.observacoes || ''
    ].map(q).join(sep));
  });

  stockItems.forEach(s => {
    lines.push([
      'Estoque TI',
      'Estoque',
      'Reserva Técnica',
      s.setor,
      s.posicao,
      s.pc_marca,
      s.monitor_marca,
      s.numero_serie || '',
      s.mac_address || '',
      s.lote || 'Estoque',
      s.status || 'Em Estoque',
      s.observacoes || ''
    ].map(q).join(sep));
  });

  headsets.forEach(h => {
    lines.push([
      'Headset',
      h.mac_address || 'Operação',
      CALL_OPERATIONS[h.setor] || 'Administrativo / Apoio',
      h.setor,
      decodeHeadsetPos(h.posicao),
      h.pc_marca,
      h.monitor_marca || 'USB',
      h.numero_serie || '',
      '',
      h.lote || 'Bom',
      h.status || 'Em Uso',
      h.observacoes || ''
    ].map(q).join(sep));
  });

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Inventario_TI_SpeedMais_Portfolio_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast('Planilha CSV completa exportada com sucesso!', 'success');
}

// ==================== EXECUTIVE & SEGMENTED PDF REPORTS ====================
function buildPdfHeader(title, subtitle, author, dateStr, monthYear) {
  return `
    <div style="background:#0F172A;color:#FFFFFF;padding:14px 18px;border-radius:8px;display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <div>
        <div style="font-size:17px;font-weight:900;letter-spacing:-0.4px;"><span style="color:#EF4444;">speed+</span> ${escapeHTML(title)}</div>
        <div style="font-size:11px;color:#CBD5E1;margin-top:2px;">${escapeHTML(subtitle)}</div>
      </div>
      <div style="text-align:right;">
        <div style="font-size:11px;font-weight:800;color:#F87171;">BASE ${escapeHTML(monthYear)}</div>
        <div style="font-size:10px;color:#94A3B8;margin-top:2px;">Emitido em ${dateStr} • ${escapeHTML(author)}</div>
      </div>
    </div>
  `;
}

function buildExecutivePdfHtml(author, mode = 'general') {
  const now = new Date();
  const dateStr = now.toLocaleDateString('pt-BR');
  const monthYear = now.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).toUpperCase();

  // --- MODE: STOCK REPORT ---
  if (mode === 'stock') {
    const brandCounts = {};
    stockItems.forEach(s => {
      const g = normalizePcBrandGroup(s.pc_marca) || 'Outros';
      brandCounts[g] = (brandCounts[g] || 0) + 1;
    });
    const sortedBrands = Object.entries(brandCounts).sort((a, b) => b[1] - a[1]);
    const topBrand = sortedBrands[0] || ['—', 0];

    return `
      <div style="font-family:Inter,Arial,sans-serif;color:#0F172A;background:#FFFFFF;">
        ${buildPdfHeader('Relatório de Estoque TI — SpeedMais', 'Inventário de equipamentos reserva disponíveis para alocação imediata', author, dateStr, monthYear)}

        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px;">
          <div style="border:1px solid #CBD5E1;border-top:4px solid #0EA5E9;border-radius:6px;padding:10px;background:#F8FAFC;">
            <div style="font-size:9px;font-weight:800;color:#64748B;">TOTAL EM ESTOQUE TI</div>
            <div style="font-size:22px;font-weight:900;margin:2px 0;">${stockItems.length}</div>
            <div style="font-size:10px;color:#475569;">Unidades prontas para deploy</div>
          </div>
          <div style="border:1px solid #CBD5E1;border-top:4px solid #2563EB;border-radius:6px;padding:10px;background:#F8FAFC;">
            <div style="font-size:9px;font-weight:800;color:#64748B;">MARCA PREDOMINANTE</div>
            <div style="font-size:20px;font-weight:900;margin:2px 0;">${escapeHTML(topBrand[0])} (${topBrand[1]})</div>
            <div style="font-size:10px;color:#475569;">${stockItems.length ? ((topBrand[1] / stockItems.length) * 100).toFixed(1) : '0.0'}% da reserva técnica</div>
          </div>
          <div style="border:1px solid #CBD5E1;border-top:4px solid #10B981;border-radius:6px;padding:10px;background:#F8FAFC;">
            <div style="font-size:9px;font-weight:800;color:#64748B;">DIVERSIDADE DE MARCAS</div>
            <div style="font-size:22px;font-weight:900;margin:2px 0;">${sortedBrands.length}</div>
            <div style="font-size:10px;color:#475569;">${escapeHTML(sortedBrands.map(([k, v]) => `${k}: ${v}`).join(' • ') || '—')}</div>
          </div>
        </div>

        <div style="font-size:11px;font-weight:800;margin-bottom:6px;">RESUMO DO ESTOQUE POR FABRICANTE</div>
        <table style="width:100%;border-collapse:collapse;font-size:10.5px;margin-bottom:14px;">
          <thead><tr style="background:#0F172A;color:#FFFFFF;"><th style="padding:6px 8px;text-align:left;">Marca / Fabricante</th><th style="padding:6px;text-align:center;">Quantidade</th><th style="padding:6px;text-align:right;">Participação (%)</th></tr></thead>
          <tbody>
            ${sortedBrands.map(([k, v]) => `
              <tr style="border-bottom:1px solid #E2E8F0;"><td style="padding:5px 8px;font-weight:700;">${escapeHTML(k)}</td><td style="padding:5px;text-align:center;">${v}</td><td style="padding:5px;text-align:right;">${stockItems.length ? ((v / stockItems.length) * 100).toFixed(1) : '0.0'}%</td></tr>
            `).join('')}
          </tbody>
        </table>

        <div style="font-size:11px;font-weight:800;margin-bottom:6px;">LISTA DETALHADA DE EQUIPAMENTOS EM ESTOQUE (${stockItems.length} ITENS)</div>
        <table style="width:100%;border-collapse:collapse;font-size:10px;">
          <thead>
            <tr style="background:#1E293B;color:#FFFFFF;text-align:left;">
              <th style="padding:5px 6px;">Código</th>
              <th style="padding:5px 6px;">Marca PC</th>
              <th style="padding:5px 6px;">Monitor</th>
              <th style="padding:5px 6px;">Nº de Série</th>
              <th style="padding:5px 6px;">MAC</th>
              <th style="padding:5px 6px;">Observações</th>
            </tr>
          </thead>
          <tbody>
            ${stockItems.map(s => `
              <tr style="border-bottom:1px solid #E2E8F0;">
                <td style="padding:4px 6px;font-weight:700;">${escapeHTML(s.posicao)}</td>
                <td style="padding:4px 6px;">${escapeHTML(s.pc_marca)}</td>
                <td style="padding:4px 6px;">${escapeHTML(s.monitor_marca || 'Sem Monitor')}</td>
                <td style="padding:4px 6px;font-family:monospace;">${escapeHTML(s.numero_serie || '—')}</td>
                <td style="padding:4px 6px;font-family:monospace;">${escapeHTML(s.mac_address || '—')}</td>
                <td style="padding:4px 6px;">${escapeHTML(s.observacoes || '—')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  // --- MODE: HEADSETS REPORT ---
  if (mode === 'headsets') {
    const merged = getMergedHeadsetRows();
    const mappedOnSlots = merged.filter(r => r.headset && r.originArea !== 'Estoque').length;
    const pendingSlots = Math.max(0, assets.length - mappedOnSlots);
    const maintCount = headsets.filter(h => /manuten|defeito/i.test(`${h.status} ${h.lote}`)).length;
    const reserveCount = headsets.filter(h => /reserva|estoque/i.test(`${h.status} ${h.mac_address} ${h.setor}`)).length;
    const coveragePct = assets.length ? ((mappedOnSlots / assets.length) * 100).toFixed(1) : '0.0';

    const modelCounts = {};
    headsets.forEach(h => {
      const m = h.pc_marca || 'Não informado';
      modelCounts[m] = (modelCounts[m] || 0) + 1;
    });
    const sortedModels = Object.entries(modelCounts).sort((a, b) => b[1] - a[1]);

    return `
      <div style="font-family:Inter,Arial,sans-serif;color:#0F172A;background:#FFFFFF;">
        ${buildPdfHeader('Relatório de Headsets — SpeedMais', 'Mapeamento de headsets nas PAs da Operação, setores Administrativos e Reserva TI', author, dateStr, monthYear)}

        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:12px;">
          <div style="border:1px solid #CBD5E1;border-top:4px solid #7C3AED;border-radius:6px;padding:10px;background:#F8FAFC;">
            <div style="font-size:9px;font-weight:800;color:#64748B;">HEADSETS CADASTRADOS</div>
            <div style="font-size:22px;font-weight:900;margin:2px 0;">${headsets.length}</div>
            <div style="font-size:10px;color:#475569;">${mappedOnSlots} em postos • ${reserveCount} reserva</div>
          </div>
          <div style="border:1px solid #CBD5E1;border-top:4px solid #10B981;border-radius:6px;padding:10px;background:#F8FAFC;">
            <div style="font-size:9px;font-weight:800;color:#64748B;">COBERTURA DE POSTOS</div>
            <div style="font-size:22px;font-weight:900;margin:2px 0;">${coveragePct}%</div>
            <div style="font-size:10px;color:#475569;">${mappedOnSlots} de ${assets.length} PAs/Adm</div>
          </div>
          <div style="border:1px solid #CBD5E1;border-top:4px solid #F59E0B;border-radius:6px;padding:10px;background:#F8FAFC;">
            <div style="font-size:9px;font-weight:800;color:#64748B;">PENDENTES DE VÍNCULO</div>
            <div style="font-size:22px;font-weight:900;margin:2px 0;">${pendingSlots}</div>
            <div style="font-size:10px;color:#475569;">Postos sem headset mapeado</div>
          </div>
          <div style="border:1px solid #CBD5E1;border-top:4px solid #EF4444;border-radius:6px;padding:10px;background:#F8FAFC;">
            <div style="font-size:9px;font-weight:800;color:#64748B;">MANUTENÇÃO / DEFEITO</div>
            <div style="font-size:22px;font-weight:900;margin:2px 0;">${maintCount}</div>
            <div style="font-size:10px;color:#475569;">Itens reportados com avaria</div>
          </div>
        </div>

        <div style="font-size:11px;font-weight:800;margin-bottom:6px;">RESUMO POR MARCA / MODELO</div>
        <table style="width:100%;border-collapse:collapse;font-size:10.5px;margin-bottom:14px;">
          <thead><tr style="background:#0F172A;color:#FFFFFF;"><th style="padding:6px 8px;text-align:left;">Modelo</th><th style="padding:6px;text-align:center;">Quantidade</th><th style="padding:6px;text-align:right;">Participação (%)</th></tr></thead>
          <tbody>
            ${sortedModels.length ? sortedModels.map(([m, v]) => `
              <tr style="border-bottom:1px solid #E2E8F0;"><td style="padding:5px 8px;font-weight:700;">${escapeHTML(m)}</td><td style="padding:5px;text-align:center;">${v}</td><td style="padding:5px;text-align:right;">${headsets.length ? ((v / headsets.length) * 100).toFixed(1) : '0.0'}%</td></tr>
            `).join('') : `<tr><td colspan="3" style="padding:8px;text-align:center;color:#64748B;">Nenhum headset cadastrado.</td></tr>`}
          </tbody>
        </table>

        <div style="font-size:11px;font-weight:800;margin-bottom:6px;">LISTA DETALHADA DE HEADSETS MAPEADOS (${headsets.length} REGISTROS)</div>
        <table style="width:100%;border-collapse:collapse;font-size:10px;">
          <thead>
            <tr style="background:#1E293B;color:#FFFFFF;text-align:left;">
              <th style="padding:5px 6px;">Setor</th>
              <th style="padding:5px 6px;">PA / Posição</th>
              <th style="padding:5px 6px;">Modelo</th>
              <th style="padding:5px 6px;">Conexão</th>
              <th style="padding:5px 6px;">Patrimônio / S/N</th>
              <th style="padding:5px 6px;">Condição / Status</th>
              <th style="padding:5px 6px;">Observações</th>
            </tr>
          </thead>
          <tbody>
            ${headsets.map(h => `
              <tr style="border-bottom:1px solid #E2E8F0;">
                <td style="padding:4px 6px;font-weight:700;">${escapeHTML(formatSectorWithOp(h.setor))}</td>
                <td style="padding:4px 6px;font-weight:700;">${escapeHTML(decodeHeadsetPos(h.posicao))}</td>
                <td style="padding:4px 6px;">${escapeHTML(h.pc_marca)}</td>
                <td style="padding:4px 6px;">${escapeHTML(h.monitor_marca || 'USB')}</td>
                <td style="padding:4px 6px;font-family:monospace;">${escapeHTML(h.numero_serie || '—')}</td>
                <td style="padding:4px 6px;">${escapeHTML(h.lote || 'Bom')} • ${escapeHTML(h.status || 'Em Uso')}</td>
                <td style="padding:4px 6px;">${escapeHTML(h.observacoes || '—')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  // --- MODE: GENERAL OR DESKTOPS ---
  const pcTotals = { CMTech: 0, Positivo: 0, Lenovo: 0, ByteOS: 0, Dell: 0 };
  let totalPcs = 0;
  let totalMonitors = 0;
  let dualCount = 0;
  let noExtMon = 0;

  assets.forEach(a => {
    const g = normalizePcBrandGroup(a.pc_marca);
    if (g) {
      totalPcs++;
      if (pcTotals[g] !== undefined) pcTotals[g]++;
    }
    const m = countPhysicalMonitors(a.monitor_marca);
    totalMonitors += m.length;
    if (m.length >= 2) dualCount++;
    if (m.length === 0) noExtMon++;
  });

  const topPc = Object.entries(pcTotals).sort((a, b) => b[1] - a[1])[0] || ['—', 0];
  const topPct = totalPcs ? ((topPc[1] / totalPcs) * 100).toFixed(1) : '0.0';

  const stockBrandCounts = {};
  stockItems.forEach(s => {
    const g = normalizePcBrandGroup(s.pc_marca) || 'Outros';
    stockBrandCounts[g] = (stockBrandCounts[g] || 0) + 1;
  });
  const stockSummaryStr = Object.entries(stockBrandCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(' • ') || 'Sem estoque';

  const secMap = {};
  assets.forEach(a => {
    if (!secMap[a.setor]) {
      secMap[a.setor] = { setor: a.setor, area: a.area, items: [], CMTech: 0, Positivo: 0, Lenovo: 0, ByteOS: 0, Dell: 0, mon: 0 };
    }
    const s = secMap[a.setor];
    s.items.push(a);
    const g = normalizePcBrandGroup(a.pc_marca);
    if (g && s[g] !== undefined) s[g]++;
    s.mon += countPhysicalMonitors(a.monitor_marca).length;
  });

  const sectorList = Object.values(secMap).sort((a, b) => {
    if (a.area !== b.area) return a.area === 'Operação' ? -1 : 1;
    return a.setor.localeCompare(b.setor, 'pt-BR');
  });

  const opSummaries = buildOperationSummaries();
  const costs = getContractCosts();
  const showCost = hasConfiguredCosts(costs);

  const matrixRowsHtml = sectorList.map(s => `
    <tr style="border-bottom:1px solid #E2E8F0;">
      <td style="padding:5px 8px;font-weight:700;color:#0F172A;">${escapeHTML(s.setor)}</td>
      <td style="padding:5px 8px;color:#334155;">${escapeHTML(CALL_OPERATIONS[s.setor] || 'Administrativo / Apoio')}</td>
      <td style="padding:5px 8px;color:#475569;font-size:10px;">${escapeHTML(summarizePositions(s.items))}</td>
      <td style="padding:5px 6px;text-align:center;">${s.CMTech || ''}</td>
      <td style="padding:5px 6px;text-align:center;">${s.Positivo || ''}</td>
      <td style="padding:5px 6px;text-align:center;">${s.Lenovo || ''}</td>
      <td style="padding:5px 6px;text-align:center;">${s.ByteOS || ''}</td>
      <td style="padding:5px 6px;text-align:center;">${s.Dell || ''}</td>
      <td style="padding:5px 6px;text-align:center;font-weight:800;">${s.items.length}</td>
      <td style="padding:5px 6px;text-align:center;">${s.mon}</td>
    </tr>
  `).join('');

  let fullListHtml = '';
  if (mode === 'desktops') {
    const rowsHtml = assets.map(a => `
      <tr style="border-bottom:1px solid #E2E8F0;">
        <td style="padding:4px 6px;font-weight:600;">${escapeHTML(a.setor)}</td>
        <td style="padding:4px 6px;">${escapeHTML(getOperationForRecord(a))}</td>
        <td style="padding:4px 6px;font-weight:700;">${escapeHTML(a.posicao)}</td>
        <td style="padding:4px 6px;">${escapeHTML(a.pc_marca)}</td>
        <td style="padding:4px 6px;">${escapeHTML(a.monitor_marca)}</td>
        <td style="padding:4px 6px;font-family:monospace;">${escapeHTML(a.numero_serie || '')}</td>
        <td style="padding:4px 6px;font-family:monospace;">${escapeHTML(a.mac_address || '')}</td>
      </tr>
    `).join('');
    fullListHtml = `
      <div class="pdf-page-break" style="margin-top:16px;">
        <h2 style="font-size:13px;font-weight:800;color:#0F172A;margin-bottom:8px;">ANEXO — INVENTÁRIO DETALHADO DE DESKTOPS &amp; PAS (${assets.length} POSTOS)</h2>
        <table style="width:100%;border-collapse:collapse;font-size:10px;">
          <thead>
            <tr style="background:#0F172A;color:#FFFFFF;text-align:left;">
              <th style="padding:5px 6px;">Setor</th>
              <th style="padding:5px 6px;">Operação</th>
              <th style="padding:5px 6px;">PA / Posição</th>
              <th style="padding:5px 6px;">PC</th>
              <th style="padding:5px 6px;">Monitor(es)</th>
              <th style="padding:5px 6px;">Nº de Série</th>
              <th style="padding:5px 6px;">MAC</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  const headerTitle = mode === 'desktops'
    ? 'Relatório de Desktops & PAs — SpeedMais'
    : 'Relatório Geral de Ativos de TI — SpeedMais';
  const headerSub = mode === 'desktops'
    ? 'Mapeamento detalhado de estações de trabalho, monitores, números de série e MACs'
    : 'Inventário consolidado de estações, contratos, rateio financeiro, estoque e headsets (Portfólio)';

  return `
    <div style="font-family:Inter,Arial,sans-serif;color:#0F172A;background:#FFFFFF;">
      ${buildPdfHeader(headerTitle, headerSub, author, dateStr, monthYear)}

      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:12px;">
        <div style="border:1px solid #CBD5E1;border-top:4px solid #C83E3B;border-radius:6px;padding:10px;background:#F8FAFC;">
          <div style="font-size:9px;font-weight:800;color:#64748B;">TOTAL GERAL DE ESTAÇÕES</div>
          <div style="font-size:22px;font-weight:900;margin:2px 0;">${assets.length}</div>
          <div style="font-size:10px;color:#475569;">${totalPcs} PCs físicos ativos</div>
        </div>
        <div style="border:1px solid #CBD5E1;border-top:4px solid #2563EB;border-radius:6px;padding:10px;background:#F8FAFC;">
          <div style="font-size:9px;font-weight:800;color:#64748B;">MARCA / CONTRATO LÍDER</div>
          <div style="font-size:20px;font-weight:900;margin:2px 0;">${escapeHTML(topPc[0])} (${topPc[1]})</div>
          <div style="font-size:10px;color:#475569;">${topPct}% do parque ativo</div>
        </div>
        <div style="border:1px solid #CBD5E1;border-top:4px solid #10B981;border-radius:6px;padding:10px;background:#F8FAFC;">
          <div style="font-size:9px;font-weight:800;color:#64748B;">MONITORES EXTERNOS</div>
          <div style="font-size:22px;font-weight:900;margin:2px 0;">${totalMonitors}</div>
          <div style="font-size:10px;color:#475569;">${dualCount} mesas c/ 2+ telas • ${noExtMon} sem tela ext.</div>
        </div>
        <div style="border:1px solid #CBD5E1;border-top:4px solid #0EA5E9;border-radius:6px;padding:10px;background:#F8FAFC;">
          <div style="font-size:9px;font-weight:800;color:#64748B;">ESTOQUE TI &amp; HEADSETS</div>
          <div style="font-size:22px;font-weight:900;margin:2px 0;">${stockItems.length} / ${headsets.length}</div>
          <div style="font-size:10px;color:#475569;">${stockItems.length} reserva PC • ${headsets.length} headsets</div>
        </div>
      </div>

      <div style="font-size:11px;font-weight:800;color:#0F172A;margin-bottom:6px;">MAPEAMENTO DETALHADO POR SETOR, OPERAÇÃO, FAIXAS DE PAS E FABRICANTE</div>
      <table style="width:100%;border-collapse:collapse;font-size:10.5px;margin-bottom:12px;">
        <thead>
          <tr style="background:#0F172A;color:#FFFFFF;text-align:left;">
            <th style="padding:6px 8px;">Setor</th>
            <th style="padding:6px 8px;">Operação / Cliente</th>
            <th style="padding:6px 8px;">Faixas de PAs / Posições</th>
            <th style="padding:6px;text-align:center;">CMTech</th>
            <th style="padding:6px;text-align:center;">Positivo</th>
            <th style="padding:6px;text-align:center;">Lenovo</th>
            <th style="padding:6px;text-align:center;">ByteOS</th>
            <th style="padding:6px;text-align:center;">Dell</th>
            <th style="padding:6px;text-align:center;">Postos</th>
            <th style="padding:6px;text-align:center;">Mon.</th>
          </tr>
        </thead>
        <tbody>
          ${matrixRowsHtml}
          <tr style="background:#E2E8F0;font-weight:900;">
            <td colspan="3" style="padding:6px 8px;">TOTAL GERAL ATIVO (SPEEDMAIS)</td>
            <td style="padding:6px;text-align:center;">${pcTotals.CMTech}</td>
            <td style="padding:6px;text-align:center;">${pcTotals.Positivo}</td>
            <td style="padding:6px;text-align:center;">${pcTotals.Lenovo}</td>
            <td style="padding:6px;text-align:center;">${pcTotals.ByteOS}</td>
            <td style="padding:6px;text-align:center;">${pcTotals.Dell}</td>
            <td style="padding:6px;text-align:center;">${assets.length}</td>
            <td style="padding:6px;text-align:center;">${totalMonitors}</td>
          </tr>
        </tbody>
      </table>

      <div class="pdf-avoid-break" style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:10px;">
        <div>
          <div style="font-size:10.5px;font-weight:800;margin-bottom:4px;">RESUMO POR CONTRATO / FABRICANTE (PCS ATIVOS)</div>
          <table style="width:100%;border-collapse:collapse;font-size:10px;">
            <thead><tr style="background:#1E293B;color:#FFFFFF;"><th style="padding:5px 8px;text-align:left;">Fabricante</th><th style="padding:5px;text-align:center;">Qtd.</th><th style="padding:5px;text-align:right;">Part. (%)</th></tr></thead>
            <tbody>
              ${Object.entries(pcTotals).sort((a, b) => b[1] - a[1]).map(([k, v]) => `
                <tr style="border-bottom:1px solid #E2E8F0;"><td style="padding:4px 8px;font-weight:700;">${k}</td><td style="padding:4px;text-align:center;">${v}</td><td style="padding:4px;text-align:right;">${totalPcs ? ((v / totalPcs) * 100).toFixed(1) : '0.0'}%</td></tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        <div>
          <div style="font-size:10.5px;font-weight:800;margin-bottom:4px;">CONSOLIDADO POR OPERAÇÃO (RATEIO FINANCEIRO)</div>
          <table style="width:100%;border-collapse:collapse;font-size:10px;">
            <thead><tr style="background:#1E293B;color:#FFFFFF;"><th style="padding:5px 8px;text-align:left;">Operação / Cliente</th><th style="padding:5px;text-align:center;">Estações</th><th style="padding:5px;text-align:right;">% Rateio</th>${showCost ? '<th style="padding:5px 8px;text-align:right;">Custo/Mês</th>' : ''}</tr></thead>
            <tbody>
              ${opSummaries.map(s => `
                <tr style="border-bottom:1px solid #E2E8F0;"><td style="padding:4px 8px;font-weight:700;">${escapeHTML(s.op)}</td><td style="padding:4px;text-align:center;">${s.totalPostos}</td><td style="padding:4px;text-align:right;">${s.sharePct.toFixed(1)}%</td>${showCost ? `<td style="padding:4px 8px;text-align:right;font-weight:700;">${formatBRL(s.monthlyCost)}</td>` : ''}</tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div style="border:1px solid #CBD5E1;border-radius:6px;padding:8px 10px;background:#F8FAFC;font-size:10px;color:#334155;">
        <strong>Resumo Geral (Portfólio SpeedMais):</strong> ${assets.length} postos ativos (${totalPcs} PCs físicos, ${totalMonitors} monitores externos), <strong>${headsets.length} headsets mapeados</strong> e <strong>${stockItems.length} equipamentos reserva em Estoque TI</strong> (${escapeHTML(stockSummaryStr)}).
      </div>

      ${fullListHtml}
    </div>
  `;
}

// ==================== EVENT LISTENERS ====================
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});
document.getElementById('sidebarLogoBtn').addEventListener('click', () => switchTab('dashboard'));
document.getElementById('mobileLogoBtn').addEventListener('click', () => switchTab('dashboard'));
document.getElementById('mobileMenuBtn').addEventListener('click', () => {
  document.getElementById('sidebar').classList.remove('-translate-x-full');
  document.getElementById('mobileOverlay').classList.remove('hidden');
});
document.getElementById('mobileOverlay').addEventListener('click', closeMobileSidebar);
document.getElementById('cardGoStock').addEventListener('click', () => switchTab('stock'));
document.getElementById('btnQuickImport').addEventListener('click', () => switchTab('import'));

document.getElementById('dashboardOpSelect').addEventListener('change', (e) => {
  activeDashboardOp = e.target.value;
  updateKPIs();
  updateCharts();
  renderOperationCardsAndFinanceTable();
});
document.getElementById('btnClearOpFilter').addEventListener('click', () => {
  activeDashboardOp = '';
  document.getElementById('dashboardOpSelect').value = '';
  updateKPIs();
  updateCharts();
  renderOperationCardsAndFinanceTable();
});
document.getElementById('btnJumpToFilteredInventory').addEventListener('click', () => {
  document.getElementById('filterOperation').value = activeDashboardOp;
  currentPage = 1;
  renderInventoryTable();
  switchTab('inventory');
});

document.getElementById('btnToggleFinanceSection').addEventListener('click', () => {
  const wrap = document.getElementById('financeDetailsWrapper');
  const chev = document.getElementById('financeSectionChevron');
  const lbl = document.getElementById('financeToggleLabel');
  const willOpen = wrap.classList.contains('hidden');
  wrap.classList.toggle('hidden');
  chev.style.transform = willOpen ? 'rotate(180deg)' : 'rotate(0deg)';
  if (lbl) lbl.textContent = willOpen ? 'Recolher dados' : 'Abrir dados';
});

document.getElementById('btnToggleFinanceCosts').addEventListener('click', () => {
  document.getElementById('financeCostPanel').classList.toggle('hidden');
});

document.getElementById('btnSaveContractCosts').addEventListener('click', () => {
  const costs = {
    CMTech: parseFloat(document.getElementById('costCMTech').value) || 0,
    Positivo: parseFloat(document.getElementById('costPositivo').value) || 0,
    Lenovo: parseFloat(document.getElementById('costLenovo').value) || 0,
    ByteOS: parseFloat(document.getElementById('costByteOS').value) || 0,
    Dell: parseFloat(document.getElementById('costDell').value) || 0
  };
  localStorage.setItem(CONTRACT_COSTS_KEY, JSON.stringify(costs));
  renderOperationCardsAndFinanceTable();
  showToast('Valores de contrato aplicados ao rateio!', 'success');
});

['filterSearch', 'filterOperation', 'filterArea', 'filterSector', 'filterPcBrand'].forEach(id => {
  const el = document.getElementById(id);
  el.addEventListener(id === 'filterSearch' ? 'input' : 'change', () => {
    currentPage = 1;
    renderInventoryTable();
  });
});
document.getElementById('btnPrevPage').addEventListener('click', () => {
  if (currentPage > 1) { currentPage--; renderInventoryTable(); }
});
document.getElementById('btnNextPage').addEventListener('click', () => {
  currentPage++; renderInventoryTable();
});

document.getElementById('stockSearch').addEventListener('input', renderStockTable);
document.getElementById('stockBrandFilter').addEventListener('change', renderStockTable);

['headsetSearch', 'headsetFilterArea', 'headsetFilterSector', 'headsetFilterStatus'].forEach(id => {
  const el = document.getElementById(id);
  if (el) {
    el.addEventListener(id === 'headsetSearch' ? 'input' : 'change', () => {
      headsetCurrentPage = 1;
      renderHeadsetsTable();
    });
  }
});
document.getElementById('btnHeadsetPrevPage').addEventListener('click', () => {
  if (headsetCurrentPage > 1) { headsetCurrentPage--; renderHeadsetsTable(); }
});
document.getElementById('btnHeadsetNextPage').addEventListener('click', () => {
  headsetCurrentPage++; renderHeadsetsTable();
});

document.getElementById('btnAddHeadset').addEventListener('click', () => openHeadsetModalBase({ title: 'Adicionar Novo Headset' }));
document.getElementById('btnExportHeadsetsCsv').addEventListener('click', exportHeadsetsCsv);

document.getElementById('btnHeadsetQuickAi').addEventListener('click', () => {
  const cmd = document.getElementById('headsetQuickAiInput').value.trim();
  document.getElementById('importDefaultSector').value = 'Headsets';
  if (cmd) {
    document.getElementById('importRawText').value = cmd;
    switchTab('import');
    document.getElementById('btnParseImport').click();
  } else {
    document.getElementById('importRawText').value = 'Call 1 PA 15 a PA 20 headset Intelbras THS 55 USB novo';
    switchTab('import');
    showToast('Digite seu comando de headsets e clique em "Analisar Comando".', 'info');
  }
});

document.getElementById('hsFieldSetor').addEventListener('input', (e) => {
  const val = e.target.value.trim();
  updateHeadsetPositionSuggestions(val);
  if (CALL_OPERATIONS[val]) document.getElementById('hsFieldArea').value = 'Operação';
  else if (/estoque/i.test(val)) document.getElementById('hsFieldArea').value = 'Estoque';
});

document.getElementById('closeHeadsetModal').addEventListener('click', closeHeadsetModalFn);
document.getElementById('cancelHeadsetModal').addEventListener('click', closeHeadsetModalFn);
document.getElementById('headsetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('editHeadsetId').value;
  const originArea = document.getElementById('hsFieldArea').value;
  const setor = document.getElementById('hsFieldSetor').value.trim();
  const posicao = document.getElementById('hsFieldPosicao').value.trim() || getNextHeadsetCode(0);
  const model = document.getElementById('hsFieldModel').value.trim();
  const conn = document.getElementById('hsFieldConn').value;
  const serial = document.getElementById('hsFieldSerial').value.trim();
  const condition = document.getElementById('hsFieldCondition').value;
  const status = document.getElementById('hsFieldStatus').value;
  const obs = document.getElementById('hsFieldObs').value.trim();
  const analyst = document.getElementById('hsFieldAnalyst').value.trim() || 'Lucas Andrade (TI)';
  const ticket = document.getElementById('hsFieldTicket').value.trim();

  const payload = {
    area: 'Headset',
    setor,
    posicao: encodeHeadsetPos(posicao),
    pc_marca: model,
    monitor_marca: conn,
    numero_serie: serial,
    mac_address: originArea,
    lote: condition,
    tipo: 'Headset',
    status,
    observacoes: obs
  };

  try {
    if (id) {
      const prev = headsets.find(h => String(h.id) === String(id));
      await persistUpdate(id, payload);
      await logHistory('Edição Headset', setor, posicao, `${prev?.pc_marca || '—'} (${prev?.monitor_marca || ''})`, `${model} (${conn} • ${status})`, analyst, ticket, obs);
      showToast('Headset atualizado com sucesso!', 'success');
    } else {
      const duplicate = headsets.find(h => h.setor.toLowerCase() === setor.toLowerCase() && decodeHeadsetPos(h.posicao).toLowerCase() === posicao.toLowerCase());
      if (duplicate) {
        await persistUpdate(duplicate.id, payload);
        await logHistory('Troca Headset', setor, posicao, `${duplicate.pc_marca} (${duplicate.monitor_marca})`, `${model} (${conn} • ${status})`, analyst, ticket, obs);
        showToast('Headset substituído na posição!', 'success');
      } else {
        await persistCreate(payload);
        await logHistory('Cadastro Headset', setor, posicao, 'Sem Headset', `${model} (${conn} • ${status})`, analyst, ticket, obs);
        showToast('Headset cadastrado com sucesso!', 'success');
      }
    }
    splitRecords();
    refreshAllUI();
    closeHeadsetModalFn();
  } catch (err) {
    showToast(`Erro ao salvar headset: ${err.message}`, 'error');
  }
});

document.getElementById('btnNewAsset').addEventListener('click', () => openNewAssetModal(false));
document.getElementById('btnAddStockItem').addEventListener('click', () => openNewAssetModal(true));
document.getElementById('closeAssetModal').addEventListener('click', closeAssetModalFn);
document.getElementById('cancelAssetModal').addEventListener('click', closeAssetModalFn);

document.getElementById('assetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('editAssetId').value;
  const payload = {
    area: document.getElementById('fieldArea').value,
    setor: document.getElementById('fieldSetor').value.trim(),
    posicao: document.getElementById('fieldPosicao').value.trim(),
    pc_marca: document.getElementById('fieldPc').value.trim(),
    monitor_marca: document.getElementById('fieldMonitor').value.trim(),
    numero_serie: document.getElementById('fieldSerial').value.trim().toUpperCase(),
    mac_address: document.getElementById('fieldMac').value.trim().toUpperCase(),
    lote: document.getElementById('fieldLote').value.trim() || 'Padrão',
    tipo: document.getElementById('fieldTipo').value.trim() || 'Operação',
    status: document.getElementById('fieldStatus').value,
    observacoes: document.getElementById('fieldObs').value.trim()
  };
  const analyst = document.getElementById('fieldAnalyst').value.trim() || 'Lucas Andrade (TI)';
  const ticket = document.getElementById('fieldTicket').value.trim();
  const reason = document.getElementById('fieldReason').value.trim();

  try {
    if (id) {
      const prev = allRecords.find(r => String(r.id) === String(id));
      await persistUpdate(id, payload);
      await logHistory('Edição / Troca', payload.setor, payload.posicao, `${prev?.pc_marca || '—'} / ${prev?.monitor_marca || '—'}`, `${payload.pc_marca} / ${payload.monitor_marca}`, analyst, ticket, reason);
      showToast('Registro atualizado com sucesso!', 'success');
    } else {
      await persistCreate(payload);
      await logHistory('Cadastro', payload.setor, payload.posicao, '—', `${payload.pc_marca} / ${payload.monitor_marca}`, analyst, ticket, reason);
      showToast('Nova máquina cadastrada!', 'success');
    }
    splitRecords();
    refreshAllUI();
    closeAssetModalFn();
  } catch (err) {
    showToast(`Erro ao salvar: ${err.message}`, 'error');
  }
});

document.getElementById('cancelDeleteBtn').addEventListener('click', closeDeleteModal);
document.getElementById('confirmDeleteBtn').addEventListener('click', async () => {
  if (!pendingDeleteId) return;
  const prev = allRecords.find(r => String(r.id) === String(pendingDeleteId));
  try {
    await persistDelete(pendingDeleteId);
    if (prev && isHeadsetRecord(prev)) {
      await logHistory('Exclusão Headset', prev.setor, decodeHeadsetPos(prev.posicao), `${prev.pc_marca} (${prev.monitor_marca || 'USB'})`, 'Headset removido');
    } else if (prev && !isNoteRecord(prev)) {
      await logHistory('Exclusão', prev.setor, prev.posicao, `${prev.pc_marca} / ${prev.monitor_marca}`, 'Removido');
    }
    splitRecords();
    refreshAllUI();
    closeDeleteModal();
    showToast(prev && isNoteRecord(prev) ? 'Anotação excluída.' : (prev && isHeadsetRecord(prev) ? 'Headset removido da posição.' : 'Registro excluído.'), 'info');
  } catch (err) {
    showToast(`Erro ao excluir: ${err.message}`, 'error');
  }
});

document.getElementById('closeAllocModal').addEventListener('click', closeAllocModalFn);
document.getElementById('cancelAllocModal').addEventListener('click', closeAllocModalFn);
document.getElementById('allocForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const stockId = document.getElementById('allocStockId').value;
  const stockItem = stockItems.find(s => String(s.id) === String(stockId));
  if (!stockItem) return;

  const targetSetor = normalizeKnownSector(document.getElementById('allocTargetSetor').value.trim());
  const targetPos = normalizePositionLabel(document.getElementById('allocTargetPosicao').value.trim(), targetSetor);
  const analyst = document.getElementById('allocAnalyst').value.trim() || 'Lucas Andrade (TI)';
  const ticket = document.getElementById('allocTicket').value.trim();

  try {
    const existingTarget = assets.find(a => a.setor.toLowerCase() === targetSetor.toLowerCase() && a.posicao.toLowerCase() === targetPos.toLowerCase());
    if (existingTarget) {
      const prevLabel = `${existingTarget.pc_marca} / ${existingTarget.monitor_marca}`;
      await persistUpdate(existingTarget.id, {
        pc_marca: stockItem.pc_marca,
        numero_serie: stockItem.numero_serie || existingTarget.numero_serie || '',
        mac_address: stockItem.mac_address || existingTarget.mac_address || ''
      });
      await persistDelete(stockItem.id);
      await logHistory('Alocação Estoque', targetSetor, targetPos, prevLabel, `${stockItem.pc_marca} (vindo de ${stockItem.posicao})`, analyst, ticket);
    } else {
      const newArea = CALL_OPERATIONS[targetSetor] ? 'Operação' : 'Administrativo';
      await persistUpdate(stockItem.id, {
        area: newArea,
        setor: targetSetor,
        posicao: targetPos,
        lote: 'Alocado Estoque',
        tipo: newArea,
        status: 'Mapeado'
      });
      await logHistory('Alocação Estoque', targetSetor, targetPos, `Estoque (${stockItem.posicao})`, `${stockItem.pc_marca} / ${stockItem.monitor_marca}`, analyst, ticket);
    }
    splitRecords();
    refreshAllUI();
    closeAllocModalFn();
    showToast(`Equipamento alocado em ${targetSetor} • ${targetPos}!`, 'success');
  } catch (err) {
    showToast(`Erro na alocação: ${err.message}`, 'error');
  }
});

document.querySelectorAll('.note-color-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    selectedNoteColor = btn.dataset.color || 'default';
    document.querySelectorAll('.note-color-btn').forEach(b => {
      b.classList.toggle('border-white', b === btn);
      b.classList.toggle('border-transparent', b !== btn);
    });
  });
});

document.getElementById('notesSearch').addEventListener('input', renderNotesView);

document.getElementById('quickNoteForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const tech = document.getElementById('noteTechInput').value.trim();
  const title = document.getElementById('noteTitleInput').value.trim();
  const tag = document.getElementById('noteTagInput').value.trim() || 'Geral';
  const body = document.getElementById('noteBodyInput').value.trim();
  const pinned = document.getElementById('notePinInput').checked ? '1' : '0';

  if (!tech || !title || !body) return;
  try {
    await persistCreate({
      area: 'Anotacao',
      setor: tech,
      posicao: title,
      pc_marca: selectedNoteColor,
      monitor_marca: pinned,
      numero_serie: new Date().toISOString(),
      mac_address: '',
      lote: tag,
      tipo: 'Keep TI',
      status: 'Nota',
      observacoes: body
    });
    splitRecords();
    activeNoteFolder = tech;
    refreshAllUI();
    document.getElementById('noteTitleInput').value = '';
    document.getElementById('noteTagInput').value = '';
    document.getElementById('noteBodyInput').value = '';
    document.getElementById('notePinInput').checked = false;
    showToast(`Anotação salva na pasta "${tech}"!`, 'success');
  } catch (err) {
    showToast(`Erro ao salvar anotação: ${err.message}`, 'error');
  }
});

document.getElementById('closeNoteEditModal').addEventListener('click', closeNoteEditModalFn);
document.getElementById('cancelNoteEditModal').addEventListener('click', closeNoteEditModalFn);
document.getElementById('noteEditForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('editNoteId').value;
  try {
    await persistUpdate(id, {
      setor: document.getElementById('editNoteTech').value.trim(),
      lote: document.getElementById('editNoteTag').value.trim() || 'Geral',
      posicao: document.getElementById('editNoteTitle').value.trim(),
      observacoes: document.getElementById('editNoteBody').value.trim(),
      monitor_marca: document.getElementById('editNotePin').checked ? '1' : '0',
      pc_marca: document.getElementById('editNoteColor').value,
      numero_serie: new Date().toISOString()
    });
    splitRecords();
    refreshAllUI();
    closeNoteEditModalFn();
    showToast('Anotação atualizada!', 'success');
  } catch (err) {
    showToast(`Erro ao atualizar anotação: ${err.message}`, 'error');
  }
});

document.getElementById('btnApplyHistoryTable').addEventListener('click', async () => {
  const tbl = document.getElementById('customHistoryTableInput').value.trim();
  if (!tbl) return;
  localStorage.setItem(CUSTOM_HIST_TABLE_KEY, tbl);
  activeHistoryTable = tbl;
  await loadAllData();
  showToast(`Tabela de histórico "${tbl}" atualizada!`, 'info');
});

const geminiKeyInput = document.getElementById('geminiApiKey');
if (geminiKeyInput) {
  geminiKeyInput.value = localStorage.getItem(GEMINI_KEY_STORAGE) || DEFAULT_GEMINI_API_KEY;
  geminiKeyInput.addEventListener('change', () => {
    const val = geminiKeyInput.value.trim();
    if (val) localStorage.setItem(GEMINI_KEY_STORAGE, val);
    else localStorage.removeItem(GEMINI_KEY_STORAGE);
  });
}

document.querySelectorAll('.import-example-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.getElementById('importRawText').value = btn.dataset.example;
  });
});

document.getElementById('btnParseImport').addEventListener('click', async () => {
  const raw = document.getElementById('importRawText').value.trim();
  if (!raw) return showToast('Digite ou cole algum texto primeiro.', 'error');
  const def = document.getElementById('importDefaultSector').value;
  const btn = document.getElementById('btnParseImport');
  const originalText = btn.textContent;

  btn.disabled = true;
  btn.textContent = '⏳ Analisando...';

  try {
    const hasKey = Boolean(getGeminiApiKey());
    if (hasKey) {
      const geminiResult = await callGeminiStructuredParse(raw, def);
      if (geminiResult.rows && geminiResult.rows.length > 0) {
        renderImportPreview(geminiResult.rows, geminiResult);
        showToast('Análise concluída via Gemini AI!', 'success');
        return;
      }
    }
    const localRows = parseImportLocal(raw, def);
    renderImportPreview(localRows, {
      engine: 'local',
      summary: hasKey
        ? 'Interpretado pelo motor local.'
        : 'Interpretado instantaneamente pelo motor inteligente local (sem necessidade de chave API).'
    });
  } catch (err) {
    const localRows = parseImportLocal(raw, def);
    renderImportPreview(localRows, {
      engine: 'local',
      summary: 'API Gemini indisponível ou chave inválida — prévia gerada pelo motor local.'
    });
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
});

document.getElementById('chkImportAll').addEventListener('change', (e) => {
  document.querySelectorAll('.chk-import-row').forEach(chk => { chk.checked = e.target.checked; });
});

document.getElementById('btnCancelImport').addEventListener('click', () => {
  document.getElementById('importPreviewBox').classList.add('hidden');
  pendingImportRows = [];
});

document.getElementById('btnCommitImport').addEventListener('click', async () => {
  const selectedIdxs = [...document.querySelectorAll('.chk-import-row:checked')].map(c => parseInt(c.dataset.idx, 10));
  if (!selectedIdxs.length) return showToast('Selecione ao menos 1 item para salvar.', 'error');

  const analyst = document.getElementById('importAnalyst').value.trim() || 'Lucas Andrade (TI)';
  const ticket = document.getElementById('importTicket').value.trim();

  let count = 0;
  for (const idx of selectedIdxs) {
    const r = pendingImportRows[idx];
    if (!r) continue;
    const payload = {
      area: r.area,
      setor: r.setor,
      posicao: r.posicao,
      pc_marca: r.pc_marca,
      monitor_marca: r.monitor_marca,
      lote: r.lote,
      tipo: r.tipo,
      status: r.status,
      numero_serie: r.numero_serie || '',
      mac_address: r.mac_address || '',
      observacoes: r.observacoes || ''
    };
    if ((r.opType === 'update' || r.opType === 'headset_update') && r.existingId) {
      await persistUpdate(r.existingId, payload);
      await logHistory(r.opType === 'headset_update' ? 'Atualização Headset IA' : 'Importação IA', r.setor, decodeHeadsetPos(r.posicao), r.beforeText, `${r.pc_marca} / ${r.monitor_marca}`, analyst, ticket);
    } else {
      await persistCreate(payload);
      const actionLabel = r.opType === 'headset_new' ? 'Cadastro Headset IA' : (r.opType === 'stock' ? 'Entrada Estoque IA' : 'Importação IA');
      await logHistory(actionLabel, r.setor, decodeHeadsetPos(r.posicao), '—', `${r.pc_marca} / ${r.monitor_marca}`, analyst, ticket);
    }
    count++;
  }

  splitRecords();
  refreshAllUI();
  document.getElementById('importPreviewBox').classList.add('hidden');
  document.getElementById('importRawText').value = '';
  pendingImportRows = [];
  showToast(`${count} registro(s) salvos com sucesso!`, 'success');
});

// CSV & Demo Sandbox Reset
document.getElementById('btnExportCsv').addEventListener('click', exportCsvFile);
document.getElementById('btnResetDemo').addEventListener('click', () => {
  allRecords = generateFictionalDemoData();
  historyLogs = generateFictionalHistory();
  saveLocalCache();
  splitRecords();
  refreshAllUI();
  showToast('Base fictícia de demonstração restaurada com sucesso!', 'info');
});

// PDF Modal
const pdfOptionsModal = document.getElementById('pdfOptionsModal');
const openPdfModal = (presetMode = 'general') => {
  const radio = document.querySelector(`input[name="pdfMode"][value="${presetMode}"]`);
  if (radio) radio.checked = true;
  pdfOptionsModal.classList.remove('hidden');
  pdfOptionsModal.classList.add('flex');
};
const closePdfModal = () => { pdfOptionsModal.classList.add('hidden'); pdfOptionsModal.classList.remove('flex'); };
document.getElementById('btnExportPdf').addEventListener('click', () => openPdfModal('general'));
document.getElementById('btnHeaderExportPdf').addEventListener('click', () => openPdfModal('general'));
document.getElementById('btnMobilePdf').addEventListener('click', () => openPdfModal('general'));
document.getElementById('closePdfModal').addEventListener('click', closePdfModal);
document.getElementById('cancelPdfModal').addEventListener('click', closePdfModal);
document.getElementById('btnConfirmGeneratePdf').addEventListener('click', () => {
  const author = document.getElementById('pdfAuthorInput').value.trim() || 'Equipe TI — SpeedMais';
  const mode = document.querySelector('input[name="pdfMode"]:checked')?.value || 'general';
  document.getElementById('printReportArea').innerHTML = buildExecutivePdfHtml(author, mode);
  closePdfModal();
  setTimeout(() => window.print(), 150);
});

// Portfolio README Modal
const portfolioReadmeModal = document.getElementById('portfolioReadmeModal');
const closeReadmeModalFn = () => { portfolioReadmeModal.classList.add('hidden'); portfolioReadmeModal.classList.remove('flex'); };
document.getElementById('btnOpenReadmeModal').addEventListener('click', () => {
  portfolioReadmeModal.classList.remove('hidden');
  portfolioReadmeModal.classList.add('flex');
  closeMobileSidebar();
});
document.getElementById('closeReadmeModal').addEventListener('click', closeReadmeModalFn);

// Supabase Config Modal
const sbModal = document.getElementById('supabaseConfigModal');
const closeSbModal = () => { sbModal.classList.add('hidden'); sbModal.classList.remove('flex'); };
document.getElementById('btnOpenSupabaseConfig').addEventListener('click', () => {
  const creds = getSupabaseCreds();
  document.getElementById('cfgSbUrl').value = creds.url;
  document.getElementById('cfgSbKey').value = creds.key;
  sbModal.classList.remove('hidden');
  sbModal.classList.add('flex');
});
document.getElementById('closeSupabaseConfigModal').addEventListener('click', closeSbModal);
document.getElementById('cancelSupabaseConfigModal').addEventListener('click', closeSbModal);
document.getElementById('btnClearSupabaseConfig').addEventListener('click', () => {
  localStorage.removeItem('speedmais_portfolio_sb_url');
  localStorage.removeItem('speedmais_portfolio_sb_key');
  closeSbModal();
  loadAllData();
  showToast('Modo Portfólio (Sandbox Local) ativado.', 'info');
});
document.getElementById('supabaseConfigForm').addEventListener('submit', (e) => {
  e.preventDefault();
  localStorage.setItem('speedmais_portfolio_sb_url', document.getElementById('cfgSbUrl').value.trim());
  localStorage.setItem('speedmais_portfolio_sb_key', document.getElementById('cfgSbKey').value.trim());
  closeSbModal();
  loadAllData();
});
document.getElementById('btnRetryConnection').addEventListener('click', loadAllData);

// Delegated Click Handlers
document.addEventListener('click', (e) => {
  const pdfTrigger = e.target.closest('[data-open-pdf]');
  if (pdfTrigger) {
    openPdfModal(pdfTrigger.dataset.openPdf || 'general');
    return;
  }

  const actionEl = e.target.closest('[data-action]');
  if (actionEl) {
    const action = actionEl.dataset.action;
    const id = actionEl.dataset.id;
    if (action === 'edit-asset') window.openEditAssetModal(id);
    else if (action === 'delete-record') window.openDeleteModal(id);
    else if (action === 'alloc-stock') window.openAllocModal(id);
    else if (action === 'edit-headset') window.openEditHeadsetModal(id);
    else if (action === 'link-headset') {
      window.openNewHeadsetForSlot(actionEl.dataset.area, actionEl.dataset.setor, actionEl.dataset.posicao);
    } else if (action === 'pin-note') window.togglePinNote(id);
    else if (action === 'send-note-ai') window.sendNoteToAiImport(id);
    else if (action === 'edit-note') window.openEditNoteModal(id);
    return;
  }

  const folderEl = e.target.closest('[data-folder]');
  if (folderEl) {
    window.selectNoteFolder(folderEl.dataset.folder);
    return;
  }

  const opEl = e.target.closest('[data-op]');
  if (opEl) {
    window.selectDashboardOperation(opEl.dataset.op);
  }
});

// ==================== BOOT ====================
function startApp() {
  try {
    loadAllData();
  } catch (err) {
    console.error('Erro ao iniciar aplicativo:', err);
    showToast('Erro ao inicializar o painel. Tente recarregar.', 'error');
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', startApp);
} else {
  startApp();
}