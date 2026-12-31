import {
  collection,
  doc,
  setDoc,
  addDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp
} from "firebase/firestore";

import { db } from "./firebase";

const SYNC_COLLECTION = "examMarks";
const SYNC_PREFIX = "⟦CHAT_SYNC|";
const SYNC_SUFFIX = "⟧";
const BROADCAST_CHANNEL_NAME = "private_study_chat_sync_v3";
const INITIAL_TYPING_FRESH_WINDOW_MS = 6500;

const localStateByUid = new Map();
const resolvedDocIdByUid = new Map();
const writeQueueByUid = new Map();

export function isChatSyncRecord(record) {
  if (!record) return false;
  const id = String(record.id || "");
  const examName = String(record.examName || "");
  return id.startsWith("chat_sync_") || examName.startsWith(SYNC_PREFIX);
}

function encodeSyncExamName(state) {
  const typingBit = state.isTyping ? "1" : "0";
  const pulse = Number(state.typingPulse) || 0;
  return `${SYNC_PREFIX}${typingBit}|${pulse}${SYNC_SUFFIX}`;
}

function decodeSyncExamName(examName) {
  const raw = String(examName || "");
  if (!raw.startsWith(SYNC_PREFIX) || !raw.endsWith(SYNC_SUFFIX)) {
    return null;
  }

  const body = raw.slice(SYNC_PREFIX.length, raw.length - SYNC_SUFFIX.length);
  const [typingBit = "0", pulseStr = "0"] = body.split("|");

  return {
    isTyping: typingBit === "1",
    typingPulse: Number(pulseStr) || 0
  };
}

function openBroadcastChannel() {
  if (
    typeof window === "undefined" ||
    typeof BroadcastChannel === "undefined"
  ) {
    return null;
  }

  try {
    return new BroadcastChannel(BROADCAST_CHANNEL_NAME);
  } catch {
    return null;
  }
}

async function persistSyncDocToFirestore(uid, merged) {
  const baseRecord = {
    examName: encodeSyncExamName(merged),
    marksObtained: 1,
    totalMarks: 1,
    addedByUid: uid,
    addedByName: merged.senderName || "Member"
  };

  const knownDocId = resolvedDocIdByUid.get(uid);

  if (knownDocId) {
    try {
      await updateDoc(doc(db, SYNC_COLLECTION, knownDocId), baseRecord);
      return;
    } catch {
      resolvedDocIdByUid.delete(uid);
    }
  }

  const deterministicId = `chat_sync_${uid}`;
  const deterministicRef = doc(db, SYNC_COLLECTION, deterministicId);

  try {
    await updateDoc(deterministicRef, baseRecord);
    resolvedDocIdByUid.set(uid, deterministicId);
    return;
  } catch {
    // Document does not exist yet or needs initial create with `createdAt`
  }

  try {
    await setDoc(deterministicRef, {
      ...baseRecord,
      createdAt: serverTimestamp()
    });
    resolvedDocIdByUid.set(uid, deterministicId);
    return;
  } catch {
    // Fallback to auto-ID `addDoc`
  }

  try {
    const createdRef = await addDoc(collection(db, SYNC_COLLECTION), {
      ...baseRecord,
      createdAt: serverTimestamp()
    });
    resolvedDocIdByUid.set(uid, createdRef.id);
  } catch (err) {
    console.warn("Chat sync write warning:", err?.message || err);
  }
}

export function writeChatSyncState(uid, partialState = {}) {
  if (!uid) return Promise.resolve();

  const prev = localStateByUid.get(uid) || {
    senderUid: uid,
    senderName: "Member",
    isTyping: false,
    typingPulse: 0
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
        : prev.typingPulse
  };

  localStateByUid.set(uid, merged);

  const channel = openBroadcastChannel();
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

  const previousPromise = writeQueueByUid.get(uid) || Promise.resolve();
  const nextPromise = previousPromise
    .catch(() => {})
    .then(() => {
      const latestForUid = localStateByUid.get(uid) || merged;
      return persistSyncDocToFirestore(uid, latestForUid);
    });

  writeQueueByUid.set(uid, nextPromise);
  return nextPromise;
}

export function subscribeToChatSyncState(onUpdate) {
  const firestoreByUid = new Map();
  const broadcastByUid = new Map();
  const arrivalMetaByDocId = new Map();

  function emitMerged() {
    const combinedByUid = {};

    for (const srcMap of [firestoreByUid, broadcastByUid]) {
      for (const [uid, entry] of srcMap.entries()) {
        if (!uid) continue;

        const existing = combinedByUid[uid];
        if (!existing) {
          combinedByUid[uid] = { ...entry };
          continue;
        }

        const useNewerTyping =
          (entry.typingEventMs || 0) >= (existing.typingEventMs || 0);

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
          typingPulse: useNewerTyping
            ? entry.typingPulse || 0
            : existing.typingPulse || 0
        };
      }
    }

    onUpdate(combinedByUid);
  }

  let isInitialSnapshot = true;

  const unsubscribeFirestore = onSnapshot(
    collection(db, SYNC_COLLECTION),
    (snapshot) => {
      const nowLocal = Date.now();
      const latestDocPerUid = new Map();

      snapshot.docChanges().forEach((change) => {
        const docId = change.doc.id;
        const data = change.doc.data();

        if (!isChatSyncRecord({ id: docId, ...data })) {
          return;
        }

        const uid = data.addedByUid || "";
        if (!uid) return;

        if (change.type === "removed") {
          arrivalMetaByDocId.delete(docId);
          firestoreByUid.delete(uid);
          return;
        }

        if (!resolvedDocIdByUid.has(uid) || docId === `chat_sync_${uid}`) {
          resolvedDocIdByUid.set(uid, docId);
        }

        const decoded = decodeSyncExamName(data.examName);
        if (!decoded) return;

        const prevMeta = arrivalMetaByDocId.get(docId);
        const isTyping = decoded.isTyping;
        const typingPulse = decoded.typingPulse;

        let lastTypingArrivalMs = prevMeta?.lastTypingArrivalMs || 0;
        let typingEventMs = prevMeta?.typingEventMs || 0;

        if (isInitialSnapshot) {
          const withinFreshWindow =
            isTyping &&
            typingPulse > 0 &&
            Math.abs(nowLocal - typingPulse) < INITIAL_TYPING_FRESH_WINDOW_MS;
          lastTypingArrivalMs = withinFreshWindow ? nowLocal : 0;
          typingEventMs = withinFreshWindow ? nowLocal : typingPulse;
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

        arrivalMetaByDocId.set(docId, {
          uid,
          wasTyping: isTyping,
          typingPulse,
          lastTypingArrivalMs,
          typingEventMs,
          name: data.addedByName || "Member"
        });
      });

      for (const meta of arrivalMetaByDocId.values()) {
        const prev = latestDocPerUid.get(meta.uid);
        if (!prev || (meta.typingEventMs || 0) >= (prev.typingEventMs || 0)) {
          latestDocPerUid.set(meta.uid, {
            uid: meta.uid,
            name: meta.name,
            isTyping: meta.wasTyping,
            typingPulse: meta.typingPulse,
            lastTypingArrivalMs: meta.lastTypingArrivalMs,
            typingEventMs: meta.typingEventMs
          });
        }
      }

      for (const [uid, entry] of latestDocPerUid.entries()) {
        firestoreByUid.set(uid, entry);
      }

      isInitialSnapshot = false;
      emitMerged();
    },
    (err) => {
      console.warn("Chat sync listener warning:", err?.message || err);
    }
  );

  const channel = openBroadcastChannel();
  if (channel) {
    channel.onmessage = (event) => {
      const msg = event?.data;
      if (msg?.type !== "CHAT_SYNC_STATE" || !msg.payload?.senderUid) return;

      const p = msg.payload;
      const nowLocal = Date.now();
      broadcastByUid.set(p.senderUid, {
        uid: p.senderUid,
        name: p.senderName || "Member",
        isTyping: Boolean(p.isTyping),
        typingPulse: Number(p.typingPulse) || 0,
        lastTypingArrivalMs: p.isTyping ? nowLocal : 0,
        typingEventMs: nowLocal
      });

      emitMerged();
    };
  }

  return () => {
    unsubscribeFirestore();
    if (channel) {
      channel.close();
    }
  };
}
