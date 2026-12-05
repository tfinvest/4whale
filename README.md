# 4Whale

4Whale discovers recent tagged-wallet activity on BNB Chain and turns positive net buys into evidence-backed signals. It uses Binance Web3 API classifications for **Whale Holder** and **Smart Money** wallets. Agent ID holders can save a watchlist and risk cap on-chain; the app does not place trades or custody assets.

## Live data flow

1. The Node server requests Binance Web3's BNB Chain hot-token feed ranked by 24-hour price change, then keeps positively performing tokens carrying Binance's `alpha` tag. It applies minimum liquidity and volume filters and shows up to five leaders.
2. It requests trades for those five tokens from Binance-tagged Whale Holder and Smart Money addresses, calculates 24-hour net buys, and shows up to five wallets with qualifying positive buys.
3. The dashboard auto-selects the top net-buy wallet, queries its recent trades directly across the tracked tokens, and fills the editable watchlist with the five candidates. Wallet scans refresh every 60 seconds; the browser polls listing catalysts every 15 seconds. Signals link to BscScan.
4. The catalysts feed listens to the official Binance Announcements WebSocket for real-time English notices and to the Upbit announcement WebSocket for listings, delistings, and risk notices. It checks Binance USDⓈ-M Futures `exchangeInfo` every 20 seconds and polls the public [New Listings Feed Telegram channel](https://t.me/NewListingsFeed) every 30 seconds. Telegram cards link to the original channel post and, when available, the linked exchange notice. Telegram is a community aggregator, not an official exchange feed; verify alerts before acting.

The scan uses Binance's tags and API coverage; it does not independently prove that an address is a skilled trader or reconstruct every swap on-chain. The feeds can be incomplete or delayed. Current defaults show up to five Alpha tokens with positive 24-hour change, at least $50,000 liquidity, and at least $10,000 24-hour volume. Wallet candidates need at least $100 net buys per token so the dashboard can fill five addresses when available; the separate main-signal feed keeps a $500 threshold (`BNB_WHALE_MIN_SIGNAL_NET_BUY_USD`). `BTW` and `ARIA` are highlighted only if they appear in the live ranking. Binance Futures detection confirms a contract is live and can lag its original announcement. Set scan limits in `.env`.

## Run locally

Requirements: Node.js 22+ and pnpm.

```sh
pnpm install
cp .env.example .env
```

Create a Binance Web3 API project in the [Developer Portal](https://web3.binance.com/en/dev-docs/authentication), then put its API key and secret in the local `.env`:

```dotenv
BNB_WEB3_API_KEY=your-api-key
BNB_WEB3_API_SECRET=your-secret
```

Keep `.env` private and do not paste the secret into chat or commit it. Restart the development server after changing the file:

```sh
pnpm dev
```

The command starts the Vite dashboard on port 5173 and a local API server on port 8787. The browser sends `/api` requests through Vite; Binance credentials stay in the server process and are never sent to the browser. Without credentials, the dashboard clearly shows that API setup is required and does not display fabricated whale data.

To enable Upbit's real-time notices, create an Upbit API key with announcement WebSocket access and set `UPBIT_REGION`, `UPBIT_ACCESS_KEY`, and `UPBIT_SECRET_KEY` in `.env`. For Binance's real-time announcement stream, add a separate Binance Exchange API key and secret as `BINANCE_ANNOUNCEMENT_API_KEY` and `BINANCE_ANNOUNCEMENT_API_SECRET`. Read-only access is sufficient; the product does not use trading or withdrawal permissions. The Binance Web3 credentials do not substitute for this Exchange API key. Keep every key server-side. The Binance Futures exchange-info fallback is public and needs no key.

The registry is deployed on BNB Smart Chain mainnet at `0x18F685ed5D0daB2dF5DF988bdf1Bc3EE67A6c86c`. Set `VITE_4WHALE_CONTRACT=0x18F685ed5D0daB2dF5DF988bdf1Bc3EE67A6c86c` in the production environment before building, then run the same-origin Node server:

```sh
pnpm build
pnpm start
```

`pnpm start` serves the built dashboard and `/api` from one process. Supply the Binance key/secret as server environment variables on the host; do not put them in `VITE_*` variables.

## Deploy a public demo

The root [`render.yaml`](render.yaml) defines a Render Node web service that builds and serves the dashboard and API together. Create a Blueprint from the public `tfinvest/4whale` repository and enter `BNB_WEB3_API_KEY` and `BNB_WEB3_API_SECRET` directly in Render's secret fields during setup. The contract address is already configured in the Blueprint. Optional Binance announcement and Upbit keys can be added as server environment variables later; the related feeds stay inactive until those keys exist.

The Blueprint uses Render's free service plan so setup does not incur a hosting charge. Free services sleep after 15 minutes without incoming traffic and may take about a minute to wake, so the first visit after inactivity can be slow. See [Render free service limits](https://render.com/docs/free).

Useful commands:

```sh
pnpm compile:contract
```

## Agent ID profile

`contracts/WhaleProfileRegistry.sol` checks the official Agent ID NFT `balanceOf(msg.sender)` before saving a profile. It is deployed at [`0x18F685ed5D0daB2dF5DF988bdf1Bc3EE67A6c86c`](https://bscscan.com/address/0x18F685ed5D0daB2dF5DF988bdf1Bc3EE67A6c86c#code) with constructor argument `0x60b9262456de011f7d15a54cdd8c48baaa8b022f`. Deployment transaction: [`0xb968ea2a112c42355b6da22472b61639639b9a12a54ebca7933365a54e911bf4`](https://bscscan.com/tx/0xb968ea2a112c42355b6da22472b61639639b9a12a54ebca7933365a54e911bf4). BscScan reports an exact source match with Solidity `v0.8.30+commit.73712a01`, optimization disabled, and MIT license.

The registry has no token approvals and cannot move assets. The browser requires the user to approve the profile transaction in their wallet. Trading remains a manual decision; the product does not request a seed phrase or private key.

## Competition status

- The Binance Web3 API adapter, top-five positive-growth Binance Alpha scan, five-wallet candidate watchlist, auto-selected wallet activity panel, Binance real-time announcement stream, Upbit/Binance Futures catalyst feeds, and Agent ID-gated registry source are implemented. Binance and Upbit WebSocket feeds stay inactive until their optional exchange API credentials are configured.
- The local Binance Web3 API key and secret are configured in the ignored `.env`; a live BNB Chain scan was confirmed on 2026-12-03. Never include `.env` in a public repository or submission bundle.
- `pnpm run build` and `pnpm run compile:contract` complete locally. The registry is deployed on BNB Smart Chain, and BscScan verifies the published source as an exact match.
- The source is published at [github.com/tfinvest/4whale](https://github.com/tfinvest/4whale). The public demo URL is temporary; a durable host and a real Agent ID profile interaction remain before submission.
- The Innovation Award requires at least 30 distinct Agent ID addresses to interact with the submitted contract during the submission window. Do not fabricate or incentivize wash activity.

## Links

- [Binance Web3 API authentication](https://web3.binance.com/en/dev-docs/authentication)
- [Binance Web3 API market data reference](https://web3.binance.com/en/dev-docs/catalog/web3-wallet/api/rest-api/general-data)
- [Binance Announcements WebSocket docs](https://developers.binance.com/en/docs/products/announcements/announcement)
- [Binance Announcements WebSocket connection and signing](https://developers.binance.com/en/docs/products/announcements/general-info)
- [Upbit announcement WebSocket](https://docs.upbit.com/kr/reference/websocket-announcement)
- [Official hackathon rules](https://www.binance.com/en-KZ/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf)
- [Agentic Wallet documentation](https://web3.binance.com/en/dev-docs/products/agentic-wallet/introduction)
- [Render Blueprint reference](https://render.com/docs/blueprint-spec)
- [Render Node deployment guide](https://render.com/docs/deploy-node-express-app)
