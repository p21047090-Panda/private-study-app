import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp
} from "firebase/firestore";

import { db } from "./firebase";

const PRIMARY_COLLECTION = "chatMessages";
const FALLBACK_COLLECTION = "examMarks";
const BROADCAST_CHANNEL_NAME = "private_study_chat_sync_v2";
const INITIAL_TYPING_FRESH_WINDOW_MS = 6000;

let primaryWriteBlocked = false;
const localStateByUid = new Map();

function getStateDocId(uid) {
  return `chat_state_${uid}`;
}

function openSyncBroadcastChannel() {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return null;
  }

  try {
    return new BroadcastChannel(BROADCAST_CHANNEL_NAME);
  } catch {
    return null;
  }
}

export async function writeChatSyncState(uid, partialState = {}) {
  if (!uid) return;

  const prev = localStateByUid.get(uid) || {
    senderUid: uid,
    senderName: "Member",
    isTyping: false,
    typingPulse: 0,
    lastSeenMsgId: "",
    lastSeenAtMillis: 0
  };

  const merged = {
    senderUid: uid,
    senderName: partialState.senderName || prev.senderName || "Member",
    isTyping:
      typeof partialState.isTyping === "boolean"
        ? partialState.isTyping
        : prev.isTyping,
    typingPulse:
      typeof partialState.typingPulse === "number"
        ? partialState.typingPulse
        : prev.typingPulse,
    lastSeenMsgId:
      partialState.lastSeenMsgId !== undefined
        ? partialState.lastSeenMsgId
        : prev.lastSeenMsgId,
    lastSeenAtMillis: Math.max(
      Number(partialState.lastSeenAtMillis) || 0,
      Number(prev.lastSeenAtMillis) || 0
    )
  };

  localStateByUid.set(uid, merged);

  // Instant same-browser tab broadcast
  const channel = openSyncBroadcastChannel();
  if (channel) {
    try {
      channel.postMessage({
        type: "CHAT_SYNC_STATE",
        payload: {
          ...merged,
          sentAtLocalMs: Date.now()
        }
      });
    } catch {
      // Ignore BroadcastChannel errors
    } finally {
      channel.close();
    }
  }

  const docId = getStateDocId(uid);

  // Tier 1: Store state doc in chatMessages WITHOUT `createdAt`
  // (Firestore `orderBy("createdAt")` completely excludes documents without `createdAt`,
  // so this never appears as a chat bubble on any client version.)
  if (!primaryWriteBlocked) {
    try {
      await setDoc(
        doc(db, PRIMARY_COLLECTION, docId),
        {
          chatStateDoc: true,
          senderUid: uid,
          senderName: merged.senderName,
          text: "",
          isTyping: merged.isTyping,
          typingPulse: merged.typingPulse,
          lastSeenMsgId: merged.lastSeenMsgId,
          lastSeenAtMillis: merged.lastSeenAtMillis,
          stateUpdatedAt: serverTimestamp()
        },
        { merge: true }
      );
      return;
    } catch {
      primaryWriteBlocked = true;
      // Clean up any partial Tier 1 doc silently if delete is permitted
      deleteDoc(doc(db, PRIMARY_COLLECTION, docId)).catch(() => {});
    }
  }

  // Tier 2 fallback: Store state doc WITHOUT `createdAt` in examMarks
  // (Firestore `orderBy("createdAt", "desc")` in ExamMarks completely excludes documents without `createdAt`.)
  try {
    await setDoc(
      doc(db, FALLBACK_COLLECTION, docId),
      {
        chatStateDoc: true,
        examName: "__chat_state__",
        marksObtained: 0,
        totalMarks: 1,
        addedByUid: uid,
        addedByName: merged.senderName,
        senderUid: uid,
        senderName: merged.senderName,
        isTyping: merged.isTyping,
        typingPulse: merged.typingPulse,
        lastSeenMsgId: merged.lastSeenMsgId,
        lastSeenAtMillis: merged.lastSeenAtMillis,
        stateUpdatedAt: serverTimestamp()
      },
      { merge: true }
    );
  } catch {
    // Ignore fallback write error silently so chat UI is never disrupted
  }
}

export function subscribeToChatSyncState(onUpdate) {
  const sourceMaps = {
    primary: new Map(),
    fallback: new Map(),
    broadcast: new Map()
  };

  const arrivalMeta = {
    primary: new Map(),
    fallback: new Map()
  };

  function emitMerged() {
    const combinedByUid = {};

    const allSources = [
      sourceMaps.primary,
      sourceMaps.fallback,
      sourceMaps.broadcast
    ];

    for (const srcMap of allSources) {
      for (const [uid, entry] of srcMap.entries()) {
        if (!uid) continue;

        const existing = combinedByUid[uid];
        if (!existing) {
          combinedByUid[uid] = { ...entry };
          continue;
        }

        const useNewerTyping =
          (entry.typingEventMs || 0) >= (existing.typingEventMs || 0);
        const bestSeenMillis = Math.max(
          existing.lastSeenAtMillis || 0,
          entry.lastSeenAtMillis || 0
        );
        const bestSeenMsgId =
          (entry.lastSeenAtMillis || 0) >= (existing.lastSeenAtMillis || 0)
            ? entry.lastSeenMsgId || existing.lastSeenMsgId
            : existing.lastSeenMsgId || entry.lastSeenMsgId;

        combinedByUid[uid] = {
          uid,
          name: entry.name || existing.name || "Member",
          isTyping: useNewerTyping ? entry.isTyping : existing.isTyping,
          lastTypingArrivalMs: useNewerTyping
            ? entry.lastTypingArrivalMs
            : existing.lastTypingArrivalMs,
          typingEventMs: Math.max(
            existing.typingEventMs || 0,
            entry.typingEventMs || 0
          ),
          lastSeenMsgId: bestSeenMsgId || "",
          lastSeenAtMillis: bestSeenMillis
        };
      }
    }

    onUpdate(combinedByUid);
  }

  function attachCollectionListener(collectionName, key) {
    let isInitialSnapshot = true;
    const metaMap = arrivalMeta[key];
    const targetMap = sourceMaps[key];

    const stateQuery = query(
      collection(db, collectionName),
      where("chatStateDoc", "==", true)
    );

    return onSnapshot(
      stateQuery,
      (snapshot) => {
        const nowLocal = Date.now();

        snapshot.docChanges().forEach((change) => {
          const data = change.doc.data();
          const uid = data.senderUid || data.addedByUid || "";
          if (!uid) return;

          if (change.type === "removed") {
            metaMap.delete(uid);
            targetMap.delete(uid);
            return;
          }

          const prevMeta = metaMap.get(uid);
          const serverMs = data.stateUpdatedAt?.toMillis?.() || 0;
          const typingPulse = Number(data.typingPulse) || 0;
          const isTyping = Boolean(data.isTyping);

          let lastTypingArrivalMs = prevMeta?.lastTypingArrivalMs || 0;
          let typingEventMs = prevMeta?.typingEventMs || 0;

          if (isInitialSnapshot) {
            const withinFreshWindow =
              isTyping &&
              serverMs > 0 &&
              Math.abs(nowLocal - serverMs) < INITIAL_TYPING_FRESH_WINDOW_MS;
            lastTypingArrivalMs = withinFreshWindow ? nowLocal : 0;
            typingEventMs = withinFreshWindow ? nowLocal : serverMs;
          } else if (isTyping) {
            if (
              !prevMeta ||
              !prevMeta.wasTyping ||
              prevMeta.typingPulse !== typingPulse
            ) {
              lastTypingArrivalMs = nowLocal;
              typingEventMs = nowLocal;
            }
          } else {
            lastTypingArrivalMs = 0;
            typingEventMs = nowLocal;
          }

          metaMap.set(uid, {
            wasTyping: isTyping,
            typingPulse,
            lastTypingArrivalMs,
            typingEventMs
          });

          targetMap.set(uid, {
            uid,
            name: data.senderName || data.addedByName || "Member",
            isTyping,
            lastTypingArrivalMs,
            typingEventMs,
            lastSeenMsgId: data.lastSeenMsgId || "",
            lastSeenAtMillis: Number(data.lastSeenAtMillis) || 0
          });
        });

        isInitialSnapshot = false;
        emitMerged();
      },
      () => {
        if (key === "primary") {
          primaryWriteBlocked = true;
        }
      }
    );
  }

  const unsubPrimary = attachCollectionListener(PRIMARY_COLLECTION, "primary");
  const unsubFallback = attachCollectionListener(
    FALLBACK_COLLECTION,
    "fallback"
  );

  const channel = openSyncBroadcastChannel();
  if (channel) {
    channel.onmessage = (event) => {
      const msg = event?.data;
      if (msg?.type !== "CHAT_SYNC_STATE" || !msg.payload?.senderUid) return;

      const p = msg.payload;
      const nowLocal = Date.now();
      sourceMaps.broadcast.set(p.senderUid, {
        uid: p.senderUid,
        name: p.senderName || "Member",
        isTyping: Boolean(p.isTyping),
        lastTypingArrivalMs: p.isTyping ? nowLocal : 0,
        typingEventMs: nowLocal,
        lastSeenMsgId: p.lastSeenMsgId || "",
        lastSeenAtMillis: Number(p.lastSeenAtMillis) || 0
      });

      emitMerged();
    };
  }

  return () => {
    unsubPrimary();
    unsubFallback();
    if (channel) {
      channel.close();
    }
  };
}
