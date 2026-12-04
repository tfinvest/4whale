// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC721Balance {
    function balanceOf(address owner) external view returns (uint256);
}

/// @title WhaleProfileRegistry
/// @notice Stores a user's 4Whale watchlist and risk caps. It never holds or trades user assets.
contract WhaleProfileRegistry {
    IERC721Balance public immutable agentIdContract;
    uint256 public constant MAX_WHALES = 20;
    uint32 public constant MAX_ORDER_USD_CENTS = 50_000; // $500

    struct Profile {
        bool active;
        uint8 minSignalCount;
        uint32 maxTradeUsdCents;
        uint64 updatedAt;
    }

    mapping(address => Profile) private profiles;
    mapping(address => address[]) private watchlists;
    mapping(address => mapping(address => bool)) private isWatched;

    event WatchlistSaved(address indexed owner, uint8 minSignalCount, uint32 maxTradeUsdCents, uint256 whaleCount);
    event WatchlistRemoved(address indexed owner);

    error AgentIdRequired();
    error InvalidConfiguration();
    error TooManyWhales();
    error ZeroAddress();

    constructor(address agentIdContract_) {
        if (agentIdContract_ == address(0)) revert ZeroAddress();
        agentIdContract = IERC721Balance(agentIdContract_);
    }

    modifier onlyAgentIdHolder() {
        if (agentIdContract.balanceOf(msg.sender) == 0) revert AgentIdRequired();
        _;
    }

    /// @dev Replaces caller's watchlist; any new list can only be saved by its Agent ID holder.
    function saveWatchlist(address[] calldata whales, uint8 minSignalCount, uint32 maxTradeUsdCents)
        external
        onlyAgentIdHolder
    {
        uint256 length = whales.length;
        if (length == 0 || length > MAX_WHALES) revert TooManyWhales();
        if (minSignalCount < 2 || minSignalCount > length || maxTradeUsdCents < 100 || maxTradeUsdCents > MAX_ORDER_USD_CENTS) {
            revert InvalidConfiguration();
        }

        address[] storage oldList = watchlists[msg.sender];
        for (uint256 i; i < oldList.length; ++i) isWatched[msg.sender][oldList[i]] = false;
        delete watchlists[msg.sender];

        for (uint256 i; i < length; ++i) {
            address whale = whales[i];
            if (whale == address(0) || isWatched[msg.sender][whale]) revert InvalidConfiguration();
            isWatched[msg.sender][whale] = true;
            oldList.push(whale);
        }

        profiles[msg.sender] = Profile(true, minSignalCount, maxTradeUsdCents, uint64(block.timestamp));
        emit WatchlistSaved(msg.sender, minSignalCount, maxTradeUsdCents, length);
    }

    /// @notice User can stop receiving strategy signals at any time; this does not move assets.
    function removeProfile() external {
        address[] storage oldList = watchlists[msg.sender];
        for (uint256 i; i < oldList.length; ++i) isWatched[msg.sender][oldList[i]] = false;
        delete watchlists[msg.sender];
        delete profiles[msg.sender];
        emit WatchlistRemoved(msg.sender);
    }

    function getProfile(address owner) external view returns (bool active, uint8 minSignalCount, uint32 maxTradeUsdCents, uint64 updatedAt) {
        Profile memory p = profiles[owner];
        return (p.active, p.minSignalCount, p.maxTradeUsdCents, p.updatedAt);
    }

    function getWatchlist(address owner) external view returns (address[] memory) { return watchlists[owner]; }

    function isWhaleWatched(address owner, address whale) external view returns (bool) { return isWatched[owner][whale]; }
}
