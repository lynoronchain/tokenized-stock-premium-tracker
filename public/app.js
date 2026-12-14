// Tokenized Stock Premium Tracker front end. All numbers come from /api/overview and /api/token/:id.
(function () {
  const $ = (s) => document.querySelector(s);
  const S = { data: null, basis: 'onchain', thr: 1, liqOnly: true, sel: null, detail: null, alerts: [], inAlert: {}, notify: false, next: 0 };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = (n, d) => { if (n == null) return 'n/a'; const a = Math.abs(n); if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B'; if (a >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M'; if (a >= 1e4) return '$' + (n / 1e3).toFixed(0) + 'K'; if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K'; return '$' + n.toFixed(d == null ? 2 : d); };
  const px = (n) => (n == null ? 'n/a' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const sg = (n, d) => (n == null ? 'n/a' : (n >= 0 ? '+' : '') + n.toFixed(d == null ? 2 : d) + '%');
  const utc = (s) => (s ? s.replace('T', ' ').slice(0, 16) + ' UTC' : '');
  const ago = (s) => { if (!s) return 'n/a'; const m = Math.round((Date.now() - Date.parse(s)) / 60000); if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; const h = Math.round(m / 60); if (h < 48) return h + ' h ago'; return Math.round(h / 24) + ' days ago'; };
  const median = (a) => { const s = a.slice().sort((x, y) => x - y); if (!s.length) return null; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const open = () => S.data && S.data.market.state === 'open';
  const gapOf = (r) => (S.basis === 'cg' ? r.premiumPct.cg : r.premiumPct.onchain);
  const liquid = (r) => (r.onchain.liquidityUsd || 0) >= 250000 && (r.onchain.tx1h || 0) > 0;
  function risks(r) {
    const out = []; const l = r.onchain.liquidityUsd || 0;
    if (l >= 1e6) out.push(['ok', 'Deep']); else if (l >= 250000) out.push(['info', 'Moderate']); else if (l >= 50000) out.push(['warn', 'Low liquidity']); else out.push(['low', 'Thin']);
    if (!(r.onchain.tx1h > 0)) out.push(['warn', 'No trades 1h']);
    if (r.onchain.price && r.cg.price && Math.abs(r.onchain.price / r.cg.price - 1) > 0.01) out.push(['warn', 'Sources differ']);
    if (r.rpc && r.rpc.pausable && r.rpc.pausable.paused) out.push(['low', 'Paused']);
    if (r.onchain.multiplier && Math.abs(r.onchain.multiplier - 1) > 1e-9) out.push(['info', '×' + (+r.onchain.multiplier.toFixed(4))]);
    if (!r.ref.price) out.push(['low', 'No reference']);
    return out;
  }

  function renderMarket() {
    const m = S.data.market; const el = $('#mkt'); el.className = 'mkt ' + m.state;
    const tz = (s) => new Date(s).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
    $('#mktText').textContent = m.state === 'open' ? 'US market open · live reference (closes ' + tz(m.regularEnd) + ' Madrid)' : 'US market closed · gaps vs last close' + (m.regularStart && Date.parse(m.regularStart) > Date.now() ? ' (opens ' + tz(m.regularStart) + ' Madrid)' : '');
  }

  function renderCards() {
    const rows = S.data.rows.filter((r) => gapOf(r) != null); const base = S.liqOnly ? rows.filter(liquid) : rows;
    const gaps = base.map((r) => ({ r, g: gapOf(r) }));
    const med = median(gaps.map((x) => Math.abs(x.g)));
    const up = gaps.slice().sort((a, b) => b.g - a.g)[0], dn = gaps.slice().sort((a, b) => a.g - b.g)[0];
    const hits = rows.filter((r) => Math.abs(gapOf(r)) > S.thr), hitsL = hits.filter(liquid);
    const multi = S.data.rows.filter((r) => r.onchain.multiplier && Math.abs(r.onchain.multiplier - 1) > 1e-9);
    const worst = multi.filter((r) => r.onchain.rawPremiumPct != null && r.premiumPct.onchain != null).sort((a, b) => Math.abs(b.onchain.rawPremiumPct - b.premiumPct.onchain) - Math.abs(a.onchain.rawPremiumPct - a.premiumPct.onchain))[0];
    const vs = open() ? 'vs live price' : 'vs last close';
    const C = [
      { k: 'Median absolute gap', v: med == null ? 'n/a' : med.toFixed(2) + '%', c: 'sky', d: base.length + ' ' + (S.liqOnly ? 'liquid ' : '') + 'tokens, ' + (S.basis === 'cg' ? 'CoinGecko aggregate' : 'Solana DEX per share') + ', ' + vs + '.', rk: open() ? '' : 'Market closed: gaps can reflect weekend or overnight moves' },
      { k: 'Largest gap above', v: up ? sg(up.g) : 'n/a', c: 'sky', d: up ? '<b>' + esc(up.r.symbol) + '</b> vs ' + esc(up.r.ticker) + ' ' + px(up.r.ref.price) + ' · liquidity ' + usd(up.r.onchain.liquidityUsd) : '', rk: up ? risks(up.r).filter((x) => x[0] !== 'ok' && x[0] !== 'info').map((x) => x[1]).join(' · ') : '' },
      { k: 'Largest gap below', v: dn ? sg(dn.g) : 'n/a', c: 'vi', d: dn ? '<b>' + esc(dn.r.symbol) + '</b> vs ' + esc(dn.r.ticker) + ' ' + px(dn.r.ref.price) + ' · liquidity ' + usd(dn.r.onchain.liquidityUsd) : '', rk: dn ? risks(dn.r).filter((x) => x[0] !== 'ok' && x[0] !== 'info').map((x) => x[1]).join(' · ') : '' },
      { k: 'Over your ' + S.thr + '% alert', v: String(hits.length), c: 'am', d: hitsL.length + ' of them with $250K+ liquidity and recent trades. ' + (hits.length ? hits.slice(0, 4).map((r) => esc(r.symbol)).join(', ') : ''), rk: '' },
      { k: 'Multiplier check', v: multi.length + ' / ' + S.data.rows.length, c: 'em', d: 'mints carry a Scaled UI multiplier. ' + (worst ? 'Raw price for <b>' + esc(worst.symbol) + '</b> would read ' + sg(worst.onchain.rawPremiumPct, 1) + '; per share it is ' + sg(worst.premiumPct.onchain) + '.' : ''), rk: 'Read from the mint via Solana RPC' },
    ];
    $('#cards').innerHTML = C.map((c) => '<div class="card kc"><div class="k">' + c.k + '</div><div class="v ' + c.c + '">' + c.v + '</div><div class="d">' + c.d + '</div>' + (c.rk ? '<div class="rk">' + esc(c.rk) + '</div>' : '') + '</div>').join('');
  }

  function gapCell(g, r) {
    if (g == null) return '<span class="mut">n/a</span>';
    const weak = (r.onchain.liquidityUsd || 0) < 50000 || !(r.onchain.tx1h > 0);
    return '<span class="gap ' + (g >= 0 ? 'up' : 'dn') + (Math.abs(g) > S.thr ? ' hit' : '') + (weak && S.basis === 'onchain' ? ' dim' : '') + '">' + sg(g) + '</span>';
  }
  function renderTable() {
    const rows = S.data.rows.slice().sort((a, b) => (b.onchain.liquidityUsd || 0) - (a.onchain.liquidityUsd || 0));
    $('#tbl tbody').innerHTML = rows.map((r) => {
      const hit = gapOf(r) != null && Math.abs(gapOf(r)) > S.thr;
      return '<tr data-id="' + r.id + '" class="' + (hit ? 'alert ' : '') + (S.sel === r.id ? 'sel' : '') + '"><td><div class="tk">' + (r.image ? '<img src="' + esc(r.image) + '" alt="">' : '') + '<div><b>' + esc(r.symbol) + '</b><small>' + esc(r.name) + '</small></div></div></td>' +
        '<td class="r"><b>' + px(r.ref.price) + '</b><span class="sm2">' + esc(r.ticker) + ' · ' + (r.ref.source ? esc(r.ref.source) : 'n/a') + (open() ? ' · live' : ' · last close') + '</span></td>' +
        '<td class="r">' + px(r.cg.price) + '<span class="sm2">' + (r.cg.lastUpdated ? ago(r.cg.lastUpdated) : '') + '</span></td><td class="r">' + gapCell(r.premiumPct.cg, r) + '</td>' +
        '<td class="r">' + px(r.onchain.price) + '<span class="sm2">' + (Math.abs((r.onchain.multiplier || 1) - 1) > 1e-9 ? 'raw ' + px(r.onchain.rawPrice) + ' ÷ ' + (+r.onchain.multiplier.toFixed(4)) : 'multiplier 1') + '</span></td><td class="r">' + gapCell(r.premiumPct.onchain, r) + '</td>' +
        '<td class="r">' + usd(r.onchain.liquidityUsd) + '<span class="sm2">' + (r.onchain.pools[0] ? esc(r.onchain.pools[0].dex) : '') + '</span></td><td class="r">' + usd(r.onchain.volume24hUsd) + '</td><td class="r">' + (r.onchain.tx1h == null ? 'n/a' : r.onchain.tx1h) + '</td>' +
        '<td>' + risks(r).map((x) => '<span class="rb ' + x[0] + '">' + esc(x[1]) + '</span>').join('') + '</td></tr>';
    }).join('');
    $('#tableHint').textContent = S.data.rows.length + ' tokenized stocks and ETFs on Solana · ' + (open() ? 'reference = live regular-session price' : 'reference = last regular-session close');
  }

  function checkAlerts(first) {
    const now = new Date().toISOString();
    for (const r of S.data.rows) {
      const g = gapOf(r); if (g == null) continue; const over = Math.abs(g) > S.thr; const was = S.inAlert[r.id];
      if (over && !was) { S.alerts.unshift({ t: now, sym: r.symbol, g, msg: (first ? 'On load: ' : '') + r.symbol + ' gap ' + sg(g) + ' ' + (open() ? 'vs live ' : 'vs last close ') + r.ticker, liq: r.onchain.liquidityUsd, cls: 'new' }); if (S.notify && !first) try { new Notification('Premium alert: ' + r.symbol, { body: r.symbol + ' gap ' + sg(g) + ' vs ' + r.ticker }); } catch (e) {} }
      if (!over && was) S.alerts.unshift({ t: now, sym: r.symbol, g, msg: r.symbol + ' back within ' + S.thr + '% (' + sg(g) + ')', cls: '' });
      S.inAlert[r.id] = over;
    }
    S.alerts = S.alerts.slice(0, 60);
    $('#alerts').innerHTML = S.alerts.length ? S.alerts.map((a) => '<div class="al ' + a.cls + '"><span class="t">' + a.t.slice(11, 19) + ' UTC</span><span>' + esc(a.msg) + '</span>' + (a.liq != null ? '<span class="mut" style="margin-left:auto">liq ' + usd(a.liq) + '</span>' : '') + '</div>').join('') : '<div class="mut">No token is over the threshold right now.</div>';
    $('#alertHint').textContent = 'Threshold ' + S.thr + '% · basis: ' + (S.basis === 'cg' ? 'CoinGecko aggregate' : 'Solana DEX per share') + ' · checked every 60s';
  }

  function renderMethod() {
    const D = S.data; $('#fetchInfo').textContent = 'Fetched ' + utc(D.fetchedAt);
    const refT = D.rows.map((r) => r.ref.time).filter(Boolean).sort().pop();
    const slot = (D.rows.find((r) => r.rpc && r.rpc.slot) || {}).rpc;
    $('#calls').innerHTML = 'CoinGecko: ' + esc(D.sources.coingecko.join(' · ')) + '<br>Reference: ' + esc(D.sources.reference) + (refT ? ', latest ' + utc(refT) : '') + '<br>Solana: ' + esc(D.sources.solana) + (slot ? ' at slot ' + slot.slot : '') + (D.rpcError ? ' (unavailable: ' + esc(D.rpcError) + ')' : '') + '<br>Server cache 60s · built in ' + D.buildMs + ' ms';
  }

  function renderAll() { renderMarket(); renderCards(); renderTable(); renderMethod(); }

  // ---------- detail ----------
  async function openDetail(id) {
    S.sel = id; renderTable(); const r = S.data.rows.find((x) => x.id === id); const box = $('#detail'); box.hidden = false;
    $('#dTitle').innerHTML = esc(r.symbol) + ' <span class="mut" style="font-weight:600">vs ' + esc(r.ticker) + '</span>';
    $('#dHint').innerHTML = 'Loading history and quotes…'; $('#chart').innerHTML = ''; $('#quotes tbody').innerHTML = ''; renderIssuer(r);
    try { const res = await fetch('/api/token/' + id); const d = await res.json(); if (!res.ok) throw new Error(d.error); if (S.sel !== id) return; S.detail = d; renderChart(d, r); renderQuotes(d, r);
      $('#dHint').innerHTML = (d.history.pool ? 'Pool ' + esc(d.history.pool.name) + ' (' + esc(d.history.pool.dex) + ')' : '') + (d.lastTrade ? ' · last trade ' + ago(d.lastTrade.lastTradeAt) : '') + ' · <a href="https://solscan.io/token/' + esc(r.mint) + '" target="_blank" rel="noopener">Solscan</a>' + (d.history.pool ? ' · <a href="https://www.geckoterminal.com/solana/pools/' + esc(d.history.pool.address) + '" target="_blank" rel="noopener">Pool</a>' : '');
    } catch (e) { $('#dHint').innerHTML = '<span class="am">' + esc(e.message) + '</span>'; }
  }
  function renderChart(d, r) {
    const bars = (d.refBars || []).slice().sort((a, b) => a.t - b.t); const cs = d.history.candles.filter((c) => c.c != null);
    if (!cs.length) { $('#chart').innerHTML = '<div class="mut">No onchain history for this pool.</div>'; return; }
    const pts = cs.map((c) => { let b = null; for (const x of bars) { if (x.t <= c.t + 1800) b = x; else break; } const live = !!(b && c.t + 1800 - b.t < 3600); return { t: c.t, p: c.c, ref: b ? b.c : null, live, gap: b ? (c.c / b.c - 1) * 100 : null }; });
    const W = 900, H = 400, L = 64, R = 16, T = 14, mid = 250, B = 34; const t0 = pts[0].t, t1 = pts[pts.length - 1].t; const X = (t) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - R);
    const vals = pts.flatMap((p) => [p.p, p.ref]).filter((v) => v != null); let lo = Math.min(...vals), hi = Math.max(...vals); const padv = (hi - lo) * 0.08 || hi * 0.01; lo -= padv; hi += padv; const Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (mid - T - 10);
    const gm = Math.max(0.5, ...pts.map((p) => Math.abs(p.gap || 0))); const g0 = mid + 20, gH = H - B - g0; const GY = (g) => g0 + gH / 2 - (g / gm) * (gH / 2);
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '">';
    for (let i = 0; i <= 4; i++) { const v = lo + ((hi - lo) * i) / 4; s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="#1d2633"/><text x="' + (L - 8) + '" y="' + (Y(v) + 4) + '" fill="#8693a6" font-size="11" text-anchor="end">$' + v.toFixed(v > 100 ? 0 : 2) + '</text>'; }
    // closed-market shading
    let run = null; pts.forEach((p, i) => { if (!p.live && run === null) run = p.t; if ((p.live || i === pts.length - 1) && run !== null) { s += '<rect x="' + X(run) + '" y="' + T + '" width="' + Math.max(1, X(p.t) - X(run)) + '" height="' + (H - B - T) + '" fill="rgba(134,147,166,.06)"/>'; run = null; } });
    const line = (key, col, w, onlyLive) => { let d = ''; let pen = false; for (const p of pts) { const v = p[key]; if (v == null || (onlyLive && !p.live)) { pen = false; continue; } d += (pen ? 'L' : 'M') + X(p.t).toFixed(1) + ' ' + Y(v).toFixed(1); pen = true; } return '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="' + w + '"/>'; };
    s += line('ref', '#e8edf4', 2, true) + line('p', '#7dd3fc', 2.2, false);
    s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + GY(0) + '" y2="' + GY(0) + '" stroke="#2b3748"/>';
    for (const k of [gm, -gm]) s += '<text x="' + (L - 8) + '" y="' + (GY(k) + 4) + '" fill="#8693a6" font-size="11" text-anchor="end">' + sg(k, 1) + '</text>';
    const bw = Math.max(1.5, (W - L - R) / pts.length - 1); for (const p of pts) { if (p.gap == null) continue; const y = GY(Math.max(0, p.gap)), h = Math.abs(GY(p.gap) - GY(0)); s += '<rect x="' + (X(p.t) - bw / 2) + '" y="' + (p.gap >= 0 ? GY(p.gap) : GY(0)) + '" width="' + bw + '" height="' + Math.max(1, h) + '" fill="' + (p.live ? '#fbbf24' : '#5b6677') + '"/>'; }
    if (S.thr < gm) for (const k of [S.thr, -S.thr]) s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + GY(k) + '" y2="' + GY(k) + '" stroke="#fbbf24" stroke-dasharray="4 4" opacity=".5"/>';
    for (let i = 0; i <= 6; i++) { const t = t0 + ((t1 - t0) * i) / 6; const dt = new Date(t * 1000); s += '<text x="' + X(t) + '" y="' + (H - 12) + '" fill="#8693a6" font-size="11" text-anchor="middle">' + dt.toISOString().slice(5, 10) + ' ' + dt.toISOString().slice(11, 13) + 'h</text>'; }
    s += '<text x="' + L + '" y="' + (g0 - 4) + '" fill="#cdd7e5" font-size="12" font-weight="700">Gap</text></svg>';
    $('#chart').innerHTML = s;
    const live = pts.filter((p) => p.live && p.gap != null); const ag = live.map((p) => Math.abs(p.gap));
    $('#chartFoot').innerHTML = 'Hourly closes from the Solana pool (CoinGecko onchain OHLCV, ÷ multiplier per share) vs ' + esc(d.refSource || 'reference') + ' hourly bars. During market hours (' + live.length + ' hours): median |gap| <b>' + (ag.length ? median(ag).toFixed(2) + '%' : 'n/a') + '</b>, max <b>' + (ag.length ? Math.max(...ag).toFixed(2) + '%' : 'n/a') + '</b>. Grey bars and shading = market closed, measured against the last close.';
  }
  function renderQuotes(d, r) {
    const q = d.quotes || {}; const ref = r.ref.price;
    const deep = (imp) => imp != null && Math.abs(imp) <= 25;
    $('#quotes tbody').innerHTML = (q.sizes || []).map((x) => { const bOk = x.buyPrice && deep(x.buyImpactPct), sOk = x.sellPrice && deep(x.sellImpactPct);
      return '<tr><td><b>' + usd(x.usd, 0) + '</b></td>' + (bOk ? '<td class="r">' + px(x.buyPrice) + '</td><td class="r ' + (Math.abs(x.buyImpactPct) > 0.5 ? 'am' : '') + '">' + sg(x.buyImpactPct) + '</td>' : '<td class="r am" colspan="2">' + (x.buyPrice ? 'Not enough depth (impact &gt;25%)' : esc(x.buyError || 'n/a')) + '</td>') +
      (sOk ? '<td class="r">' + px(x.sellPrice) + '</td><td class="r ' + (Math.abs(x.sellImpactPct) > 0.5 ? 'am' : '') + '">' + sg(x.sellImpactPct) + '</td>' : '<td class="r am" colspan="2">' + (x.sellPrice ? 'Not enough depth (impact &gt;25%)' : esc(x.sellError || 'n/a')) + '</td>') +
      '<td class="r">' + (bOk && ref ? sg((x.buyPrice / ref - 1) * 100) : 'n/a') + '</td></tr>'; }).join('') || '<tr><td colspan="6" class="mut">' + esc(q.error || 'No quotes') + '</td></tr>';
    $('#quoteFoot').innerHTML = q.mid ? 'Executable prices per share from Jupiter routing (USDC ↔ ' + esc(r.symbol) + ', 0.5% slippage setting), using multiplier ' + (+q.multiplier.toFixed(6)) + '. Impact vs mid ' + px(q.mid) + ' (' + esc(q.midNote) + '). Quoted ' + utc(q.fetchedAt) + '; reference ' + esc(r.ticker) + ' ' + px(ref) + ' at ' + utc(r.ref.time) + '. Quotes only, nothing is traded.' : '';
  }
  function renderIssuer(r) {
    const x = r.rpc; if (!x || !x.ok) { $('#issuer').innerHTML = '<div class="mut">Solana RPC data unavailable.</div>'; return; }
    const sh = (a) => (a ? a.slice(0, 4) + '…' + a.slice(-4) : '');
    const su = x.scaledUi;
    const items = [
      ['Token program', x.program, x.extensions.length + ' extensions'],
      ['Supply', (x.uiSupply || x.supply || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' shares', 'raw ' + (x.supply || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' · ' + x.decimals + ' decimals'],
      ['Scaled UI multiplier', su ? String(+su.active.toFixed(6)) : 'none', su ? (su.newMultiplierAt ? 'last change ' + su.newMultiplierAt.slice(0, 10) + ' (' + (+su.multiplier.toFixed(6)) + ' → ' + (+su.newMultiplier.toFixed(6)) + ')' : '') : 'price is per token'],
      ['Mint authority', x.mintAuthority ? 'Issuer can mint' : 'Revoked', x.mintAuthority ? sh(x.mintAuthority) : ''],
      ['Freeze authority', x.freezeAuthority ? 'Issuer can freeze' : 'None', x.freezeAuthority ? sh(x.freezeAuthority) : ''],
      ['Permanent delegate', x.permanentDelegate ? 'Set (can move balances)' : 'None', typeof x.permanentDelegate === 'string' ? sh(x.permanentDelegate) : ''],
      ['Pausable', x.pausable ? (x.pausable.paused ? 'PAUSED now' : 'Can pause · not paused') : 'No', ''],
      ['Transfer hook', x.transferHook ? (x.transferHook.programId ? 'Active' : 'Configured, no program') : 'No', x.transferHook && x.transferHook.programId ? sh(x.transferHook.programId) : ''],
    ];
    $('#issuer').innerHTML = items.map((i) => '<div class="iv"><div class="l">' + i[0] + '</div><div class="x">' + esc(i[1]) + '</div>' + (i[2] ? '<div class="m">' + esc(i[2]) + '</div>' : '') + '</div>').join('');
    $('#issuerFoot').innerHTML = 'Read from the mint with getMultipleAccounts (jsonParsed) at slot ' + x.slot + '. Controls like these are common for regulated tokenized securities; they mean the issuer can act on supply and balances.';
  }

  // ---------- events ----------
  $('#basisSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; $('#basisSeg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); S.basis = b.dataset.b; S.inAlert = {}; S.alerts = []; if (S.data) { renderAll(); checkAlerts(true); } });
  $('#thr').addEventListener('change', (e) => { S.thr = +e.target.value; if (S.data) { renderAll(); checkAlerts(false); if (S.detail && S.sel) renderChart(S.detail, S.data.rows.find((r) => r.id === S.sel)); } });
  $('#liqOnly').addEventListener('change', (e) => { S.liqOnly = e.target.checked; if (S.data) renderCards(); });
  $('#tbl tbody').addEventListener('click', (e) => { const tr = e.target.closest('tr'); if (tr && tr.dataset.id) openDetail(tr.dataset.id); });
  $('#notifyBtn').addEventListener('click', async () => { if (!('Notification' in window)) return; const p = await Notification.requestPermission(); S.notify = p === 'granted'; $('#notifyBtn').textContent = S.notify ? 'Browser alerts on' : 'Alerts blocked by browser'; });

  async function load(first) {
    const st = $('#status');
    try {
      const res = await fetch('/api/overview'); const j = await res.json(); if (!res.ok) throw new Error(j.error || 'HTTP ' + res.status);
      S.data = j; window.__ov = j; st.className = 'status ok'; $('#statusText').textContent = 'Live · fetched ' + utc(j.fetchedAt);
      renderAll(); checkAlerts(first);
    } catch (e) { st.className = 'status err'; $('#statusText').textContent = 'Data unavailable'; if (first) $('#cards').innerHTML = '<div class="err" style="grid-column:1/-1">' + esc(e.message) + '</div>'; }
    S.next = Date.now() + 60000;
  }
  setInterval(() => { const s = Math.max(0, Math.round((S.next - Date.now()) / 1000)); $('#refresh').textContent = 'auto-refresh in ' + s + 's'; if (S.next && Date.now() >= S.next) { S.next = Date.now() + 60000; load(false); } }, 1000);
  load(true);
})();
