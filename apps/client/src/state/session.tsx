import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { setLanguage, storedLanguage } from "@zerobunker/ui";
import { api } from "../api/client";
import type { User } from "../api/types";

/** A message for the sign-in screen after the session ended on purpose. */
export type SignedOutNotice = "accountDeleted";

interface Session {
  status: "loading" | "in" | "out";
  user: User | null;
  notice: SignedOutNotice | null;
  setUser: (u: User | null) => void;
  refreshUser: () => Promise<void>;
  signOut: () => Promise<void>;
  /** After the account was deleted (Rust already dropped the session): forget it here too. */
  accountDeleted: () => void;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [status, setStatus] = useState<Session["status"]>("loading");
  const [notice, setNotice] = useState<SignedOutNotice | null>(null);

  const setUser = useCallback((u: User | null) => {
    setUserState(u);
    if (u) setNotice(null);
    setStatus(u ? "in" : "out");
    if (u && (u.locale === "ro" || u.locale === "en") && u.locale !== storedLanguage()) {
      void setLanguage(u.locale);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    api
      .restoreSession()
      .then((u) => alive && setUser(u))
      .catch(() => alive && setUser(null));
    const un = listen("auth-signed-out", () => setUser(null));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, [setUser]);

  const refreshUser = useCallback(async () => {
    setUserState(await api.me());
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
    }
  }, [setUser]);

  const accountDeleted = useCallback(() => {
    forgetLocalAccountState();
    setNotice("accountDeleted");
    setUser(null);
  }, [setUser]);

  const value = useMemo(
    () => ({ status, user, notice, setUser, refreshUser, signOut, accountDeleted }),
    [status, user, notice, setUser, refreshUser, signOut, accountDeleted],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Webview-side state tied to the account: the folders chosen for restore downloads.
 * (Theme and language are preferences of this computer and stay.) */
function forgetLocalAccountState() {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith("kv.restoreDest.")) keys.push(k);
  }
  keys.forEach((k) => localStorage.removeItem(k));
}

export function useSession(): Session {
  const c = useContext(Ctx);
  if (!c) throw new Error("useSession outside SessionProvider");
  return c;
}

export function useUser(): User {
  const { user } = useSession();
  if (!user) throw new Error("useUser while signed out");
  return user;
}
