import http from "http";
import app from "./app.js";
import { connectDB } from "./config/db.js";
import { initializeSocket } from "./services/socket.service.js";
import { runSeed } from "./scripts/seed.js";

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  // 1. Connect to Database (automated fallback to memory server included)
  await connectDB();

  // 2. Make sure the canonical channels exist.
  //
  // The seed is idempotent, so running it on every boot costs one indexed query
  // per channel and means a fresh clone — or a fresh staging deploy — comes up
  // usable without a separate manual step. `npm run seed` still works standalone.
  try {
    await runSeed();
  } catch (error) {
    // A seeding failure should not stop the API from serving.
    console.error("Channel seeding failed on boot:", error.message);
  }

  // 3. Create HTTP Server
  const server = http.createServer(app);

  // 4. Initialize Socket.IO
  initializeSocket(server);

  // 5. Start listening
  server.listen(PORT, () => {
    console.log(`Server running in ${process.env.NODE_ENV || "development"} mode on port ${PORT}`);
  });
};

// Handle unhandled promise rejections
process.on("unhandledRejection", (err) => {
  console.error("Unhandled Rejection! Shutting down server...");
  console.error(err.name, err.message);
  process.exit(1);
});

startServer();
