import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  auth,
  authPopupResolver,
  deleteBookedTradeFromFirestore,
  ensureUserProfileDoc,
  googleProvider,
  saveBookedTradeToFirestore,
  subscribeUserBookedTrades,
} from "./firebase";
import {
  deleteServerBookedHistory,
  fetchServerBookedHistory,
  getDeletedBookingIds,
  markBookingIdDeleted,
  readLocalBookedHistory,
  saveServerBookedHistory,
  writeLocalBookedHistory,
  type BookedHistoryPageKey,
  type BookedTradeRecord,
} from "./booked-history";

interface BookedHistoryContextValue {
  authReady: boolean;
  user: User | null;
  cloudConnected: boolean;
  cloudError: string | null;
  allRecords: BookedTradeRecord[];
  loading: boolean;
  syncingAuth: boolean;
  recordBookedTrade: (
    record: BookedTradeRecord | null,
    options?: { alreadySavedOnServer?: boolean },
  ) => Promise<void>;
  refreshBookedHistory: () => Promise<void>;
  deleteBookedTrade: (id: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const BookedHistoryContext = createContext<BookedHistoryContextValue | null>(null);

function mergeRecords(
  lists: BookedTradeRecord[][],
  deletedIds: Set<string>,
): BookedTradeRecord[] {
  const byId = new Map<string, BookedTradeRecord>();
  for (const list of lists) {
    for (const rec of list) {
      if (!rec || !rec.id || deletedIds.has(rec.id)) continue;
      if (!byId.has(rec.id)) {
        byId.set(rec.id, rec);
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.bookedAtMs - a.bookedAtMs);
}

export function BookedHistoryProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [syncingAuth, setSyncingAuth] = useState(false);

  const [localAndServerRecords, setLocalAndServerRecords] = useState<BookedTradeRecord[]>(() =>
    mergeRecords([readLocalBookedHistory()], getDeletedBookingIds()),
  );
  const [cloudRecords, setCloudRecords] = useState<BookedTradeRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const syncedUidRef = useRef<string | null>(null);
  const localRecordsRef = useRef<BookedTradeRecord[]>(localAndServerRecords);

  useEffect(() => {
    localRecordsRef.current = localAndServerRecords;
  }, [localAndServerRecords]);

  const refreshBookedHistory = useCallback(async () => {
    try {
      const serverRows = await fetchServerBookedHistory();
      const merged = mergeRecords(
        [serverRows, readLocalBookedHistory()],
        getDeletedBookingIds(),
      );
      setLocalAndServerRecords(merged);
      writeLocalBookedHistory(merged);
    } catch {
      // Local storage fallback remains intact
    }
  }, []);

  // 1. Load persistent server records on mount
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const serverRows = await fetchServerBookedHistory();
        if (!active) return;
        const merged = mergeRecords(
          [serverRows, readLocalBookedHistory()],
          getDeletedBookingIds(),
        );
        setLocalAndServerRecords(merged);
        writeLocalBookedHistory(merged);
      } catch {
        // Local storage fallback remains intact
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // 2. Listen to Firebase Auth readiness
  useEffect(() => {
    const unsub = onAuthStateChanged(
      auth,
      (nextUser) => {
        setUser(nextUser);
        setAuthReady(true);
        if (!nextUser) {
          setCloudRecords([]);
          syncedUidRef.current = null;
        }
      },
      () => {
        // Keep local/server history working even if cloud auth cannot be reached
        setAuthReady(true);
        setCloudRecords([]);
        syncedUidRef.current = null;
      },
    );
    return unsub;
  }, []);

  // 3. Subscribe to Firestore when signed in & verified
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) return;

    let cancelled = false;
    setCloudError(null);

    const unsub = subscribeUserBookedTrades(
      user.uid,
      (records) => {
        if (cancelled) return;
        const deletedIds = getDeletedBookingIds();
        const filtered = records.filter((r) => !deletedIds.has(r.id));
        setCloudRecords(filtered);

        // One-time upload of pre-existing local/server records into Firestore on sign-in
        if (syncedUidRef.current !== user.uid) {
          syncedUidRef.current = user.uid;
          const cloudIdSet = new Set(records.map((r) => r.id));
          const pendingUpload = localRecordsRef.current
            .filter((r) => !cloudIdSet.has(r.id) && !deletedIds.has(r.id))
            .slice(0, 30);
          if (pendingUpload.length > 0) {
            void (async () => {
              try {
                await ensureUserProfileDoc(user.uid);
                for (const rec of pendingUpload) {
                  await saveBookedTradeToFirestore(user.uid, rec);
                }
              } catch (err) {
                if (!cancelled) {
                  setCloudError(
                    err instanceof Error ? err.message : "Could not sync history to cloud.",
                  );
                }
              }
            })();
          }
        }
      },
      (err) => {
        if (!cancelled) {
          setCloudError(err.message);
        }
      },
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [authReady, user]);

  const allRecords = useMemo(() => {
    return mergeRecords([cloudRecords, localAndServerRecords], getDeletedBookingIds());
  }, [cloudRecords, localAndServerRecords]);

  const recordBookedTrade = useCallback(
    async (
      record: BookedTradeRecord | null,
      options?: { alreadySavedOnServer?: boolean },
    ) => {
      if (!record) return;
      const deletedIds = getDeletedBookingIds();
      if (deletedIds.has(record.id)) return;

      setLocalAndServerRecords((prev) => {
        const next = mergeRecords([[record], prev], deletedIds);
        writeLocalBookedHistory(next);
        return next;
      });

      if (!options?.alreadySavedOnServer) {
        try {
          await saveServerBookedHistory(record);
        } catch {
          // Non-fatal: already persisted locally
        }
      }

      if (user && user.emailVerified) {
        try {
          await saveBookedTradeToFirestore(user.uid, record);
        } catch (err) {
          setCloudError(
            err instanceof Error ? err.message : "Could not save trade to cloud.",
          );
        }
      }
    },
    [user],
  );

  const deleteBookedTrade = useCallback(
    async (id: string) => {
      markBookingIdDeleted(id);
      const deletedIds = getDeletedBookingIds();

      setLocalAndServerRecords((prev) => {
        const next = prev.filter((r) => r.id !== id && !deletedIds.has(r.id));
        writeLocalBookedHistory(next);
        return next;
      });
      setCloudRecords((prev) => prev.filter((r) => r.id !== id));

      try {
        await deleteServerBookedHistory(id);
      } catch {
        // Ignore network errors
      }

      if (user && user.emailVerified) {
        try {
          await deleteBookedTradeFromFirestore(user.uid, id);
        } catch (err) {
          setCloudError(
            err instanceof Error ? err.message : "Could not delete cloud record.",
          );
        }
      }
    },
    [user],
  );

  const signInWithGoogle = useCallback(async () => {
    setSyncingAuth(true);
    setCloudError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider, authPopupResolver);
      if (cred.user?.uid) {
        await ensureUserProfileDoc(cred.user.uid);
      }
    } catch (err) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: unknown }).code ?? "")
          : "";
      if (code === "auth/network-request-failed") {
        setCloudError(
          "Could not reach Google sign-in right now. Check your internet connection or VPN and try again.",
        );
      } else if (code === "auth/popup-blocked") {
        setCloudError("Pop-up blocked by browser. Allow pop-ups for this site and try again.");
      } else if (code === "auth/popup-closed-by-user") {
        setCloudError(null);
      } else {
        setCloudError(
          err instanceof Error ? err.message : "Google sign-in was cancelled or blocked.",
        );
      }
    } finally {
      setSyncingAuth(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setSyncingAuth(true);
    try {
      await signOut(auth);
    } finally {
      setSyncingAuth(false);
    }
  }, []);

  const value = useMemo<BookedHistoryContextValue>(
    () => ({
      authReady,
      user,
      cloudConnected: Boolean(user && user.emailVerified),
      cloudError,
      allRecords,
      loading,
      syncingAuth,
      recordBookedTrade,
      refreshBookedHistory,
      deleteBookedTrade,
      signInWithGoogle,
      signOutUser,
    }),
    [
      authReady,
      user,
      cloudError,
      allRecords,
      loading,
      syncingAuth,
      recordBookedTrade,
      refreshBookedHistory,
      deleteBookedTrade,
      signInWithGoogle,
      signOutUser,
    ],
  );

  return (
    <BookedHistoryContext.Provider value={value}>
      {children}
    </BookedHistoryContext.Provider>
  );
}

export function useBookedHistory(pageKey?: BookedHistoryPageKey) {
  const ctx = useContext(BookedHistoryContext);
  if (!ctx) {
    throw new Error("useBookedHistory must be used inside BookedHistoryProvider");
  }
  const pageRecords = useMemo(() => {
    if (!pageKey) return ctx.allRecords;
    return ctx.allRecords.filter((r) => r.pageKey === pageKey);
  }, [ctx.allRecords, pageKey]);

  return {
    ...ctx,
    records: pageRecords,
  };
}
