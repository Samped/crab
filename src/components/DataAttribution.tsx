const CG = "https://www.coingecko.com/en/api?utm_source=crab&utm_medium=referral";
const GT = "https://www.geckoterminal.com/?utm_source=crab&utm_medium=referral";

/** Visible credit next to prices and on-chain figures. Wording follows CoinGecko's attribution guide. */
export function DataAttribution({ className = "" }: { className?: string }) {
  return (
    <p className={`cg-attr ${className}`.trim()}>
      <a href={CG} target="_blank" rel="noreferrer">
        Data provided by CoinGecko
      </a>
      <span aria-hidden> · </span>
      <a href={GT} target="_blank" rel="noreferrer">
        On-chain data provided by GeckoTerminal
      </a>
    </p>
  );
}
