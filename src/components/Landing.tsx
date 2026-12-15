"use client";

import Image from "next/image";
import Link from "next/link";
import { DataAttribution } from "./DataAttribution";
import { useEffect, useState, type CSSProperties } from "react";

/** Top Solana names for the hero rings (local logos so every mark loads). */
const SPIRAL_COINS = [
  { symbol: "SOL", logo: "/brand/tokens/SOL.png" },
  { symbol: "JUP", logo: "/brand/tokens/JUP.png" },
  { symbol: "BONK", logo: "/brand/tokens/BONK.png" },
  { symbol: "WIF", logo: "/brand/tokens/WIF.png" },
  { symbol: "RAY", logo: "/brand/tokens/RAY.png" },
  { symbol: "PYTH", logo: "/brand/tokens/PYTH.png" },
  { symbol: "JTO", logo: "/brand/tokens/JTO.png" },
  { symbol: "ORCA", logo: "/brand/tokens/ORCA.png" },
  { symbol: "W", logo: "/brand/tokens/W.png" },
  { symbol: "RENDER", logo: "/brand/tokens/RENDER.png" },
  { symbol: "JLP", logo: "/brand/tokens/JLP.png" },
  { symbol: "USDC", logo: "/brand/tokens/USDC.png" },
];

const PILLARS = [
  {
    title: "Hunt",
    kicker: "Research",
    body: "Wide-net Solana tape, ranked low → mid → high cap with on-chain safety, Jupiter impact, and council reasons.",
  },
  {
    title: "Agent",
    kicker: "Execution",
    body: "Session wallet entries and exits under your brain — aggression, trails, autonomy — without per-trade clicks.",
  },
  {
    title: "Policy",
    kicker: "Risk",
    body: "Position caps, daily loss, kill switch, and optional vault limits. New risk stops when you say so.",
  },
  {
    title: "Dashboard",
    kicker: "Command",
    body: "Live wallet balance, open marks, day PnL, and every fill the agent took — refreshing while it trades.",
  },
];

const FLOW = [
  {
    n: "01",
    title: "Hunt the tape",
    layer: "Research · ladder",
    body: "Scan Solana. Bucket prey by market cap. Rank with safety, exec, and blindspot edges.",
    note: "Low → mid → high · research reasons",
  },
  {
    n: "02",
    title: "Pass policy",
    layer: "Risk · kill",
    body: "Size and mode checked against caps. Kill freezes entries; open risk can still exit.",
    note: "max position · daily loss · modes",
  },
  {
    n: "03",
    title: "Agent arms",
    layer: "Session · Jupiter",
    body: "Delegated wallet pulls, swaps on mainnet, and writes the order into the ledger.",
    note: "LIVE Jupiter · signature on fill",
  },
  {
    n: "04",
    title: "Mark & exit",
    layer: "Intelligence · trails",
    body: "Stops, partials, narrative fades. Flatten clears the book when you hit it.",
    note: "marks on tick · realized to day PnL",
  },
  {
    n: "05",
    title: "Watch the desk",
    layer: "Dashboard · realtime",
    body: "Portfolio, wallet SOL, last tick, and the trade ledger update while the agent runs.",
    note: "5s poll when armed or open",
  },
];

const LAYERS = [
  {
    n: "01",
    name: "Research desk",
    role: "Hunt · All · Research",
    body: "Full Solana browse plus profit hunt. Cap ladder, blindspot intel, council synthesis.",
  },
  {
    n: "02",
    name: "Agent brain",
    role: "Autonomy · margins",
    body: "Tunable profiles from conservative to full auto. Meme-speed exits and hunt scope.",
  },
  {
    n: "03",
    name: "Session wallet",
    role: "Custody · spend",
    body: "Fund the desk address. The agent spends only what you put there — under policy.",
  },
  {
    n: "04",
    name: "Risk policy",
    role: "Caps · kill",
    body: "Hard limits on size, loss, and open count. Kill is exits-only until you clear it.",
  },
  {
    n: "05",
    name: "Vault (optional)",
    role: "On-chain enforce",
    body: "Daily and outstanding caps on pulls when vault enforce is armed.",
  },
  {
    n: "06",
    name: "Dashboard",
    role: "Realtime command",
    body: "One surface for status, wallet, portfolio, ledger, flatten, and tick.",
  },
];

export function Landing() {
  const [ready, setReady] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [flow, setFlow] = useState(0);

  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const id = window.setInterval(
      () => setFlow((i) => (i + 1) % FLOW.length),
      4200,
    );
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className={`ms ${ready ? "ms--ready" : ""}`}>
      <header className={`ms__header ${scrolled ? "ms__header--solid" : ""}`}>
        <div className="ms__header-grid">
          <Link href="/" className="ms__wordmark" aria-label="Crab home">
            <Image
              src="/brand/crab-mark-light.png"
              alt=""
              width={52}
              height={66}
              className="ms__mark"
              priority
            />
            Crab
          </Link>

          <nav className="ms__nav" aria-label="Sections">
            <a href="#protocol">Protocol</a>
            <a href="#flow">Flow</a>
            <a href="#layers">Layers</a>
            <Link href="/docs">Docs</Link>
            <Link href="/app/dashboard">Dashboard</Link>
          </nav>

          <div className="ms__header-end">
            <span className="ms__net" title="Trading RPC">
              <i aria-hidden />
              Mainnet
            </span>
            <Link href="/app" className="ms__pill">
              Enter desk
              <span className="ms__arrow" aria-hidden>
                →
              </span>
            </Link>
          </div>
        </div>
      </header>

      <main>
        <section className="ms__hero">
          <div className="ms__hero-left">
            <div className="ms__hero-copy">
              <p className="ms__eyebrow">
                <span className="ms__eyebrow-dot" aria-hidden />
                Solana · AI agent desk · mainnet
              </p>
              <h1 className="ms__title">
                Hunt the tape.
                <br />
                Arm the agent.
                <br />
                Scalp under policy.
              </h1>
              <p className="ms__lede">
                Agent scalps Solana under your policy. You watch the fills.
              </p>
              <div className="ms__hero-cta">
                <Link href="/app" className="ms__pill ms__pill--lg">
                  Create a desk
                  <span className="ms__arrow" aria-hidden>
                    →
                  </span>
                </Link>
                <Link href="/app/dashboard" className="ms__text-link">
                  Open dashboard
                </Link>
              </div>
            </div>
          </div>

          <div className="ms__hero-stage" aria-hidden>
            <div className="ms__spiral">
              <div className="ms__spiral-glow" />
              <div className="ms__ring ms__ring--sm" />
              <div className="ms__ring ms__ring--md" />
              <div className="ms__ring ms__ring--lg" />
              <div className="ms__spiral-core">
                <Image
                  src="/brand/crab-mark-light.png"
                  alt=""
                  width={438}
                  height={556}
                  className="ms__stage-mark"
                  priority
                  unoptimized
                />
              </div>
              {SPIRAL_COINS.map((coin, i) => (
                <div
                  key={coin.symbol}
                  className="ms__spiral-coin"
                  style={
                    {
                      "--i": i,
                      "--n": SPIRAL_COINS.length,
                    } as CSSProperties
                  }
                  title={coin.symbol}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={coin.logo} alt={coin.symbol} loading="eager" />
                  <span>{coin.symbol}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="ms__section" id="protocol">
          <div className="ms__section-head">
            <p className="ms__chip">The protocol</p>
            <h2 className="ms__h2">One desk. Nothing in between.</h2>
            <p className="ms__section-lede">
              Research, risk, execution and command in one flow: the hunt becomes
              a ranked ladder, the ladder becomes size under policy, and the
              agent turns that into Jupiter fills you can audit.
            </p>
          </div>

          <ul className="ms__pillars">
            {PILLARS.map((p) => (
              <li key={p.title}>
                <p className="ms__pillar-kicker">{p.kicker}</p>
                <h3>{p.title}</h3>
                <p>{p.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="ms__section ms__section--flow" id="flow">
          <div className="ms__section-head">
            <p className="ms__chip">How a tick settles</p>
            <h2 className="ms__h2">From hunt to ledger.</h2>
            <p className="ms__section-lede">
              It starts when the desk hunts: policy gates the size, the agent
              swaps, marks trail the book, and the dashboard writes the receipt
              you can open on Solscan.
            </p>
          </div>

          <div className="ms__flow">
            <ol className="ms__flow-rail" aria-label="Tick stages">
              {FLOW.map((step, i) => (
                <li key={step.n}>
                  <button
                    type="button"
                    className={i === flow ? "on" : undefined}
                    onClick={() => setFlow(i)}
                  >
                    <em>{step.n}</em>
                    {step.title}
                  </button>
                </li>
              ))}
            </ol>

            <article className="ms__flow-panel" key={FLOW[flow].n}>
              <p className="ms__flow-layer">{FLOW[flow].layer}</p>
              <h3>
                <span>{FLOW[flow].n}</span>
                {FLOW[flow].title}
              </h3>
              <p>{FLOW[flow].body}</p>
              <p className="ms__flow-note">{FLOW[flow].note}</p>
            </article>
          </div>
        </section>

        <section className="ms__section" id="layers">
          <div className="ms__section-head">
            <p className="ms__chip">What each layer brings</p>
            <h2 className="ms__h2">Each layer taps the one before.</h2>
            <p className="ms__section-lede">
              Research, brain, wallet, policy, vault, command. Read top to
              bottom: a trade only moves when the layer under it has done its
              part.
            </p>
          </div>

          <ol className="ms__layers">
            {LAYERS.map((layer) => (
              <li key={layer.n}>
                <span className="ms__layer-n">{layer.n}</span>
                <div>
                  <h3>{layer.name}</h3>
                  <p className="ms__layer-role">{layer.role}</p>
                  <p>{layer.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="ms__section ms__section--close">
          <div className="ms__section-head">
            <p className="ms__chip">Vision</p>
            <h2 className="ms__h2">
              Alpha desks are just the first shape Crab takes.
            </h2>
            <p className="ms__section-lede">
              Take any market that ends in a decision and the same three parts
              remain: signal someone has to read, risk someone has to bound, and
              money that has to move. Crab makes each part a layer you can arm.
            </p>
          </div>
          <div className="ms__close-cta">
            <Link href="/app" className="ms__pill ms__pill--lg">
              Launch the desk
              <span className="ms__arrow" aria-hidden>
                →
              </span>
            </Link>
            <p className="ms__fine">
              Mainnet Jupiter · policy + kill · live portfolio
            </p>
          </div>
        </section>
      </main>

      <footer className="ms__foot">
        <div className="ms__foot-brand">
          <Image
            src="/brand/crab-mark-light.png"
            alt=""
            width={18}
            height={23}
          />
          <div>
            <strong>Crab</strong>
            <span>Solana agent desk</span>
          </div>
        </div>
        <nav className="ms__foot-nav" aria-label="Footer">
          <div>
            <h2>Product</h2>
            <Link href="/app">Desk</Link>
            <Link href="/app/dashboard">Dashboard</Link>
            <a href="#protocol">Protocol</a>
          </div>
          <div>
            <h2>Stack</h2>
            <span>Jupiter</span>
            <span>CoinGecko</span>
            <span>DexScreener</span>
          </div>
          <div>
            <h2>Network</h2>
            <span>Solana mainnet</span>
            <span>Session wallet</span>
            <span>Optional vault</span>
          </div>
        </nav>
        <DataAttribution />
        <p className="ms__foot-copy">
          © {new Date().getFullYear()} Crab. Research can be wrong. Agents can
          lose the session budget.
        </p>
      </footer>
    </div>
  );
}
