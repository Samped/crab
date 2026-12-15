"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import bs58Import from "bs58";

type Bs58Api = {
  encode: (buf: Uint8Array | number[] | Buffer) => string;
  decode: (str: string) => Uint8Array;
};
const bs58 = (
  (bs58Import as unknown as { default?: Bs58Api }).default ||
  (bs58Import as unknown as Bs58Api)
);

type PhantomProvider = {
  isPhantom?: boolean;
  publicKey?: { toBase58(): string; toString(): string } | null;
  isConnected?: boolean;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{
    publicKey: { toBase58(): string; toString(): string };
  }>;
  disconnect: () => Promise<void>;
  signMessage: (
    message: Uint8Array,
    display?: string,
  ) => Promise<{ signature: Uint8Array } | Uint8Array>;
};

function getPhantom(): PhantomProvider | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & {
    phantom?: { solana?: PhantomProvider };
    solana?: PhantomProvider;
  };
  if (w.phantom?.solana) return w.phantom.solana;
  if (w.solana?.isPhantom) return w.solana;
  return null;
}

function waitForPhantom(ms = 4000): Promise<PhantomProvider | null> {
  return new Promise((resolve) => {
    const hit = getPhantom();
    if (hit) {
      resolve(hit);
      return;
    }
    const onReady = () => {
      const p = getPhantom();
      if (p) {
        cleanup();
        resolve(p);
      }
    };
    const cleanup = () => {
      window.clearInterval(id);
      window.removeEventListener("phantom#initialized", onReady);
    };
    window.addEventListener("phantom#initialized", onReady);
    const start = Date.now();
    const id = window.setInterval(() => {
      const p = getPhantom();
      if (p || Date.now() - start > ms) {
        cleanup();
        resolve(p);
      }
    }, 120);
  });
}

function pkString(pk: { toBase58?: () => string; toString(): string }) {
  return pk.toBase58?.() || pk.toString();
}

export function ConnectWallet({ onAuthed }: { onAuthed?: () => void }) {
  const [mounted, setMounted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authing, setAuthing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localPk, setLocalPk] = useState<string | null>(null);
  const authedRef = useRef(false);

  useEffect(() => {
    setMounted(true);
    void waitForPhantom(4000).then((p) => {
      if (p?.publicKey) setLocalPk(pkString(p.publicKey));
    });
    if (localStorage.getItem("crab_token")) {
      authedRef.current = true;
    }
  }, []);

  const finishAuth = useCallback(
    async (
      pk: string,
      signer: (msg: Uint8Array) => Promise<Uint8Array>,
    ) => {
      if (localStorage.getItem("crab_token")) {
        authedRef.current = true;
        setLocalPk(pk);
        onAuthed?.();
        return;
      }
      setAuthing(true);
      setError(null);
      try {
        const nonceRes = await fetch("/api/auth/nonce", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ wallet: pk }),
        });
        const nonceBody = await nonceRes.json();
        if (!nonceRes.ok) {
          throw new Error(nonceBody.error || "nonce failed");
        }
        const { message, nonce } = nonceBody as {
          message: string;
          nonce: string;
        };
        const sig = await signer(new TextEncoder().encode(message));
        const loginRes = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            wallet: pk,
            message,
            nonce,
            signature: bs58.encode(sig),
          }),
        });
        const data = await loginRes.json();
        if (!loginRes.ok) throw new Error(data.error || "login failed");
        localStorage.setItem("crab_token", data.token);
        authedRef.current = true;
        setLocalPk(pk);
        onAuthed?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : "login failed");
        throw err;
      } finally {
        setAuthing(false);
      }
    },
    [onAuthed],
  );

  async function connectPhantomProvider(ph: PhantomProvider) {
    if (ph.publicKey && ph.isConnected) {
      return pkString(ph.publicKey);
    }
    try {
      const resp = await ph.connect({ onlyIfTrusted: false });
      return pkString(resp.publicKey);
    } catch {
      try {
        await ph.disconnect();
      } catch {
        /* ignore */
      }
      const resp = await ph.connect({ onlyIfTrusted: false });
      return pkString(resp.publicKey);
    }
  }

  async function onConnect() {
    setBusy(true);
    try {
      setError(null);
      const ph = (await waitForPhantom(2000)) || getPhantom();
      if (!ph) {
        setError("Install Phantom, then connect again");
        return;
      }

      const pk = await connectPhantomProvider(ph);
      setLocalPk(pk);

      await finishAuth(pk, async (msg) => {
        const out = await ph.signMessage(msg, "utf8");
        return out instanceof Uint8Array ? out : out.signature;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "connect failed");
    } finally {
      setBusy(false);
    }
  }

  async function onDisconnect() {
    authedRef.current = false;
    localStorage.removeItem("crab_token");
    setLocalPk(null);
    try {
      const ph = getPhantom();
      if (ph) await ph.disconnect();
    } catch {
      /* ignore */
    }
    onAuthed?.();
  }

  if (!mounted) {
    return (
      <button type="button" className="ghost" disabled>
        Connect
      </button>
    );
  }

  const hasToken = !!localStorage.getItem("crab_token");

  if (localPk && hasToken) {
    const label = `${localPk.slice(0, 4)}…${localPk.slice(-4)}`;
    return (
      <div className="wallet">
        <button
          type="button"
          className="ghost"
          onClick={() => void onDisconnect()}
        >
          {label}
        </button>
      </div>
    );
  }

  return (
    <div className="wallet">
      <button
        type="button"
        className="ghost ghost--solid"
        disabled={busy || authing}
        onClick={() => void onConnect()}
      >
        {busy || authing ? "…" : "Connect"}
      </button>
      {error ? <span className="wallet__err">{error}</span> : null}
    </div>
  );
}
