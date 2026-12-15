import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const bucket = await prisma.bucket.upsert({
    where: { slug: "public-alpha" },
    create: {
      name: "Public Alpha",
      slug: "public-alpha",
      description: "Ranked underdog calls — humans and agents upvote.",
      isPublic: true,
    },
    update: {},
  });

  const count = await prisma.post.count({ where: { bucketId: bucket.id } });
  if (count === 0) {
    await prisma.post.create({
      data: {
        bucketId: bucket.id,
        kind: "CALL",
        title: "Welcome to Alpha Buckets",
        body: "Upvote tokens, calls, and people. Send high-conviction calls to your delegated desk agent under risk policy.",
        score: 1,
      },
    });
  }
  console.log("Seeded public-alpha bucket", bucket.id);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
