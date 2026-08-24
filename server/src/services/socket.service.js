import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import Message from "../models/Message.js";
import Channel from "../models/Channel.js";
import { MESSAGE_SENDER_FIELDS } from "../utils/profile.js";

let io = null;

export const initializeSocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: {
      origin: process.env.CLIENT_URL || "http://localhost:5173",
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  // Socket.IO authentication handshake middleware
  io.use(async (socket, next) => {
    try {
      // Look for token in handshake auth or headers
      const token =
        socket.handshake.auth?.token ||
        socket.handshake.headers?.authorization?.split(" ")[1];

      if (!token) {
        return next(new Error("Authentication error: Token missing"));
      }

      const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
      const user = await User.findById(decoded.id).select("-password -refreshToken");

      if (!user) {
        return next(new Error("Authentication error: User not found"));
      }

      socket.user = user;
      next();
    } catch (err) {
      console.error("Socket authentication error:", err.message);
      return next(new Error("Authentication error: Invalid token"));
    }
  });

  io.on("connection", (socket) => {
    console.log(`Socket connected: ${socket.id} (User: ${socket.user.name})`);

    // Personal room for notifications (P2-07). Joined from the authenticated
    // handshake identity, never from a client-supplied id — otherwise anyone
    // could subscribe to anyone else's notifications.
    socket.join(`user:${socket.user._id}`);

    // Handle joining a channel room
    socket.on("join_channel", async (channelId) => {
      try {
        if (!channelId || !/^[0-9a-fA-F]{24}$/.test(channelId)) {
          return socket.emit("error_message", "Invalid channel ID");
        }

        // Verify channel exists
        const channel = await Channel.findById(channelId);
        if (!channel || !channel.isActive) {
          return socket.emit("error_message", "Channel not found or inactive");
        }

        // Leave previous channel room if any
        if (socket.currentChannelId) {
          socket.leave(`channel:${socket.currentChannelId}`);
          console.log(`Socket ${socket.id} left channel:${socket.currentChannelId}`);
        }

        // Join new channel room
        socket.join(`channel:${channelId}`);
        socket.currentChannelId = channelId;
        console.log(`Socket ${socket.id} joined channel:${channelId}`);
      } catch (err) {
        console.error("Error in join_channel socket event:", err);
      }
    });

    // Handle leaving a channel room
    socket.on("leave_channel", (channelId) => {
      if (channelId) {
        socket.leave(`channel:${channelId}`);
        if (socket.currentChannelId === channelId) {
          socket.currentChannelId = null;
        }
        console.log(`Socket ${socket.id} left channel:${channelId}`);
      }
    });

    // Handle sending a message in the channel
    socket.on("send_message", async ({ channelId, content }) => {
      try {
        if (!channelId || !content || content.trim() === "") {
          return socket.emit("error_message", "Missing channel ID or content");
        }
        if (content.length > 2000) {
          return socket.emit("error_message", "Message content exceeds limit");
        }

        // Verify channel exists
        const channel = await Channel.findById(channelId);
        if (!channel || !channel.isActive) {
          return socket.emit("error_message", "Channel does not exist");
        }

        // Save Message to MongoDB
        let message = new Message({
          channelId,
          senderId: socket.user._id,
          content: content.trim(),
        });
        await message.save();

        // Populate sender details for rendering. Same list as the REST path — see
        // MESSAGE_SENDER_FIELDS in utils/profile.js. This previously included
        // `email`, so every broadcast message carried the sender's address (P3-05).
        message = await Message.findById(message._id).populate(
          "senderId",
          MESSAGE_SENDER_FIELDS
        );

        // Broadcast to channel room
        io.to(`channel:${channelId}`).emit("new_message", message);
      } catch (err) {
        console.error("Error in send_message socket event:", err);
        socket.emit("error_message", "Failed to send message");
      }
    });

    // Typing start
    socket.on("typing_start", (channelId) => {
      if (channelId) {
        socket.to(`channel:${channelId}`).emit("typing_start", {
          channelId,
          userId: socket.user._id,
          name: socket.user.name,
        });
      }
    });

    // Typing stop
    socket.on("typing_stop", (channelId) => {
      if (channelId) {
        socket.to(`channel:${channelId}`).emit("typing_stop", {
          channelId,
          userId: socket.user._id,
        });
      }
    });

    socket.on("disconnect", () => {
      console.log(`Socket disconnected: ${socket.id}`);
    });
  });

  return io;
};

// Emit message to room (for cases where message is sent via REST API)
export const emitNewMessage = (channelId, message) => {
  if (io && channelId && message) {
    io.to(`channel:${channelId}`).emit("new_message", message);
  }
};

/**
 * Push one notification to a user's personal room (P2-07).
 *
 * Silent no-op when Socket.IO is not running — under test there is no HTTP server
 * behind it, and a notification's persisted row is the source of truth either way.
 * The socket only decides whether the bell updates *now* or on the next load.
 */
export const emitNotification = (userId, notification) => {
  if (io && userId && notification) {
    io.to(`user:${userId}`).emit("notification", notification);
  }
};
