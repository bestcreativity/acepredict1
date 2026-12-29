import { initializeApp } from "firebase/app";
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  setLogLevel,
  where,
  type Unsubscribe,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";
import type { BookedTradeRecord } from "./booked-history";
import type { SettlementStatus, TradeSettlementRecord } from "./ledger-api";

const app = initializeApp(firebaseConfig);

// Prevent transient WebChannel/network reconnect logs from flooding console.error;
// operational errors are still surfaced via handleFirestoreError and cloudError state.
setLogLevel("silent");

function createFirestoreDb() {
  if (typeof window === "undefined") {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
      },
      firebaseConfig.firestoreDatabaseId,
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}
function createFirebaseAuth() {
  if (typeof window === "undefined") {
    return getAuth(app);
  }
  try {
    // Avoid attaching browserPopupRedirectResolver eagerly on page load so Firebase
    // does not ping the hidden /__/auth/iframe on slow mobile networks or iframes
    // and trigger unhandled auth/network-request-failed rejections.
    return initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
    });
  } catch {
    return getAuth(app);
  }
}
export const db = createFirestoreDb();
export const auth = createFirebaseAuth();
export const authPopupResolver = browserPopupRedirectResolver;
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function verifyFirestoreConfigReachable(): Promise<boolean> {
  if (
    !firebaseConfig?.projectId ||
    !firebaseConfig?.apiKey ||
    !firebaseConfig?.firestoreDatabaseId ||
    firebaseConfig.projectId === "remixed-project-id"
  ) {
    return false;
  }
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId,
    )}/databases/${encodeURIComponent(
      firebaseConfig.firestoreDatabaseId,
    )}/documents/test/connection?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
    const res = await fetch(url, { method: "GET" });
    // 200 or 403 (PERMISSION_DENIED from firestore.rules) means project + database exist and are reachable.
    // 400 (bad API key) or 404 (database not found) indicates an invalid Firebase configuration.
    if (res.status === 400 || res.status === 404) {
      return false;
    }
    return true;
  } catch {
    // Fetch network failure means device/network cannot reach Google right now, not invalid config.
    return true;
  }
}

async function testConnection(isRetry = false): Promise<void> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return;
  }
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    const isOfflineError =
      error instanceof Error && error.message.includes("the client is offline");
    if (!isOfflineError) {
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return;
    }
    if (!isRetry) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await testConnection(true);
      return;
    }
    const configValid = await verifyFirestoreConfigReachable();
    if (!configValid) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

if (typeof window !== "undefined") {
  window.setTimeout(() => {
    void testConnection();
  }, 600);
  window.addEventListener(
    "online",
    () => {
      void testConnection(true);
    },
    { once: true },
  );
}

export async function ensureUserProfileDoc(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, "users", uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function cleanTicketForFirestore(ticket: BookedTradeRecord["tickets"][number]) {
  return {
    bookmaker: ticket.bookmaker,
    exchangeSymbol: ticket.exchangeSymbol,
    status: ticket.status,
    shareCode: ticket.shareCode || "",
    shareUrl: ticket.shareUrl || "",
    totalOdds: ticket.totalOdds || "1.00",
    stakeNgn: Number(ticket.stakeNgn) || 0,
    legsCount: Number(ticket.legsCount) || 0,
    legs: ticket.legs.slice(0, 30).map((leg) => ({
      fixture: leg.fixture.slice(0, 140),
      outcomeLabel: leg.outcomeLabel.slice(0, 120),
      odds: Number(leg.odds) || 1,
      ...(leg.playUrl ? { playUrl: leg.playUrl.slice(0, 512) } : {}),
    })),
  };
}

export async function saveBookedTradeToFirestore(
  uid: string,
  record: BookedTradeRecord,
): Promise<void> {
  const path = `users/${uid}/bookedTrades/${record.id}`;
  try {
    await ensureUserProfileDoc(uid);
    const ref = doc(db, "users", uid, "bookedTrades", record.id);
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) return;

    await setDoc(ref, {
      id: record.id,
      userId: uid,
      pageKey: record.pageKey,
      pageLabel: record.pageLabel.slice(0, 40),
      sourceLabel: record.sourceLabel.slice(0, 120),
      title: record.title.slice(0, 180),
      stakeNgn: Math.max(1, Number(record.stakeNgn) || 2000),
      totalOddsLabel: record.totalOddsLabel.slice(0, 64),
      codesSummary: record.codesSummary.slice(0, 240),
      tickets: record.tickets.slice(0, 4).map(cleanTicketForFirestore),
      bookedAtIso: record.bookedAtIso.slice(0, 40),
      bookedAtMs: Number(record.bookedAtMs) || Date.now(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteBookedTradeFromFirestore(
  uid: string,
  tradeId: string,
): Promise<void> {
  const path = `users/${uid}/bookedTrades/${tradeId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "bookedTrades", tradeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUserBookedTrades(
  uid: string,
  onRecords: (records: BookedTradeRecord[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/bookedTrades`;
  const q = query(
    collection(db, "users", uid, "bookedTrades"),
    where("userId", "==", uid),
    limit(500),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const records: BookedTradeRecord[] = [];
      for (const docSnap of snapshot.docs) {
        const d = docSnap.data();
        if (!d || typeof d.id !== "string" || !Array.isArray(d.tickets)) continue;
        records.push({
          id: d.id,
          pageKey: d.pageKey,
          pageLabel: String(d.pageLabel ?? d.pageKey ?? ""),
          sourceLabel: String(d.sourceLabel ?? "Booked Trade"),
          title: String(d.title ?? "Booked Ticket"),
          stakeNgn: Number(d.stakeNgn) || 0,
          totalOddsLabel: String(d.totalOddsLabel ?? "1.00"),
          codesSummary: String(d.codesSummary ?? ""),
          tickets: d.tickets as BookedTradeRecord["tickets"],
          bookedAtIso: String(d.bookedAtIso ?? new Date().toISOString()),
          bookedAtMs: Number(d.bookedAtMs) || 0,
        });
      }
      records.sort((a, b) => b.bookedAtMs - a.bookedAtMs);
      onRecords(records);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function saveTradeSettlementToFirestore(
  uid: string,
  settlement: TradeSettlementRecord,
): Promise<void> {
  const safeId = settlement.tradeId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 128);
  if (!safeId) return;
  const path = `users/${uid}/tradeSettlements/${safeId}`;
  try {
    await ensureUserProfileDoc(uid);
    const ref = doc(db, "users", uid, "tradeSettlements", safeId);
    const snap = await getDoc(ref);
    const payload = {
      id: safeId,
      userId: uid,
      tradeId: safeId,
      status: settlement.status,
      payoutNgn: Math.max(0, Math.min(1_000_000_000, Number(settlement.payoutNgn) || 0)),
      closingOdds: Math.max(0, Math.min(10_000, Number(settlement.closingOdds) || 0)),
      note: String(settlement.note ?? "").slice(0, 200),
      settledAtMs: Math.max(0, Number(settlement.settledAtMs) || Date.now()),
      createdAt: snap.exists() ? snap.data().createdAt ?? serverTimestamp() : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      path,
    );
  }
}

export async function deleteTradeSettlementFromFirestore(
  uid: string,
  tradeId: string,
): Promise<void> {
  const safeId = tradeId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 128);
  if (!safeId) return;
  const path = `users/${uid}/tradeSettlements/${safeId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "tradeSettlements", safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUserTradeSettlements(
  uid: string,
  onRecords: (records: TradeSettlementRecord[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/tradeSettlements`;
  const q = query(
    collection(db, "users", uid, "tradeSettlements"),
    where("userId", "==", uid),
    limit(500),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const records: TradeSettlementRecord[] = [];
      for (const docSnap of snapshot.docs) {
        const d = docSnap.data();
        if (!d || typeof d.tradeId !== "string") continue;
        const st = String(d.status ?? "pending");
        const status: SettlementStatus =
          st === "won" || st === "lost" || st === "void" ? st : "pending";
        records.push({
          id: String(d.id ?? d.tradeId),
          tradeId: d.tradeId,
          status,
          payoutNgn: Number(d.payoutNgn) || 0,
          closingOdds: Number(d.closingOdds) || 0,
          note: String(d.note ?? ""),
          settledAtMs: Number(d.settledAtMs) || 0,
        });
      }
      onRecords(records);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}
