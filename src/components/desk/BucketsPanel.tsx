"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";

type Post = {
  id: string;
  kind: string;
  title: string;
  body: string;
  symbol?: string;
  mint?: string;
  score: number;
  agentTagged?: boolean;
  author?: { wallet: string };
};

export function BucketsPanel() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [symbol, setSymbol] = useState("");
  const [mint, setMint] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    const data = await api<{ bucket: { posts: Post[] } }>("/api/buckets");
    setPosts(data.bucket?.posts || []);
  }

  useEffect(() => {
    void load().catch((e) => setMsg(String(e.message || e)));
  }, []);

  async function publish() {
    await api("/api/buckets", {
      method: "POST",
      json: {
        kind: mint ? "CALL" : "TOKEN",
        title,
        body,
        symbol: symbol || undefined,
        mint: mint || undefined,
      },
    });
    setTitle("");
    setBody("");
    await load();
  }

  async function upvote(postId: string) {
    await api("/api/buckets", {
      method: "POST",
      json: { action: "upvote", postId },
    });
    await load();
  }

  async function sendToAgent(postId: string) {
    setMsg(null);
    try {
      const res = await api<{ result: { status: string } }>("/api/buckets", {
        method: "POST",
        json: { action: "send_to_agent", postId, dryRun: true },
      });
      setMsg(`Sent to desk agent → ${res.result?.status} (dry-run safe)`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "failed");
    }
  }

  return (
    <section className="panel">
      <header className="panel__head">
        <div>
          <p className="eyebrow">Alpha Buckets</p>
          <h2>Upvote tokens, calls, people</h2>
        </div>
      </header>
      {msg ? <p className="hint">{msg}</p> : null}

      <div className="compose cardish">
        <input
          placeholder="Call title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <textarea
          placeholder="Thesis / invalidation"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={3}
        />
        <div className="inline-form">
          <input
            placeholder="Symbol"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
          />
          <input
            placeholder="Mint (Solana)"
            value={mint}
            onChange={(e) => setMint(e.target.value)}
          />
          <button
            type="button"
            className="btn btn--primary"
            disabled={!title.trim()}
            onClick={() => void publish()}
          >
            Publish
          </button>
        </div>
      </div>

      <ul className="bucket__list">
        {posts.map((p) => (
          <li key={p.id} className="post">
            <div className="post__top">
              <span className="post__kind">{p.kind}</span>
              <strong>{p.symbol || p.title}</strong>
              <span>score {p.score}</span>
            </div>
            <p>{p.title}</p>
            <p className="hint">{p.body}</p>
            <div className="btn-row">
              <button type="button" className="btn btn--ghost" onClick={() => void upvote(p.id)}>
                Upvote
              </button>
              {p.mint ? (
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => void sendToAgent(p.id)}
                >
                  Send to agent
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
