import {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback
} from "react";

import {
  Send,
  MessageCircle,
  ArrowLeft,
  Trash2,
  SmilePlus,
  Smile,
  Heart,
  Check,
  CheckCheck,
  X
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
  deleteDoc,
  writeBatch
} from "firebase/firestore";

import { db } from "./firebase";
import { getUserName } from "./userProfiles";
import {
  subscribeToChatSyncState,
  writeChatSyncState
} from "./chatRealtimeSync";
import "./Chat.css";

const REACTION_EMOJIS = ["❤️", "👍🏻", "😂", "😮", "🔥", "👏🏻", "🙏🏻"];

const COMPOSER_EMOJIS = [
  "❤️",
  "👍🏻",
  "😂",
  "😊",
  "🔥",
  "👏🏻",
  "🙏🏻",
  "🎉",
  "💯",
  "✅",
  "📚",
  "✍️",
  "💡",
  "🤔",
  "🙌🏻",
  "✨"
];

const SWIPE_TRIGGER_OFFSET = 40;
const SWIPE_MAX_OFFSET = 76;
const TYPING_BROADCAST_THROTTLE_MS = 2000;
const TYPING_IDLE_STOP_MS = 3200;
const TYPING_STALE_WINDOW_MS = 6000;

function sanitizeMetaToken(value, maxLen = 120) {
  return String(value || "")
    .replace(/[\r\n|⟦⟧]+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function parseSingleMessage(raw) {
  let remaining = typeof raw.text === "string" ? raw.text : "";
  let replyTo = null;

  const replyMatch = remaining.match(
    /^⟦REPLY\|([^|⟦⟧]*)\|([^|⟦⟧]*)\|([^⟦⟧]*)⟧\n?/u
  );

  if (replyMatch) {
    replyTo = {
      id: replyMatch[1],
      senderName: replyMatch[2] || "Member",
      snippet: replyMatch[3] || ""
    };
    remaining = remaining.slice(replyMatch[0].length);
  }

  // Strip any legacy forward header cleanly if present
  const fwdMatch = remaining.match(/^⟦FWD\|([^|⟦⟧]*)\|([^|⟦⟧]*)⟧\n?/u);
  if (fwdMatch) {
    remaining = remaining.slice(fwdMatch[0].length);
  }

  return {
    ...raw,
    cleanText: remaining,
    replyTo
  };
}

function processMessagesAndReactions(rawMessages) {
  const userReactionsByMsg = new Map();
  const parsedRegularMessages = [];
  const activitySeenByUid = {};
  const legacyControlIds = [];

  function recordMemberActivity(uid, name, serverMillis) {
    if (!uid || !serverMillis) return;
    if (!activitySeenByUid[uid]) {
      activitySeenByUid[uid] = {
        uid,
        name: name || "Member",
        maxSeenMillis: serverMillis
      };
    } else {
      if (name) {
        activitySeenByUid[uid].name = name;
      }
      if (serverMillis > activitySeenByUid[uid].maxSeenMillis) {
        activitySeenByUid[uid].maxSeenMillis = serverMillis;
      }
    }
  }

  for (const raw of rawMessages) {
    // Ignore dedicated sync-state documents if ever present
    if (raw.chatStateDoc) {
      continue;
    }

    const rawText = typeof raw.text === "string" ? raw.text : "";
    const trimmedText = rawText.trim();
    const uid = raw.senderUid;
    const senderName = raw.senderName || "Member";
    const serverMillis =
      !raw.hasPendingWrites && raw.createdAt?.toMillis
        ? raw.createdAt.toMillis()
        : 0;

    // Filter & queue cleanup for any legacy control tokens (PRESENCE / SEEN / TYPING)
    const legacyControlMatch = trimmedText.match(
      /^⟦(PRESENCE|SEEN|TYPING)\|([^⟦⟧]*)⟧$/u
    );
    if (legacyControlMatch) {
      const [, kind, payload] = legacyControlMatch;
      if (kind === "SEEN" && uid) {
        const parts = payload.split("|");
        const seenMs = Number(parts[1]) || serverMillis;
        recordMemberActivity(uid, senderName, seenMs);
      }
      if (raw.id) {
        legacyControlIds.push(raw.id);
      }
      continue;
    }

    // Emoji Reaction meta-events
    const reactMatch = trimmedText.match(
      /^⟦(REACT|UNREACT)\|([^|⟦⟧]+)\|([^|⟦⟧]+)⟧$/u
    );

    if (reactMatch) {
      const [, action, targetId, emoji] = reactMatch;

      if (!uid || !targetId) continue;

      if (!userReactionsByMsg.has(targetId)) {
        userReactionsByMsg.set(targetId, new Map());
      }

      const msgMap = userReactionsByMsg.get(targetId);

      if (action === "REACT") {
        msgMap.set(uid, {
          emoji,
          senderName
        });
      } else if (action === "UNREACT") {
        const current = msgMap.get(uid);
        if (!current || current.emoji === emoji) {
          msgMap.delete(uid);
        }
      }

      recordMemberActivity(uid, senderName, serverMillis);
      continue;
    }

    recordMemberActivity(uid, senderName, serverMillis);
    parsedRegularMessages.push(parseSingleMessage(raw));
  }

  const reactionsSummary = {};

  for (const [targetId, msgMap] of userReactionsByMsg.entries()) {
    const byEmoji = new Map();

    for (const [uid, { emoji, senderName }] of msgMap.entries()) {
      if (!byEmoji.has(emoji)) {
        byEmoji.set(emoji, []);
      }
      byEmoji.get(emoji).push({ uid, name: senderName });
    }

    reactionsSummary[targetId] = Array.from(byEmoji.entries()).map(
      ([emoji, users]) => ({
        emoji,
        count: users.length,
        users
      })
    );
  }

  return {
    parsedRegularMessages,
    reactionsSummary,
    activitySeenByUid,
    legacyControlIds
  };
}

function Chat({ user, onBack }) {
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState([]);
  const [hiddenMessageIds, setHiddenMessageIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [clearingAll, setClearingAll] = useState(false);
  const [error, setError] = useState("");

  // Real-time Read Receipts & Typing States
  const [syncRecords, setSyncRecords] = useState({});
  const [latestMsgArrivalByUid, setLatestMsgArrivalByUid] = useState({});
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [isTabVisible, setIsTabVisible] = useState(() =>
    typeof document === "undefined"
      ? true
      : document.visibilityState === "visible"
  );

  // Reply, Swipe & Emoji States
  const [replyingTo, setReplyingTo] = useState(null);
  const [activeReactionMsgId, setActiveReactionMsgId] = useState(null);
  const [showComposerEmojis, setShowComposerEmojis] = useState(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState(null);
  const [swipeState, setSwipeState] = useState({
    msgId: null,
    offset: 0,
    ready: false
  });

  const bottomRef = useRef(null);
  const textareaRef = useRef(null);
  const justSwipedRef = useRef(false);
  const cleanedLegacyIdsRef = useRef(new Set());
  const lastAckedSeenRef = useRef({ msgId: "", millis: 0 });
  const isCurrentlyTypingRef = useRef(false);
  const lastTypingSentAtRef = useRef(0);
  const typingIdleTimerRef = useRef(null);

  const swipeRef = useRef({
    msgId: null,
    msg: null,
    pointerId: null,
    startX: 0,
    startY: 0,
    lockedAxis: null,
    offset: 0,
    captured: false
  });

  const userName = getUserName(user?.email);
  const currentUid = user?.uid || "";

  // Auto-resize textarea smoothly while typing so all lines stay visible like WhatsApp
  const syncTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, []);

  useEffect(() => {
    syncTextareaHeight();
  }, [message, syncTextareaHeight]);

  // Stop broadcasting typing state cleanly
  const stopTypingBroadcast = useCallback(() => {
    if (typingIdleTimerRef.current) {
      window.clearTimeout(typingIdleTimerRef.current);
      typingIdleTimerRef.current = null;
    }

    if (!isCurrentlyTypingRef.current || !currentUid) return;

    isCurrentlyTypingRef.current = false;
    lastTypingSentAtRef.current = 0;

    writeChatSyncState(currentUid, {
      senderName: userName,
      isTyping: false,
      typingPulse: 0
    });
  }, [currentUid, userName]);

  // Subscribe to real-time typing & read-receipt state across members
  useEffect(() => {
    const unsubscribe = subscribeToChatSyncState((records) => {
      setSyncRecords(records);
      setNowTick(Date.now());
    });

    return () => unsubscribe();
  }, []);

  // Track tab visibility & window focus so viewing chat immediately triggers 2-tick read receipts
  useEffect(() => {
    function handleVisibilityOrFocus() {
      const visible = document.visibilityState === "visible";
      setIsTabVisible(visible);
      if (!visible) {
        stopTypingBroadcast();
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    window.addEventListener("pagehide", stopTypingBroadcast);
    window.addEventListener("beforeunload", stopTypingBroadcast);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      window.removeEventListener("pagehide", stopTypingBroadcast);
      window.removeEventListener("beforeunload", stopTypingBroadcast);
      stopTypingBroadcast();
    };
  }, [stopTypingBroadcast]);

  // Tick timer while any typing record is active so stale typing bubbles auto-expire cleanly
  useEffect(() => {
    const anyTypingFlag = Object.values(syncRecords).some(
      (rec) => rec?.isTyping && rec.lastTypingArrivalMs > 0
    );

    if (!anyTypingFlag) return undefined;

    const intervalId = window.setInterval(() => {
      setNowTick(Date.now());
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [syncRecords]);

  // Close popovers when clicking outside
  useEffect(() => {
    function handleOutsideClick(event) {
      if (
        !event.target.closest(".reaction-picker-wrapper") &&
        !event.target.closest(".reaction-picker-popover")
      ) {
        setActiveReactionMsgId(null);
      }

      if (!event.target.closest(".composer-emoji-wrapper")) {
        setShowComposerEmojis(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  // Listen for all group messages (including pending local writes for instant 1-tick while sending)
  useEffect(() => {
    const messagesRef = collection(db, "chatMessages");

    const messagesQuery = query(messagesRef, orderBy("createdAt", "asc"));

    let isFirstSnapshot = true;

    const unsubscribe = onSnapshot(
      messagesQuery,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!isFirstSnapshot) {
          const arrivalNow = Date.now();
          const arrivedUids = [];
          snapshot.docChanges().forEach((change) => {
            if (change.type === "added") {
              const data = change.doc.data();
              if (data?.senderUid) {
                arrivedUids.push(data.senderUid);
              }
            }
          });
          if (arrivedUids.length > 0) {
            setLatestMsgArrivalByUid((prev) => {
              const next = { ...prev };
              arrivedUids.forEach((uid) => {
                next[uid] = arrivalNow;
              });
              return next;
            });
          }
        }
        isFirstSnapshot = false;

        const messageList = snapshot.docs.map((item) => ({
          id: item.id,
          ...item.data({ serverTimestamps: "estimate" }),
          hasPendingWrites: item.metadata.hasPendingWrites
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

    const hiddenRef = collection(db, "users", user.uid, "hiddenMessages");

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

  const {
    parsedRegularMessages,
    reactionsSummary,
    activitySeenByUid,
    legacyControlIds
  } = useMemo(() => processMessagesAndReactions(messages), [messages]);

  // Automatically clean up or hide any legacy PRESENCE / SEEN / TYPING documents from earlier sessions
  useEffect(() => {
    if (!user?.uid || legacyControlIds.length === 0) return;

    const pendingCleanIds = legacyControlIds.filter(
      (id) => !cleanedLegacyIdsRef.current.has(id)
    );

    if (pendingCleanIds.length === 0) return;

    pendingCleanIds.forEach((id) => {
      cleanedLegacyIdsRef.current.add(id);

      deleteDoc(doc(db, "chatMessages", id)).catch(() => {
        if (!hiddenMessageIds.has(id)) {
          setDoc(doc(db, "users", user.uid, "hiddenMessages", id), {
            hiddenAt: serverTimestamp()
          }).catch(() => {});
        }
      });
    });
  }, [legacyControlIds, hiddenMessageIds, user?.uid]);

  // Show only regular messages not hidden by this user
  const visibleMessages = useMemo(
    () =>
      parsedRegularMessages.filter((msg) => !hiddenMessageIds.has(msg.id)),
    [parsedRegularMessages, hiddenMessageIds]
  );

  // Mark incoming messages as viewed when Chat is open & visible (powers Telegram 2-tick read receipts)
  useEffect(() => {
    if (
      loading ||
      !currentUid ||
      !isTabVisible ||
      (typeof document !== "undefined" &&
        document.visibilityState !== "visible")
    ) {
      return;
    }

    let latestIncoming = null;
    for (let i = visibleMessages.length - 1; i >= 0; i -= 1) {
      const candidate = visibleMessages[i];
      if (
        candidate.senderUid &&
        candidate.senderUid !== currentUid &&
        !candidate.hasPendingWrites &&
        candidate.createdAt?.toMillis
      ) {
        latestIncoming = candidate;
        break;
      }
    }

    if (!latestIncoming) return;

    const incomingMillis = latestIncoming.createdAt.toMillis();
    const mySyncRecord = syncRecords[currentUid];

    if (
      mySyncRecord &&
      (mySyncRecord.lastSeenMsgId === latestIncoming.id ||
        (mySyncRecord.lastSeenAtMillis || 0) >= incomingMillis)
    ) {
      lastAckedSeenRef.current = {
        msgId: latestIncoming.id,
        millis: Math.max(lastAckedSeenRef.current.millis, incomingMillis)
      };
      return;
    }

    if (
      lastAckedSeenRef.current.msgId === latestIncoming.id ||
      lastAckedSeenRef.current.millis >= incomingMillis
    ) {
      return;
    }

    lastAckedSeenRef.current = {
      msgId: latestIncoming.id,
      millis: incomingMillis
    };

    writeChatSyncState(currentUid, {
      senderName: userName,
      lastSeenMsgId: latestIncoming.id,
      lastSeenAtMillis: incomingMillis
    });
  }, [loading, currentUid, userName, isTabVisible, visibleMessages, syncRecords]);

  // Compute members currently typing (excluding current user for incoming WhatsApp typing box)
  const typingOtherUsers = useMemo(() => {
    const activeTypers = [];

    Object.values(syncRecords).forEach((rec) => {
      if (!rec?.uid || rec.uid === currentUid) return;

      const lastMsgArrival = latestMsgArrivalByUid[rec.uid] || 0;
      const freshTyping =
        rec.isTyping &&
        rec.lastTypingArrivalMs > 0 &&
        rec.lastTypingArrivalMs >= lastMsgArrival &&
        nowTick - rec.lastTypingArrivalMs < TYPING_STALE_WINDOW_MS;

      if (freshTyping) {
        activeTypers.push({
          uid: rec.uid,
          name: rec.name || "Member"
        });
      }
    });

    return activeTypers;
  }, [syncRecords, currentUid, nowTick, latestMsgArrivalByUid]);

  // Determine which other members have viewed a sent message
  const getViewedByNames = useCallback(
    (msg) => {
      if (!msg || msg.hasPendingWrites || !msg.createdAt?.toMillis) {
        return [];
      }

      const msgMillis = msg.createdAt.toMillis();
      const viewersByUid = new Map();

      Object.values(syncRecords).forEach((rec) => {
        if (!rec?.uid || rec.uid === msg.senderUid) return;
        if (
          rec.lastSeenMsgId === msg.id ||
          (rec.lastSeenAtMillis > 0 && rec.lastSeenAtMillis >= msgMillis)
        ) {
          viewersByUid.set(rec.uid, rec.name || "Member");
        }
      });

      Object.values(activitySeenByUid).forEach((entry) => {
        if (!entry?.uid || entry.uid === msg.senderUid) return;
        if (entry.maxSeenMillis >= msgMillis) {
          viewersByUid.set(entry.uid, entry.name || "Member");
        }
      });

      return Array.from(viewersByUid.values());
    },
    [syncRecords, activitySeenByUid]
  );

  // Scroll to the bottom when new messages or typing bubble arrive
  useEffect(() => {
    bottomRef.current?.scrollIntoView({
      behavior: "smooth"
    });
  }, [visibleMessages.length, typingOtherUsers.length]);

  // Handle typing input & broadcast live typing status to all group members
  function handleMessageInputChange(e) {
    const nextValue = e.target.value;
    setMessage(nextValue);

    if (!currentUid) return;

    if (!nextValue.trim()) {
      stopTypingBroadcast();
      return;
    }

    const now = Date.now();
    if (
      !isCurrentlyTypingRef.current ||
      now - lastTypingSentAtRef.current >= TYPING_BROADCAST_THROTTLE_MS
    ) {
      isCurrentlyTypingRef.current = true;
      lastTypingSentAtRef.current = now;

      writeChatSyncState(currentUid, {
        senderName: userName,
        isTyping: true,
        typingPulse: now
      });
    }

    if (typingIdleTimerRef.current) {
      window.clearTimeout(typingIdleTimerRef.current);
    }

    typingIdleTimerRef.current = window.setTimeout(() => {
      stopTypingBroadcast();
    }, TYPING_IDLE_STOP_MS);
  }

  // Allow Enter to send on desktop (Shift+Enter inserts a new line like WhatsApp Web)
  function handleComposerKeyDown(e) {
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.nativeEvent?.isComposing &&
      (typeof window === "undefined" ||
        !window.matchMedia?.("(pointer: coarse)")?.matches)
    ) {
      e.preventDefault();
      if (message.trim() && !sending) {
        handleSend(e);
      }
    }
  }

  // Send a message (supports Reply)
  async function handleSend(e) {
    e.preventDefault();

    const messageText = message.trim();

    if (!messageText || !user?.uid || sending) return;

    let finalPayloadText = messageText;

    if (replyingTo) {
      const safeId = sanitizeMetaToken(replyingTo.id, 60);
      const safeSender = sanitizeMetaToken(replyingTo.senderName, 40);
      const safeSnippet = sanitizeMetaToken(replyingTo.text, 110);
      const header = `⟦REPLY|${safeId}|${safeSender}|${safeSnippet}⟧\n`;
      const maxBodyLength = Math.max(1, 2000 - header.length);
      finalPayloadText = `${header}${messageText.slice(0, maxBodyLength)}`;
    }

    // Clear composer & stop typing indicator immediately for snappy Telegram/WhatsApp feel
    setMessage("");
    setReplyingTo(null);
    setShowComposerEmojis(false);
    stopTypingBroadcast();

    try {
      setSending(true);
      setError("");

      await addDoc(collection(db, "chatMessages"), {
        senderUid: user.uid,
        senderName: userName,
        text: finalPayloadText,
        createdAt: serverTimestamp()
      });
    } catch (err) {
      console.error("Message sending error:", err);
      setMessage(messageText);
      setError("Message could not be sent. Please try again.");
    } finally {
      setSending(false);
    }
  }

  // Start replying to a message
  function handleStartReply(msg) {
    const targetSender =
      msg.senderUid === user?.uid
        ? userName
        : msg.senderName || "Unknown User";

    setReplyingTo({
      id: msg.id,
      senderName: targetSender,
      text: msg.cleanText
    });

    setTimeout(() => {
      textareaRef.current?.focus();
    }, 30);
  }

  // Right-swipe gesture handlers (works for both touch swipe & mouse drag)
  function handleBubblePointerDown(e, msg) {
    if (e.pointerType === "mouse" && e.button !== 0) return;

    if (e.target.closest("button, a, .reaction-picker-popover")) {
      return;
    }

    swipeRef.current = {
      msgId: msg.id,
      msg,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lockedAxis: null,
      offset: 0,
      captured: false
    };
  }

  function handleBubblePointerMove(e) {
    const s = swipeRef.current;
    if (!s.msgId || s.pointerId !== e.pointerId) return;

    const dx = e.clientX - s.startX;
    const dy = e.clientY - s.startY;

    if (!s.lockedAxis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;

      // Cancel swipe on vertical scroll or left swipe
      if (Math.abs(dy) > Math.abs(dx) || dx <= 0) {
        s.msgId = null;
        return;
      }

      s.lockedAxis = "x";
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        s.captured = true;
      } catch {
        // Ignore capture errors
      }
    }

    if (s.lockedAxis === "x") {
      e.preventDefault();
      const rawRight = Math.max(0, dx - 8);
      const dampedOffset = Math.min(SWIPE_MAX_OFFSET, rawRight * 0.72);
      s.offset = dampedOffset;

      setSwipeState({
        msgId: s.msgId,
        offset: dampedOffset,
        ready: dampedOffset >= SWIPE_TRIGGER_OFFSET
      });
    }
  }

  function handleBubblePointerEnd(e) {
    const s = swipeRef.current;
    if (!s.msgId || s.pointerId !== e.pointerId) return;

    if (s.captured) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }

    const shouldReply =
      s.lockedAxis === "x" && s.offset >= SWIPE_TRIGGER_OFFSET;
    const swipedMsg = s.msg;

    if (s.lockedAxis === "x") {
      justSwipedRef.current = true;
      setTimeout(() => {
        justSwipedRef.current = false;
      }, 120);
    }

    swipeRef.current = {
      msgId: null,
      msg: null,
      pointerId: null,
      startX: 0,
      startY: 0,
      lockedAxis: null,
      offset: 0,
      captured: false
    };

    setSwipeState({
      msgId: null,
      offset: 0,
      ready: false
    });

    if (shouldReply && swipedMsg) {
      handleStartReply(swipedMsg);
    }
  }

  // Scroll to original replied message
  function scrollToMessage(targetId) {
    if (!targetId || justSwipedRef.current) return;

    const element = document.getElementById(`chat-msg-${targetId}`);
    if (!element) return;

    element.scrollIntoView({
      behavior: "smooth",
      block: "center"
    });

    setHighlightedMsgId(targetId);
    setTimeout(() => {
      setHighlightedMsgId((prev) => (prev === targetId ? null : prev));
    }, 1600);
  }

  // Toggle emoji reaction (❤️, 👍🏻, etc.) on a message
  async function handleToggleReaction(targetMsgId, emoji) {
    if (!user?.uid || !targetMsgId || !emoji) return;

    const msgReactions = reactionsSummary[targetMsgId] || [];
    const existingGroup = msgReactions.find((r) => r.emoji === emoji);
    const alreadyReactedWithSame = existingGroup?.users.some(
      (u) => u.uid === user.uid
    );

    const action = alreadyReactedWithSame ? "UNREACT" : "REACT";
    const reactionText = `⟦${action}|${sanitizeMetaToken(
      targetMsgId,
      60
    )}|${emoji}⟧`;

    setActiveReactionMsgId(null);

    try {
      setError("");

      await addDoc(collection(db, "chatMessages"), {
        senderUid: user.uid,
        senderName: userName,
        text: reactionText,
        createdAt: serverTimestamp()
      });
    } catch (err) {
      console.error("Reaction error:", err);
      setError("Could not update reaction. Please try again.");
    }
  }

  // Insert emoji into message composer
  function handleInsertComposerEmoji(emoji) {
    setMessage((prev) => {
      const updated = `${prev}${emoji}`.slice(0, 2000);
      if (currentUid && updated.trim()) {
        const now = Date.now();
        isCurrentlyTypingRef.current = true;
        lastTypingSentAtRef.current = now;
        writeChatSyncState(currentUid, {
          senderName: userName,
          isTyping: true,
          typingPulse: now
        });
        if (typingIdleTimerRef.current) {
          window.clearTimeout(typingIdleTimerRef.current);
        }
        typingIdleTimerRef.current = window.setTimeout(() => {
          stopTypingBroadcast();
        }, TYPING_IDLE_STOP_MS);
      }
      return updated;
    });
    textareaRef.current?.focus();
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

    const messagesToHide = parsedRegularMessages.filter(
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

        const messageChunk = messagesToHide.slice(i, i + batchSize);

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

  // Format message time (12-hour AM/PM)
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

  const typingHeaderLabel =
    typingOtherUsers.length === 1
      ? `${typingOtherUsers[0].name} is typing...`
      : typingOtherUsers.length > 1
        ? `${typingOtherUsers.map((t) => t.name).join(", ")} are typing...`
        : "";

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
          {typingHeaderLabel && (
            <span className="chat-header-typing-subtitle">
              {typingHeaderLabel}
            </span>
          )}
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
          ) : visibleMessages.length === 0 && typingOtherUsers.length === 0 ? (
            <div className="chat-empty">

              <div className="empty-chat-icon">
                <MessageCircle size={32} />
              </div>

              <h2>
                {parsedRegularMessages.length === 0
                  ? "Start a conversation"
                  : "No visible messages"}
              </h2>

              <p>
                {parsedRegularMessages.length === 0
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
                const msgReactions = reactionsSummary[msg.id] || [];
                const userLikedHeart = msgReactions.some(
                  (r) =>
                    r.emoji === "❤️" &&
                    r.users.some((u) => u.uid === user?.uid)
                );

                const isSwipingThis =
                  swipeState.msgId === msg.id && swipeState.offset > 0;

                const isPendingSend = Boolean(msg.hasPendingWrites);
                const viewedByNames = isOwnMessage
                  ? getViewedByNames(msg)
                  : [];
                const isViewedByOthers = viewedByNames.length > 0;

                return (
                  <div key={msg.id} id={`chat-msg-${msg.id}`}>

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

                      <div className="message-bubble-column">

                        <div className="swipe-reply-container">

                          {/* Visual Indicator While Swiping Right to Reply */}
                          {isSwipingThis && (
                            <div
                              className={`swipe-reply-indicator ${
                                swipeState.ready ? "ready" : ""
                              }`}
                              style={{
                                opacity: Math.min(
                                  1,
                                  swipeState.offset / SWIPE_TRIGGER_OFFSET
                                )
                              }}
                            >
                              Reply
                            </div>
                          )}

                          <div
                            className={`message-bubble ${
                              highlightedMsgId === msg.id
                                ? "highlighted-bubble"
                                : ""
                            }`}
                            onPointerDown={(e) =>
                              handleBubblePointerDown(e, msg)
                            }
                            onPointerMove={handleBubblePointerMove}
                            onPointerUp={handleBubblePointerEnd}
                            onPointerCancel={handleBubblePointerEnd}
                            style={
                              isSwipingThis
                                ? {
                                    transform: `translateX(${swipeState.offset}px)`,
                                    transition: "none",
                                    userSelect: "none"
                                  }
                                : undefined
                            }
                            title="Swipe right to reply"
                          >

                            {/* Emoji Reaction Picker Popover */}
                            {activeReactionMsgId === msg.id && (
                              <div className="reaction-picker-popover">
                                {REACTION_EMOJIS.map((emoji) => {
                                  const isSelected = msgReactions.some(
                                    (r) =>
                                      r.emoji === emoji &&
                                      r.users.some((u) => u.uid === user?.uid)
                                  );

                                  return (
                                    <button
                                      key={emoji}
                                      type="button"
                                      className={`reaction-emoji-option ${
                                        isSelected ? "selected" : ""
                                      }`}
                                      onClick={() =>
                                        handleToggleReaction(msg.id, emoji)
                                      }
                                      title={`React with ${emoji}`}
                                    >
                                      {emoji}
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            <div className="message-top-line">

                              <span className="message-sender">
                                {isOwnMessage ? "You" : senderName}
                              </span>

                              <div className="message-action-buttons">

                                <button
                                  type="button"
                                  className={`msg-action-btn ${
                                    userLikedHeart ? "liked" : ""
                                  }`}
                                  onClick={() =>
                                    handleToggleReaction(msg.id, "❤️")
                                  }
                                  title="Like message (❤️)"
                                  aria-label="Like message"
                                >
                                  <Heart
                                    size={14}
                                    fill={
                                      userLikedHeart ? "currentColor" : "none"
                                    }
                                  />
                                </button>

                                <div className="reaction-picker-wrapper">
                                  <button
                                    type="button"
                                    className="msg-action-btn"
                                    onClick={() =>
                                      setActiveReactionMsgId((prev) =>
                                        prev === msg.id ? null : msg.id
                                      )
                                    }
                                    title="More emoji reactions"
                                    aria-label="Emoji reactions"
                                  >
                                    <SmilePlus size={14} />
                                  </button>
                                </div>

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
                                  <Trash2 size={14} />
                                </button>

                              </div>

                            </div>

                            {/* Quoted Reply Box */}
                            {msg.replyTo && (
                              <div
                                className="quoted-reply-box"
                                onClick={() =>
                                  scrollToMessage(msg.replyTo.id)
                                }
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    scrollToMessage(msg.replyTo.id);
                                  }
                                }}
                                title="Click to view original message"
                              >
                                <span className="quoted-reply-sender">
                                  {msg.replyTo.senderName}
                                </span>
                                <p className="quoted-reply-snippet">
                                  {msg.replyTo.snippet}
                                </p>
                              </div>
                            )}

                            <p className="message-text">{msg.cleanText}</p>

                            <div className="message-meta-footer">
                              <span className="message-time">
                                {formatTime(msg.createdAt)}
                              </span>

                              {/* Telegram-style ticks: 1 tick while sending/sent -> 2 ticks after viewing */}
                              {isOwnMessage && (
                                <span
                                  className={`message-tick-status ${
                                    isViewedByOthers
                                      ? "tick-viewed"
                                      : isPendingSend
                                        ? "tick-sending"
                                        : "tick-sent"
                                  }`}
                                  title={
                                    isViewedByOthers
                                      ? `Viewed by ${viewedByNames.join(", ")}`
                                      : isPendingSend
                                        ? "Sending (1 tick)..."
                                        : "Sent (1 tick)"
                                  }
                                  aria-label={
                                    isViewedByOthers
                                      ? "Viewed (2 ticks)"
                                      : "Sent (1 tick)"
                                  }
                                >
                                  {isViewedByOthers ? (
                                    <CheckCheck size={16} strokeWidth={2.7} />
                                  ) : (
                                    <Check size={15} strokeWidth={2.6} />
                                  )}
                                </span>
                              )}
                            </div>

                          </div>

                        </div>

                        {/* Emoji Reaction Pills Below Bubble */}
                        {msgReactions.length > 0 && (
                          <div
                            className={`message-reactions-bar ${
                              isOwnMessage ? "own" : "other"
                            }`}
                          >
                            {msgReactions.map((reaction) => {
                              const reactedByMe = reaction.users.some(
                                (u) => u.uid === user?.uid
                              );
                              const reactedNames = reaction.users
                                .map((u) =>
                                  u.uid === user?.uid ? "You" : u.name
                                )
                                .join(", ");

                              return (
                                <button
                                  key={reaction.emoji}
                                  type="button"
                                  className={`reaction-pill ${
                                    reactedByMe ? "active-reaction" : ""
                                  }`}
                                  onClick={() =>
                                    handleToggleReaction(
                                      msg.id,
                                      reaction.emoji
                                    )
                                  }
                                  title={reactedNames}
                                >
                                  <span className="reaction-pill-emoji">
                                    {reaction.emoji}
                                  </span>
                                  <span className="reaction-pill-count">
                                    {reaction.count}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                      </div>

                    </div>

                  </div>
                );
              })}

              {/* WhatsApp-Style Little Typing Message Box Displayed to All Members */}
              {typingOtherUsers.map((typer) => (
                <div
                  key={`typing-${typer.uid}`}
                  className="message-row other-message typing-indicator-row"
                  aria-live="polite"
                >
                  <div className="message-avatar typing-avatar">
                    {getInitials(typer.name)}
                  </div>

                  <div className="typing-message-bubble">
                    <span className="typing-bubble-sender">{typer.name}</span>

                    <div
                      className="whatsapp-typing-dots"
                      aria-label={`${typer.name} is typing`}
                    >
                      <span className="typing-dot" />
                      <span className="typing-dot" />
                      <span className="typing-dot" />
                    </div>
                  </div>
                </div>
              ))}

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

        {/* Active Reply Banner */}
        {replyingTo && (
          <div className="reply-composer-banner">
            <div className="reply-composer-info">
              <div className="reply-composer-title">
                <span>Replying to {replyingTo.senderName}</span>
              </div>
              <p className="reply-composer-snippet">
                {replyingTo.text}
              </p>
            </div>

            <button
              type="button"
              className="reply-composer-close"
              onClick={() => setReplyingTo(null)}
              aria-label="Cancel reply"
            >
              <X size={16} />
            </button>
          </div>
        )}

        <form className="chat-input-area" onSubmit={handleSend}>

          <div className="composer-avatar">
            {getInitials(userName)}
          </div>

          <textarea
            ref={textareaRef}
            className="chat-message-input"
            placeholder={
              replyingTo
                ? `Reply to ${replyingTo.senderName}...`
                : "Write a message to your group..."
            }
            value={message}
            onChange={handleMessageInputChange}
            onKeyDown={handleComposerKeyDown}
            onBlur={stopTypingBroadcast}
            maxLength={2000}
            rows={1}
            aria-label="Write a message"
          />

          <div className="composer-emoji-wrapper">
            <button
              type="button"
              className="composer-emoji-button"
              onClick={() => setShowComposerEmojis((prev) => !prev)}
              title="Insert emoji"
              aria-label="Insert emoji"
            >
              <Smile size={20} />
            </button>

            {showComposerEmojis && (
              <div className="composer-emoji-popover">
                {COMPOSER_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="composer-emoji-item"
                    onClick={() => handleInsertComposerEmoji(emoji)}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="submit"
            className="send-message-button"
            disabled={!message.trim() || sending}
            aria-label="Send message"
          >
            <Send size={19} />
          </button>

        </form>

      </footer>

    </div>
  );
}

export default Chat;
