import mongoose from "mongoose";
import dotenv from "dotenv";
import path from "path";
import { mkdir } from "fs/promises";
import { fileURLToPath } from "url";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let mongoServer = null;
// Dev instances keep their data files on stop; test instances are torn down.
let persistData = false;

const isTestEnv = () => process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

export const connectDB = async () => {
  try {
    let uri = process.env.MONGODB_URI;

    if (!uri) {
      // The local-database fallback below is mongodb-memory-server, a
      // devDependency that `npm ci --omit=dev` strips from the production image.
      // Without this guard a misconfigured deploy dies on an obscure
      // module-not-found instead of saying what is actually missing.
      if (process.env.NODE_ENV === "production") {
        throw new Error(
          "MONGODB_URI is required in production. There is no local-database fallback in a production build — point it at a managed MongoDB (see docs/DEPLOY.md)."
        );
      }

      const { MongoMemoryServer } = await import("mongodb-memory-server");

      if (isTestEnv()) {
        // Ephemeral, isolated per run. No shared dbPath, so CI needs no
        // pre-existing directory (data/db is gitignored) and test runs never
        // inherit each other's state.
        mongoServer = await MongoMemoryServer.create();
        persistData = false;
      } else {
        // Dev: fixed dbPath so local data survives server restarts.
        const dbPath = path.resolve(__dirname, "../../../data/db");
        await mkdir(dbPath, { recursive: true });

        mongoServer = await MongoMemoryServer.create({
          instance: {
            dbPath,
            storageEngine: "wiredTiger",
            // Name it explicitly. Without this the URI carries no database name
            // and everything lands in the implicit "test" db, which makes it very
            // easy to look in the wrong place when debugging local data.
            dbName: "universe",
          },
        });
        persistData = true;
        console.log(`Local MongoDB started (data stored at: ${dbPath})`);
      }

      uri = mongoServer.getUri();
    }

    const conn = await mongoose.connect(uri);
    if (!isTestEnv()) {
      console.log(`MongoDB Connected: ${conn.connection.host}`);
    }
    return conn;
  } catch (error) {
    console.error(`MongoDB Connection Error: ${error.message}`);
    // Throw in tests so a failure surfaces as a failing suite, not a silent
    // process exit that reports success.
    if (isTestEnv()) throw error;
    process.exit(1);
  }
};

export const disconnectDB = async () => {
  try {
    await mongoose.disconnect();
    if (mongoServer) {
      await mongoServer.stop({ doCleanup: !persistData });
      mongoServer = null;
    }
    if (!isTestEnv()) {
      console.log("MongoDB Disconnected.");
    }
  } catch (error) {
    console.error("Error disconnecting database:", error);
  }
};
