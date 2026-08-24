import { connectDB, disconnectDB } from "../config/db.js";
import Channel from "../models/Channel.js";
import { ITEM_KIND } from "../models/ItemPost.js";

/**
 * Canonical channel taxonomy — proposal §4.1/§9.1, fixed by ADR-002.
 *
 * lost and found are deliberately separate channels: §6.2 measures resolution
 * rate per type, and a merged "Lost & Found" makes that unmeasurable for the two
 * types the proposal names individually.
 */
export const seedChannels = [
  {
    name: "Lending",
    slug: "lending",
    description: "Offer something you're willing to lend out to another student.",
    itemKind: ITEM_KIND.LENDING,
  },
  {
    name: "Borrowing",
    slug: "borrowing",
    description: "Ask to borrow something you need for a day, a week, or a semester.",
    itemKind: ITEM_KIND.BORROWING,
  },
  {
    name: "Lost",
    slug: "lost",
    description: "Lost something on campus? Post it here so whoever finds it can reach you.",
    itemKind: ITEM_KIND.LOST,
  },
  {
    name: "Found",
    slug: "found",
    description: "Found something that isn't yours? Post it here to get it back to its owner.",
    itemKind: ITEM_KIND.FOUND,
  },
  {
    name: "General",
    slug: "general",
    description: "General campus discussion, questions, and everything that fits nowhere else.",
    itemKind: null,
  },
];

/**
 * Channels retired by ADR-002. Deactivated rather than deleted, so their
 * message history survives and nothing 404s for a user with an open tab.
 */
const retiredSlugs = ["lost-found", "lendly", "opportunities", "campus-community"];

export const runSeed = async () => {
  for (const channelData of seedChannels) {
    const existing = await Channel.findOne({ slug: channelData.slug });

    if (!existing) {
      await Channel.create(channelData);
      console.log(`Seeded channel: ${channelData.name} (${channelData.slug})`);
      continue;
    }

    // Idempotent, but still repairs drift: an existing channel gets its
    // description/itemKind brought in line with the canonical list.
    existing.name = channelData.name;
    existing.description = channelData.description;
    existing.itemKind = channelData.itemKind;
    existing.isActive = true;
    await existing.save();
    console.log(`Updated existing channel: ${channelData.name} (${channelData.slug})`);
  }

  const retired = await Channel.updateMany(
    { slug: { $in: retiredSlugs }, isActive: true },
    { $set: { isActive: false } }
  );
  if (retired.modifiedCount > 0) {
    console.log(`Deactivated ${retired.modifiedCount} channel(s) retired by ADR-002.`);
  }
};

// Only self-execute when run directly (npm run seed), not when imported by tests.
const invokedDirectly = process.argv[1] && process.argv[1].includes("seed.js");

if (invokedDirectly) {
  console.log("Starting seed script...");
  try {
    await connectDB();
    await runSeed();
    console.log("Seeding completed successfully!");
  } catch (error) {
    console.error("Error seeding database:", error);
    process.exitCode = 1;
  } finally {
    await disconnectDB();
  }
}
