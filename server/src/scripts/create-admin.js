/**
 * create-admin.js
 * One-shot script to register an admin user directly into the running MongoDB.
 * Safe to run multiple times — skips creation if email already exists.
 *
 * Usage: node src/scripts/create-admin.js
 */

import { connectDB, disconnectDB } from "../config/db.js";
import User from "../models/User.js";

const ADMIN_USER = {
  name: "Admin",
  email: "admin@universe.dev",
  password: "admin1234",
  university: "UniVerse",
  department: "Platform Administration",
  year: 1,
  role: "ADMIN",
};

const run = async () => {
  console.log("Connecting to database...");
  await connectDB();

  try {
    const existing = await User.findOne({ email: ADMIN_USER.email });

    if (existing) {
      // Ensure role is ADMIN even if user exists
      if (existing.role !== "ADMIN") {
        existing.role = "ADMIN";
        await existing.save();
        console.log(`Updated existing user to ADMIN: ${ADMIN_USER.email}`);
      } else {
        console.log(`Admin already exists — skipping: ${ADMIN_USER.email}`);
      }
    } else {
      const user = new User(ADMIN_USER);
      await user.save(); // triggers bcrypt hash via pre-save hook
      console.log(`\n✅ Admin user created!`);
      console.log(`   Email    : ${ADMIN_USER.email}`);
      console.log(`   Password : ${ADMIN_USER.password}`);
      console.log(`   Role     : ADMIN\n`);
    }
  } catch (err) {
    console.error("Error creating admin user:", err.message);
  } finally {
    await disconnectDB();
  }
};

run();
