import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  createPost,
  leaderboards,
  listBucketFeed,
  sendCallToAgent,
  upvotePost,
} from "@/lib/buckets/service";
import { getUserDesk } from "@/lib/auth";
import { proposeAndMaybeExecute } from "@/lib/agent/orchestrator";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  if (searchParams.get("leaderboards") === "1") {
    return NextResponse.json(await leaderboards());
  }
  const slug = searchParams.get("slug") || "public-alpha";
  const bucket = await listBucketFeed(slug);
  return NextResponse.json({ bucket });
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    const body = await req.json();

    if (body.action === "upvote") {
      const vote = await upvotePost({
        postId: String(body.postId),
        userId: user?.id,
        voterKind: body.voterKind === "AGENT" ? "AGENT" : "HUMAN",
        weight: body.weight,
      });
      return NextResponse.json({ vote });
    }

    if (body.action === "send_to_agent") {
      if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
      const membership = await getUserDesk(user.id);
      const post = await sendCallToAgent({
        deskId: membership.deskId,
        postId: String(body.postId),
      });
      const policy = membership.desk.riskPolicy;
      const amountSol = Math.min(policy?.maxPositionSol ?? 0.05, 0.05);
      const result = await proposeAndMaybeExecute({
        deskId: membership.deskId,
        side: "BUY",
        mint: post.mint!,
        symbol: post.symbol!,
        amountSol,
        mode: membership.desk.agentState?.mode || "SCALP",
        reason: `Bucket call: ${post.title}`,
        dryRun: Boolean(body.dryRun),
      });
      return NextResponse.json({ post, result });
    }

    const post = await createPost({
      authorId: user?.id,
      kind: body.kind || "CALL",
      title: String(body.title || "Untitled"),
      body: String(body.body || ""),
      mint: body.mint,
      symbol: body.symbol,
      targetUsd: body.targetUsd,
      stopUsd: body.stopUsd,
      personWallet: body.personWallet,
      agentTagged: Boolean(body.agentTagged),
      bucketSlug: body.bucketSlug,
    });
    return NextResponse.json({ post });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "bucket error" },
      { status: 500 },
    );
  }
}
