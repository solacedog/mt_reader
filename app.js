/* 维修提示速查 · 离线加密 PWA（所有维修资料仅加密保存在本机 IndexedDB，不上传云端） */
(() => {
  'use strict';

  const DB_NAME = 'mt_reader_v1';
  const DB_VER = 1;
  const MAGIC = 'MTPACK01';
  const WATERMARK_LINE1 = '体验版 · 文件版权属于公司';
  const WATERMARK_LINE2 = '未经允许不得转发';
  const DISCLAIMER_LINE1 = '体验版，文件版权属于公司，未经允许不得转发（不支持下载）';
  const DISCLAIMER_LINE2 = '本提示仅供参考，实际施工与航材件号请以现行有效 AMM / IPC / FIM 手册为准。';

  const FLEETS = [
    { id: '737NG', label: '737NG', engine: 'CFM56-7B', cls: 'fleet-737NG' },
    { id: '737MAX', label: '737MAX', engine: 'LEAP-1B', cls: 'fleet-737MAX' },
    { id: '787', label: '787', engine: 'GEnx-1B', cls: 'fleet-787' },
    { id: 'A320s', label: 'A320s', engine: 'LEAP-1A / CFM56 / V2500', cls: 'fleet-A320s' },
  ];

  const ATA_NAMES = {
    '21': '空调', '24': '电源', '26': '防火', '28': '燃油系统', '29': '液压',
    '30': '防冰', '32': '起落架', '36': '气源', '49': 'APU', '70': '标准施工',
    '71': '动力装置', '72': '发动机', '73': '燃油控制', '74': '点火', '75': '空气',
    '76': '操纵', '77': '指示', '78': '排气', '79': '滑油', '80': '起动',
  };

  const SYNONYM_GROUPS = [
    ['孔探', 'bsi', 'borescope', '内窥镜'],
    ['碳封严', '封严', 'carbon seal', 'seal'],
    ['燃油喷嘴', '喷嘴', '油嘴', 'nozzle', 'fuel nozzle'],
    ['起动机', '启动机', 'starter'],
    ['起动活门', '启动活门', 'sav', 'starter air valve'],
    ['滑油', '机油', 'oil', 'lube', '润滑'],
    ['滑油泵', '润滑组件', 'lube unit', 'lubrication'],
    ['燃油泵', '主燃油泵', 'fuel pump', 'mfp'],
    ['热交换器', '冷却器', 'fohe', 'heat exchanger', 'cooler'],
    ['吊装', '换发', '装发', '拆发', '吊具', 'engine change'],
    ['风扇叶片', '叶片', 'fan blade', 'blade'],
    ['尾喷', '尾锥', '排气', 'exhaust', 'cvt'],
    ['点火电嘴', '电嘴', 'igniter', 'ignition'],
    ['磁堵', 'mcd', 'chip detector'],
    ['作动筒', 'actuator'],
    ['活门', 'valve'],
    ['传感器', 'sensor', 'transmitter'],
    ['防冰', 'bai', 'anti-ice'],
    ['空调', 'pack', 'air conditioning'],
    ['液压', 'edp', 'hydraulic'],
    ['电源', '发电机', 'idg', 'vfsg', 'generator'],
    ['齿轮箱', '减速齿轮箱', 'agb', 'tgb', 'gearbox'],
    ['燃油计量', 'fmu', 'hmu'],
    ['油气分离器', 'aos'],
    ['配平钉', '配平', 'trim balance'],
    ['间隙', 'hptacc', 'lptacc'],
    ['放气', 'tbv', 'vbv', 'vsv'],
    ['整流罩', '整流板', 'ogv', 'fairing', 'cowl'],
    ['衬套', 'bushing'],
    ['渗漏', '漏油', 'leak'],
    ['运输架', '升降架', '托架', '牛腿', 'stand'],
  ];

  const FLEET_ALIAS = {
    '737ng': '737NG', 'ng': '737NG', 'cfm56': '737NG',
    '737max': '737MAX', 'max': '737MAX', 'leap1b': '737MAX',
    '787': '787', 'genx': '787',
    '320': 'A320s', 'a320': 'A320s', 'a320s': 'A320s', '321': 'A320s', 'a321': 'A320s', '319': 'A320s',
  };

  const HOT_TAGS = ['碳封严', '燃油喷嘴', '孔探', 'TGB', 'AGB', '起动机', 'HPTACC', 'EDP', 'VSV', '吊装', 'FMU', '热交换器'];

  // 全局运行状态
  const state = {
    db: null,
    meta: null,       // IndexedDB 中存储的加密包元数据
    key: null,        // 解锁后的 CryptoKey（仅内存或不可导出保存）
    header: null,     // 解密后的索引 header（仅内存）
    docsById: new Map(),
    docsByNo: new Map(),
    prefs: loadPrefs(),
    lastSearch: '',
    searchModel: 'ALL',
    objectUrls: [],   // 当前文章创建的 blob URLs，切页时释放
    imgObserver: null,
    viewerImgs: [],
    viewerIdx: 0,
    findState: { q: '', nodes: [], idx: -1 },
  };

  const $app = document.getElementById('app');
  const $tabbar = document.getElementById('tabbar');
  const $wm = document.getElementById('wm');
  const $viewer = document.getElementById('viewer');
  const $toast = document.getElementById('toast');
  const $filepick = document.getElementById('filepick');

  // ---------------------------------------------------------------- 工具函数
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtSize(bytes) {
    if (!bytes) return '0 B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  }

  function toast(msg, ms = 2200) {
    $toast.textContent = msg;
    $toast.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { $toast.hidden = true; }, ms);
  }

  function normCode(s) {
    return String(s || '').toLowerCase().replace(/[\s\-_–—/]+/g, '');
  }

  function ataLabel(code) {
    if (!code || code === '00') return '其他';
    return ATA_NAMES[code] ? `ATA ${code} ${ATA_NAMES[code]}` : `ATA ${code}`;
  }

  function loadPrefs() {
    const def = { theme: 'auto', font: 16.5, rememberKey: true, favs: [], recent: [], searchHist: [] };
    try {
      const raw = JSON.parse(localStorage.getItem('mt_prefs_v1') || '{}');
      return { ...def, ...raw };
    } catch { return def; }
  }

  function savePrefs() {
    try { localStorage.setItem('mt_prefs_v1', JSON.stringify(state.prefs)); } catch {}
  }

  function applyAppearance() {
    const root = document.documentElement;
    if (state.prefs.theme === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', state.prefs.theme);
    root.style.setProperty('--font-size', state.prefs.font + 'px');
    updateWatermark();
  }

  function isDarkNow() {
    if (state.prefs.theme === 'dark') return true;
    if (state.prefs.theme === 'light') return false;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function updateWatermark() {
    const dark = isDarkNow();
    const fill = dark ? 'rgba(255,255,255,0.068)' : 'rgba(0,0,0,0.062)';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="210">` +
      `<g transform="translate(150,105) rotate(-26)" text-anchor="middle" font-family="-apple-system,PingFang SC,sans-serif" fill="${fill}">` +
      `<text y="-6" font-size="13" font-weight="600">${WATERMARK_LINE1}</text>` +
      `<text y="13" font-size="12">${WATERMARK_LINE2}</text>` +
      `</g></svg>`;
    $wm.style.backgroundImage = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  // ---------------------------------------------------------------- IndexedDB
  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs');
        if (!db.objectStoreNames.contains('imgs')) db.createObjectStore('imgs');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function idbGet(store, key) {
    return new Promise((resolve, reject) => {
      const tx = state.db.transaction(store, 'readonly');
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function idbPut(store, key, val) {
    return new Promise((resolve, reject) => {
      const tx = state.db.transaction(store, 'readwrite');
      tx.objectStore(store).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function idbDel(store, key) {
    return new Promise((resolve, reject) => {
      const tx = state.db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function idbClearAll() {
    return new Promise((resolve, reject) => {
      const tx = state.db.transaction(['meta', 'docs', 'imgs'], 'readwrite');
      tx.objectStore('meta').clear();
      tx.objectStore('docs').clear();
      tx.objectStore('imgs').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // ---------------------------------------------------------------- Web Crypto
  async function deriveKey(password, saltBytes, iter) {
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: iter, hash: 'SHA-256' },
      base,
      { name: 'AES-CBC', length: 256 },
      false, // 不可导出，提升本机存储安全性
      ['decrypt']
    );
  }

  async function decryptBytes(key, iv, ct) {
    const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, ct);
    return new Uint8Array(plain);
  }

  async function decryptHeader(key, meta) {
    const plain = await decryptBytes(key, meta.hiv, meta.hct);
    const obj = JSON.parse(new TextDecoder('utf-8').decode(plain));
    if (!obj || obj.format !== 'mtpack' || !Array.isArray(obj.docs)) {
      throw new Error('BAD_PACK');
    }
    return obj;
  }

  function indexHeader(header) {
    state.header = header;
    state.docsById = new Map();
    state.docsByNo = new Map();
    for (const d of header.docs) {
      // 预计算小写和规范化字段，搜索毫秒级响应
      d._titleL = (d.title || '').toLowerCase();
      d._noL = (d.no || '').toLowerCase();
      d._noN = normCode(d.no);
      d._textL = (d.text || '').toLowerCase();
      d._textN = normCode(d.text);
      d._refsL = (d.refs || []).join(' ').toLowerCase();
      d._refsN = normCode(d._refsL);
      d._modelL = (d.model || '').toLowerCase();
      state.docsById.set(d.id, d);
      state.docsByNo.set(d.no, d);
    }
  }

  async function saveRememberedKey(key) {
    if (!state.prefs.rememberKey) return;
    try { await idbPut('meta', 'savedKey', key); } catch {}
  }

  async function clearRememberedKey() {
    try { await idbDel('meta', 'savedKey'); } catch {}
  }

  // ---------------------------------------------------------------- 导入/替换速查包（分段切片读取，低内存，密码秒验）
  async function importPackFile(file, password, onProgress) {
    onProgress(5, '正在读取文件头…');
    if (file.size < 64) throw new Error('文件格式无效或已损坏');
    const headBuf = await file.slice(0, 48).arrayBuffer();
    const view = new DataView(headBuf);
    const magic = new TextDecoder().decode(new Uint8Array(headBuf, 0, 8));
    if (magic !== MAGIC) throw new Error('不是有效的维修提示速查包 (.mtpack)');

    const salt = new Uint8Array(headBuf.slice(8, 24));
    const iter = view.getUint32(24, true);
    const hiv = new Uint8Array(headBuf.slice(28, 44));
    const hlen = view.getUint32(44, true);
    const dataStart = 48 + hlen;
    if (dataStart > file.size) throw new Error('速查包头部损坏');
    const hct = await file.slice(48, dataStart).arrayBuffer();

    onProgress(15, '正在验证密码…');
    const key = await deriveKey(password, salt, iter);
    let header;
    try {
      header = await decryptHeader(key, { hiv, hct });
    } catch {
      throw new Error('密码不正确，请重试');
    }

    // 与旧包比对变化（年度更新时展示新增/修订/移除统计）
    let diff = null;
    if (state.header && Array.isArray(state.header.docs)) {
      const oldMap = new Map(state.header.docs.map(d => [d.no, d.hash]));
      const newMap = new Map(header.docs.map(d => [d.no, d.hash]));
      let added = 0, updated = 0, removed = 0;
      for (const [no, h] of newMap) {
        if (!oldMap.has(no)) added++;
        else if (oldMap.get(no) !== h) updated++;
      }
      for (const no of oldMap.keys()) {
        if (!newMap.has(no)) removed++;
      }
      diff = { added, updated, removed };
    }

    // 分批切片读取并写入加密数据到 IndexedDB（先清旧包再写新包，保证整体替换无残留）
    onProgress(22, '正在清理旧资料…');
    await new Promise((resolve, reject) => {
      const tx = state.db.transaction(['docs', 'imgs'], 'readwrite');
      tx.objectStore('docs').clear();
      tx.objectStore('imgs').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const docs = header.docs;
    const imgEntries = Object.entries(header.images || {});
    const total = docs.length + imgEntries.length;
    let done = 0;

    // 写入加密文章 HTML
    const DOC_BATCH = 24;
    for (let i = 0; i < docs.length; i += DOC_BATCH) {
      const slice = docs.slice(i, i + DOC_BATCH);
      const bufs = await Promise.all(slice.map(d => {
        const [off, len] = d.h;
        return file.slice(dataStart + off, dataStart + off + len).arrayBuffer();
      }));
      await new Promise((resolve, reject) => {
        const tx = state.db.transaction('docs', 'readwrite');
        const st = tx.objectStore('docs');
        slice.forEach((d, idx) => {
          st.put({ iv: b64ToBytes(d.h[2]), ct: bufs[idx] }, d.id);
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      done += slice.length;
      onProgress(22 + Math.round((done / Math.max(1, total)) * 74), `正在加密存储正文 (${done}/${docs.length})…`);
    }

    // 写入加密图片
    const IMG_BATCH = 20;
    for (let i = 0; i < imgEntries.length; i += IMG_BATCH) {
      const slice = imgEntries.slice(i, i + IMG_BATCH);
      const bufs = await Promise.all(slice.map(([, info]) => {
        const [off, len] = info;
        return file.slice(dataStart + off, dataStart + off + len).arrayBuffer();
      }));
      await new Promise((resolve, reject) => {
        const tx = state.db.transaction('imgs', 'readwrite');
        const st = tx.objectStore('imgs');
        slice.forEach(([k, info], idx) => {
          st.put({ iv: b64ToBytes(info[2]), ct: bufs[idx], mime: info[3] || 'image/jpeg' }, k);
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      done += slice.length;
      onProgress(22 + Math.round((done / Math.max(1, total)) * 74), `正在加密存储图片 (${done - docs.length}/${imgEntries.length})…`);
    }

    onProgress(98, '完成收尾…');
    const counts = {};
    for (const d of docs) counts[d.model] = (counts[d.model] || 0) + 1;
    const meta = {
      salt, iter, hiv, hct,
      name: header.name || '维修提示',
      built: header.built || '',
      summary: header.summary || '',
      filename: file.name,
      size: file.size,
      docCount: docs.length,
      imgCount: imgEntries.length,
      counts,
      importedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      diff,
    };
    await idbPut('meta', 'pack', meta);
    state.meta = meta;
    state.key = key;
    indexHeader(header);
    await saveRememberedKey(key);
    if (navigator.storage && navigator.storage.persist) {
      try { await navigator.storage.persist(); } catch {}
    }
    onProgress(100, '导入完成！');
    return diff;
  }

  // ---------------------------------------------------------------- 智能模糊搜索
  function expandTerms(word) {
    const w = word.toLowerCase();
    const out = new Set([w]);
    for (const grp of SYNONYM_GROUPS) {
      if (grp.some(g => g === w || (w.length >= 2 && (g.includes(w) || w.includes(g))))) {
        for (const g of grp) out.add(g);
      }
    }
    return [...out];
  }

  function searchDocs(rawQuery, modelFilter = 'ALL') {
    if (!state.header) return [];
    const tokens = rawQuery.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];

    // 允许用户在搜索词里直接带机型（如 "787 碳封严" / "MAX 喷嘴"）
    let implicitModel = null;
    const terms = [];
    for (const tk of tokens) {
      const m = FLEET_ALIAS[normCode(tk)];
      if (m && modelFilter === 'ALL' && tokens.length > 1 && !implicitModel) {
        implicitModel = m;
      } else {
        terms.push(tk);
      }
    }
    if (!terms.length && implicitModel) {
      return state.header.docs
        .filter(d => d.model === implicitModel)
        .map(d => ({ doc: d, score: 100, hitWord: '', snippet: '' }));
    }

    const activeModel = modelFilter !== 'ALL' ? modelFilter : implicitModel;
    const expanded = terms.map(t => ({
      raw: t,
      low: t.toLowerCase(),
      norm: normCode(t),
      syns: expandTerms(t),
    }));

    const results = [];
    for (const d of state.header.docs) {
      if (activeModel && d.model !== activeModel) continue;
      let score = 0;
      let ok = true;
      let bestHit = '';
      let bodyHitPos = -1;
      let bodyHitLen = 0;

      for (const item of expanded) {
        let termScore = 0;
        if (d._noL.includes(item.low) || (item.norm.length >= 3 && d._noN.includes(item.norm))) {
          termScore = Math.max(termScore, 120);
          bestHit = bestHit || item.low;
        }
        if (d._titleL.includes(item.low)) {
          termScore = Math.max(termScore, 100);
          bestHit = bestHit || item.low;
        }
        if (d._refsL.includes(item.low) || (item.norm.length >= 4 && d._refsN.includes(item.norm))) {
          termScore = Math.max(termScore, 90);
          bestHit = bestHit || item.low;
        }
        if (d.ata === item.low || ('ata' + d.ata) === item.norm) {
          termScore = Math.max(termScore, 80);
        }
        const p = d._textL.indexOf(item.low);
        if (p >= 0) {
          termScore = Math.max(termScore, 50);
          if (bodyHitPos < 0) { bodyHitPos = p; bodyHitLen = item.low.length; bestHit = bestHit || item.low; }
        } else if (item.norm.length >= 4 && d._textN.includes(item.norm)) {
          termScore = Math.max(termScore, 45);
        }

        // 同义词扩展匹配
        if (termScore === 0) {
          for (const syn of item.syns) {
            if (syn === item.low) continue;
            if (d._titleL.includes(syn)) {
              termScore = Math.max(termScore, 65);
              bestHit = bestHit || syn;
              break;
            }
            const ps = d._textL.indexOf(syn);
            if (ps >= 0) {
              termScore = Math.max(termScore, 30);
              if (bodyHitPos < 0) { bodyHitPos = ps; bodyHitLen = syn.length; bestHit = bestHit || syn; }
              break;
            }
          }
        }

        // 中文字符级模糊容错（如输入“燃油嘴”可命中“燃油喷嘴”）
        if (termScore === 0 && item.low.length >= 2 && /[\u4e00-\u9fa5]/.test(item.low)) {
          const chars = [...item.low];
          const inTitle = chars.every(c => d._titleL.includes(c));
          if (inTitle) {
            termScore = 40;
          } else {
            // 仅要求所有字在正文里出现且至少2字连续或紧密
            if (chars.length <= 5 && chars.every(c => d._textL.includes(c))) {
              const p0 = d._textL.indexOf(chars[0]);
              const win = d._textL.slice(p0, p0 + 40);
              if (chars.every(c => win.includes(c))) {
                termScore = 20;
                if (bodyHitPos < 0) { bodyHitPos = p0; bodyHitLen = 2; }
              }
            }
          }
        }

        if (termScore === 0) { ok = false; break; }
        score += termScore;
      }

      if (ok) {
        let snippet = '';
        if (bodyHitPos >= 0 && d.text) {
          const start = Math.max(0, bodyHitPos - 28);
          const end = Math.min(d.text.length, bodyHitPos + bodyHitLen + 62);
          snippet = (start > 0 ? '…' : '') + d.text.slice(start, end).replace(/\s+/g, ' ') + (end < d.text.length ? '…' : '');
        }
        results.push({ doc: d, score, hitWord: bestHit, snippet });
      }
    }

    results.sort((a, b) => b.score - a.score || a.doc.no.localeCompare(b.doc.no));
    return results;
  }

  function highlightText(text, words) {
    let out = esc(text);
    const list = [...new Set(words.filter(w => w && w.length >= 1))].sort((a, b) => b.length - a.length);
    if (!list.length) return out;
    const re = new RegExp('(' + list.map(w => esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
    return out.replace(re, '<mark>$1</mark>');
  }

  // ---------------------------------------------------------------- 页面释放
  function cleanupArticle() {
    if (state.imgObserver) { state.imgObserver.disconnect(); state.imgObserver = null; }
    for (const u of state.objectUrls) URL.revokeObjectURL(u);
    state.objectUrls = [];
    state.viewerImgs = [];
    state.findState = { q: '', nodes: [], idx: -1 };
  }

  // ---------------------------------------------------------------- 渲染辅助
  function setTab(active) {
    if (!active) {
      $tabbar.hidden = true;
      $app.classList.add('no-tab');
      return;
    }
    $tabbar.hidden = false;
    $app.classList.remove('no-tab');
    for (const a of $tabbar.querySelectorAll('a')) {
      a.classList.toggle('active', a.dataset.tab === active);
    }
  }

  function docCardHTML(d, { snippet = '', hlWords = [], fromQuery = '' } = {}) {
    const rev = d.roles && (d.roles['修订'] || d.roles['编写']);
    const revText = rev && rev.date ? `${d.roles['修订'] ? '修订' : '编写'} ${rev.date}` : '';
    const isFav = state.prefs.favs.includes(d.no);
    const titleHtml = hlWords.length ? highlightText(d.title, hlWords) : esc(d.title);
    const noHtml = hlWords.length ? highlightText(d.no, hlWords) : esc(d.no);
    const refs = (d.refs || []).slice(0, 2).map(r => `<span class="amm-tag">${esc(r)}</span>`).join('');
    const href = `#/doc/${encodeURIComponent(d.id)}` + (fromQuery ? `?q=${encodeURIComponent(fromQuery)}` : '');
    return `
      <a class="doc-card" href="${href}">
        <div class="doc-card-top">
          <span class="badge badge-${esc(d.model)}">${esc(d.model)}</span>
          <span class="badge badge-ata">${esc(ataLabel(d.ata))}</span>
          <span class="badge-no">${noHtml}</span>
          ${isFav ? '<span style="margin-left:auto;color:#f5a623">★</span>' : ''}
        </div>
        <div class="doc-card-title">${titleHtml}</div>
        ${snippet ? `<div class="doc-snippet">${highlightText(snippet, hlWords)}</div>` : ''}
        <div class="doc-card-meta">
          ${refs}
          ${d.nimg ? `<span>📷 ${d.nimg}图</span>` : ''}
          ${revText ? `<span>${esc(revText)}</span>` : ''}
        </div>
      </a>`;
  }

  // ---------------------------------------------------------------- 导入 / 锁定界面
  function renderOnboarding() {
    setTab(null);
    $wm.hidden = true;
    const isStandalone = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
    $app.innerHTML = `
      <div class="gate">
        <div class="gate-card">
          <img class="gate-icon" src="icon-180.png" alt="">
          <h1 class="gate-title">维修提示速查</h1>
          <p class="gate-sub">体验版 · 文件版权属于公司，未经允许不得转发<br>资料仅加密保存于本机，不上传云端，断网可查</p>
          <button class="btn-primary" id="btn-import-first">导入速查包 (.mtpack)</button>
          <div class="gate-err" id="gate-err"></div>
          <div id="gate-prog" hidden>
            <div class="progress-bar"><div class="progress-fill" id="prog-fill"></div></div>
            <div class="gate-sub" id="prog-txt" style="margin:4px 0 0;font-size:12.5px"></div>
          </div>
          <div class="gate-steps">
            <b>导入步骤：</b><br>
            1. 在 Mac 上双击「双击生成速查包」生成 .mtpack<br>
            2. 隔空投送至 iPhone，选「存储到文件」<br>
            3. 点上方按钮选取文件，输入你设置的密码即可
          </div>
          ${!isStandalone ? `<div class="banner" style="margin:14px 0 0;text-align:left;font-size:12.5px">💡 建议先在 Safari 底部点「分享」→「添加到主屏幕」，再从主屏幕图标打开并导入，数据更稳定且像原生 App 一样使用。</div>` : ''}
        </div>
      </div>`;
    document.getElementById('btn-import-first').onclick = () => triggerPackImport();
  }

  function renderLockScreen() {
    setTab(null);
    $wm.hidden = true;
    const m = state.meta;
    $app.innerHTML = `
      <div class="gate">
        <div class="gate-card">
          <img class="gate-icon" src="icon-180.png" alt="">
          <h1 class="gate-title">${esc(m.name || '维修提示速查')}</h1>
          <p class="gate-sub">已收录 ${m.docCount || 0} 份 · 更新于 ${esc(m.built || '')}<br>请输入密码解锁（仅本机解密）</p>
          <form id="unlock-form">
            <input class="input-pw" id="unlock-pw" type="password" placeholder="输入速查包密码" autocomplete="current-password" required>
            <div class="gate-err" id="gate-err"></div>
            <button class="btn-primary" type="submit" id="btn-unlock">解锁进入</button>
          </form>
          <button class="btn-secondary" id="btn-reimport">更新 / 更换速查包</button>
        </div>
      </div>`;
    const pwEl = document.getElementById('unlock-pw');
    const errEl = document.getElementById('gate-err');
    const btn = document.getElementById('btn-unlock');
    document.getElementById('unlock-form').onsubmit = async (e) => {
      e.preventDefault();
      const pw = pwEl.value;
      if (!pw) return;
      errEl.textContent = '';
      btn.disabled = true;
      btn.textContent = '正在解密…';
      try {
        const key = await deriveKey(pw, m.salt, m.iter);
        const header = await decryptHeader(key, m);
        state.key = key;
        indexHeader(header);
        await saveRememberedKey(key);
        location.hash = '#/';
        route();
      } catch {
        errEl.textContent = '密码错误，请重新输入';
        btn.disabled = false;
        btn.textContent = '解锁进入';
        pwEl.select();
      }
    };
    document.getElementById('btn-reimport').onclick = () => triggerPackImport();
  }

  // ---------------------------------------------------------------- 文件选择 + 密码弹窗导入
  function triggerPackImport() {
    $filepick.value = '';
    $filepick.onchange = () => {
      const file = $filepick.files && $filepick.files[0];
      if (file) showImportPasswordModal(file);
    };
    $filepick.click();
  }

  function showImportPasswordModal(file) {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    const isUpdate = Boolean(state.meta);
    bg.innerHTML = `
      <div class="modal">
        <h3>${isUpdate ? '更新并替换速查包' : '导入速查包'}</h3>
        <p>文件：<b>${esc(file.name)}</b>（${fmtSize(file.size)}）<br>${isUpdate ? '将整体替换旧资料，收藏与浏览记录会自动保留。' : '请输入生成速查包时设置的密码。'}</p>
        <form id="imp-form">
          <input class="input-pw" id="imp-pw" type="password" placeholder="输入速查包密码" required>
          <div class="gate-err" id="imp-err"></div>
          <div id="imp-prog" hidden>
            <div class="progress-bar"><div class="progress-fill" id="imp-fill"></div></div>
            <div style="font-size:12.5px;color:var(--text-2)" id="imp-ptxt">准备中…</div>
          </div>
          <div class="modal-actions">
            <button type="button" class="btn-secondary" id="imp-cancel">取消</button>
            <button type="submit" class="btn-primary" id="imp-ok">开始导入</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(bg);
    const pwEl = bg.querySelector('#imp-pw');
    const errEl = bg.querySelector('#imp-err');
    const progEl = bg.querySelector('#imp-prog');
    const fillEl = bg.querySelector('#imp-fill');
    const ptxtEl = bg.querySelector('#imp-ptxt');
    const okBtn = bg.querySelector('#imp-ok');
    const cancelBtn = bg.querySelector('#imp-cancel');
    setTimeout(() => pwEl.focus(), 50);

    cancelBtn.onclick = () => bg.remove();
    bg.querySelector('#imp-form').onsubmit = async (e) => {
      e.preventDefault();
      const pw = pwEl.value;
      if (!pw) return;
      errEl.textContent = '';
      okBtn.disabled = true;
      cancelBtn.disabled = true;
      pwEl.disabled = true;
      progEl.hidden = false;
      try {
        const diff = await importPackFile(file, pw, (pct, txt) => {
          fillEl.style.width = pct + '%';
          ptxtEl.textContent = txt;
        });
        bg.remove();
        if (diff) {
          toast(`已更新！新增 ${diff.added} 篇，修订 ${diff.updated} 篇，移除 ${diff.removed} 篇`, 4000);
        } else {
          toast(`导入成功，共收录 ${state.header.docs.length} 份维修提示`, 3000);
        }
        location.hash = '#/';
        route();
      } catch (err) {
        errEl.textContent = err.message || '导入失败';
        okBtn.disabled = false;
        cancelBtn.disabled = false;
        pwEl.disabled = false;
        progEl.hidden = true;
        pwEl.focus();
      }
    };
  }

  // ---------------------------------------------------------------- 首页
  function renderHome() {
    setTab('home');
    $wm.hidden = false;
    const docs = state.header.docs;
    const counts = {};
    for (const d of docs) counts[d.model] = (counts[d.model] || 0) + 1;

    const recentDocs = state.prefs.recent
      .map(no => state.docsByNo.get(no))
      .filter(Boolean)
      .slice(0, 6);

    const isStandalone = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;

    $app.innerHTML = `
      <div class="hero-head">
        <div>
          <div class="hero-title">维修提示速查</div>
          <div class="hero-meta">${esc(state.header.name || '离线资料库')} · 共 ${docs.length} 份 · ${esc((state.header.built || '').slice(0, 10))}</div>
        </div>
        <button class="icon-btn" id="btn-quick-lock" title="立即锁定" aria-label="锁定">
          <svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
        </button>
      </div>
      <div class="wrap" style="padding-top:6px">
        ${!isStandalone && !sessionStorage.getItem('hide_a2hs') ? `
          <div class="banner" id="a2hs-tip">
            📱 提示：点 Safari 底部「分享」→「添加到主屏幕」，即可像原生 App 一样离线秒开。
            <button style="float:right;font-weight:600" id="a2hs-close">知道了</button>
          </div>` : ''}

        <a class="fake-search" href="#/search">
          <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <span>模糊搜索：部件、故障、件号、AMM、ATA…</span>
        </a>

        <div class="fleet-grid">
          ${FLEETS.map(f => `
            <a class="fleet-card ${f.cls}" href="#/model/${encodeURIComponent(f.id)}">
              <div>
                <div class="fleet-name">${esc(f.label)}</div>
                <div class="fleet-eng">${esc(f.engine)}</div>
              </div>
              <div class="fleet-count">
                <span>${counts[f.id] || 0} 份提示</span>
                <span>→</span>
              </div>
            </a>`).join('')}
        </div>

        ${recentDocs.length ? `
          <div class="section-title">
            <span>最近浏览</span>
            <button class="section-link" id="clear-recent">清空</button>
          </div>
          <div class="doc-list">${recentDocs.map(d => docCardHTML(d)).join('')}</div>` : ''}

        <div class="art-footer" style="margin-top:24px">
          ${DISCLAIMER_LINE1}<br>离线加密存储于本机 · 仅供个人工作速查
        </div>
      </div>`;

    document.getElementById('btn-quick-lock').onclick = lockNow;
    const cl = document.getElementById('clear-recent');
    if (cl) cl.onclick = () => { state.prefs.recent = []; savePrefs(); renderHome(); };
    const a2 = document.getElementById('a2hs-close');
    if (a2) a2.onclick = () => { sessionStorage.setItem('hide_a2hs', '1'); document.getElementById('a2hs-tip').remove(); };
  }

  // ---------------------------------------------------------------- 机型列表页（含 ATA 章节筛选）
  function renderModel(model, selectedAta = 'ALL') {
    setTab('home');
    $wm.hidden = false;
    const all = state.header.docs.filter(d => d.model === model);
    const ataCounts = {};
    for (const d of all) ataCounts[d.ata] = (ataCounts[d.ata] || 0) + 1;
    const atas = Object.keys(ataCounts).sort();
    const list = selectedAta === 'ALL' ? all : all.filter(d => d.ata === selectedAta);
    const fInfo = FLEETS.find(f => f.id === model);

    $app.innerHTML = `
      <header class="topbar">
        <button class="icon-btn" id="btn-back" aria-label="返回"><svg viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg></button>
        <div class="topbar-title">${esc(model)}<span class="topbar-sub">${fInfo ? esc(fInfo.engine) + ' · ' : ''}${list.length} 份维修提示</span></div>
        <button class="icon-btn" id="btn-model-search" aria-label="在此机型中搜索">
          <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        </button>
      </header>
      <div class="chips-bar" id="ata-chips">
        <button class="chip ${selectedAta === 'ALL' ? 'active' : ''}" data-ata="ALL">全部 (${all.length})</button>
        ${atas.map(a => `<button class="chip ${selectedAta === a ? 'active' : ''}" data-ata="${esc(a)}">${esc(ataLabel(a))} (${ataCounts[a]})</button>`).join('')}
      </div>
      <div class="wrap" style="padding-top:4px">
        <div class="doc-list">
          ${list.length ? list.map(d => docCardHTML(d)).join('') : '<div class="empty">该分类暂无维修提示</div>'}
        </div>
      </div>`;

    document.getElementById('btn-back').onclick = () => { location.hash = '#/'; };
    document.getElementById('btn-model-search').onclick = () => {
      state.searchModel = model;
      location.hash = '#/search';
    };
    document.getElementById('ata-chips').onclick = (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      renderModel(model, btn.dataset.ata);
    };
  }

  // ---------------------------------------------------------------- 模糊搜索页
  function renderSearch() {
    setTab('search');
    $wm.hidden = false;
    $app.innerHTML = `
      <div class="search-bar-wrap">
        <div class="search-box">
          <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input id="s-input" type="search" placeholder="搜部件、故障、件号、AMM，支持空格多词…" value="${esc(state.lastSearch)}" autocomplete="off" autocorrect="off" spellcheck="false">
          <button class="search-clear" id="s-clear" ${state.lastSearch ? '' : 'hidden'}>×</button>
        </div>
        <div class="chips-bar" style="padding:8px 0 4px" id="s-models">
          ${['ALL', ...FLEETS.map(f => f.id)].map(m => `
            <button class="chip ${state.searchModel === m ? 'active' : ''}" data-m="${esc(m)}">${m === 'ALL' ? '全部机型' : esc(m)}</button>`).join('')}
        </div>
      </div>
      <div class="wrap" style="padding-top:6px" id="s-body"></div>`;

    const input = document.getElementById('s-input');
    const clearBtn = document.getElementById('s-clear');
    const body = document.getElementById('s-body');

    function paint() {
      const q = input.value.trim();
      state.lastSearch = input.value;
      clearBtn.hidden = !input.value;
      if (!q) {
        const hist = state.prefs.searchHist.slice(0, 10);
        body.innerHTML = `
          ${hist.length ? `
            <div class="section-title" style="margin-top:4px">
              <span>最近搜索</span>
              <button class="section-link" id="clr-hist">清空</button>
            </div>
            <div class="tag-cloud">${hist.map(h => `<button class="tag-chip" data-q="${esc(h)}">${esc(h)}</button>`).join('')}</div>` : ''}
          <div class="section-title"><span>常用速查词（支持中英缩写互查）</span></div>
          <div class="tag-cloud">${HOT_TAGS.map(t => `<button class="tag-chip" data-q="${esc(t)}">${esc(t)}</button>`).join('')}</div>
          <div class="empty" style="padding-top:34px;font-size:13px">
            支持多词组合与模糊查询，例如：<br>
            「787 碳封严」「MAX 喷嘴」「3291883」「75-24-04」
          </div>`;
        const ch = body.querySelector('#clr-hist');
        if (ch) ch.onclick = () => { state.prefs.searchHist = []; savePrefs(); paint(); };
        body.querySelectorAll('.tag-chip').forEach(el => {
          el.onclick = () => { input.value = el.dataset.q; paint(); };
        });
        return;
      }

      const hits = searchDocs(q, state.searchModel);
      const tokens = q.split(/\s+/).filter(Boolean);
      const hlWords = [...tokens, ...hits.slice(0, 5).map(h => h.hitWord).filter(Boolean)];
      if (!hits.length) {
        body.innerHTML = `<div class="empty">未找到与「${esc(q)}」相关的维修提示<br>试试缩短关键词或切换「全部机型」</div>`;
        return;
      }
      body.innerHTML = `
        <div class="section-title" style="margin-top:2px"><span>找到 ${hits.length} 份相关提示</span></div>
        <div class="doc-list">
          ${hits.map(h => docCardHTML(h.doc, { snippet: h.snippet, hlWords, fromQuery: h.hitWord || tokens[0] })).join('')}
        </div>`;
      body.querySelectorAll('.doc-card').forEach(card => {
        card.addEventListener('click', () => pushSearchHistory(q));
      });
    }

    let timer;
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(paint, 90); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { input.blur(); pushSearchHistory(input.value.trim()); paint(); } });
    clearBtn.onclick = () => { input.value = ''; state.lastSearch = ''; paint(); input.focus(); };
    document.getElementById('s-models').onclick = (e) => {
      const b = e.target.closest('.chip');
      if (!b) return;
      state.searchModel = b.dataset.m;
      document.querySelectorAll('#s-models .chip').forEach(c => c.classList.toggle('active', c === b));
      paint();
    };

    paint();
    if (!state.lastSearch) setTimeout(() => input.focus(), 60);
  }

  function pushSearchHistory(q) {
    if (!q) return;
    state.prefs.searchHist = [q, ...state.prefs.searchHist.filter(x => x !== q)].slice(0, 12);
    savePrefs();
  }

  // ---------------------------------------------------------------- 推文式文章阅读页
  async function renderDoc(id, queryHint = '') {
    cleanupArticle();
    setTab(null);
    $wm.hidden = false;
    const d = state.docsById.get(id) || state.docsByNo.get(id);
    if (!d) {
      $app.innerHTML = `<div class="empty">未找到该维修提示<br><a href="#/" style="color:var(--accent)">返回首页</a></div>`;
      return;
    }

    // 记录最近浏览
    state.prefs.recent = [d.no, ...state.prefs.recent.filter(x => x !== d.no)].slice(0, 20);
    savePrefs();

    const isFav = state.prefs.favs.includes(d.no);
    const roleItems = ['编写', '修订', '校核', '批准']
      .filter(r => d.roles && d.roles[r] && d.roles[r].name)
      .map(r => `<span><b>${r}</b>${esc(d.roles[r].name)}${d.roles[r].date ? ' · ' + esc(d.roles[r].date) : ''}</span>`)
      .join('');

    $app.innerHTML = `
      <div class="article-page">
        <header class="topbar surface">
          <button class="icon-btn" id="art-back" aria-label="返回"><svg viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg></button>
          <div class="topbar-title">${esc(d.no)}<span class="topbar-sub">${esc(d.model)} · ${esc(ataLabel(d.ata))}</span></div>
          <button class="icon-btn" id="art-find" aria-label="文内查找"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></button>
          <button class="pill-btn" id="art-font" aria-label="字号">Aa</button>
          <button class="icon-btn ${isFav ? 'starred' : ''}" id="art-fav" aria-label="收藏">
            <svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>
          </button>
        </header>

        <div class="find-bar" id="find-bar" hidden>
          <input id="find-input" type="search" placeholder="在本文内查找…">
          <span class="find-count" id="find-count">0/0</span>
          <button class="find-nav" id="find-prev">▲</button>
          <button class="find-nav" id="find-next">▼</button>
          <button class="find-nav" id="find-close">×</button>
        </div>

        <article class="article-wrap">
          <h1 class="art-title">${esc(d.title)}</h1>
          <div class="art-meta-row">
            <span class="art-source">${esc(state.header.name || '维修提示')}</span>
            <span class="badge badge-${esc(d.model)}">${esc(d.model)}</span>
            <span class="badge badge-ata">${esc(ataLabel(d.ata))}</span>
            <span class="badge-no">${esc(d.no)}</span>
          </div>

          <div class="art-disclaimer">
            <strong>⚠️ ${DISCLAIMER_LINE1}</strong>
            ${DISCLAIMER_LINE2}
          </div>

          ${roleItems ? `<div class="art-roles">${roleItems}${d.note ? `<span style="grid-column:1/-1"><b>备注</b>${esc(d.note)}</span>` : ''}</div>` : ''}

          ${d.refs && d.refs.length ? `<div class="art-refs">${d.refs.map(r => `<span class="amm-tag">${esc(r)}</span>`).join('')}</div>` : ''}

          <div class="art-body" id="art-body"><div class="empty" style="padding:30px">正在本机解密正文…</div></div>

          <div class="art-footer">
            ${DISCLAIMER_LINE1}<br>
            原文件：${esc(d.file || d.no)} · 仅限本机离线查看
          </div>
        </article>

        <div class="fab-group">
          <button class="fab" id="fab-toc" hidden title="文内目录">目录</button>
          <button class="fab" id="fab-top" hidden title="回到顶部">↑</button>
        </div>
      </div>`;

    document.getElementById('art-back').onclick = () => {
      if (history.length > 1) history.back();
      else location.hash = `#/model/${encodeURIComponent(d.model)}`;
    };

    const favBtn = document.getElementById('art-fav');
    favBtn.onclick = () => {
      const idx = state.prefs.favs.indexOf(d.no);
      if (idx >= 0) { state.prefs.favs.splice(idx, 1); favBtn.classList.remove('starred'); toast('已取消收藏'); }
      else { state.prefs.favs.unshift(d.no); favBtn.classList.add('starred'); toast('已收藏'); }
      savePrefs();
    };

    const sizes = [15, 16.5, 18.5];
    document.getElementById('art-font').onclick = () => {
      const cur = sizes.indexOf(state.prefs.font);
      state.prefs.font = sizes[(cur + 1) % sizes.length];
      savePrefs();
      applyAppearance();
      toast('字号：' + ['小', '标准', '大'][sizes.indexOf(state.prefs.font)], 1200);
    };

    // 解密正文 HTML
    const bodyEl = document.getElementById('art-body');
    try {
      const rec = await idbGet('docs', d.id);
      if (!rec) throw new Error('正文不存在');
      const plain = await decryptBytes(state.key, rec.iv, rec.ct);
      bodyEl.innerHTML = new TextDecoder('utf-8').decode(plain);
    } catch (err) {
      bodyEl.innerHTML = `<div class="empty">解密失败：${esc(err.message)}</div>`;
      return;
    }

    // 处理图片：包保护壳 + 懒加载解密 + 点击全屏缩放
    setupArticleImages(bodyEl);

    // 提取文内目录
    setupArticleTOC(bodyEl);

    // 绑定文内查找
    setupInPageFind(bodyEl, queryHint);

    // 回到顶部按钮
    const topBtn = document.getElementById('fab-top');
    topBtn.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
    const onScroll = () => { topBtn.hidden = window.scrollY < 420; };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.scrollTo(0, 0);
  }

  function setupArticleImages(bodyEl) {
    const rawImgs = [...bodyEl.querySelectorAll('img')];
    const validWraps = [];

    for (const img of rawImgs) {
      if (img.dataset.x) {
        const span = document.createElement('span');
        span.className = 'img-miss';
        span.textContent = '[原文档矢量图暂无法显示，请以原件为准]';
        img.replaceWith(span);
        continue;
      }
      const key = img.dataset.i;
      if (!key) continue;
      const wrap = document.createElement('span');
      wrap.className = 'img-wrap loading';
      wrap.dataset.i = key;
      const w = parseInt(img.dataset.w || '0', 10);
      if (w > 0 && w < 260) wrap.style.maxWidth = w + 'px';
      const inner = document.createElement('img');
      inner.alt = '';
      inner.draggable = false;
      wrap.appendChild(inner);
      img.replaceWith(wrap);

      const idx = validWraps.length;
      validWraps.push({ key, wrap, img: inner, url: null });
      wrap.addEventListener('click', () => openViewer(idx));
      wrap.addEventListener('contextmenu', e => e.preventDefault());
    }

    state.viewerImgs = validWraps;
    const loadedCache = new Map(); // 同文章重复图共用同一个 ObjectURL

    async function loadOne(item) {
      if (item.url || item.loading) return;
      item.loading = true;
      try {
        let url = loadedCache.get(item.key);
        if (!url) {
          const rec = await idbGet('imgs', item.key);
          if (!rec) { item.wrap.classList.remove('loading'); return; }
          const bytes = await decryptBytes(state.key, rec.iv, rec.ct);
          const blob = new Blob([bytes], { type: rec.mime || 'image/jpeg' });
          url = URL.createObjectURL(blob);
          loadedCache.set(item.key, url);
          state.objectUrls.push(url);
        }
        item.url = url;
        item.img.src = url;
        item.wrap.classList.remove('loading');
      } catch {
        item.wrap.classList.remove('loading');
      }
    }

    // 供全屏查看器调用
    state._ensureImgLoaded = loadOne;

    // 优先解密前 4 张，其余滚动到附近再解密
    validWraps.slice(0, 4).forEach(loadOne);
    if ('IntersectionObserver' in window) {
      state.imgObserver = new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            const it = validWraps.find(x => x.wrap === en.target);
            if (it) loadOne(it);
            state.imgObserver.unobserve(en.target);
          }
        }
      }, { rootMargin: '400px 0px' });
      validWraps.slice(4).forEach(it => state.imgObserver.observe(it.wrap));
    } else {
      validWraps.slice(4).forEach(loadOne);
    }
  }

  function setupArticleTOC(bodyEl) {
    const items = [];
    const seen = new Set();
    const candidates = bodyEl.querySelectorAll('h2, h3, h4, p');
    for (const el of candidates) {
      if (el.closest('table')) continue;
      const txt = (el.textContent || '').trim().replace(/\s+/g, ' ');
      if (!txt || txt.length > 48) continue;
      const isHeading = /^H[234]$/.test(el.tagName);
      const isMajorSec = /^(?:[一二三四五六七八九十]+[、.．]|[0-9]+[、.．]\s*[\u4e00-\u9fa5]|所需航材|所需工装|所需工具|注意事项|施工步骤|拆卸|安装|测试|检查|准备工作)/.test(txt);
      const isShortBold = el.tagName === 'P' && txt.length <= 24 && el.querySelector('b') && el.querySelector('b').textContent.trim().length >= txt.length * 0.7;
      if ((isHeading || isMajorSec || isShortBold) && !seen.has(txt)) {
        seen.add(txt);
        items.push({ el, text: txt, sub: el.tagName === 'H3' || el.tagName === 'H4' });
      }
    }
    const fab = document.getElementById('fab-toc');
    if (items.length < 2) return;
    fab.hidden = false;
    fab.onclick = () => {
      const bg = document.createElement('div');
      bg.className = 'sheet-backdrop';
      bg.innerHTML = `
        <div class="sheet">
          <div class="sheet-head"><span>文内目录（${items.length}）</span><button id="toc-x" style="font-size:20px;padding:0 6px">×</button></div>
          <div class="sheet-list">${items.map((it, i) => `<button class="toc-item ${it.sub ? 'sub' : ''}" data-i="${i}">${esc(it.text)}</button>`).join('')}</div>
        </div>`;
      document.body.appendChild(bg);
      bg.onclick = (e) => {
        if (e.target === bg || e.target.id === 'toc-x') { bg.remove(); return; }
        const btn = e.target.closest('.toc-item');
        if (btn) {
          const target = items[Number(btn.dataset.i)].el;
          bg.remove();
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      };
    };
  }

  function setupInPageFind(bodyEl, initialQ) {
    const bar = document.getElementById('find-bar');
    const inp = document.getElementById('find-input');
    const cnt = document.getElementById('find-count');

    function clearMarks() {
      bodyEl.querySelectorAll('mark.find-hl').forEach(m => {
        const p = m.parentNode;
        p.replaceChild(document.createTextNode(m.textContent), m);
        p.normalize();
      });
      state.findState = { q: '', nodes: [], idx: -1 };
      cnt.textContent = '0/0';
    }

    function runFind(q) {
      clearMarks();
      q = (q || '').trim();
      if (!q) return;
      const qLow = q.toLowerCase();
      const walker = document.createTreeWalker(bodyEl, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      let n;
      while ((n = walker.nextNode())) {
        if (n.nodeValue && n.nodeValue.toLowerCase().includes(qLow)) textNodes.push(n);
      }
      const marks = [];
      for (const tn of textNodes) {
        const txt = tn.nodeValue;
        const low = txt.toLowerCase();
        const frag = document.createDocumentFragment();
        let pos = 0, hit;
        while ((hit = low.indexOf(qLow, pos)) >= 0) {
          if (hit > pos) frag.appendChild(document.createTextNode(txt.slice(pos, hit)));
          const mk = document.createElement('mark');
          mk.className = 'find-hl';
          mk.textContent = txt.slice(hit, hit + q.length);
          frag.appendChild(mk);
          marks.push(mk);
          pos = hit + q.length;
        }
        if (pos < txt.length) frag.appendChild(document.createTextNode(txt.slice(pos)));
        tn.parentNode.replaceChild(frag, tn);
      }
      state.findState = { q, nodes: marks, idx: marks.length ? 0 : -1 };
      jump(0);
    }

    function jump(delta) {
      const { nodes } = state.findState;
      if (!nodes.length) { cnt.textContent = '0/0'; return; }
      if (state.findState.idx >= 0 && nodes[state.findState.idx]) {
        nodes[state.findState.idx].classList.remove('cur');
      }
      state.findState.idx = (state.findState.idx + delta + nodes.length) % nodes.length;
      const cur = nodes[state.findState.idx];
      cur.classList.add('cur');
      cnt.textContent = `${state.findState.idx + 1}/${nodes.length}`;
      cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    document.getElementById('art-find').onclick = () => {
      bar.hidden = !bar.hidden;
      if (!bar.hidden) { inp.focus(); if (inp.value) runFind(inp.value); }
      else clearMarks();
    };
    document.getElementById('find-close').onclick = () => { bar.hidden = true; clearMarks(); };
    document.getElementById('find-prev').onclick = () => jump(-1);
    document.getElementById('find-next').onclick = () => jump(1);
    let t;
    inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => runFind(inp.value), 160); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); jump(1); } });

    if (initialQ) {
      bar.hidden = false;
      inp.value = initialQ;
      runFind(initialQ);
    }
  }

  // ---------------------------------------------------------------- 全屏双指缩放看图器
  async function openViewer(index) {
    if (!state.viewerImgs.length) return;
    state.viewerIdx = Math.max(0, Math.min(index, state.viewerImgs.length - 1));
    $viewer.hidden = false;
    await renderViewer();
  }

  async function renderViewer() {
    const item = state.viewerImgs[state.viewerIdx];
    if (!item.url && state._ensureImgLoaded) await state._ensureImgLoaded(item);
    const total = state.viewerImgs.length;
    $viewer.innerHTML = `
      <div class="viewer-bar">
        <span>${state.viewerIdx + 1} / ${total}</span>
        <span style="font-size:12px;opacity:.75">双指缩放 · 双击放大</span>
        <button class="viewer-close" id="v-close">×</button>
      </div>
      <div class="viewer-stage" id="v-stage">
        <img id="v-img" src="${item.url || ''}" alt="" draggable="false">
      </div>
      <div class="viewer-foot">
        <button class="viewer-nav-btn" id="v-prev" ${state.viewerIdx === 0 ? 'disabled' : ''}>上一张</button>
        <span>${WATERMARK_LINE1}</span>
        <button class="viewer-nav-btn" id="v-next" ${state.viewerIdx >= total - 1 ? 'disabled' : ''}>下一张</button>
      </div>`;

    document.getElementById('v-close').onclick = () => { $viewer.hidden = true; $viewer.innerHTML = ''; };
    document.getElementById('v-prev').onclick = () => { if (state.viewerIdx > 0) { state.viewerIdx--; renderViewer(); } };
    document.getElementById('v-next').onclick = () => { if (state.viewerIdx < total - 1) { state.viewerIdx++; renderViewer(); } };

    // 双指缩放、单指拖动、双击放大
    const stage = document.getElementById('v-stage');
    const img = document.getElementById('v-img');
    let scale = 1, tx = 0, ty = 0;
    let startDist = 0, startScale = 1, sx = 0, sy = 0, stx = 0, sty = 0, lastTap = 0;

    function applyT() { img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`; }
    function dist(t1, t2) { return Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY); }

    stage.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        startDist = dist(e.touches[0], e.touches[1]);
        startScale = scale;
      } else if (e.touches.length === 1) {
        const now = Date.now();
        if (now - lastTap < 280) {
          scale = scale > 1.2 ? 1 : 2.3;
          tx = 0; ty = 0;
          applyT();
          lastTap = 0;
          return;
        }
        lastTap = now;
        sx = e.touches[0].clientX; sy = e.touches[0].clientY;
        stx = tx; sty = ty;
      }
    }, { passive: true });

    stage.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && startDist) {
        e.preventDefault();
        scale = Math.max(1, Math.min(4.5, startScale * (dist(e.touches[0], e.touches[1]) / startDist)));
        if (scale === 1) { tx = 0; ty = 0; }
        applyT();
      } else if (e.touches.length === 1 && scale > 1.05) {
        e.preventDefault();
        tx = stx + (e.touches[0].clientX - sx);
        ty = sty + (e.touches[0].clientY - sy);
        applyT();
      }
    }, { passive: false });

    // 桌面鼠标双击放大
    stage.addEventListener('dblclick', () => {
      scale = scale > 1.2 ? 1 : 2.2; tx = 0; ty = 0; applyT();
    });
  }

  // ---------------------------------------------------------------- 收藏页
  function renderFav() {
    setTab('fav');
    $wm.hidden = false;
    const list = state.prefs.favs.map(no => state.docsByNo.get(no)).filter(Boolean);
    $app.innerHTML = `
      <header class="topbar">
        <div class="topbar-title">我的收藏<span class="topbar-sub">${list.length} 份常用维修提示（更新速查包时自动保留）</span></div>
      </header>
      <div class="wrap">
        <div class="doc-list">
          ${list.length ? list.map(d => docCardHTML(d)).join('') : '<div class="empty">还没有收藏任何维修提示<br>在阅读页面右上角点 ☆ 即可收藏</div>'}
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------- 设置页
  function renderSettings() {
    setTab('settings');
    $wm.hidden = false;
    const m = state.meta;
    const isStandalone = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
    const swReady = navigator.serviceWorker && navigator.serviceWorker.controller;
    const fleetSummary = FLEETS.map(f => `${f.label}: ${(m.counts && m.counts[f.id]) || 0}`).join(' · ');

    $app.innerHTML = `
      <header class="topbar">
        <div class="topbar-title">设置与更新</div>
      </header>
      <div class="wrap">
        <div class="section-title" style="margin-top:4px"><span>当前速查包（加密存于本机）</span></div>
        <div class="settings-group">
          <div class="settings-row"><span>名称</span><span class="settings-val">${esc(m.name || '维修提示')}</span></div>
          <div class="settings-row"><span>收录数量</span><span class="settings-val">${m.docCount} 份 / ${m.imgCount} 图</span></div>
          <div class="settings-row"><span>各机型</span><span class="settings-val">${esc(fleetSummary)}</span></div>
          <div class="settings-row"><span>生成日期</span><span class="settings-val">${esc(m.built || '-')}</span></div>
          <div class="settings-row"><span>本机占用</span><span class="settings-val">${fmtSize(m.size)}</span></div>
          ${m.diff ? `<div class="settings-row"><span>上次更新变动</span><span class="settings-val">新增 ${m.diff.added} / 修订 ${m.diff.updated} / 移除 ${m.diff.removed}</span></div>` : ''}
        </div>

        <button class="btn-primary" id="btn-update-pack" style="margin-bottom:16px">批量更新 / 替换速查包 (.mtpack)</button>

        <div class="section-title"><span>阅读外观</span></div>
        <div class="settings-group">
          <div class="settings-row">
            <span>深色模式</span>
            <div class="seg" id="seg-theme">
              <button data-v="auto" class="${state.prefs.theme === 'auto' ? 'active' : ''}">自动</button>
              <button data-v="light" class="${state.prefs.theme === 'light' ? 'active' : ''}">浅色</button>
              <button data-v="dark" class="${state.prefs.theme === 'dark' ? 'active' : ''}">深色</button>
            </div>
          </div>
          <div class="settings-row">
            <span>正文字号</span>
            <div class="seg" id="seg-font">
              <button data-v="15" class="${state.prefs.font === 15 ? 'active' : ''}">小</button>
              <button data-v="16.5" class="${state.prefs.font === 16.5 ? 'active' : ''}">标准</button>
              <button data-v="18.5" class="${state.prefs.font === 18.5 ? 'active' : ''}">大</button>
            </div>
          </div>
        </div>

        <div class="section-title"><span>安全与离线状态</span></div>
        <div class="settings-group">
          <div class="settings-row">
            <div>
              <div>本机记住解锁状态</div>
              <div style="font-size:12px;color:var(--text-3)">关闭后每次打开都需要输入密码</div>
            </div>
            <button class="switch ${state.prefs.rememberKey ? 'on' : ''}" id="sw-rem" aria-label="本机记住解锁"></button>
          </div>
          <div class="settings-row">
            <span>运行模式</span>
            <span class="settings-val">${isStandalone ? '主屏幕独立 App' : 'Safari 网页（建议添加到主屏幕）'}</span>
          </div>
          <div class="settings-row">
            <span>断网离线可用</span>
            <span class="settings-val">${swReady ? '✓ 已就绪' : '首次加载缓存中'}</span>
          </div>
          <button class="settings-row" id="btn-lock" style="width:100%"><span>立即锁定</span><span class="settings-val">→</span></button>
          <button class="settings-row" id="btn-wipe" style="width:100%"><span class="danger-text">清除本机所有资料</span><span class="settings-val">→</span></button>
        </div>

        <div class="art-footer" style="margin-top:16px">
          ${DISCLAIMER_LINE1}<br>本程序不含任何服务器或云端上传功能
        </div>
      </div>`;

    document.getElementById('btn-update-pack').onclick = () => triggerPackImport();
    document.getElementById('seg-theme').onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      state.prefs.theme = b.dataset.v; savePrefs(); applyAppearance(); renderSettings();
    };
    document.getElementById('seg-font').onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      state.prefs.font = Number(b.dataset.v); savePrefs(); applyAppearance(); renderSettings();
    };
    document.getElementById('sw-rem').onclick = async () => {
      state.prefs.rememberKey = !state.prefs.rememberKey;
      savePrefs();
      if (state.prefs.rememberKey && state.key) await saveRememberedKey(state.key);
      else await clearRememberedKey();
      renderSettings();
      toast(state.prefs.rememberKey ? '已开启本机记住解锁' : '已关闭，下次打开需输入密码');
    };
    document.getElementById('btn-lock').onclick = lockNow;
    document.getElementById('btn-wipe').onclick = () => {
      const bg = document.createElement('div');
      bg.className = 'modal-bg';
      bg.innerHTML = `
        <div class="modal">
          <h3>清除本机所有资料？</h3>
          <p>将彻底删除手机上保存的所有加密维修提示，之后需要重新导入 .mtpack 速查包才能查看。</p>
          <div class="modal-actions">
            <button class="btn-secondary" id="w-no">取消</button>
            <button class="btn-primary" style="background:var(--danger)" id="w-yes">确认清除</button>
          </div>
        </div>`;
      document.body.appendChild(bg);
      bg.querySelector('#w-no').onclick = () => bg.remove();
      bg.querySelector('#w-yes').onclick = async () => {
        await idbClearAll();
        state.meta = null; state.key = null; state.header = null;
        bg.remove();
        toast('已清除本机资料');
        renderOnboarding();
      };
    };
  }

  async function lockNow() {
    await clearRememberedKey();
    state.key = null;
    state.header = null;
    cleanupArticle();
    renderLockScreen();
  }

  // ---------------------------------------------------------------- 路由
  function route() {
    if (!state.meta) return renderOnboarding();
    if (!state.key || !state.header) return renderLockScreen();

    const hash = location.hash || '#/';
    const [path, qs] = hash.slice(1).split('?');
    const params = new URLSearchParams(qs || '');

    if (!path.startsWith('/doc/')) cleanupArticle();

    if (path === '/' || path === '') return renderHome();
    if (path === '/search') return renderSearch();
    if (path === '/fav') return renderFav();
    if (path === '/settings') return renderSettings();
    if (path.startsWith('/model/')) return renderModel(decodeURIComponent(path.slice(7)));
    if (path.startsWith('/doc/')) return renderDoc(decodeURIComponent(path.slice(5)), params.get('q') || '');
    return renderHome();
  }

  // ---------------------------------------------------------------- 防拷贝/右键/保存图片
  document.addEventListener('contextmenu', (e) => {
    if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') e.preventDefault();
  });
  document.addEventListener('copy', (e) => {
    if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
      e.preventDefault();
      toast('体验版不支持复制内容', 1400);
    }
  });
  document.addEventListener('dragstart', (e) => e.preventDefault());

  // ---------------------------------------------------------------- 启动
  async function boot() {
    applyAppearance();
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', updateWatermark);
    }
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    try {
      state.db = await openDB();
      state.meta = await idbGet('meta', 'pack');
      if (state.meta && state.prefs.rememberKey) {
        const savedKey = await idbGet('meta', 'savedKey');
        if (savedKey) {
          try {
            const header = await decryptHeader(savedKey, state.meta);
            state.key = savedKey;
            indexHeader(header);
          } catch {
            await clearRememberedKey();
          }
        }
      }
    } catch (err) {
      $app.innerHTML = `<div class="empty">本机存储初始化失败：${esc(err.message)}</div>`;
      return;
    }

    window.addEventListener('hashchange', route);
    route();
  }

  boot();
})();
