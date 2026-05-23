// Common aliases and full names → canonical ticker
const ALIASES = {
  bitcoin: 'BTC',
  ethereum: 'ETH',
  solana: 'SOL',
  polygon: 'MATIC',
  chainlink: 'LINK',
  tether: 'USDT',
  litecoin: 'LTC',
  ripple: 'XRP',
  cardano: 'ADA',
  dogecoin: 'DOGE',
};

function normalizeAsset(raw) {
  if (!raw) return null;
  const key = raw.trim().toLowerCase();
  return ALIASES[key] || raw.trim().toUpperCase();
}

module.exports = { normalizeAsset };
