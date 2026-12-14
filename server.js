// Tokenized Stock Premium Tracker
// Tracks the premium or discount of tokenized stocks and ETFs (xStocks) on Solana against the real stock price.
// Token prices: CoinGecko (aggregate + Solana onchain DEX data). Reference stock price: Yahoo Finance (fallback: Nasdaq).
// Solana: mainnet RPC mint data (supply, authorities, Token-2022 extensions) and Jupiter quotes for trade-size impact.
// The CoinGecko key is read from the environment and only used on the server.
const express = require('express');
const path = require('path');

const PORT = process.env.PORT || 3003;
const CG = 'https://pro-api.coingecko.com/api/v3';
const RPC_URL = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const JUP = 'https://lite-api.jup.ag/swap/v1/quote';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; tokenized-stock-premium-tracker/1.0)', accept: 'application/json' };

// Tokenized stocks / ETFs tracked (CoinGecko coin id -> US reference ticker). Solana mints are read from CoinGecko.
const ASSETS = [
  ['nvidia-xstock', 'NVDA', 'Stock'], ['tesla-xstock', 'TSLA', 'Stock'], ['apple-xstock', 'AAPL', 'Stock'], ['sp500-xstock', 'SPY', 'ETF'],
  ['nasdaq-xstock', 'QQQ', 'ETF'], ['alphabet-xstock', 'GOOGL', 'Stock'], ['microstrategy-xstock', 'MSTR', 'Stock'], ['circle-xstock', 'CRCL', 'Stock'],
  ['meta-xstock', 'META', 'Stock'], ['amazon-xstock', 'AMZN', 'Stock'], ['microsoft-xstock', 'MSFT', 'Stock'], ['coinbase-xstock', 'COIN', 'Stock'],
  ['robinhood-xstock', 'HOOD', 'Stock'], ['gold-xstock', 'GLD', 'ETF'], ['amd-xstock', 'AMD', 'Stock'], ['palantir-xstock', 'PLTR', 'Stock'],
  ['broadcom-xstock', 'AVGO', 'Stock'], ['netflix-xstock', 'NFLX', 'Stock'], ['intel-xstock', 'INTC', 'Stock'], ['eli-lilly-xstock', 'LLY', 'Stock'],
].map(([id, ticker, kind]) => ({ id, ticker, kind }));

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (sec) => (sec ? new Date(sec * 1000).toISOString() : null);
const cache = new Map();
async function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  if (hit && hit.p) return hit.p;
  const p = fn().then((v) => { cache.set(key, { t: Date.now(), v }); return v; }).catch((e) => { if (hit && hit.v) { cache.set(key, hit); return hit.v; } cache.delete(key); throw e; });
  cache.set(key, { ...(hit || {}), p });
  return p;
}

async function cg(pathAndQuery) {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) { const e = new Error('Server is missing COINGECKO_API_KEY.'); e.status = 500; throw e; }
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(CG + pathAndQuery, { headers: { 'x-cg-pro-api-key': key, accept: 'application/json' }, signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!res) { await sleep(500); continue; }
    if (res.status === 429) { await sleep(1200 * (attempt + 1)); continue; }
    if (res.status === 401 || res.status === 403) { const e = new Error('CoinGecko rejected the API key (HTTP ' + res.status + '). Set a valid COINGECKO_API_KEY on the server.'); e.status = 502; throw e; }
    if (!res.ok) { if (attempt < 2) { await sleep(500); continue; } const e = new Error('CoinGecko HTTP ' + res.status); e.status = 502; throw e; }
    return res.json();
  }
  const e = new Error('CoinGecko request failed.'); e.status = 502; throw e;
}

// ---------- Reference price: Yahoo Finance chart API (keyless), Nasdaq quote API as fallback ----------
async function yahoo(ticker) {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(ticker) + '?interval=1h&range=7d';
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('Yahoo HTTP ' + res.status);
  const j = await res.json(); const r = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r || !r.meta) throw new Error('Yahoo: no data');
  const m = r.meta; const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
  const bars = (r.timestamp || []).map((t, i) => ({ t, c: num(q.close && q.close[i]) })).filter((b) => b.c !== null);
  const reg = m.currentTradingPeriod && m.currentTradingPeriod.regular;
  return { source: 'Yahoo Finance', price: num(m.regularMarketPrice), time: iso(m.regularMarketTime), prevClose: num(m.chartPreviousClose), regularStart: reg && iso(reg.start), regularEnd: reg && iso(reg.end), exchange: m.fullExchangeName || m.exchangeName, currency: m.currency, bars };
}
async function nasdaq(ticker, kind) {
  const url = 'https://api.nasdaq.com/api/quote/' + encodeURIComponent(ticker) + '/info?assetclass=' + (kind === 'ETF' ? 'etf' : 'stocks');
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('Nasdaq HTTP ' + res.status);
  const j = await res.json(); const d = j && j.data; if (!d || !d.primaryData) throw new Error('Nasdaq: no data');
  const p = num(String(d.primaryData.lastSalePrice || '').replace(/[$,]/g, ''));
  return { source: 'Nasdaq', price: p, timeText: d.primaryData.lastTradeTimestamp || null, marketStatus: d.marketStatus || null, bars: [] };
}
async function reference(a) {
  return cached('ref:' + a.ticker, 30 * 1000, async () => {
    try { return await yahoo(a.ticker); } catch (e1) {
      try { const n = await nasdaq(a.ticker, a.kind); n.note = 'Yahoo unavailable (' + e1.message + '), used Nasdaq'; return n; } catch (e2) { return { source: null, price: null, error: 'Reference unavailable: ' + e1.message + ' / ' + e2.message, bars: [] }; }
    }
  });
}

// ---------- Solana mints from CoinGecko coin detail (platforms.solana) ----------
async function mints() {
  return cached('mints', 12 * 3600 * 1000, async () => {
    const out = {};
    for (let i = 0; i < ASSETS.length; i += 5) {
      await Promise.all(ASSETS.slice(i, i + 5).map(async (a) => {
        const j = await cg('/coins/' + a.id + '?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false');
        out[a.id] = { mint: (j.platforms && j.platforms.solana) || null, name: j.name, symbol: (j.symbol || '').toUpperCase(), decimals: j.detail_platforms && j.detail_platforms.solana && j.detail_platforms.solana.decimal_place };
      }));
    }
    return out;
  });
}

// ---------- Solana RPC: mint account (jsonParsed) ----------
async function rpcMints(list) {
  return cached('rpc:' + list.join(','), 10 * 60 * 1000, async () => {
    const res = await fetch(RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [list, { encoding: 'jsonParsed', commitment: 'confirmed' }] }), signal: AbortSignal.timeout(12000) });
    const j = await res.json(); if (!j.result) throw new Error('RPC error');
    const slot = j.result.context && j.result.context.slot; const fetchedAt = new Date().toISOString(); const now = Date.now() / 1000;
    const out = {};
    j.result.value.forEach((acc, i) => {
      const info = acc && acc.data && acc.data.parsed && acc.data.parsed.info;
      if (!info) { out[list[i]] = { ok: false }; return; }
      const ext = {}; for (const e of info.extensions || []) ext[e.extension] = e.state || {};
      const s = ext.scaledUiAmountConfig;
      const scaled = s ? { multiplier: num(s.multiplier), newMultiplier: num(s.newMultiplier), newMultiplierAt: iso(s.newMultiplierEffectiveTimestamp), active: s.newMultiplierEffectiveTimestamp && now >= s.newMultiplierEffectiveTimestamp ? num(s.newMultiplier) : num(s.multiplier) } : null;
      const decimals = info.decimals; const supplyRaw = num(info.supply);
      out[list[i]] = {
        ok: true, slot, fetchedAt, program: acc.owner === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' ? 'Token-2022' : 'SPL Token', decimals,
        supply: supplyRaw !== null ? supplyRaw / Math.pow(10, decimals) : null, uiSupply: supplyRaw !== null && scaled ? (supplyRaw / Math.pow(10, decimals)) * scaled.active : null,
        mintAuthority: info.mintAuthority || null, freezeAuthority: info.freezeAuthority || null,
        scaledUi: scaled, permanentDelegate: ext.permanentDelegate ? ext.permanentDelegate.delegate || true : null,
        pausable: ext.pausableConfig ? { paused: !!ext.pausableConfig.paused } : null, transferHook: ext.transferHook ? { programId: ext.transferHook.programId || null } : null,
        defaultAccountState: ext.defaultAccountState ? ext.defaultAccountState.accountState : null, confidentialTransfers: !!ext.confidentialTransferMint, extensions: Object.keys(ext),
      };
    });
    return out;
  });
}

function marketState(refs) {
  const y = refs.find((r) => r && r.regularStart && r.regularEnd);
  if (!y) return { state: 'unknown', label: 'Market hours unknown' };
  const now = Date.now(), s = Date.parse(y.regularStart), e = Date.parse(y.regularEnd);
  const open = now >= s && now < e;
  return { state: open ? 'open' : 'closed', regularStart: y.regularStart, regularEnd: y.regularEnd, label: open ? 'US market open: live reference' : (now < s ? 'US market closed: comparing with last close (opens ' + y.regularStart + ')' : 'US market closed: comparing with last close') };
}

async function overview() {
  return cached('overview', 60 * 1000, async () => {
    const t0 = Date.now(); const M = await mints();
    const list = ASSETS.filter((a) => M[a.id] && M[a.id].mint);
    const mintList = list.map((a) => M[a.id].mint);
    const [markets, multi, rpc, refs] = await Promise.all([
      cg('/coins/markets?vs_currency=usd&ids=' + list.map((a) => a.id).join(',') + '&price_change_percentage=24h&precision=full'),
      cg('/onchain/networks/solana/tokens/multi/' + mintList.join(',') + '?include=top_pools'),
      rpcMints(mintList).catch((e) => ({ __error: e.message })),
      Promise.all(list.map((a) => reference(a))),
    ]);
    const fetchedAt = new Date().toISOString();
    const mk = Object.fromEntries((markets || []).map((m) => [m.id, m]));
    const pools = Object.fromEntries((multi.included || []).filter((x) => x.type === 'pool').map((p) => [p.id, p]));
    const toks = Object.fromEntries((multi.data || []).map((t) => [t.attributes.address, t]));
    const market = marketState(refs);
    const rows = list.map((a, i) => {
      const mint = M[a.id].mint; const t = toks[mint]; const ta = (t && t.attributes) || {}; const m = mk[a.id] || {}; const ref = refs[i] || {};
      const top = ((t && t.relationships && t.relationships.top_pools && t.relationships.top_pools.data) || []).map((r) => pools[r.id]).filter(Boolean).map((p) => {
        const pa = p.attributes; const isBase = p.relationships.base_token.data.id === 'solana_' + mint; const tx = pa.transactions || {};
        return { address: pa.address, name: pa.name, dex: p.relationships.dex.data.id, liquidityUsd: num(pa.reserve_in_usd), volume24hUsd: num(pa.volume_usd && pa.volume_usd.h24), priceUsd: num(isBase ? pa.base_token_price_usd : pa.quote_token_price_usd), tokenSide: isBase ? 'base' : 'quote', tx1h: tx.h1 ? (tx.h1.buys || 0) + (tx.h1.sells || 0) : null, tx24h: tx.h24 ? (tx.h24.buys || 0) + (tx.h24.sells || 0) : null, createdAt: pa.pool_created_at };
      }).sort((x, y) => (y.liquidityUsd || 0) - (x.liquidityUsd || 0));
      const r = rpc && !rpc.__error ? rpc[mint] : null;
      const mult = (r && r.scaledUi && r.scaledUi.active) || 1;
      const rawPrice = num(ta.price_usd); const onchainPrice = rawPrice !== null ? rawPrice / mult : null; const cgPrice = num(m.current_price); const refPrice = ref.price;
      const prem = (p) => (p !== null && refPrice ? (p / refPrice - 1) * 100 : null);
      return {
        id: a.id, ticker: a.ticker, kind: a.kind, symbol: ta.symbol || M[a.id].symbol, name: M[a.id].name, mint, image: m.image || ta.image_url || null,
        cg: { price: cgPrice, change24hPct: num(m.price_change_percentage_24h), marketCap: num(m.market_cap), volume24h: num(m.total_volume), lastUpdated: m.last_updated || null },
        onchain: { price: onchainPrice, rawPrice, multiplier: mult, rawPremiumPct: prem(rawPrice), liquidityUsd: num(ta.total_reserve_in_usd), volume24hUsd: num(ta.volume_usd && ta.volume_usd.h24), pools: top.slice(0, 4), tx1h: top.reduce((s, p) => s + (p.tx1h || 0), 0), tx24h: top.reduce((s, p) => s + (p.tx24h || 0), 0) },
        ref: { source: ref.source, price: refPrice, time: ref.time || null, timeText: ref.timeText || null, prevClose: ref.prevClose || null, exchange: ref.exchange || null, note: ref.note || null, error: ref.error || null },
        premiumPct: { onchain: prem(onchainPrice), cg: prem(cgPrice) },
        rpc: r,
      };
    });
    return {
      fetchedAt, buildMs: Date.now() - t0, market, rows, rpcError: rpc && rpc.__error ? rpc.__error : null,
      sources: { coingecko: ['GET /coins/{id} (platforms.solana)', 'GET /coins/markets', 'GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools'], reference: 'Yahoo Finance chart API (fallback: Nasdaq quote API)', solana: 'Solana mainnet RPC getMultipleAccounts (jsonParsed)' },
    };
  });
}

// ---------- Token detail: premium history, last trade, Jupiter trade-size quotes ----------
async function jupQuote(inputMint, outputMint, amountRaw) {
  const url = JUP + '?inputMint=' + inputMint + '&outputMint=' + outputMint + '&amount=' + Math.floor(amountRaw) + '&slippageBps=50&restrictIntermediateTokens=true';
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('Jupiter HTTP ' + res.status);
  return res.json();
}
async function detail(id) {
  const ov = await overview(); const row = ov.rows.find((r) => r.id === id);
  if (!row) { const e = new Error('Unknown token'); e.status = 404; throw e; }
  const pool = row.onchain.pools[0];
  const hist = await cached('hist:' + id, 5 * 60 * 1000, async () => {
    if (!pool) return { candles: [], pool: null };
    const j = await cg('/onchain/networks/solana/pools/' + pool.address + '/ohlcv/hour?aggregate=1&limit=168&currency=usd&token=' + (pool.tokenSide === 'base' ? 'base' : 'quote'));
    const list = (j.data && j.data.attributes && j.data.attributes.ohlcv_list) || [];
    return { pool: { address: pool.address, name: pool.name, dex: pool.dex }, candles: list.map((c) => ({ t: c[0], raw: num(c[4]), v: num(c[5]) })).sort((a, b) => a.t - b.t), fetchedAt: new Date().toISOString() };
  });
  const trades = await cached('trades:' + id, 60 * 1000, async () => {
    if (!pool) return null;
    const j = await cg('/onchain/networks/solana/pools/' + pool.address + '/trades');
    const t = (j.data || []).map((x) => x.attributes).sort((a, b) => Date.parse(b.block_timestamp) - Date.parse(a.block_timestamp))[0];
    return t ? { lastTradeAt: t.block_timestamp, usd: num(t.volume_in_usd), kind: t.kind, tx: t.tx_hash } : null;
  }).catch(() => null);
  const ref = await reference({ ticker: row.ticker, kind: row.kind });
  const su = row.rpc && row.rpc.scaledUi; const newAt = su && su.newMultiplierAt ? Date.parse(su.newMultiplierAt) / 1000 : null;
  const multAt = (t) => (!su ? 1 : newAt && t >= newAt ? su.newMultiplier || 1 : su.multiplier || 1);
  const candles = (hist.candles || []).map((c) => ({ t: c.t, c: c.raw !== null ? c.raw / multAt(c.t) : null, v: c.v }));
  const quotes = await cached('jup:' + id, 60 * 1000, async () => {
    const r = row.rpc; const dec = (r && r.decimals) || 8; const mult = (r && r.scaledUi && r.scaledUi.active) || 1; const mid0 = row.onchain.price || row.cg.price;
    const sizes = [1000, 10000, 50000]; const out = [];
    for (const usd of sizes) {
      const q = { usd };
      try { const b = await jupQuote(USDC, row.mint, usd * 1e6); const shares = (num(b.outAmount) / Math.pow(10, dec)) * mult; q.buyPrice = usd / shares; q.buyRoute = (b.routePlan || []).map((x) => x.swapInfo && x.swapInfo.label).filter(Boolean); } catch (e) { q.buyError = e.message; }
      try { const rawIn = (usd / mid0 / mult) * Math.pow(10, dec); const s = await jupQuote(row.mint, USDC, rawIn); const sharesIn = (rawIn / Math.pow(10, dec)) * mult; q.sellPrice = num(s.outAmount) / 1e6 / sharesIn; } catch (e) { q.sellError = e.message; }
      out.push(q); await sleep(150);
    }
    const f = out[0]; const mid = f && f.buyPrice && f.sellPrice ? (f.buyPrice + f.sellPrice) / 2 : mid0;
    for (const q of out) { if (q.buyPrice) q.buyImpactPct = (q.buyPrice / mid - 1) * 100; if (q.sellPrice) q.sellImpactPct = (q.sellPrice / mid - 1) * 100; }
    return { mid, midNote: 'mid = average of the $1K buy and sell quotes', multiplier: mult, decimals: dec, sizes: out, fetchedAt: new Date().toISOString(), source: 'Jupiter quote API (Solana routing)' };
  }).catch((e) => ({ error: e.message, sizes: [] }));
  return { id, ticker: row.ticker, symbol: row.symbol, market: ov.market, history: { pool: hist.pool, fetchedAt: hist.fetchedAt, candles }, refBars: ref.bars || [], refSource: ref.source, ref: { price: ref.price, time: ref.time || null, source: ref.source }, multiplier: row.onchain.multiplier, lastTrade: trades, quotes, fetchedAt: new Date().toISOString() };
}

app.get('/api/health', (req, res) => res.json({ ok: true, hasKey: !!process.env.COINGECKO_API_KEY }));
app.get('/api/overview', async (req, res) => {
  try { const d = await overview(); res.set('Cache-Control', 'public, max-age=15, s-maxage=60, stale-while-revalidate=120'); res.json(d); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.get('/api/reference/:ticker', async (req, res) => {
  const a = ASSETS.find((x) => x.ticker === String(req.params.ticker).toUpperCase());
  if (!a) return res.status(404).json({ error: 'Not a tracked ticker' });
  const r = await reference(a); res.set('Cache-Control', 'public, max-age=30, s-maxage=60'); res.json({ ticker: a.ticker, source: r.source, price: r.price, time: r.time || r.timeText || null, bars: (r.bars || []).length, note: r.note || null, error: r.error || null });
});
app.get('/api/token/:id', async (req, res) => {
  try { if (!/^[a-z0-9-]{2,60}$/.test(req.params.id)) return res.status(400).json({ error: 'Bad id' }); const d = await detail(req.params.id); res.set('Cache-Control', 'public, max-age=30, s-maxage=60'); res.json(d); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

if (require.main === module) app.listen(PORT, () => { console.log('Tokenized Stock Premium Tracker on http://localhost:' + PORT); overview().catch((e) => console.log('warmup failed:', e.message)); });
module.exports = app;
