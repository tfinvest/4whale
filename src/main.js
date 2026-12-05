import './style.css';
import { createPublicClient, createWalletClient, custom, http, isAddress } from 'viem';
import { bsc } from 'viem/chains';

const AGENT_ID = '0x60b9262456de011f7d15a54cdd8c48baaa8b022f';
const ABI = [
  { type: 'function', name: 'agentIdContract', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'saveWatchlist', stateMutability: 'nonpayable', inputs: [{ name: 'whales', type: 'address[]' }, { name: 'minSignalCount', type: 'uint8' }, { name: 'maxTradeUsdCents', type: 'uint32' }], outputs: [] },
  { type: 'function', name: 'getProfile', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ name: 'active', type: 'bool' }, { name: 'minSignalCount', type: 'uint8' }, { name: 'maxTradeUsdCents', type: 'uint32' }, { name: 'updatedAt', type: 'uint64' }] },
];
const $ = (selector) => document.querySelector(selector);
const contractAddress = import.meta.env.VITE_4WHALE_CONTRACT;
const storageKey = '4whale-watch-addresses-v2';
let account;
let whales = [];
let signals = [];
let alphaLeaders = [];
let selectedWallet = null;
let walletActivity = [];
let newsEvents = [];
let newsSources = {};
let newsUpdatedAt = null;
let newsState = 'loading';
let newsMessage = 'Connecting to official listing feeds…';
let refreshNewsInFlight = false;
let dataState = 'loading';
let dataMessage = 'Scanning Binance Web3 API for BNB Chain whale activity…';
let updatedAt = null;
let refreshInFlight = false;
let watchlist = readSavedWatchlist();
let watchlistTouched = watchlist.length > 0;
let profileStatus = 'Connect a wallet with an Agent ID to save your profile.';
let minSignalCount = 2;
let maxTradeUsd = 25;

function readSavedWatchlist() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return Array.isArray(saved) ? saved.filter((address) => isAddress(address)).slice(0, 20) : [];
  } catch {
    return [];
  }
}
function persistWatchlist() {
  try { localStorage.setItem(storageKey, JSON.stringify(watchlist)); } catch { /* storage is optional */ }
}
function addressesFromText(value) {
  return [...new Map(value.split(/[\s,]+/).map((item) => item.trim()).filter(isAddress).map((address) => [address.toLowerCase(), address])).values()].slice(0, 20);
}
function readWatchlistInput() {
  const input = $('#watch-addresses');
  if (!input) return;
  watchlist = addressesFromText(input.value);
  persistWatchlist();
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function usd(value) {
  const amount = Number(value || 0);
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: amount >= 100 ? 0 : 2 }).format(amount);
}
function percent(value) {
  const amount = Number(value || 0);
  return `${amount > 0 ? '+' : ''}${amount.toFixed(2)}%`;
}
function timeAgo(timestamp) {
  const seconds = Math.max(0, Math.floor((Date.now() - Number(timestamp || 0)) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hr ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}
function shorten(address) {
  return `${address.slice(0, 8)}…${address.slice(-5)}`;
}
function tagText(tags = []) {
  return tags.map((tag) => tag === 'Whale Holder' ? 'Whale' : tag).join(' + ') || 'Tagged wallet';
}
function emptyState() {
  if (dataState === 'loading') return 'Loading verified provider data…';
  if (dataState === 'unconfigured') return 'Add your Binance Web3 API credentials to the local .env file to load real wallets and signals.';
  if (dataState === 'error') return 'The live data request failed. Check the API credentials and restart the development server.';
  return 'No recent positive net buys from Binance-tagged wallets matched the current filters.';
}
function signalCard(signal, index) {
  const symbol = escapeHtml(signal.symbol || signal.token || 'TOKEN');
  const tokenAddress = escapeHtml(signal.tokenAddress || '');
  const txHash = escapeHtml(signal.txHash || '');
  const color = ['violet', 'blue', 'yellow'][index % 3];
  const txLink = txHash ? `<a class="tx-link" href="https://bscscan.com/tx/${txHash}" target="_blank" rel="noreferrer">Latest transaction ↗</a>` : '';
  return `<article class="signal">
    <div class="signal-line"><span class="coin ${color}">${symbol.slice(0, 1)}</span><span class="signal-kind">Tagged-wallet accumulation<small>${timeAgo(signal.time)} · ${Number(signal.uniqueBuyers || 0)} wallets buying</small></span><span class="risk low">Positive</span></div>
    <h3>${symbol} ${signal.isAlpha ? '<span class="alpha-chip">Binance Alpha</span>' : ''}<small>/ BNB Chain</small></h3>
    <div class="signal-data"><span>Binance-tagged net buy · 24h</span><b>${usd(signal.netBuyUsd)}</b></div>
    <div class="signal-data"><span>Token liquidity</span><b>${signal.liquidityUsd ? usd(signal.liquidityUsd) : 'Unavailable'}</b></div>
    <div class="signal-data"><span>Token contract</span><a class="address-link" href="https://bscscan.com/token/${tokenAddress}" target="_blank" rel="noreferrer">${shorten(tokenAddress)} ↗</a></div>
    ${txLink}<button class="review" data-review="${index}">Review evidence <span>→</span></button>
  </article>`;
}
function alphaCard(token, index) {
  const symbol = escapeHtml(token.symbol || 'TOKEN');
  const address = escapeHtml(token.address || '');
  const priority = (token.prioritySymbols || []).length ? `<span class="alpha-chip priority-chip">Watch ${escapeHtml(token.prioritySymbols.join(', '))}</span>` : '';
  const color = ['violet', 'blue', 'yellow', 'green', 'pink'][index % 5];
  return `<article class="alpha-mover">
    <div class="alpha-mover-head"><span class="coin ${color}">${symbol.slice(0, 1)}</span><span class="alpha-chip">Binance Alpha</span>${priority}</div>
    <h3>${symbol} <small>/ BNB Chain</small></h3>
    <div class="mover-change">${percent(token.change24h)}<small>24h price change</small></div>
    <div class="signal-data"><span>24h volume</span><b>${usd(token.volumeUsd)}</b></div>
    <div class="signal-data"><span>Liquidity</span><b>${usd(token.liquidityUsd)}</b></div>
    <a class="address-link" href="https://bscscan.com/token/${address}" target="_blank" rel="noreferrer">Token contract ↗</a>
  </article>`;
}
function catalystCard(event) {
  const matches = Array.isArray(event.alphaSymbols) && event.alphaSymbols.length
    ? `<span class="catalyst-match">Matches ${escapeHtml(event.alphaSymbols.join(', '))}</span>`
    : '';
  const summary = event.summary ? `<p>${escapeHtml(event.summary)}</p>` : '';
  const reference = event.referenceUrl
    ? `<a class="catalyst-reference" href="${escapeHtml(event.referenceUrl)}" target="_blank" rel="noreferrer">Exchange notice ↗</a>`
    : '';
  return `<article class="catalyst-card"><div class="catalyst-meta"><span class="catalyst-source">${escapeHtml(event.source)} · ${escapeHtml(event.kind)}</span><time>${timeAgo(event.publishedAt)}</time></div><h3><a href="${escapeHtml(event.url)}" target="_blank" rel="noreferrer">${escapeHtml(event.title)} ↗</a></h3>${summary}<div class="catalyst-foot">${matches}${reference}<span>${new Date(event.publishedAt).toLocaleString()}</span></div></article>`;
}
function newsSourceLabel(source, name) {
  if (!source) return `${name} · checking`;
  if (source.status === 'connected') return `${name} · live`;
  if (source.status === 'key_required') return `${name} · API key needed`;
  if (source.status === 'unavailable') return `${name} · unavailable`;
  return `${name} · connecting`;
}
function walletRow(wallet, index) {
  const address = escapeHtml(wallet.address);
  const alreadyAdded = watchlist.some((item) => item.toLowerCase() === String(wallet.address).toLowerCase());
  const tags = (wallet.tags || []).map(escapeHtml).join(' + ') || 'Binance-tagged';
  const topToken = wallet.tokens?.[0];
  const tokenLabel = topToken ? ` · ${escapeHtml(topToken.symbol)} ${topToken.isAlpha ? 'Alpha · ' : ''}${usd(topToken.netBuyUsd)} net` : '';
  return `<div class="row">
    <span class="wallet-name"><i class="avatar">${escapeHtml((wallet.tags || []).includes('Whale Holder') ? 'W' : 'S')}</i><span>${escapeHtml(tagText(wallet.tags))}<small>${index === 0 ? '<b class="auto-follow-tag">TOP PICK · </b>' : ''}<a href="https://bscscan.com/address/${address}" target="_blank" rel="noreferrer">${shorten(wallet.address)} ↗</a>${tokenLabel}</small></span></span>
    <span class="wallet-tag" title="${tags}">${tags}</span>
    <span class="quality">${usd(wallet.netBuyUsd)}<small> net in scanned tokens / 24h</small></span>
    <span><button class="add-wallet" data-add="${address}" ${alreadyAdded ? 'disabled' : ''}>${alreadyAdded ? 'Added' : 'Add'}</button></span>
  </div>`;
}
function renderFollowedWallet() {
  if (!selectedWallet) {
    return `<section class="follow-panel"><div class="eyebrow">AUTO-FOLLOW</div><h2>No qualifying wallet yet</h2><p>${escapeHtml(emptyState())}</p></section>`;
  }
  const address = escapeHtml(selectedWallet.address);
  const activityCards = walletActivity.length ? walletActivity.map((token) => {
    const symbol = escapeHtml(token.symbol);
    const txHash = escapeHtml(token.txHash || '');
    const priority = (token.prioritySymbols || []).length ? `<span class="alpha-chip priority-chip">Priority ${escapeHtml(token.prioritySymbols.join(', '))}</span>` : '';
    const alpha = token.isAlpha ? '<span class="alpha-chip">Binance Alpha</span>' : '';
    const txLink = txHash ? `<a href="https://bscscan.com/tx/${txHash}" target="_blank" rel="noreferrer">Latest tx ↗</a>` : '';
    return `<article class="follow-token"><div class="follow-token-title"><strong>${symbol}</strong>${alpha}${priority}</div><div class="follow-token-values"><span>Buy ${usd(token.buyUsd)}</span><span>Sell ${usd(token.sellUsd)}</span><b>Net ${usd(token.netBuyUsd)}</b></div><small>${timeAgo(token.time)} · <a href="https://bscscan.com/token/${escapeHtml(token.tokenAddress)}" target="_blank" rel="noreferrer">Token ↗</a> ${txLink}</small></article>`;
  }).join('') : '<div class="empty-state follow-empty">No recent trades from this wallet were found in the tracked token set.</div>';
  return `<section class="follow-panel"><div class="section-head"><div><div class="eyebrow">TOP PICK · FIVE-WALLET WATCHLIST</div><h2>Leading wallet activity</h2><p>The five highest net-buy candidates are added to your watchlist. This panel shows the current #1 wallet's tagged activity; the ranking refreshes with the scan.</p></div><span class="agent-badge">24H · BNB CHAIN</span></div><div class="follow-wallet"><i class="avatar">${(selectedWallet.tags || []).includes('Whale Holder') ? 'W' : 'S'}</i><div><strong>${escapeHtml(tagText(selectedWallet.tags))}</strong><small><a href="https://bscscan.com/address/${address}" target="_blank" rel="noreferrer">${shorten(selectedWallet.address)} ↗</a> · candidate net buys ${usd(selectedWallet.netBuyUsd)}</small></div><span class="follow-updated">${updatedAt ? `Updated ${new Date(updatedAt).toLocaleTimeString()}` : ''}</span></div><div class="follow-grid">${activityCards}</div></section>`;
}
function renderAlphaSection() {
  const empty = dataState === 'loading' ? 'Loading the Binance Alpha movers feed…' : dataState === 'error' ? 'The Alpha movers feed could not be loaded. Try refresh.' : 'No positive-growth Binance Alpha tokens passed the current liquidity and volume filters.';
  return `<section id="alpha-movers" class="section alpha-section"><div class="section-head"><div><div class="eyebrow">BINANCE WEB3 API · 24H PRICE CHANGE</div><h2>Top 5 Binance Alpha movers</h2><p>Highest positive 24-hour price changes, filtered for at least $10,000 volume and the configured minimum liquidity. The ranking updates with the whale scan.</p></div><span class="agent-badge">${alphaLeaders.length}/5 · LIVE</span></div><div class="alpha-grid">${alphaLeaders.length ? alphaLeaders.map(alphaCard).join('') : `<div class="empty-state">${escapeHtml(empty)}</div>`}</div></section>`;
}
function renderWatchlistSection() {
  const rows = whales.length
    ? whales.map(walletRow).join('')
    : `<div class="empty-state">${escapeHtml(emptyState())}</div>`;
  return `<section id="watchlist" class="section watchlist-section"><div class="section-head"><div><div class="eyebrow">AGENT ID STRATEGY</div><h2>Choose the wallets you follow</h2><p>The live candidates below can seed your list. Edit addresses and save a capped profile on BNB Smart Chain; saving never places a trade.</p></div><span class="agent-badge">${watchlist.length} WATCHED</span></div><div class="watch-layout"><div class="watch-table"><div class="table-head"><span>Wallet / tags</span><span>Classification</span><span>24H net buys</span><span></span></div>${rows}</div><aside class="settings"><h3>Strategy profile</h3><label>Watched wallet addresses<textarea id="watch-addresses" rows="5" placeholder="One 0x address per line">${escapeHtml(watchlist.join('\n'))}</textarea><small>Up to 20 unique addresses. The top five live candidates fill an empty list.</small></label><label>Minimum confirming wallets<select id="min-count">${[1, 2, 3, 4, 5].map((count) => `<option value="${count}" ${count === minSignalCount ? 'selected' : ''}>${count}</option>`).join('')}</select></label><label>Maximum proposed order size (USD)<input id="max-size" type="number" min="1" max="500" step="1" value="${maxTradeUsd}"><small>Saved as a limit in your on-chain profile. 4Whale does not execute orders.</small></label><button id="save" class="save">Save profile on-chain</button><p id="status" class="status">${escapeHtml(profileStatus)}</p></aside></div></section>`;
}
function renderNewsSection() {
  const upbit = newsSources.upbit;
  const binanceAnnouncements = newsSources.binanceAnnouncements;
  const futures = newsSources.binanceFutures;
  const telegram = newsSources.telegram;
  const updated = newsUpdatedAt ? `Updated ${new Date(newsUpdatedAt).toLocaleTimeString()}` : 'Waiting for first check';
  const upbitDetail = upbit?.status === 'key_required'
    ? 'Add an Upbit API key with announcement WebSocket access to enable real-time notices.'
    : upbit?.status === 'connected'
      ? `Official ${String(upbit.region || 'kr').toUpperCase()} announcement WebSocket connected.`
      : upbit?.status === 'unavailable'
        ? 'The announcement feed is temporarily unavailable.'
        : 'Opening the official announcement WebSocket…';
  const futuresDetail = futures?.message || 'Checking the public Binance USDⓈ-M Futures exchange feed.';
  const binanceAnnouncementDetail = binanceAnnouncements?.status === 'key_required'
    ? 'Add a separate Binance Exchange API key and secret to .env for real-time listing announcements.'
    : binanceAnnouncements?.message || 'Connecting to the official Binance announcement stream.';
  const telegramDetail = telegram?.message || 'Checking the public Telegram channel for new listing alerts.';
  const empty = newsState === 'loading' ? newsMessage : newsEvents.length ? '' : 'No new listing, delisting, or risk notices were found in the recent feed window.';
  return `<section id="catalysts" class="section catalyst-section"><div class="section-head"><div><div class="eyebrow">LIVE LISTING CATALYSTS</div><h2>Listings & market-moving notices</h2><p>Official exchange notices, newly live Binance USDT perpetuals, and public New Listings Feed alerts. Telegram cards link to the original post and include an exchange notice when available; verify community alerts before acting.</p></div><button class="subtle" id="refresh-news">↻ Refresh news</button></div><div class="news-sources"><div><span class="source-dot ${telegram?.status === 'connected' ? 'is-live' : ''}"></span><strong>${escapeHtml(newsSourceLabel(telegram, 'Telegram · New Listings Feed'))}</strong><small>${escapeHtml(telegramDetail)}</small></div><div><span class="source-dot ${upbit?.status === 'connected' ? 'is-live' : ''}"></span><strong>${escapeHtml(newsSourceLabel(upbit, 'Upbit'))}</strong><small>${escapeHtml(upbitDetail)}</small></div><div><span class="source-dot ${binanceAnnouncements?.status === 'connected' ? 'is-live' : ''}"></span><strong>${escapeHtml(newsSourceLabel(binanceAnnouncements, 'Binance Announcements'))}</strong><small>${escapeHtml(binanceAnnouncementDetail)}</small></div><div><span class="source-dot ${futures?.status === 'connected' ? 'is-live' : ''}"></span><strong>${escapeHtml(newsSourceLabel(futures, 'Binance Futures'))}</strong><small>${escapeHtml(futuresDetail)}</small></div></div><div class="catalyst-grid">${newsEvents.length ? newsEvents.map(catalystCard).join('') : `<div class="empty-state">${escapeHtml(empty || newsMessage)}</div>`}</div><div class="catalyst-refresh">${escapeHtml(updated)} · The browser refreshes every 15 seconds; the public Telegram page is polled every 30 seconds and Binance announcements arrive over WebSocket.</div></section>`;
}
function render() {
  const netFlow = signals.reduce((sum, signal) => sum + Number(signal.netBuyUsd || 0), 0);
  const stateLabel = dataState === 'live' ? 'Binance data connected' : dataState === 'loading' ? 'Connecting to Binance API' : dataState === 'unconfigured' ? 'API setup required' : 'Data unavailable';
  const liveMessage = dataMessage || emptyState();
  $('#app').innerHTML = `
  <header class="top"><a class="brand" href="#"><span class="mark">4</span><span>4<span class="brand-light">Whale</span><small>ON-CHAIN SIGNALS</small></span></a><nav><a class="active" href="#dashboard">Dashboard</a><a href="#alpha-movers">Alpha movers</a><a href="#catalysts">Catalysts</a><a href="#watchlist">Watchlist</a></nav><button id="connect" class="connect">${account ? `${account.slice(0, 6)}…${account.slice(-4)}` : 'Connect wallet'}</button></header>
  <main>
    <section class="hero" id="dashboard"><div><div class="eyebrow"><i></i> BNB SMART CHAIN · AGENT ID ENABLED</div><h1>Follow the flow.<br><em>Keep the wheel.</em></h1><p>Track five high-growth Binance Alpha tokens, follow five Binance-tagged whale wallets, and catch exchange listing catalysts. Your wallet stays in control.</p><div class="hero-actions"><a class="primary" href="#signals">Explore signals <span>↘</span></a><span class="live"><b></b> ${escapeHtml(stateLabel)}</span></div></div><div class="hero-card"><div class="card-top"><span>POSITIVE TAGGED-WALLET FLOW · 24H</span><span class="pill">BNB CHAIN</span></div><div class="index-value">${usd(netFlow)}</div><div class="flow-foot">${escapeHtml(dataState === 'live' && updatedAt ? `Updated ${new Date(updatedAt).toLocaleTimeString()}` : liveMessage)}</div><div class="stats"><div><b>${whales.length}</b><small>Top wallets</small></div><div><b>${alphaLeaders.length}</b><small>Alpha movers</small></div><div><b>56</b><small>Chain ID</small></div></div></div></section>
    ${renderFollowedWallet()}
    ${renderAlphaSection()}
    ${renderNewsSection()}
    ${renderWatchlistSection()}
    <section id="signals" class="section"><div class="section-head"><div><div class="eyebrow">BINANCE WEB3 API · TAGGED WALLET TRADES</div><h2>Recent whale signals</h2><p>24-hour net buys from addresses Binance labels Whale Holder or Smart Money. Binance Alpha coins such as BTW and ARIA are prioritized when tagged Alpha.</p></div><button class="subtle" id="refresh">↻ Refresh</button></div><div class="signal-grid">${signals.length ? signals.map(signalCard).join('') : `<div class="empty-state">${escapeHtml(emptyState())}</div>`}</div><div class="note"><span>ⓘ</span> ${escapeHtml(liveMessage)} Binance's wallet labels and trade feed can be incomplete or delayed. Signals are informational and are not investment advice.</div></section>
    <section id="how" class="how"><div class="eyebrow">BUILT AROUND YOUR ID</div><h2>Signal first. You decide.</h2><div class="steps"><div><b>01</b><h3>Discover</h3><p>Rank Binance Alpha tokens by positive 24-hour price change, liquidity and volume.</p></div><div><b>02</b><h3>Filter</h3><p>Keep recent tagged buys from the top five Binance Whale Holder and Smart Money wallets.</p></div><div><b>03</b><h3>Watch catalysts</h3><p>Read public New Listings Feed Telegram alerts, Upbit notices and newly live Binance USDT perpetual contracts.</p></div><div><b>04</b><h3>Confirm</h3><p>Save a capped strategy profile. 4Whale never places a trade silently.</p></div></div><div class="disclaimer">Risk notice: Whale labels, price moves and exchange notices do not predict future performance. Wallets may hedge, transfer assets, or exit quickly. Token trading can result in loss. 4Whale signals are not investment advice.</div></section>
  </main><footer><span>4Whale © 2026</span><span>Binance Web3 API · BNB Chain · Agent ID</span><span>Signals only · no automated trades</span></footer>
  <dialog id="review-modal"><button class="close" aria-label="Close">×</button><div class="eyebrow">SIGNAL REVIEW</div><h2 id="modal-title">Review signal</h2><p id="modal-copy"></p><div class="evidence"><span>Evidence</span><b>✓ Binance-tagged wallet trades</b><b>✓ 24-hour positive net-buy estimate</b><b>! Check the token, liquidity and transactions yourself</b></div><button class="primary modal-ok">I understand · no trade placed</button></dialog>`;
  bind();
}
function bind() {
  $('#connect').onclick = connect;
  $('#refresh').onclick = refreshData;
  $('#refresh-news').onclick = refreshNews;
  $('#watch-addresses').oninput = () => {
    watchlistTouched = true;
    readWatchlistInput();
    document.querySelectorAll('[data-add]').forEach((button) => {
      const added = watchlist.some((address) => address.toLowerCase() === button.dataset.add.toLowerCase());
      button.disabled = added;
      button.textContent = added ? 'Added' : 'Add';
    });
  };
  $('#min-count').onchange = (event) => { minSignalCount = Number(event.target.value); };
  $('#max-size').oninput = (event) => { maxTradeUsd = Number(event.target.value); };
  document.querySelectorAll('[data-add]').forEach((button) => button.onclick = () => {
    const address = button.dataset.add;
    if (!watchlist.some((item) => item.toLowerCase() === address.toLowerCase()) && watchlist.length < 20) watchlist.push(address);
    watchlistTouched = true;
    persistWatchlist();
    render();
  });
  document.querySelectorAll('[data-review]').forEach((button) => button.onclick = () => {
    const signal = signals[Number(button.dataset.review)];
    $('#modal-title').textContent = `${signal.symbol} · tagged-wallet accumulation`;
    $('#modal-copy').textContent = `${signal.uniqueBuyers} Binance-tagged wallet(s) had a combined estimated net buy of ${usd(signal.netBuyUsd)} in this token's recent 24-hour trades. This is a provider-derived signal, not a recommendation to trade.`;
    $('#review-modal').showModal();
  });
  $('.close').onclick = () => $('#review-modal').close();
  $('.modal-ok').onclick = () => $('#review-modal').close();
  $('#save').onclick = saveProfile;
}
async function refreshData() {
  if (refreshInFlight) return;
  refreshInFlight = true;
  const button = $('#refresh');
  if (button) { button.disabled = true; button.textContent = '↻ Loading…'; }
  try {
    const response = await fetch('/api/whales', { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Binance data request failed.');
    whales = Array.isArray(payload.whales) ? payload.whales : [];
    signals = Array.isArray(payload.signals) ? payload.signals : [];
    alphaLeaders = Array.isArray(payload.alphaLeaders) ? payload.alphaLeaders : [];
    selectedWallet = payload.selectedWallet || null;
    walletActivity = Array.isArray(payload.walletActivity) ? payload.walletActivity : [];
    updatedAt = payload.updatedAt || null;
    if (!payload.configured) {
      dataState = 'unconfigured';
      dataMessage = payload.message || 'Binance Web3 API credentials are not configured.';
    } else {
      dataState = 'live';
      const alphaCount = Array.isArray(payload.alphaTokensScanned) ? payload.alphaTokensScanned.length : 0;
      dataMessage = `Binance Web3 API scan complete · ${Number(payload.tokensScanned || 0)} tokens · ${alphaCount} Alpha prioritized.`;
      if (!watchlistTouched) {
        watchlist = whales.slice(0, 5).map((wallet) => wallet.address);
        persistWatchlist();
      }
    }
  } catch (error) {
    dataState = 'error';
    dataMessage = error.message || 'Could not load Binance Web3 API data.';
  } finally {
    refreshInFlight = false;
  }
  render();
  if ($('#refresh')) { $('#refresh').disabled = false; $('#refresh').textContent = '↻ Refresh'; }
}
async function refreshNews() {
  if (refreshNewsInFlight) return;
  refreshNewsInFlight = true;
  try {
    const response = await fetch('/api/news', { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Could not load exchange news.');
    newsEvents = Array.isArray(payload.events) ? payload.events : [];
    newsSources = payload.sources || {};
    newsUpdatedAt = payload.updatedAt || null;
    newsState = 'live';
    newsMessage = newsEvents.length ? '' : 'No recent listing or market-risk notices were found.';
  } catch (error) {
    newsState = 'error';
    newsMessage = error.message || 'Could not load exchange news.';
  } finally {
    refreshNewsInFlight = false;
  }
  render();
}
async function connect() {
  if (!window.ethereum) { profileStatus = 'No EVM wallet detected. Open this app in a supported wallet browser.'; render(); return; }
  readWatchlistInput();
  try {
    const [address] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    const chain = await window.ethereum.request({ method: 'eth_chainId' });
    account = address;
    render();
    if (chain !== '0x38') { profileStatus = 'Switch wallet network to BNB Smart Chain mainnet to use the deployed app.'; render(); return; }
    const client = createPublicClient({ chain: bsc, transport: http() });
    const balance = await client.readContract({
      address: AGENT_ID,
      abi: [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] }],
      functionName: 'balanceOf',
      args: [address],
    });
    profileStatus = balance > 0n ? 'Agent ID detected. Save your watchlist profile on-chain.' : 'No Agent ID found for this wallet. Claim one in Binance Wallet to enable profile registration.';
  } catch (error) {
    profileStatus = `Wallet check failed: ${error.shortMessage || error.message}`;
  }
  render();
}
async function saveProfile() {
  readWatchlistInput();
  const status = $('#status');
  if (!account) { profileStatus = 'Connect your wallet first.'; status.textContent = profileStatus; return; }
  if (!contractAddress) { profileStatus = 'Contract address is not configured yet. Deploy WhaleProfileRegistry and set VITE_4WHALE_CONTRACT.'; status.textContent = profileStatus; return; }
  try {
    const walletClient = createWalletClient({ chain: bsc, transport: custom(window.ethereum) });
    const count = Number($('#min-count').value);
    const max = Math.round(Number($('#max-size').value) * 100);
    if (watchlist.length < 2 || watchlist.length > 20 || watchlist.some((address) => !isAddress(address))) throw new Error('At least 2 and at most 20 valid EVM wallet addresses are required.');
    if (count > watchlist.length) throw new Error('Minimum confirming wallets cannot exceed the watchlist size.');
    if (max < 100 || max > 50000) throw new Error('Order cap must be between $1 and $500.');
    const hash = await walletClient.writeContract({ address: contractAddress, abi: ABI, functionName: 'saveWatchlist', args: [watchlist, count, max], account });
    profileStatus = `Transaction sent: ${hash}. Confirm it in your wallet.`;
  } catch (error) {
    profileStatus = error.shortMessage || error.message;
  }
  status.textContent = profileStatus;
}

render();
refreshData();
refreshNews();
setInterval(() => {
  if (!document.hidden) refreshData();
}, 60_000);
setInterval(() => {
  if (!document.hidden) refreshNews();
}, 15_000);
