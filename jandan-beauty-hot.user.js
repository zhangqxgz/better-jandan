// ==UserScript==
// @name         煎蛋女装热榜（日/周/月 OO 排名）
// @namespace    better-jandan
// @version      0.2.0
// @description  汇总煎蛋女装频道投稿，按 日榜/周榜/月榜 OO 点赞重新排名；本地每日快照支持「时段新增 OO」精确榜；网格/流式两种视图
// @author       qx
// @homepageURL  https://github.com/zhangqxgz/better-jandan
// @supportURL   https://github.com/zhangqxgz/better-jandan/issues
// @downloadURL  https://raw.githubusercontent.com/zhangqxgz/better-jandan/main/jandan-beauty-hot.user.js
// @updateURL    https://raw.githubusercontent.com/zhangqxgz/better-jandan/main/jandan-beauty-hot.user.js
// @license      MIT
// @match        https://jandan.net/beauty*
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  /* ================= 配置 ================= */
  const POST_ID = 108629; // 女装频道
  const PERIODS = {
    day:   { label: '日榜', days: 0,  hint: '今天 0 点至今' },
    week:  { label: '周榜', days: 7,  hint: '近 7 天' },
    month: { label: '月榜', days: 30, hint: '近 30 天' },
  };
  const LS_ITEMS = 'jdhot_items_v2'; // {id: item}（v2: imgs 改为数组）
  const LS_HIST  = 'jdhot_hist_v1';  // {id: {'YYYY-MM-DD': oo}}
  const LS_META  = 'jdhot_meta_v2';  // {coveredUntil, lastScan, earliestReachable, view}
  const BATCH = 3;          // 每批并发请求页数
  const REQ_DELAY = 150;    // 批次间隔 ms
  const MAX_PAGES = 300;    // 单次扫描页数上限（保险）
  const CACHE_KEEP_DAYS = 40;  // 本地缓存保留天数
  const HIST_KEEP_DAYS = 45;   // 快照保留天数
  const PAGE_SIZE = 60;        // 榜单每次渲染条数

  /* ================= 工具 ================= */
  const $ = (sel, root) => (root || document).querySelector(sel);
  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pad2 = (n) => String(n).padStart(2, '0');
  function fmtDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayStr() { return fmtDate(new Date()); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function relTime(iso) {
    const diff = Date.now() - new Date(iso).getTime();
    const m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时前';
    const d = Math.floor(h / 24);
    if (d === 1) return '昨天';
    if (d < 30) return d + ' 天前';
    return fmtDate(new Date(iso)).slice(5);
  }
  function toast(msg, ms) {
    const t = el('div', 'jdhot-toast', esc(msg));
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, ms || 2600);
  }

  /* ================= 本地存储 ================= */
  function loadJSON(key, def) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : def; }
    catch (e) { return def; }
  }
  function saveJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); }
    catch (e) { console.warn('[jdhot] 存储失败', e); }
  }
  const store = {
    items: null, hist: null, meta: null,
    load() {
      if (!this.items) this.items = loadJSON(LS_ITEMS, {});
      if (!this.hist) this.hist = loadJSON(LS_HIST, {});
      if (!this.meta) this.meta = loadJSON(LS_META, {});
      return this;
    },
    save() {
      // 清理过期数据
      const itemCut = Date.now() - CACHE_KEEP_DAYS * 864e5;
      for (const k of Object.keys(this.items)) {
        if (new Date(this.items[k].date).getTime() < itemCut) delete this.items[k];
      }
      const histCut = fmtDate(new Date(Date.now() - HIST_KEEP_DAYS * 864e5));
      for (const id of Object.keys(this.hist)) {
        const h = this.hist[id];
        for (const d of Object.keys(h)) if (d < histCut) delete h[d];
        if (!Object.keys(h).length) delete this.hist[id];
      }
      saveJSON(LS_ITEMS, this.items);
      saveJSON(LS_HIST, this.hist);
      saveJSON(LS_META, this.meta);
    },
  };

  /* ================= API ================= */
  async function fetchPage(page) {
    const r = await fetch('/api/comment/post/' + POST_ID + '?order=desc&page=' + page, {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json(); // {code,msg,data:{total_pages,current_page,list}}
  }
  function getDomPage() {
    const a = $('.page-nav li a.active');
    const n = a ? parseInt(a.textContent, 10) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  // 最新页码 = total_pages。若用户停留在匿名墙以下的旧页（code 1000），
  // 页码从墙到最新是连续的 code 0 区间、超出最新页是 code 1，二分找第一个非 1000 页即可。
  async function getNewestPage(domPage) {
    const first = await fetchPage(domPage);
    if (first.code === 0) return first.data.total_pages;
    if (first.code !== 1000) throw new Error('API 异常：' + (first.msg || first.code));
    let lo = domPage, hi = domPage + 1024, firstNon = null;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      const r = await fetchPage(mid);
      if (r.code === 1000) lo = mid;
      else { hi = mid; firstNon = r; }
    }
    if (firstNon && firstNon.code === 0) return firstNon.data.total_pages;
    throw new Error('无法获取页码信息，请回到女装首页重试');
  }

  /* ================= 解析 ================= */
  function parseItem(raw) {
    const content = raw.content || '';
    const srcs = [];
    const re = /<img[^>]+src="([^"]+)"/g;
    let m;
    while ((m = re.exec(content))) srcs.push(m[1]);
    const text = content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      id: raw.id,
      author: raw.author || '佚名',
      date: raw.date_gmt,
      oo: raw.vote_positive | 0,
      xx: raw.vote_negative | 0,
      cc: raw.sub_comment_count | 0,
      text: text.slice(0, 120),
      img: srcs[0] || null,
      imgs: srcs, // 全部图片 src
      link: '/t/' + raw.id,
    };
  }
  // 兼容旧缓存（imgs 曾是数量）
  function imgList(it) {
    if (Array.isArray(it.imgs)) return it.imgs;
    return it.img ? [it.img] : [];
  }

  /* ================= 快照 ================= */
  function bumpHist(it) {
    const h = store.hist[it.id] || (store.hist[it.id] = {});
    h[todayStr()] = it.oo; // 每天保留最新一次观测值
  }
  // 时段起点基线：取 <= periodStart 的最近一次快照
  function getBaseline(id, periodStart) {
    const h = store.hist[id];
    if (!h) return null;
    const ps = fmtDate(periodStart);
    let best = null;
    for (const d of Object.keys(h)) if (d <= ps && (best === null || d > best)) best = d;
    return best === null ? null : h[best];
  }

  /* ================= 扫描 ================= */
  let scanning = false;
  async function ensureCoverage(toDate, force, onProgress) {
    store.load();
    const meta = store.meta;
    // 已知可访问下限（匿名墙，code 1000 是唯一可信信号）：非强制刷新时不再重复撞墙；
    // 若用户之后登录了账号，点 🔄 强制刷新即可突破并在下方清除该标记
    const earliestKnown = meta.earliestReachable ? new Date(meta.earliestReachable) : null;

    const domPage = getDomPage();
    if (!domPage) throw new Error('无法从页面读取当前页码，请刷新后重试');
    const newest = await getNewestPage(domPage);

    const preKeys = new Set(Object.keys(store.items));
    let coveredUntil = meta.coveredUntil ? new Date(meta.coveredUntil) : null;
    let oldestFetched = null;
    let cutoff = false;
    let pagesDone = 0;
    let page = newest;
    let done = false;

    while (page >= 1 && !done && pagesDone < MAX_PAGES) {
      const batchPages = [page, page - 1, page - 2].filter((p) => p >= 1);
      const resps = await Promise.all(batchPages.map((p) => fetchPage(p).catch((e) => ({ __err: e }))));
      for (let i = 0; i < resps.length; i++) {
        const resp = resps[i];
        if (resp.__err) throw new Error('网络错误：' + resp.__err.message);
        if (resp.code === 1000) { cutoff = true; done = true; break; }
        if (resp.code !== 0) { done = true; break; }
        const list = (resp.data && resp.data.list) || [];
        if (!list.length) { done = true; break; }
        let allKnown = true;
        for (const raw of list) {
          const it = parseItem(raw);
          const k = String(it.id);
          if (!preKeys.has(k)) allKnown = false;
          store.items[k] = it;
          bumpHist(it);
          const dt = new Date(it.date);
          if (!oldestFetched || dt < oldestFetched) oldestFetched = dt;
        }
        pagesDone++;
        if (onProgress) onProgress({ pagesDone, page: batchPages[i], newest, count: Object.keys(store.items).length, oldest: oldestFetched });
        const oldestOnPage = new Date(list[list.length - 1].date_gmt);
        if (oldestOnPage < toDate) { done = true; break; }                 // 已覆盖目标时段
        if (!force && allKnown && coveredUntil && coveredUntil <= toDate) { done = true; break; } // 进入历史缓存区
        if (!force && earliestKnown && oldestOnPage <= earliestKnown) { done = true; break; } // 已到已知可访问下限
      }
      page -= batchPages.length;
      if (!done) await sleep(REQ_DELAY);
    }

    if (oldestFetched) {
      coveredUntil = coveredUntil && coveredUntil < oldestFetched ? coveredUntil : oldestFetched;
      meta.coveredUntil = coveredUntil.toISOString();
      if (cutoff) meta.earliestReachable = oldestFetched.toISOString();
      // 未触发登录墙且已越过旧的墙：墙已失效（如已登录），清除标记
      else if (earliestKnown && oldestFetched < earliestKnown) meta.earliestReachable = null;
    }
    meta.lastScan = Date.now();
    store.save();
    return { cutoff, count: Object.keys(store.items).length, oldest: oldestFetched };
  }

  /* ================= 排名 ================= */
  function periodStart(key) {
    const now = new Date();
    if (key === 'day') return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return new Date(now.getTime() - PERIODS[key].days * 864e5);
  }
  function enrich(it, start) {
    const pub = new Date(it.date);
    let delta = null, baselineKnown = false;
    if (pub >= start) { delta = it.oo; baselineKnown = true; } // 时段内发布：全部 OO 都是时段内新增
    else {
      const b = getBaseline(it.id, start);
      if (b != null) { delta = Math.max(0, it.oo - b); baselineKnown = true; }
    }
    return Object.assign({}, it, { delta, baselineKnown });
  }
  function getList(key, sortMode) {
    store.load();
    const start = periodStart(key);
    const list = Object.values(store.items)
      .filter((it) => new Date(it.date) >= start)
      .map((it) => enrich(it, start));
    if (sortMode === 'delta') {
      list.sort((a, b) => ((b.delta == null ? -1 : b.delta) - (a.delta == null ? -1 : a.delta)) || (b.oo - a.oo));
    } else {
      list.sort((a, b) => (b.oo - a.oo) || ((b.delta || 0) - (a.delta || 0)));
    }
    return { list, start };
  }

  /* ================= UI ================= */
  const CSS = `
.jdhot-fab{position:fixed;right:18px;bottom:96px;z-index:99990;border:none;border-radius:999px;
  padding:10px 16px;font-size:14px;font-weight:700;cursor:pointer;color:#fff;
  background:linear-gradient(135deg,#ff7a45,#e6484d);box-shadow:0 4px 14px rgba(230,72,77,.4)}
.jdhot-fab:hover{transform:translateY(-2px)}
.jdhot-overlay{position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.72);display:none;overflow:auto}
.jdhot-overlay.open{display:block}
.jdhot-panel{max-width:1120px;margin:3vh auto 5vh;background:var(--bg-surface,#fff);color:var(--text-primary,#222);
  border-radius:12px;padding:16px 20px 24px;box-shadow:0 12px 48px rgba(0,0,0,.4)}
.jdhot-head{display:flex;flex-wrap:wrap;align-items:center;gap:10px;border-bottom:1px solid var(--border-default,#e3e3e3);padding-bottom:10px}
.jdhot-title{font-size:18px;font-weight:800;margin-right:6px}
.jdhot-tabs{display:flex;gap:6px}
.jdhot-tabs button{border:1px solid var(--border-default,#ddd);background:var(--bg-secondary,#f5f5f5);color:var(--text-primary,#333);
  border-radius:999px;padding:6px 18px;font-size:14px;cursor:pointer}
.jdhot-tabs button.on{background:#e6484d;border-color:#e6484d;color:#fff;font-weight:700}
.jdhot-sort{margin-left:auto;display:flex;align-items:center;gap:6px;font-size:13px;color:var(--text-secondary,#888)}
.jdhot-sort button{border:1px solid var(--border-default,#ddd);background:transparent;color:var(--text-secondary,#888);
  border-radius:6px;padding:4px 10px;font-size:13px;cursor:pointer}
.jdhot-sort button.on{background:var(--interactive-primary,#2f5e88);border-color:var(--interactive-primary,#2f5e88);color:#fff}
.jdhot-icon-btn{border:1px solid var(--border-default,#ddd);background:transparent;color:var(--text-primary,#333);
  border-radius:6px;width:32px;height:32px;font-size:16px;cursor:pointer;line-height:1}
.jdhot-status{font-size:12px;color:var(--text-secondary,#999);margin:8px 0 4px;min-height:18px}
.jdhot-progress{height:3px;background:var(--bg-secondary,#eee);border-radius:2px;overflow:hidden;margin-bottom:10px;visibility:hidden}
.jdhot-progress.run{visibility:visible}
.jdhot-progress i{display:block;height:100%;width:40%;background:linear-gradient(90deg,#ff7a45,#e6484d);border-radius:2px;animation:jdhot-slide 1.1s infinite}
@keyframes jdhot-slide{0%{margin-left:-40%}100%{margin-left:100%}}
.jdhot-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}
.jdhot-card{display:block;border:1px solid var(--border-default,#e6e6e6);border-radius:10px;overflow:hidden;
  background:var(--bg-surface,#fff);color:var(--text-primary,#222);text-decoration:none;transition:transform .12s,box-shadow .12s}
.jdhot-card:hover{transform:translateY(-3px);box-shadow:0 8px 20px rgba(0,0,0,.15);text-decoration:none;color:var(--text-primary,#222)}
.jdhot-imgwrap{position:relative;height:190px;background:var(--bg-secondary,#f2f2f2);overflow:hidden}
.jdhot-imgwrap img{width:100%;height:100%;object-fit:cover;display:block}
.jdhot-noimg{display:flex;align-items:center;justify-content:center;height:100%;font-size:32px;color:var(--text-secondary,#bbb)}
.jdhot-nimg{position:absolute;right:6px;top:6px;background:rgba(0,0,0,.6);color:#fff;font-size:11px;border-radius:4px;padding:1px 6px}
.jdhot-rank{position:absolute;left:6px;top:6px;background:rgba(0,0,0,.55);color:#ffd666;font-size:12px;font-weight:700;border-radius:4px;padding:1px 7px}
.jdhot-rank.top{background:#e6484d;color:#fff}
.jdhot-info{padding:8px 10px 10px}
.jdhot-votes{display:flex;align-items:baseline;gap:8px}
.jdhot-oo{color:#e6484d;font-weight:800;font-size:16px}
.jdhot-xx{color:var(--text-secondary,#999);font-size:12px}
.jdhot-delta{color:#2f9e44;font-weight:700;font-size:13px}
.jdhot-nobase{color:var(--text-secondary,#aaa);font-size:11px;border:1px dashed var(--border-default,#ccc);border-radius:4px;padding:0 4px}
.jdhot-text{font-size:12px;color:var(--text-secondary,#777);margin-top:4px;line-height:1.4;height:2.8em;overflow:hidden}
.jdhot-meta{font-size:11px;color:var(--text-secondary,#aaa);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.jdhot-morewrap{text-align:center;margin-top:16px}
.jdhot-more{border:1px solid var(--border-default,#ddd);background:var(--bg-secondary,#f5f5f5);color:var(--text-primary,#333);
  border-radius:999px;padding:8px 26px;font-size:14px;cursor:pointer}
.jdhot-empty{text-align:center;color:var(--text-secondary,#999);padding:60px 0;font-size:14px}
/* 流式视图 */
.jdhot-feed{max-width:760px;margin:0 auto;display:flex;flex-direction:column;gap:18px}
.jdhot-feed-item{border:1px solid var(--border-default,#e6e6e6);border-radius:10px;overflow:hidden;background:var(--bg-surface,#fff)}
.jdhot-feed-head{display:flex;align-items:center;gap:8px;padding:8px 12px;font-size:13px;color:var(--text-secondary,#999);flex-wrap:wrap}
.jdhot-feed-head .jdhot-oo{font-size:15px}
.jdhot-feed-rank{background:rgba(0,0,0,.55);color:#ffd666;font-size:12px;font-weight:700;border-radius:4px;padding:1px 7px}
.jdhot-feed-rank.top{background:#e6484d;color:#fff}
.jdhot-feed-author{color:var(--text-primary,#333);font-weight:600}
.jdhot-feed-head .jdhot-feed-gap{flex:1}
.jdhot-feed-imgs a{display:block;line-height:0}
.jdhot-feed-imgs img{width:100%;display:block;background:var(--bg-secondary,#f2f2f2);min-height:120px}
.jdhot-feed-text{padding:8px 12px 2px;font-size:13px;color:var(--text-secondary,#777);line-height:1.5}
.jdhot-feed-foot{padding:6px 12px 10px;font-size:12px;color:var(--text-secondary,#aaa)}
.jdhot-sentinel{text-align:center;color:var(--text-secondary,#999);font-size:13px;padding:18px 0 6px}
.jdhot-toast{position:fixed;top:20px;left:50%;transform:translate(-50%,-8px);z-index:100000;background:#333;color:#fff;
  padding:9px 18px;border-radius:8px;font-size:13px;opacity:0;transition:all .25s;pointer-events:none}
.jdhot-toast.show{opacity:1;transform:translate(-50%,0)}
html.dark-model .jdhot-imgwrap{background:#2a2a2a}
`;

  let ui = null; // {overlay, grid, status, bar, tabs, sortBtns, viewBtns, moreBtn, sentinel}
  const state = {
    period: 'day',
    sort: 'delta',
    sortTouched: false,
    view: 'grid', // grid | feed
    shown: PAGE_SIZE,
    currentList: [],
    lastScanInfo: null,
  };
  let feedRendered = 0; // 流式视图已渲染条数
  const tabDefaultSort = (p) => (p === 'day' ? 'delta' : 'total');

  function injectStyles() {
    const s = el('style');
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function buildUI() {
    const overlay = el('div', 'jdhot-overlay');
    const panel = el('div', 'jdhot-panel');
    overlay.appendChild(panel);

    const head = el('div', 'jdhot-head');
    head.appendChild(el('span', 'jdhot-title', '🔥 女装热榜'));
    const tabs = el('div', 'jdhot-tabs');
    for (const key of Object.keys(PERIODS)) {
      const b = el('button', '', PERIODS[key].label);
      b.dataset.period = key;
      b.title = PERIODS[key].hint;
      b.onclick = () => switchTab(key);
      tabs.appendChild(b);
    }
    head.appendChild(tabs);

    const sort = el('div', 'jdhot-sort');
    sort.appendChild(el('span', '', '排序'));
    const sortBtns = {};
    for (const [k, label] of [['delta', '新增 OO'], ['total', '累计 OO']]) {
      const b = el('button', '', label);
      b.onclick = () => { state.sortTouched = true; state.sort = k; renderList(); syncSortBtns(); };
      sortBtns[k] = b;
      sort.appendChild(b);
    }
    head.appendChild(sort);

    const view = el('div', 'jdhot-sort');
    view.appendChild(el('span', '', '视图'));
    const viewBtns = {};
    for (const [k, label] of [['grid', '网格'], ['feed', '流式']]) {
      const b = el('button', '', label);
      b.onclick = () => setView(k);
      viewBtns[k] = b;
      view.appendChild(b);
    }
    head.appendChild(view);

    const refreshBtn = el('button', 'jdhot-icon-btn', '🔄');
    refreshBtn.title = '重新扫描（忽略缓存）';
    refreshBtn.onclick = () => renderTab(true);
    head.appendChild(refreshBtn);

    const closeBtn = el('button', 'jdhot-icon-btn', '✕');
    closeBtn.title = '关闭 (Esc)';
    closeBtn.onclick = closeOverlay;
    head.appendChild(closeBtn);
    panel.appendChild(head);

    const status = el('div', 'jdhot-status', '');
    panel.appendChild(status);
    const bar = el('div', 'jdhot-progress', '<i></i>');
    panel.appendChild(bar);

    const grid = el('div', 'jdhot-grid');
    panel.appendChild(grid);
    const moreWrap = el('div', 'jdhot-morewrap');
    const moreBtn = el('button', 'jdhot-more', '加载更多');
    moreBtn.onclick = () => { state.shown += PAGE_SIZE; renderGrid(); };
    moreWrap.appendChild(moreBtn);
    panel.appendChild(moreWrap);
    const sentinel = el('div', 'jdhot-sentinel', '');
    panel.appendChild(sentinel);

    overlay.onclick = (e) => { if (e.target === overlay) closeOverlay(); };
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeOverlay(); });
    document.body.appendChild(overlay);

    // 流式视图：滚动到底部附近自动加载下一批
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && state.view === 'feed') appendFeedItems();
    }, { root: overlay, rootMargin: '900px' });
    observer.observe(sentinel);

    ui = { overlay, grid, status, bar, tabs, sortBtns, viewBtns, moreBtn, sentinel, refreshBtn };
  }

  function syncTabBtns() {
    for (const b of ui.tabs.children) b.classList.toggle('on', b.dataset.period === state.period);
  }
  function syncSortBtns() {
    ui.sortBtns.delta.classList.toggle('on', state.sort === 'delta');
    ui.sortBtns.total.classList.toggle('on', state.sort === 'total');
  }
  function syncViewBtns() {
    ui.viewBtns.grid.classList.toggle('on', state.view === 'grid');
    ui.viewBtns.feed.classList.toggle('on', state.view === 'feed');
  }
  function setView(v) {
    if (state.view === v) return;
    state.view = v;
    store.load();
    store.meta.view = v;
    store.save();
    syncViewBtns();
    renderList();
  }

  function openOverlay() {
    ui.overlay.classList.add('open');
    document.body.style.overflow = 'hidden';
    ui.overlay.scrollTop = 0;
    renderTab(false);
  }
  function closeOverlay() {
    ui.overlay.classList.remove('open');
    document.body.style.overflow = '';
  }

  function switchTab(key) {
    state.period = key;
    state.shown = PAGE_SIZE;
    if (!state.sortTouched) state.sort = tabDefaultSort(key);
    syncTabBtns();
    syncSortBtns();
    ui.overlay.scrollTop = 0;
    renderTab(false);
  }

  function setProgress(run, text) {
    ui.bar.classList.toggle('run', !!run);
    if (text != null) ui.status.textContent = text;
  }

  async function renderTab(force) {
    if (scanning) return;
    scanning = true;
    ui.refreshBtn.disabled = true;
    syncTabBtns();
    syncSortBtns();
    syncViewBtns();
    const periodAtStart = state.period;
    const start = periodStart(state.period);
    try {
      setProgress(true, '正在扫描数据…');
      const info = await ensureCoverage(start, force, (p) => {
        setProgress(true, `正在扫描… 第 ${p.page}/${p.newest} 页 · 已收录 ${p.count} 条 · 最早 ${p.oldest ? fmtDate(p.oldest) : '-'}`);
      });
      state.lastScanInfo = info;
      if (info.cutoff) {
        toast('已扫描到可访问下限：更早的数据需登录煎蛋账号，登录后点 🔄 重试', 3600);
      }
    } catch (e) {
      console.error('[jdhot]', e);
      toast('扫描失败：' + e.message, 3500);
    } finally {
      scanning = false;
      ui.refreshBtn.disabled = false;
      setProgress(false);
    }
    renderList();
    // 扫描期间用户切换了 Tab：为新时段补一次覆盖扫描
    if (state.period !== periodAtStart) renderTab(false);
  }

  function renderList() {
    const { list } = getList(state.period, state.sort);
    state.currentList = list;
    state.shown = PAGE_SIZE;
    feedRendered = 0;
    updateStatus();
    if (state.view === 'feed') renderFeed();
    else renderGrid();
  }

  function updateStatus() {
    store.load();
    const meta = store.meta;
    const total = state.currentList.length;
    const parts = [`${PERIODS[state.period].label}（${PERIODS[state.period].hint}）共 ${total} 条`];
    if (meta.coveredUntil) parts.push(`数据覆盖 ${fmtDate(new Date(meta.coveredUntil))} 至今`);
    if (meta.lastScan) parts.push(`${new Date(meta.lastScan).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 更新`);
    if (meta.earliestReachable) parts.push('⚠️ 已到可访问下限（登录后点 🔄 获取更早数据）');
    parts.push(state.sort === 'delta' ? '按时段新增 OO 排名' : '按累计 OO 排名');
    ui.status.textContent = parts.join(' · ');
  }

  function renderGrid() {
    ui.grid.className = 'jdhot-grid';
    const list = state.currentList.slice(0, state.shown);
    ui.grid.innerHTML = '';
    if (!list.length) {
      ui.grid.appendChild(el('div', 'jdhot-empty', '该时段暂无数据，点右上角 🔄 扫描试试'));
    }
    list.forEach((it, i) => ui.grid.appendChild(card(it, i)));
    const rest = state.currentList.length - state.shown;
    ui.moreBtn.parentElement.style.display = rest > 0 ? '' : 'none';
    if (rest > 0) ui.moreBtn.textContent = `加载更多（还有 ${rest} 条）`;
    ui.sentinel.style.display = 'none';
  }

  /* ---------- 流式视图 ---------- */
  function renderFeed() {
    ui.grid.className = 'jdhot-feed';
    ui.grid.innerHTML = '';
    ui.moreBtn.parentElement.style.display = 'none';
    feedRendered = 0;
    if (!state.currentList.length) {
      ui.grid.appendChild(el('div', 'jdhot-empty', '该时段暂无数据，点右上角 🔄 扫描试试'));
      ui.sentinel.style.display = 'none';
      return;
    }
    appendFeedItems();
  }

  function appendFeedItems() {
    const list = state.currentList;
    if (feedRendered >= list.length) {
      ui.sentinel.textContent = list.length > PAGE_SIZE ? '— 已经到底啦 —' : '';
      return;
    }
    const next = Math.min(feedRendered + PAGE_SIZE, list.length);
    const frag = document.createDocumentFragment();
    for (let i = feedRendered; i < next; i++) frag.appendChild(feedCard(list[i], i));
    ui.grid.appendChild(frag);
    feedRendered = next;
    ui.sentinel.style.display = '';
    ui.sentinel.textContent = feedRendered < list.length
      ? `下拉加载更多…（${feedRendered}/${list.length}）`
      : (list.length > PAGE_SIZE ? '— 已经到底啦 —' : '');
  }

  function feedCard(it, idx) {
    const item = el('div', 'jdhot-feed-item');

    const head = el('div', 'jdhot-feed-head');
    head.appendChild(el('span', 'jdhot-feed-rank' + (idx < 3 ? ' top' : ''), '#' + (idx + 1)));
    head.appendChild(el('span', 'jdhot-feed-author', esc(it.author)));
    head.appendChild(el('span', '', relTime(it.date)));
    head.appendChild(el('span', 'jdhot-feed-gap'));
    let badge = '';
    if (state.sort === 'delta') {
      badge = it.baselineKnown
        ? `<span class="jdhot-delta">+${it.delta}</span>`
        : `<span class="jdhot-nobase">无基线</span>`;
    } else if (it.baselineKnown && it.delta > 0) {
      badge = `<span class="jdhot-delta">+${it.delta}</span>`;
    }
    head.appendChild(el('span', '',
      `<span class="jdhot-oo">OO ${it.oo}</span> ${badge} <span class="jdhot-xx">XX ${it.xx}</span> · 💬 ${it.cc}`));
    item.appendChild(head);

    const imgs = imgList(it);
    if (imgs.length) {
      const box = el('div', 'jdhot-feed-imgs');
      for (const src of imgs) {
        const a = el('a');
        a.href = it.link;
        a.target = '_blank';
        a.rel = 'noopener';
        const img = el('img');
        img.loading = 'lazy';
        img.src = src;
        img.alt = '';
        a.appendChild(img);
        box.appendChild(a);
      }
      item.appendChild(box);
    }
    if (it.text) item.appendChild(el('div', 'jdhot-feed-text', esc(it.text)));

    const foot = el('div', 'jdhot-feed-foot');
    foot.appendChild(el('a', '', '查看原帖 #' + it.id));
    foot.firstChild.href = it.link;
    foot.firstChild.target = '_blank';
    foot.firstChild.rel = 'noopener';
    item.appendChild(foot);
    return item;
  }

  function card(it, idx) {
    const a = el('a', 'jdhot-card');
    a.href = it.link;
    a.target = '_blank';
    a.rel = 'noopener';

    const wrap = el('div', 'jdhot-imgwrap');
    if (it.img) {
      const img = el('img');
      img.loading = 'lazy';
      img.src = it.img;
      img.alt = '';
      wrap.appendChild(img);
    } else {
      wrap.appendChild(el('div', 'jdhot-noimg', '📝'));
    }
    if (idx < 3) wrap.appendChild(el('span', 'jdhot-rank top', '#' + (idx + 1)));
    else wrap.appendChild(el('span', 'jdhot-rank', '#' + (idx + 1)));
    if (imgList(it).length > 1) wrap.appendChild(el('span', 'jdhot-nimg', '🖼 ' + imgList(it).length));
    a.appendChild(wrap);

    const info = el('div', 'jdhot-info');
    let badge = '';
    if (state.sort === 'delta') {
      badge = it.baselineKnown
        ? `<span class="jdhot-delta">+${it.delta}</span>`
        : `<span class="jdhot-nobase">无基线</span>`;
    } else if (it.baselineKnown && it.delta > 0) {
      badge = `<span class="jdhot-delta">+${it.delta}</span>`;
    }
    info.appendChild(el('div', 'jdhot-votes',
      `<span class="jdhot-oo">OO ${it.oo}</span>${badge}<span class="jdhot-xx">XX ${it.xx}</span>`));
    if (it.text) info.appendChild(el('div', 'jdhot-text', esc(it.text)));
    info.appendChild(el('div', 'jdhot-meta',
      `${esc(it.author)} · ${relTime(it.date)} · 💬 ${it.cc}`));
    a.appendChild(info);
    return a;
  }

  /* ================= 启动 ================= */
  function init() {
    store.load();
    if (store.meta.view === 'feed') state.view = 'feed';
    injectStyles();
    buildUI();
    const fab = el('button', 'jdhot-fab', '📊 热榜');
    fab.title = '女装 OO 热榜（日/周/月）';
    fab.onclick = openOverlay;
    document.body.appendChild(fab);
    console.log('[jdhot] 女装热榜已加载');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
