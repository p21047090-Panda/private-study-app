
import { useState, useEffect, useRef } from "react";

import {
  Send,
  MessageCircle,
  ArrowLeft,
  Trash2
} from "lucide-react";

import {
  collection,
  addDoc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  doc,
  setDoc,
  writeBatch
} from "firebase/firestore";

import { db } from "./firebase";
import { getUserName } from "./userProfiles";
import "./Chat.css";

function Chat({ user, onBack }) {
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState([]);
  const [hiddenMessageIds, setHiddenMessageIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [clearingAll, setClearingAll] = useState(false);
  const [error, setError] = useState("");

  const bottomRef = useRef(null);

  const userName = getUserName(user?.email);

  // Listen for all group messages
  useEffect(() => {
    const messagesRef = collection(db, "chatMessages");

    const messagesQuery = query(
      messagesRef,
      orderBy("createdAt", "asc")
    );

    const unsubscribe = onSnapshot(
      messagesQuery,
      (snapshot) => {
        const messageList = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data()
        }));

        setMessages(messageList);
        setLoading(false);
        setError("");
      },
      (err) => {
        console.error("Firestore message error:", err);
        setError("Unable to load messages. Please check your access.");
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  // Listen for messages hidden by this user only
  useEffect(() => {
    if (!user?.uid) return;

    const hiddenRef = collection(
      db,
      "users",
      user.uid,
      "hiddenMessages"
    );

    const unsubscribe = onSnapshot(
      hiddenRef,
      (snapshot) => {
        const hiddenIds = new Set(
          snapshot.docs.map((hiddenDoc) => hiddenDoc.id)
        );

        setHiddenMessageIds(hiddenIds);
      },
      (err) => {
        console.error("Hidden messages error:", err);
        setError("Unable to load your hidden messages.");
      }
    );

    return () => unsubscribe();
  }, [user?.uid]);

  // Scroll to the latest visible message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({
      behavior: "smooth"
    });
  }, [messages, hiddenMessageIds]);

  // Send a message
  async function handleSend(e) {
    e.preventDefault();

    const messageText = message.trim();

    if (!messageText || !user?.uid || sending) return;

    try {
      setSending(true);
      setError("");

      await addDoc(collection(db, "chatMessages"), {
        senderUid: user.uid,
        senderName: userName,
        text: messageText,
        createdAt: serverTimestamp()
      });

      setMessage("");
    } catch (err) {
      console.error("Message sending error:", err);
      setError("Message could not be sent. Please try again.");
    } finally {
      setSending(false);
    }
  }

  // Hide one message only for the current user
  async function handleDeleteForMe(messageId) {
    if (!user?.uid || deletingId || clearingAll) return;

    try {
      setDeletingId(messageId);
      setError("");

      const hiddenMessageRef = doc(
        db,
        "users",
        user.uid,
        "hiddenMessages",
        messageId
      );

      await setDoc(hiddenMessageRef, {
        hiddenAt: serverTimestamp()
      });
    } catch (err) {
      console.error("Hide message error:", err);
      setError("Message could not be hidden. Please try again.");
    } finally {
      setDeletingId("");
    }
  }

  // Clear all messages only for the current user
  async function handleClearAllChat() {
    if (!user?.uid || clearingAll || deletingId) return;

    const messagesToHide = messages.filter(
      (msg) => !hiddenMessageIds.has(msg.id)
    );

    if (messagesToHide.length === 0) {
      setError("There are no messages to clear.");
      return;
    }

    const confirmed = window.confirm(
      "Are you sure you want to clear all chat messages from your account? Other members will still see them."
    );

    if (!confirmed) return;

    try {
      setClearingAll(true);
      setError("");

      const batchSize = 450;

      for (let i = 0; i < messagesToHide.length; i += batchSize) {
        const batch = writeBatch(db);

        const messageChunk = messagesToHide.slice(
          i,
          i + batchSize
        );

        messageChunk.forEach((msg) => {
          const hiddenRef = doc(
            db,
            "users",
            user.uid,
            "hiddenMessages",
            msg.id
          );

          batch.set(hiddenRef, {
            hiddenAt: serverTimestamp()
          });
        });

        await batch.commit();
      }
    } catch (err) {
      console.error("Clear chat error:", err);
      setError("Could not clear all messages. Please try again.");
    } finally {
      setClearingAll(false);
    }
  }

  // Get user initials
  function getInitials(name) {
    return (name || "U")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || "")
      .join("");
  }

  // Format message time
  function formatTime(timestamp) {
    if (!timestamp?.toDate) return "Sending...";

    return timestamp
      .toDate()
      .toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true
      })
      .toUpperCase();
  }

  // Format message date
  function formatDate(timestamp) {
    if (!timestamp?.toDate) return "Today";

    const date = timestamp.toDate();
    const today = new Date();
    const yesterday = new Date();

    yesterday.setDate(today.getDate() - 1);

    if (date.toDateString() === today.toDateString()) {
      return "Today";
    }

    if (date.toDateString() === yesterday.toDateString()) {
      return "Yesterday";
    }

    return date.toLocaleDateString([], {
      day: "numeric",
      month: "long",
      year: "numeric"
    });
  }

  // Show only messages not hidden by this user
  const visibleMessages = messages.filter(
    (msg) => !hiddenMessageIds.has(msg.id)
  );

  return (
    <div className="chat-page">

      {/* Chat Header */}
      <header className="chat-header">

        <button
          className="back-button"
          onClick={onBack}
          aria-label="Back to dashboard"
        >
          <ArrowLeft size={20} />
        </button>

        <div className="premium-chat-icon">
          <MessageCircle size={23} />
        </div>

        <div className="chat-header-info">
          <h2>Chat</h2>
        </div>

        <div className="chat-header-right">

          <button
            type="button"
            className="clear-all-chat-button"
            onClick={handleClearAllChat}
            disabled={
              clearingAll ||
              deletingId !== "" ||
              visibleMessages.length === 0
            }
            title="Clear all chat for me"
          >
            <Trash2 size={17} />
            <span>
              {clearingAll ? "Clearing..." : "Clear All"}
            </span>
          </button>

        </div>

      </header>

      {/* Chat Content */}
      <main className="chat-body">

        <div className="chat-content">

          {loading ? (
            <div className="chat-loading">
              <div className="chat-loader" />
              <p>Loading your conversations...</p>
            </div>
          ) : visibleMessages.length === 0 ? (
            <div className="chat-empty">

              <div className="empty-chat-icon">
                <MessageCircle size={32} />
              </div>

              <h2>
                {messages.length === 0
                  ? "Start a conversation"
                  : "No visible messages"}
              </h2>

              <p>
                {messages.length === 0
                  ? "Your study group is waiting. Send the first message!"
                  : "Send a new message to continue your conversation."}
              </p>

              <span>Logged in as {userName}</span>

            </div>
          ) : (
            <div className="chat-messages">

              {visibleMessages.map((msg, index) => {
                const isOwnMessage = msg.senderUid === user?.uid;

                const previousMessage = visibleMessages[index - 1];

                const showDate =
                  !previousMessage ||
                  formatDate(previousMessage.createdAt) !==
                    formatDate(msg.createdAt);

                const senderName = msg.senderName || "Unknown User";

                return (
                  <div key={msg.id}>

                    {showDate && (
                      <div className="chat-date-divider">
                        <span>{formatDate(msg.createdAt)}</span>
                      </div>
                    )}

                    <div
                      className={`message-row ${
                        isOwnMessage ? "own-message" : "other-message"
                      }`}
                    >

                      {!isOwnMessage && (
                        <div className="message-avatar">
                          {getInitials(senderName)}
                        </div>
                      )}

                      <div className="message-bubble">

                        <div className="message-top-line">

                          <span className="message-sender">
                            {isOwnMessage ? "You" : senderName}
                          </span>

                          <button
                            type="button"
                            className="delete-message-button"
                            onClick={() => handleDeleteForMe(msg.id)}
                            disabled={
                              deletingId === msg.id || clearingAll
                            }
                            title="Delete only for me"
                            aria-label="Delete message only for me"
                          >
                            <Trash2 size={15} />
                          </button>

                        </div>

                        <p className="message-text">{msg.text}</p>

                        <span className="message-time">
                          {formatTime(msg.createdAt)}
                        </span>

                      </div>

                    </div>

                  </div>
                );
              })}

              <div ref={bottomRef} />

            </div>
          )}

        </div>

      </main>

      {/* Message Composer */}
      <footer className="chat-footer">

        {error && (
          <p className="chat-error">{error}</p>
        )}

        <form className="chat-input-area" onSubmit={handleSend}>

          <div className="composer-avatar">
            {getInitials(userName)}
          </div>

          <textarea
            className="chat-message-input"
            placeholder="Write a message to your group..."
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={2000}
            rows={1}
            aria-label="Write a message"
          />

          <button
            type="submit"
            disabled={!message.trim() || sending}
            aria-label="Send message"
          >
            <Send size={19} />
          </button>

        </form>

        <p className="composer-note">
          Private conversation for your study group
        </p>

      </footer>

    </div>
  );
}

export default Chat;
