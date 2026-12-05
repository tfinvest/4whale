# 4Whale — submission and launch checklist

## Short pitch

**4Whale turns large-wallet activity on BNB Chain into evidence-backed signals that Agent ID holders can review under explicit risk limits.** The dashboard ranks five positive-growth Binance Alpha tokens, follows up to five Binance-tagged whale wallets, and surfaces exchange listing catalysts. Users register a watchlist and signal threshold on-chain with their Agent ID wallet. 4Whale never trades silently or holds user assets.

## Agent ID integration statement

4Whale uses the official, non-transferable Agent ID NFT as an access credential for creating and updating a user's strategy profile. `WhaleProfileRegistry.saveWatchlist` checks `balanceOf(msg.sender)` on the Agent ID contract before storing a watchlist, confirmation threshold, and maximum proposed order size. The strategy profile remains under the user's address; no custody, token approval, or trading permission is requested by this registry.

## Current implementation status

- [x] Project name and pitch: 4Whale.
- [x] Dashboard with a clear API setup state, live-data feed, and risk disclosure.
- [x] BNB Chain contract source with Agent ID gated profile registration.
- [x] Install dependencies and run the local dashboard.
- [x] Replace hardcoded sample wallets/signals with Binance Web3 API data, evidence links, and a top-wallet auto-follow panel.
- [x] Prioritize verified Binance Alpha tokens; default symbol searches are BTW and ARIA.
- [x] Show up to five positively performing Binance Alpha tokens and the top five tagged-wallet buyers.
- [x] Add listing catalyst feeds: official Binance announcement WebSocket, Upbit announcement WebSocket, public Binance Futures contract-status checks, and a 30-second poll of the public New Listings Feed Telegram channel. Telegram cards link to the channel post and an exchange notice when available; the dashboard labels this community source separately from official feeds. Binance and Upbit push feeds require separate exchange API credentials and remain visibly marked as needing keys until configured.
- [x] Configure the user's Binance Web3 API key/secret locally and confirm real BNB Chain results (live scan verified on 2026-12-03; `.env` is ignored by Git).
- [x] Build the production frontend and compile the Agent ID gated registry contract locally.
- [x] Deploy `WhaleProfileRegistry` to BNB Smart Chain mainnet at `0x18F685ed5D0daB2dF5DF988bdf1Bc3EE67A6c86c` (transaction `0xb968ea2a112c42355b6da22472b61639639b9a12a54ebca7933365a54e911bf4`, block `137350966`).
- [x] Verify and publish the contract source on BscScan; exact bytecode and ABI match confirmed with Solidity `v0.8.30+commit.73712a01`, optimization disabled, and MIT license.
- [x] Configure `VITE_4WHALE_CONTRACT=0x18F685ed5D0daB2dF5DF988bdf1Bc3EE67A6c86c` locally and rebuild the frontend.
- [x] Prepare a Render Blueprint for a single-process Node deployment; API credentials are marked as dashboard-only secrets.
- [ ] Deploy the refreshed website to a durable host and set server-side API secrets.
- [ ] Test with the owner's Agent ID wallet and confirm the on-chain profile event.
- [ ] Invite real Agent ID holders to use the product and interact with the contract; no fabricated or incentivized wash volume.
- [ ] Submit the project, website, contract address and Agent ID usage description through the official form before the deadline.

## Launch sequence

1. Create a Binance Web3 API project and keep its key and secret in the local `.env`; never put the secret in browser code or a public repository.
2. Run `pnpm dev`. The server ranks up to five Binance Alpha tokens by positive 24-hour price change and scans their Whale Holder / Smart Money activity. It selects the top five wallets and auto-follows the highest net buyer.
3. Listing catalysts include the public New Listings Feed Telegram channel (polled every 30 seconds), Binance's official announcement WebSocket, Upbit's announcement WebSocket, and Binance Futures live-contract checks every 20 seconds. The official Binance and Upbit push feeds need their own credentials; never grant trading or withdrawal permissions to announcement-feed keys. Verify Telegram community alerts against the linked exchange notice.
4. Confirm real API responses and inspect the source transactions before presenting the feed. This provider-based detector covers the selected top-growing Alpha tokens; it does not independently reconstruct all swaps or verify wallet profitability.
5. `WhaleProfileRegistry` is deployed at `0x18F685ed5D0daB2dF5DF988bdf1Bc3EE67A6c86c` on BNB Smart Chain mainnet. Constructor argument: official Agent ID contract `0x60b9262456de011f7d15a54cdd8c48baaa8b022f`. Transaction: `0xb968ea2a112c42355b6da22472b61639639b9a12a54ebca7933365a54e911bf4`.
6. The source and compiler settings are verified on BscScan with an exact match.
7. Publish any source or deployment updates to the public repository.
8. Set `VITE_4WHALE_CONTRACT` on the production host, build and run the app with `pnpm start`, then use a wallet holding Agent ID to save a real profile.
9. Check that the profile transaction and `WatchlistSaved` event are visible on BscScan. Include the deployed contract address in the project submission.
10. Share the live dApp with genuine Agent ID holders and monitor distinct holders and transactions. Innovation Award requires 30 Agent ID addresses to interact with submitted contracts during the submission period.
11. Submit well before **2026-12-09 08:00 UTC (15:00 Vietnam time)**. Keep the source and deployment available during review.

## Demo walkthrough

1. Open the dashboard. If API credentials are not configured, show the setup notice; after configuration, explain the Binance provider tags and scan limits.
2. Connect an Agent ID wallet on BNB Smart Chain.
3. Show the Agent ID holder check.
4. Set a minimum number of wallets and a maximum proposed order size.
5. Save the profile and show the wallet's transaction confirmation and the verified event on BscScan.
6. Explain the evidence shown for a whale signal and demonstrate that the user decides whether to act. Do not claim profits or promise returns.

## Submission form draft

- **Project name:** 4Whale
- **Category:** Agent ID Ecosystem / On-chain analytics and risk-controlled trading signals
- **One-line description:** Evidence-backed whale activity signals with Agent ID gated strategy profiles and user-controlled trade limits.
- **Problem:** Large-wallet activity is difficult to interpret; raw transfers can be mistaken for buys and copied without context.
- **Solution:** 4Whale combines Binance-tagged wallet trades with net-inflow and liquidity filters, prioritizes verified Binance Alpha tokens, records a user's watchlist and risk limits on-chain, and leaves every trade decision with the user.
- **Agent ID use:** The Agent ID NFT is checked by the registry contract on every profile creation/update. Only its holder can register a watchlist and thresholds.
- **Contracts:** `WhaleProfileRegistry` on BNB Smart Chain: `0x18F685ed5D0daB2dF5DF988bdf1Bc3EE67A6c86c` ([verified source](https://bscscan.com/address/0x18F685ed5D0daB2dF5DF988bdf1Bc3EE67A6c86c#code)).
- **Website:** Deploy the Render Blueprint and add its URL before submission. The current Cloudflare quick-tunnel URL is temporary.
- **Source:** https://github.com/tfinvest/4whale
- **Risk disclosure:** Signals may be delayed or wrong; wallet behavior does not predict future returns. Users must inspect each signal and confirm any trade themselves.

## Do not submit until these are true

- The website is reachable and the main flow works end-to-end.
- Signal examples are either clearly marked as sample data or backed by verifiable transactions.
- Contract is deployed on BNB Chain, source is verified and open, and the submitted address matches the website.
- Agent ID gate is exercised in the live product.
- Product includes a trading risk notice and does not promise returns.
- No web QR login, seed phrase/private-key collection, silent transfers, unlimited approvals, or automated transaction confirmation bypass.
