import { prisma } from "../db";
import { audit } from "../audit";

export async function ensurePublicBucket() {
  return prisma.bucket.upsert({
    where: { slug: "public-alpha" },
    create: {
      name: "Public Alpha",
      slug: "public-alpha",
      description: "Ranked underdog calls — humans and agents upvote.",
      isPublic: true,
    },
    update: {},
  });
}

export async function listBucketFeed(slug = "public-alpha") {
  await ensurePublicBucket();
  return prisma.bucket.findUnique({
    where: { slug },
    include: {
      posts: {
        orderBy: [{ score: "desc" }, { createdAt: "desc" }],
        take: 50,
        include: {
          author: { select: { wallet: true, id: true } },
          votes: true,
        },
      },
    },
  });
}

export async function createPost(input: {
  bucketSlug?: string;
  authorId?: string;
  kind: "TOKEN" | "CALL" | "PERSON";
  title: string;
  body: string;
  mint?: string;
  symbol?: string;
  targetUsd?: number;
  stopUsd?: number;
  personWallet?: string;
  agentTagged?: boolean;
}) {
  const bucket = await prisma.bucket.upsert({
    where: { slug: input.bucketSlug || "public-alpha" },
    create: {
      name: input.bucketSlug || "Public Alpha",
      slug: input.bucketSlug || "public-alpha",
      isPublic: true,
    },
    update: {},
  });

  return prisma.post.create({
    data: {
      bucketId: bucket.id,
      authorId: input.authorId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      mint: input.mint,
      symbol: input.symbol,
      targetUsd: input.targetUsd,
      stopUsd: input.stopUsd,
      personWallet: input.personWallet,
      agentTagged: input.agentTagged ?? false,
    },
  });
}

export async function upvotePost(params: {
  postId: string;
  userId?: string;
  voterKind?: "HUMAN" | "AGENT";
  weight?: number;
}) {
  const weight = params.weight ?? (params.voterKind === "AGENT" ? 0.35 : 1);

  if (params.userId) {
    const existing = await prisma.vote.findUnique({
      where: {
        postId_userId: { postId: params.postId, userId: params.userId },
      },
    });
    if (existing) return existing;
  }

  const vote = await prisma.vote.create({
    data: {
      postId: params.postId,
      userId: params.userId,
      voterKind: params.voterKind || "HUMAN",
      weight,
    },
  });

  await prisma.post.update({
    where: { id: params.postId },
    data: { score: { increment: Math.round(weight * 10) / 10 } },
  });

  return vote;
}

export async function leaderboards() {
  const hotTokens = await prisma.post.groupBy({
    by: ["symbol", "mint"],
    where: {
      kind: { in: ["TOKEN", "CALL"] },
      symbol: { not: null },
      createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
    },
    _sum: { score: true },
    _count: true,
    orderBy: { _sum: { score: "desc" } },
    take: 10,
  });

  const callers = await prisma.user.findMany({
    take: 10,
    orderBy: { reputation: { score: "desc" } },
    include: { reputation: true },
  });

  return { hotTokens, callers };
}

export async function sendCallToAgent(params: {
  deskId: string;
  postId: string;
}) {
  const post = await prisma.post.findUnique({ where: { id: params.postId } });
  if (!post?.mint || !post.symbol) {
    throw new Error("Post needs mint + symbol to send to agent");
  }
  await audit(params.deskId, "bucket.send_to_agent", {
    postId: post.id,
    mint: post.mint,
    symbol: post.symbol,
  });
  return post;
}
