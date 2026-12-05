import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';
import WebSocket from 'ws';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const DIST_DIR = resolve(ROOT, 'dist');
try { process.loadEnvFile(resolve(ROOT, '.env')); } catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const PORT = Number(process.env.PORT || process.env.API_PORT || 8787);
const API_BASE = 'https://web3.binance.com/build';
const API_KEY = process.env.BNB_WEB3_API_KEY?.trim();
const API_SECRET = process.env.BNB_WEB3_API_SECRET?.trim();
const TOKEN_COUNT = boundedInt(process.env.BNB_WHALE_TOKEN_COUNT, 5, 1, 5);
const MIN_LIQUIDITY_USD = boundedNumber(process.env.BNB_WHALE_MIN_LIQUIDITY_USD, 50000, 0, 100000000);
const MIN_WALLET_NET_BUY_USD = boundedNumber(process.env.BNB_WHALE_MIN_NET_BUY_USD, 100, 0, 10000000);
const MIN_SIGNAL_NET_BUY_USD = boundedNumber(process.env.BNB_WHALE_MIN_SIGNAL_NET_BUY_USD, 500, 0, 10000000);
const MAX_WALLETS = boundedInt(process.env.BNB_WHALE_MAX_ADDRESSES, 5, 1, 5);
const CACHE_MS = boundedInt(process.env.BNB_WHALE_CACHE_MS, 45000, 5000, 300000);
const PRIORITY_ALPHA_SYMBOLS = (process.env.BNB_ALPHA_PRIORITY_SYMBOLS || 'BTW,ARIA')
  .split(',')
  .map((symbol) => symbol.trim().toUpperCase())
  .filter((symbol) => /^[A-Z0-9.]{1,15}$/.test(symbol));
const UPBIT_ACCESS_KEY = process.env.UPBIT_ACCESS_KEY?.trim();
const UPBIT_SECRET_KEY = process.env.UPBIT_SECRET_KEY?.trim();
const UPBIT_REGION = (process.env.UPBIT_REGION || 'kr').trim().toLowerCase();
const BINANCE_ANNOUNCEMENT_API_KEY = process.env.BINANCE_ANNOUNCEMENT_API_KEY?.trim();
const BINANCE_ANNOUNCEMENT_API_SECRET = process.env.BINANCE_ANNOUNCEMENT_API_SECRET?.trim();
const UPBIT_ENDPOINTS = {
  kr: { url: 'wss://api.upbit.com/websocket/v1/private', category: 'trade' },
  sg: { url: 'wss://sg-api.upbit.com/websocket/v1/private', category: 'trading' },
  id: { url: 'wss://id-api.upbit.com/websocket/v1/private', category: 'trading' },
  th: { url: 'wss://th-api.upbit.com/websocket/v1/private', category: 'trading' },
};
const UPBIT_ENDPOINT = UPBIT_ENDPOINTS[UPBIT_REGION] || UPBIT_ENDPOINTS.kr;

let cache = null;
let cacheAt = 0;
let inFlightScan = null;
let nextProviderCallAt = 0;
let currentAlphaSymbols = new Set();
let upbitSocket = null;
let upbitReconnectTimer = null;
let upbitConnected = false;
let upbitLastMessageAt = null;
let upbitEvents = [];
let binanceAnnouncementSocket = null;
let binanceAnnouncementReconnectTimer = null;
let binanceAnnouncementPingTimer = null;
let binanceAnnouncementConnected = false;
let binanceAnnouncementLastMessageAt = null;
let binanceAnnouncementError = '';
let binanceAnnouncementEvents = [];
let futuresEvents = [];
let futuresCheckedAt = 0;
let futuresError = '';
let newsInFlight = null;
let telegramEvents = [];
let telegramCheckedAt = 0;
let telegramLastMessageAt = null;
let telegramError = '';
let telegramInFlight = null;

function boundedInt(value, fallback, min, max) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}
function boundedNumber(value, fallback, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}
function encodeQuery(params) {
  return Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
}
function providerError(status, code) {
  return new Error(`Binance Web3 API error (HTTP ${status}, code ${code ?? 'unknown'}). Check the API key, secret and endpoint access.`);
}
async function waitForProviderSlot() {
  const now = Date.now();
  const wait = Math.max(0, nextProviderCallAt - now);
  nextProviderCallAt = Math.max(now, nextProviderCallAt) + 250;
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
}
async function apiGet(path, params) {
  await waitForProviderSlot();
  const query = encodeQuery(params);
  const pathAndQuery = query ? `${path}?${query}` : path;
  const requestPath = `/build${pathAndQuery}`;
  const timestamp = new Date().toISOString();
  const signature = createHmac('sha256', API_SECRET)
    .update(`${timestamp}GET${requestPath}`, 'utf8')
    .digest('base64');
  const response = await fetch(`${API_BASE}${pathAndQuery}`, {
    method: 'GET',
    headers: {
      'X-OC-APIKEY': API_KEY,
      'X-OC-TIMESTAMP': timestamp,
      'X-OC-SIGN': signature,
      'X-OC-RECV-WINDOW': '5000',
    },
    signal: AbortSignal.timeout(10000),
  });
  let payload;
  try { payload = await response.json(); } catch { throw providerError(response.status, 'invalid JSON'); }
  if (!response.ok || (payload.code !== undefined && Number(payload.code) !== 0) || payload.success === false) {
    throw providerError(response.status, payload.code);
  }
  return payload.data;
}
function listFrom(data, key) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.[key])) return data[key];
  return [];
}
function tokenDetails(item) {
  const tokenTags = Array.isArray(item.tokenTags) ? item.tokenTags.map((tag) => String(tag).toLowerCase()) : [];
  const symbol = String(item.tokenSymbol || 'TOKEN').toUpperCase();
  return {
    address: String(item.tokenContractAddress || ''),
    symbol,
    inflowUsd: Number(item.inflowUsd || 0),
    liquidityUsd: Number(item.liquidity || item.liquidityUsd || 0),
    volumeUsd: Number(item.volume || 0),
    change24h: Number(item.change ?? item.priceChange24H ?? 0),
    tokenTags,
    isAlpha: tokenTags.includes('alpha'),
    prioritySymbols: PRIORITY_ALPHA_SYMBOLS.includes(symbol) ? [symbol] : [],
  };
}
function validAddress(address) {
  return /^0x[a-fA-F0-9]{40}$/.test(address);
}
function transactionTime(trade) {
  const time = Number(trade.time || trade.timestamp || 0);
  return time > 0 && time < 100000000000 ? time * 1000 : time;
}
function tradeEvents(data) {
  return listFrom(data, 'trades');
}
function addTrade(target, trade, token, tag, cutoff, seen) {
  const address = String(trade.userAddress || '').toLowerCase();
  const time = transactionTime(trade);
  const volume = Number(trade.volume || 0);
  const type = String(trade.type || '').toLowerCase();
  if (!validAddress(address) || !Number.isFinite(volume) || volume <= 0 || time < cutoff || !['buy', 'sell'].includes(type)) return;
  const dedupeKey = `${token.address.toLowerCase()}:${String(trade.txHash || '').toLowerCase()}:${address}`;
  const wallet = target.get(address) || {
    address,
    tags: new Set(),
    buyUsd: 0,
    sellUsd: 0,
    byToken: new Map(),
    lastTradeTime: 0,
  };
  if (seen.has(dedupeKey)) {
    wallet.tags.add(tag);
    target.set(address, wallet);
    return;
  }
  seen.add(dedupeKey);
  wallet.tags.add(tag);
  wallet.lastTradeTime = Math.max(wallet.lastTradeTime, time);
  const activity = wallet.byToken.get(token.address.toLowerCase()) || {
    tokenAddress: token.address,
    symbol: token.symbol,
    inflowUsd: token.inflowUsd,
    liquidityUsd: token.liquidityUsd,
    isAlpha: token.isAlpha,
    prioritySymbols: token.prioritySymbols,
    buyUsd: 0,
    sellUsd: 0,
    latestTime: 0,
    txHash: '',
  };
  if (type === 'buy') {
    wallet.buyUsd += volume;
    activity.buyUsd += volume;
  } else {
    wallet.sellUsd += volume;
    activity.sellUsd += volume;
  }
  if (time > activity.latestTime) {
    activity.latestTime = time;
    activity.txHash = String(trade.txHash || '');
  }
  wallet.byToken.set(token.address.toLowerCase(), activity);
  target.set(address, wallet);
}
async function scanWhales() {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const hot = await apiGet('/api/v1/dex/market/token/hot-token', {
    binanceChainId: '56',
    rankBy: 2,
    rankingTimeFrame: 5,
    liquidityMin: MIN_LIQUIDITY_USD,
    priceChangePercentMin: 0,
    volumeMin: 10000,
    isHideWashTradingTokens: true,
    isHideDevWashTradingTokens: true,
    isHideInternalWashTradingTokens: true,
    size: 100,
  });
  const alphaLeaders = listFrom(hot, 'items').map(tokenDetails)
    .filter((token) => validAddress(token.address) && token.isAlpha && token.change24h > 0)
    .sort((a, b) => b.change24h - a.change24h)
    .slice(0, TOKEN_COUNT);
  const tokens = alphaLeaders;
  currentAlphaSymbols = new Set(alphaLeaders.map((token) => token.symbol));
  const walletMap = new Map();
  const tokenMap = new Map();
  const seenTrades = new Set();

  for (const token of tokens) {
    const tokenEvents = [];
    for (const [filter, tag] of [[3, 'Smart Money'], [7, 'Whale Holder']]) {
      const data = await apiGet('/api/v1/dex/market/trades', {
        binanceChainId: '56',
        tokenContractAddress: token.address,
        tagFilter: filter,
      });
      for (const trade of tradeEvents(data)) {
        const before = seenTrades.size;
        addTrade(walletMap, trade, token, tag, cutoff, seenTrades);
        if (seenTrades.size > before) tokenEvents.push(trade);
      }
    }
    const uniqueTokenEvents = new Map();
    for (const trade of tokenEvents) {
      const key = `${String(trade.txHash || '').toLowerCase()}:${String(trade.userAddress || '').toLowerCase()}`;
      if (!uniqueTokenEvents.has(key)) uniqueTokenEvents.set(key, trade);
    }
    let buyUsd = 0;
    let sellUsd = 0;
    const buyers = new Set();
    let latestTime = 0;
    let latestHash = '';
    for (const trade of uniqueTokenEvents.values()) {
      const volume = Number(trade.volume || 0);
      const time = transactionTime(trade);
      if (String(trade.type).toLowerCase() === 'buy') { buyUsd += volume; buyers.add(String(trade.userAddress || '').toLowerCase()); }
      if (String(trade.type).toLowerCase() === 'sell') sellUsd += volume;
      if (time > latestTime) { latestTime = time; latestHash = String(trade.txHash || ''); }
    }
    const netBuyUsd = buyUsd - sellUsd;
    if (netBuyUsd > 0) tokenMap.set(token.address.toLowerCase(), {
      tokenAddress: token.address,
      symbol: token.symbol,
      isAlpha: token.isAlpha,
      prioritySymbols: token.prioritySymbols,
      change24h: token.change24h,
      volumeUsd: token.volumeUsd,
      netBuyUsd,
      buyUsd,
      sellUsd,
      uniqueBuyers: buyers.size,
      liquidityUsd: token.liquidityUsd,
      inflowUsd: token.inflowUsd,
      time: latestTime,
      txHash: latestHash,
    });
  }

  const wallets = [...walletMap.values()].map((wallet) => {
    const positiveTokens = [...wallet.byToken.values()]
      .map((token) => ({ ...token, netBuyUsd: token.buyUsd - token.sellUsd }))
      .filter((token) => token.netBuyUsd >= MIN_WALLET_NET_BUY_USD && token.buyUsd >= MIN_WALLET_NET_BUY_USD)
      .sort((a, b) => Number(b.isAlpha) - Number(a.isAlpha) || b.netBuyUsd - a.netBuyUsd);
    return {
      address: wallet.address,
      tags: [...wallet.tags].sort(),
      buyUsd: wallet.buyUsd,
      sellUsd: wallet.sellUsd,
      netBuyUsd: positiveTokens.reduce((sum, token) => sum + token.netBuyUsd, 0),
      tokens: positiveTokens,
      lastTradeTime: wallet.lastTradeTime,
    };
  }).filter((wallet) => wallet.netBuyUsd >= MIN_WALLET_NET_BUY_USD)
    .sort((a, b) => b.netBuyUsd - a.netBuyUsd)
    .slice(0, MAX_WALLETS);

  const selectedWallet = wallets[0] || null;
  const walletActivity = [];
  if (selectedWallet) {
    const activityByToken = new Map();
    for (const token of tokens) {
      const data = await apiGet('/api/v1/dex/market/trades', {
        binanceChainId: '56',
        tokenContractAddress: token.address,
        walletAddressFilter: selectedWallet.address,
        limit: 100,
      });
      for (const trade of tradeEvents(data)) {
        const address = String(trade.userAddress || '').toLowerCase();
        const time = transactionTime(trade);
        const volume = Number(trade.volume || 0);
        const type = String(trade.type || '').toLowerCase();
        if (address !== selectedWallet.address.toLowerCase() || time < cutoff || !Number.isFinite(volume) || volume <= 0 || !['buy', 'sell'].includes(type)) continue;
        const activity = activityByToken.get(token.address.toLowerCase()) || {
          tokenAddress: token.address,
          symbol: token.symbol,
          isAlpha: token.isAlpha,
          prioritySymbols: token.prioritySymbols,
          buyUsd: 0,
          sellUsd: 0,
          time: 0,
          txHash: '',
        };
        if (type === 'buy') activity.buyUsd += volume;
        else activity.sellUsd += volume;
        if (time > activity.time) {
          activity.time = time;
          activity.txHash = String(trade.txHash || '');
        }
        activityByToken.set(token.address.toLowerCase(), activity);
      }
    }
    const taggedActivity = selectedWallet.tokens.map((activity) => ({
      tokenAddress: activity.tokenAddress,
      symbol: activity.symbol,
      isAlpha: activity.isAlpha,
      prioritySymbols: activity.prioritySymbols,
      buyUsd: activity.buyUsd,
      sellUsd: activity.sellUsd,
      time: activity.latestTime,
      txHash: activity.txHash,
      netBuyUsd: activity.netBuyUsd,
    }));
    const combinedActivity = new Map(taggedActivity.map((activity) => [activity.tokenAddress.toLowerCase(), activity]));
    for (const activity of activityByToken.values()) {
      combinedActivity.set(activity.tokenAddress.toLowerCase(), {
        ...activity,
        netBuyUsd: activity.buyUsd - activity.sellUsd,
      });
    }
    walletActivity.push(...[...combinedActivity.values()]
      .sort((a, b) => Number(b.isAlpha) - Number(a.isAlpha) || b.time - a.time));
  }

  const signals = [...tokenMap.values()]
    .filter((signal) => signal.netBuyUsd >= MIN_SIGNAL_NET_BUY_USD)
    .sort((a, b) => Number(b.isAlpha) - Number(a.isAlpha) || b.netBuyUsd - a.netBuyUsd)
    .slice(0, 12);
  return {
    configured: true,
    source: 'Binance Web3 API',
    chainId: '56',
    updatedAt: new Date().toISOString(),
    tokensScanned: tokens.length,
    alphaTokensScanned: tokens.filter((token) => token.isAlpha).map((token) => ({
      symbol: token.symbol,
      address: token.address,
      priority: token.prioritySymbols.length > 0,
      change24h: token.change24h,
      volumeUsd: token.volumeUsd,
      liquidityUsd: token.liquidityUsd,
    })),
    alphaLeaders: tokens.map((token) => ({
      symbol: token.symbol,
      address: token.address,
      change24h: token.change24h,
      volumeUsd: token.volumeUsd,
      liquidityUsd: token.liquidityUsd,
      inflowUsd: token.inflowUsd,
      prioritySymbols: token.prioritySymbols,
    })),
    priorityAlphaSymbols: PRIORITY_ALPHA_SYMBOLS,
    whales: wallets,
    selectedWallet,
    walletActivity,
    signals,
  };
}
async function getWhaleData() {
  if (!API_KEY || !API_SECRET) {
    return {
      configured: false,
      source: 'Binance Web3 API',
      chainId: '56',
      updatedAt: null,
      tokensScanned: 0,
      alphaTokensScanned: [],
      priorityAlphaSymbols: PRIORITY_ALPHA_SYMBOLS,
      whales: [],
      selectedWallet: null,
      walletActivity: [],
      signals: [],
      message: 'Set BNB_WEB3_API_KEY and BNB_WEB3_API_SECRET in the project .env file, then restart the dev server.',
    };
  }
  if (cache && Date.now() - cacheAt < CACHE_MS) return { ...cache, cached: true };
  if (!inFlightScan) {
    inFlightScan = scanWhales().then((result) => {
      cache = result;
      cacheAt = Date.now();
      return result;
    }).finally(() => { inFlightScan = null; });
  }
  return inFlightScan;
}
function upbitJwt() {
  const header = Buffer.from(JSON.stringify({ alg: 'HS512', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ access_key: UPBIT_ACCESS_KEY, nonce: randomUUID() })).toString('base64url');
  const unsigned = `${header}.${payload}`;
  return `${unsigned}.${createHmac('sha512', UPBIT_SECRET_KEY).update(unsigned).digest('base64url')}`;
}
function alphaMatchesIn(text) {
  const normalized = String(text || '').toUpperCase();
  return [...currentAlphaSymbols].filter((symbol) => {
    const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^A-Z0-9])${escaped}([^A-Z0-9]|$)`).test(normalized);
  });
}
function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&#(?:x([\da-f]{1,6})|(\d{1,7}));/gi, (_match, hex, decimal) => {
      const point = Number.parseInt(hex || decimal, hex ? 16 : 10);
      try { return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ''; } catch { return ''; }
    })
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp);/gi, (entity) => ({
      '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ',
    })[entity.toLowerCase()] || entity);
}
function telegramText(markup) {
  return decodeHtmlEntities(String(markup || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/p\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' '))
    .replace(/[\u00a0\s]+/g, ' ')
    .trim()
    .slice(0, 500);
}
function allowedListingReference(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const trustedHosts = [
      'binance.com', 'upbit.com', 'bithumb.com', 'bybit.com', 'okx.com', 'gate.com', 'kucoin.com',
      'coinbase.com', 'bitget.com', 'kraken.com', 'mexc.com', 'htx.com', 'bitmart.com', 'crypto.com',
      'newlistings.pro', 'lighter.xyz', 'hyperliquid.xyz', 'backpack.exchange', 'bingx.com',
    ];
    return url.protocol === 'https:' && trustedHosts.some((domain) => host === domain || host.endsWith(`.${domain}`))
      ? url.toString()
      : '';
  } catch { return ''; }
}
function parseTelegramListingEvents(html) {
  const starts = [...html.matchAll(/<div\b[^>]*class=["'][^"']*\btgme_widget_message_wrap\b[^"']*["'][^>]*>/gi)];
  const events = [];
  for (let index = 0; index < starts.length && events.length < 25; index += 1) {
    const chunk = html.slice(starts[index].index, starts[index + 1]?.index ?? html.length);
    const post = chunk.match(/data-post=["']NewListingsFeed\/(\d+)["']/i);
    const content = chunk.match(/<div\b[^>]*class=["'][^"']*\btgme_widget_message_text\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    if (!post || !content) continue;
    const title = telegramText(content[1]).replace(/\s*[・·]+\s*$/u, '').trim();
    if (!title || !/(?:\blisted\b|\blisting\b|\blive on\b)/i.test(title)) continue;
    const time = chunk.match(/<time\b[^>]*datetime=["']([^"']+)["']/i);
    const parsedAt = Date.parse(decodeHtmlEntities(time?.[1] || ''));
    const publishedAt = Number.isFinite(parsedAt) ? parsedAt : Date.now();
    const links = [...chunk.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi)];
    let referenceUrl = '';
    for (const link of links) {
      referenceUrl = allowedListingReference(decodeHtmlEntities(link[1]));
      if (referenceUrl && !new URL(referenceUrl).hostname.endsWith('newlistings.pro')) break;
    }
    const lowerTitle = title.toLowerCase();
    const kind = /delist|delisting/.test(lowerTitle)
      ? 'Delisting alert'
      : /binance alpha/.test(lowerTitle)
        ? 'Binance Alpha listing alert'
        : /\bperps?\b|perpetual/.test(lowerTitle)
          ? 'Perpetual listing alert'
          : 'Spot listing alert';
    const id = `telegram-new-listings:${post[1]}`;
    events.push({
      id,
      source: 'Telegram · New Listings Feed',
      kind,
      title,
      url: `https://t.me/NewListingsFeed/${post[1]}`,
      referenceUrl,
      publishedAt,
      alphaSymbols: alphaMatchesIn(title),
      summary: 'Community listing alert. Confirm the details with the exchange notice before acting.',
    });
  }
  return events;
}
async function refreshTelegramListings() {
  if (Date.now() - telegramCheckedAt < 30000) return;
  if (telegramInFlight) return telegramInFlight;
  telegramInFlight = (async () => {
    try {
      const response = await fetch('https://t.me/s/NewListingsFeed', {
        headers: { 'User-Agent': '4Whale/1.0 (+public listing feed)' },
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('Telegram returned a non-success response');
      const html = (await response.text()).slice(0, 2_000_000);
      const parsed = parseTelegramListingEvents(html);
      if (!parsed.length) throw new Error('No Telegram listing posts could be parsed');
      telegramEvents = parsed;
      telegramLastMessageAt = new Date(Math.max(...parsed.map((event) => event.publishedAt))).toISOString();
      telegramError = '';
    } catch {
      telegramError = 'Public Telegram channel could not be refreshed; showing the last cached posts if available.';
    } finally {
      telegramCheckedAt = Date.now();
      telegramInFlight = null;
    }
  })();
  return telegramInFlight;
}
function classifyUpbitNotice(notice) {
  const text = `${notice.title || ''} ${notice.body || ''}`.toLowerCase();
  if (/delist|trading support (?:termination|end)|거래지원\s*종료|거래 종료|상장폐지/.test(text)) return 'Upbit delisting';
  if (/new trading support|new market|listing|마켓 추가|신규 거래\s*지원|신규 상장/.test(text)) return 'Upbit listing';
  if (/caution|warning designation|유의 종목|주의 종목|거래 유의/.test(text)) return 'Upbit risk notice';
  return '';
}
function addUpbitAnnouncement(notice) {
  if (!notice || typeof notice !== 'object') return;
  const kind = classifyUpbitNotice(notice);
  if (!kind) return;
  const title = String(notice.title || 'Upbit trading notice').slice(0, 240);
  const body = String(notice.body || '').slice(0, 12000);
  const url = String(notice.url || '');
  const safeUrl = /^https:\/\/(www\.)?upbit\.com\/service_center\/notice(?:[?#]|$)/i.test(url)
    ? url
    : 'https://upbit.com/service_center/notice';
  const at = Date.parse(notice.first_listed_at || notice.listed_at || '') || Number(notice.timestamp) || Date.now();
  const id = `upbit:${String(notice.uuid || `${at}:${title}`)}`;
  const event = {
    id,
    source: 'Upbit',
    kind,
    title,
    url: safeUrl,
    publishedAt: at,
    alphaSymbols: alphaMatchesIn(`${title} ${body}`),
    summary: body.replace(/\s+/g, ' ').slice(0, 280),
  };
  upbitEvents = [event, ...upbitEvents.filter((item) => item.id !== id)].slice(0, 50);
  upbitLastMessageAt = new Date().toISOString();
}
function classifyBinanceNotice(notice) {
  const text = `${notice.title || ''} ${notice.body || ''} ${notice.catalogName || ''}`.toLowerCase();
  if (/delist|delisting|trading support (?:termination|end)|remove .* trading pair/.test(text)) return 'Binance delisting';
  if (/futures|perpetual|usd.?margined|coin.?margined/.test(text) && /will launch|launch(?:es|ing)?|new .*contract|list(?:s|ing)? .*contract|perpetual contract/.test(text)) return 'Binance Futures listing';
  if (/new cryptocurrency listing|will list|new spot trading pair|add .* trading pair|new trading pair|will add .* to spot/.test(text)) return 'Binance listing';
  if (/monitoring tag|seed tag|risk warning|risk notice|margin risk|caution/.test(text)) return 'Binance risk notice';
  return '';
}
function addBinanceAnnouncement(notice) {
  if (!notice || typeof notice !== 'object') return;
  const kind = classifyBinanceNotice(notice);
  if (!kind) return;
  const title = String(notice.title || 'Binance market notice').slice(0, 240);
  const body = String(notice.body || '').slice(0, 12000);
  const publishedAt = Number(notice.publishDate) || Date.now();
  const id = `binance-announcement:${publishedAt}:${title}`;
  const event = {
    id,
    source: 'Binance Announcements',
    kind,
    title,
    url: 'https://www.binance.com/en/support/announcement',
    publishedAt,
    alphaSymbols: alphaMatchesIn(`${title} ${body}`),
    summary: body.replace(/\s+/g, ' ').slice(0, 280),
  };
  binanceAnnouncementEvents = [event, ...binanceAnnouncementEvents.filter((item) => item.id !== id)].slice(0, 50);
  binanceAnnouncementLastMessageAt = new Date().toISOString();
}
function scheduleBinanceAnnouncementReconnect() {
  if (!BINANCE_ANNOUNCEMENT_API_KEY || !BINANCE_ANNOUNCEMENT_API_SECRET || binanceAnnouncementReconnectTimer) return;
  binanceAnnouncementReconnectTimer = setTimeout(() => {
    binanceAnnouncementReconnectTimer = null;
    connectBinanceAnnouncements();
  }, 5000);
  binanceAnnouncementReconnectTimer.unref?.();
}
function connectBinanceAnnouncements() {
  if (!BINANCE_ANNOUNCEMENT_API_KEY || !BINANCE_ANNOUNCEMENT_API_SECRET || binanceAnnouncementSocket) return;
  try {
    const params = {
      random: randomUUID().replaceAll('-', ''),
      recvWindow: '30000',
      timestamp: String(Date.now()),
      topic: 'com_announcement_en',
    };
    const payload = Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join('&');
    const signature = createHmac('sha256', BINANCE_ANNOUNCEMENT_API_SECRET).update(payload).digest('hex');
    const query = new URLSearchParams({ ...params, signature }).toString();
    const socket = new WebSocket(`wss://api.binance.com/sapi/wss?${query}`, {
      headers: { 'X-MBX-APIKEY': BINANCE_ANNOUNCEMENT_API_KEY },
      handshakeTimeout: 10000,
    });
    binanceAnnouncementSocket = socket;
    socket.on('open', () => {
      binanceAnnouncementConnected = true;
      binanceAnnouncementError = '';
      binanceAnnouncementPingTimer = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.ping(Buffer.alloc(0));
      }, 30000);
      binanceAnnouncementPingTimer.unref?.();
    });
    socket.on('message', (data) => {
      try {
        const message = JSON.parse(data.toString());
        if (message.type === 'DATA' && message.topic === 'com_announcement_en') {
          addBinanceAnnouncement(typeof message.data === 'string' ? JSON.parse(message.data) : message.data);
        }
      } catch { /* Ignore malformed provider frames. */ }
    });
    socket.on('error', () => {
      binanceAnnouncementConnected = false;
      binanceAnnouncementError = 'Binance announcement WebSocket temporarily unavailable.';
    });
    socket.on('close', () => {
      binanceAnnouncementConnected = false;
      if (binanceAnnouncementPingTimer) clearInterval(binanceAnnouncementPingTimer);
      binanceAnnouncementPingTimer = null;
      if (binanceAnnouncementSocket === socket) binanceAnnouncementSocket = null;
      scheduleBinanceAnnouncementReconnect();
    });
  } catch {
    binanceAnnouncementConnected = false;
    binanceAnnouncementError = 'Binance announcement WebSocket temporarily unavailable.';
    scheduleBinanceAnnouncementReconnect();
  }
}
function scheduleUpbitReconnect() {
  if (!UPBIT_ACCESS_KEY || !UPBIT_SECRET_KEY || upbitReconnectTimer) return;
  upbitReconnectTimer = setTimeout(() => {
    upbitReconnectTimer = null;
    connectUpbitAnnouncements();
  }, 10000);
  upbitReconnectTimer.unref?.();
}
function connectUpbitAnnouncements() {
  if (!UPBIT_ACCESS_KEY || !UPBIT_SECRET_KEY || upbitSocket) return;
  try {
    const socket = new WebSocket(UPBIT_ENDPOINT.url, {
      headers: { Authorization: `Bearer ${upbitJwt()}` },
      handshakeTimeout: 10000,
    });
    upbitSocket = socket;
    socket.on('open', () => {
      upbitConnected = true;
      socket.send(JSON.stringify([
        { ticket: '4whale-listing-catalysts' },
        { type: 'announcement', categories: [UPBIT_ENDPOINT.category], include_body: true },
        { format: 'DEFAULT' },
      ]));
    });
    socket.on('message', (data) => {
      try {
        const message = JSON.parse(data.toString());
        if (message?.error) {
          upbitConnected = false;
          return;
        }
        addUpbitAnnouncement(message);
      } catch { /* Ignore malformed provider frames. */ }
    });
    socket.on('error', () => { upbitConnected = false; });
    socket.on('close', () => {
      upbitConnected = false;
      if (upbitSocket === socket) upbitSocket = null;
      scheduleUpbitReconnect();
    });
  } catch {
    upbitConnected = false;
    scheduleUpbitReconnect();
  }
}
async function refreshFuturesListings() {
  if (Date.now() - futuresCheckedAt < 20000) return;
  try {
    const response = await fetch('https://fapi.binance.com/fapi/v1/exchangeInfo', {
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error('Binance Futures request failed');
    const payload = await response.json();
    if (!Array.isArray(payload.symbols)) throw new Error('Unexpected exchange-info response');
    const cutoff = Date.now() - 72 * 60 * 60 * 1000;
    futuresEvents = payload.symbols
      .filter((item) => item.status === 'TRADING' && item.quoteAsset === 'USDT' && Number(item.onboardDate) >= cutoff)
      .map((item) => ({
        id: `binance-futures:${item.symbol}`,
        source: 'Binance Futures',
        kind: 'New perpetual contract',
        title: `${item.baseAsset}/USDT perpetual is live`,
        url: `https://www.binance.com/en/futures/${encodeURIComponent(item.symbol)}`,
        publishedAt: Number(item.onboardDate),
        alphaSymbols: currentAlphaSymbols.has(String(item.baseAsset).toUpperCase()) ? [String(item.baseAsset).toUpperCase()] : [],
        summary: 'Detected from Binance USDⓈ-M Futures exchange information. This confirms the contract is live; it may follow the original announcement.',
      }))
      .sort((a, b) => b.publishedAt - a.publishedAt)
      .slice(0, 25);
    futuresError = '';
  } catch {
    futuresError = 'Binance Futures listings are temporarily unavailable.';
  }
  futuresCheckedAt = Date.now();
}
async function getNewsData() {
  if (newsInFlight) return newsInFlight;
  newsInFlight = (async () => {
    await Promise.all([refreshFuturesListings(), refreshTelegramListings()]);
    const events = [
      ...upbitEvents,
      ...binanceAnnouncementEvents,
      ...futuresEvents,
      ...telegramEvents.map((event) => ({ ...event, alphaSymbols: alphaMatchesIn(event.title) })),
    ]
      .sort((a, b) => b.publishedAt - a.publishedAt)
      .slice(0, 40);
    const upbitConfigured = Boolean(UPBIT_ACCESS_KEY && UPBIT_SECRET_KEY);
    return {
      updatedAt: new Date().toISOString(),
      events,
      sources: {
        upbit: {
          status: !upbitConfigured ? 'key_required' : upbitConnected ? 'connected' : 'connecting',
          region: UPBIT_REGION,
          lastMessageAt: upbitLastMessageAt,
        },
        binanceAnnouncements: {
          status: !BINANCE_ANNOUNCEMENT_API_KEY || !BINANCE_ANNOUNCEMENT_API_SECRET
            ? 'key_required'
            : binanceAnnouncementConnected
              ? 'connected'
              : binanceAnnouncementError ? 'unavailable' : 'connecting',
          lastMessageAt: binanceAnnouncementLastMessageAt,
          message: binanceAnnouncementError || 'Official Binance announcements stream, pushed in real time.',
        },
        binanceFutures: {
          status: futuresError ? 'unavailable' : 'connected',
          checkedAt: futuresCheckedAt ? new Date(futuresCheckedAt).toISOString() : null,
          message: futuresError || 'New contracts are detected from the public exchange-info feed.',
        },
        telegram: {
          status: telegramError ? 'unavailable' : telegramEvents.length ? 'connected' : 'connecting',
          checkedAt: telegramCheckedAt ? new Date(telegramCheckedAt).toISOString() : null,
          lastMessageAt: telegramLastMessageAt,
          message: telegramError || 'Public New Listings Feed channel checked every 30 seconds. Telegram alerts are community sourced.',
        },
      },
    };
  })().finally(() => { newsInFlight = null; });
  return newsInFlight;
}
function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(body));
}
async function serveStatic(request, response, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch {
    sendJson(response, 400, { error: 'Invalid path' });
    return;
  }
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  let filePath = resolve(DIST_DIR, relative);
  if (filePath !== DIST_DIR && !filePath.startsWith(`${DIST_DIR}${sep}`)) {
    sendJson(response, 404, { error: 'Not found' });
    return;
  }
  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = resolve(filePath, 'index.html');
  } catch {
    if (extname(decoded)) {
      sendJson(response, 404, { error: 'Not found' });
      return;
    }
    filePath = resolve(DIST_DIR, 'index.html');
  }
  try {
    await stat(filePath);
  } catch {
    sendJson(response, 404, { error: 'Build the frontend before starting the production server.' });
    return;
  }
  const contentTypes = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2',
  };
  const compressible = /\.(?:css|html|js|svg)$/i.test(filePath);
  const gzip = compressible && /\bgzip\b/i.test(String(request.headers['accept-encoding'] || ''));
  response.writeHead(200, {
    'Content-Type': contentTypes[extname(filePath)] || 'application/octet-stream',
    'Cache-Control': filePath.endsWith('index.html') ? 'no-cache' : 'public, max-age=300',
    ...(compressible ? { Vary: 'Accept-Encoding' } : {}),
    ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
    'X-Content-Type-Options': 'nosniff',
  });
  if (request.method === 'HEAD') { response.end(); return; }
  const fileStream = createReadStream(filePath);
  if (gzip) fileStream.pipe(createGzip()).pipe(response);
  else fileStream.pipe(response);
}

const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname.startsWith('/api/')) {
    if (request.method !== 'GET' || !['/api/health', '/api/whales', '/api/news'].includes(pathname)) {
      sendJson(response, 404, { error: 'Not found' });
      return;
    }
    if (pathname === '/api/health') {
      sendJson(response, 200, { ok: true, configured: Boolean(API_KEY && API_SECRET) });
      return;
    }
    try {
      sendJson(response, 200, pathname === '/api/news' ? await getNewsData() : await getWhaleData());
    } catch (error) {
      sendJson(response, 502, { error: error.message || 'Binance Web3 API request failed.' });
    }
    return;
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    sendJson(response, 405, { error: 'Method not allowed' });
    return;
  }
  await serveStatic(request, response, pathname);
});

server.listen(PORT, process.env.API_HOST || '0.0.0.0', () => {
  console.log(`4Whale server listening on port ${PORT}`);
  console.log(API_KEY && API_SECRET ? 'Binance API credentials loaded from server environment.' : 'Binance API credentials are not configured; add them to .env.');
  if (UPBIT_ACCESS_KEY && UPBIT_SECRET_KEY) connectUpbitAnnouncements();
  if (BINANCE_ANNOUNCEMENT_API_KEY && BINANCE_ANNOUNCEMENT_API_SECRET) connectBinanceAnnouncements();
});
