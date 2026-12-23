import mongoose from "mongoose";

export type DatabaseState = "connected" | "disconnected" | "not_configured";

let configured = false;

export function getDatabaseState(): DatabaseState {
  if (!configured) return "not_configured";
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected
    ? "connected"
    : "disconnected";
}

export async function connectDatabase(uri: string | undefined): Promise<void> {
  if (!uri) {
    console.log("MONGODB_URI is not set, starting without a database");
    return;
  }

  configured = true;
  mongoose.connection.on("error", (error: Error) => {
    console.error(`MongoDB error: ${error.message}`);
  });

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    console.log("MongoDB connected");
  } catch {
    // The "error" listener above logs the reason. Mongoose does not retry a
    // failed first connection, so the server must be restarted after a fix.
    console.error("Could not connect to MongoDB. Fix the problem and restart.");
  }
}
