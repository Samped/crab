import type { BucketPost } from "./types";

const KEY = "crab-bucket-posts-v1";

export function loadBucketPosts(): BucketPost[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return seedPosts();
    return JSON.parse(raw) as BucketPost[];
  } catch {
    return seedPosts();
  }
}

export function saveBucketPosts(posts: BucketPost[]) {
  if (typeof window === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(posts.slice(0, 100)));
}

export function addBucketPost(
  post: Omit<BucketPost, "id" | "createdAt">,
): BucketPost[] {
  const next: BucketPost = {
    ...post,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
  };
  const posts = [next, ...loadBucketPosts()];
  saveBucketPosts(posts);
  return posts;
}

function seedPosts(): BucketPost[] {
  const posts: BucketPost[] = [
    {
      id: "seed-1",
      wallet: "CrabHQ…bucket",
      kind: "claw",
      text: "Welcome to the Bucket. Drop claws, share buys — climb together.",
      createdAt: Date.now() - 60_000,
    },
  ];
  saveBucketPosts(posts);
  return posts;
}

export function shortWallet(wallet: string) {
  if (wallet.length < 10) return wallet;
  return `${wallet.slice(0, 4)}…${wallet.slice(-4)}`;
}
