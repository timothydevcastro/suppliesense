// frontend/src/app/login/page.tsx
"use client";

import { Logo, Stacks } from "../workspace";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { getToken, setAuth, type AuthUser } from "@/lib/auth";

const API = process.env.NEXT_PUBLIC_API_BASE_URL!;

type LoginResponse = {
  access_token: string;
  token_type?: string;
  user: AuthUser;
};

export default function LoginPage() {
  const router = useRouter();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // If already logged in, bounce to app page
  useEffect(() => {
    const t = getToken();
    if (t) router.replace("/"); // ✅ Products page is "/"
  }, [router]);

  const canSubmit = useMemo(() => {
    return username.trim().length > 0 && password.length > 0 && !busy;
  }, [username, password, busy]);

  function fillDemo(role: "manager" | "viewer") {
    if (role === "manager") {
      setUsername("manager");
      setPassword("manager123");
      return;
    }
    setUsername("viewer");
    setPassword("viewer123");
  }

  async function login() {
    if (!canSubmit) return;
    setBusy(true);
    setErr(null);

    try {
      const res = await fetch(`${API}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });

      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || `HTTP ${res.status}`);
      }

      const data = (await res.json()) as LoginResponse;

      // HARD validation so we don't silently "log in" without saving anything
      if (!data?.access_token) throw new Error("No access_token returned.");
      if (!data?.user) throw new Error("No user returned.");
      if (!data?.user?.role) throw new Error("User role missing.");
      if (!data?.user?.name) throw new Error("User name missing.");

      // ✅ THIS IS THE IMPORTANT PART: SAVE TOKEN + USER
      setAuth(data.access_token, data.user);

      // Go to app
      router.replace("/"); // ✅ Products page is "/"
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Login failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="signin">
      <section>
        <Logo />
        <div>
          <h1>
            Every item
            <br />
            accounted for.
          </h1>
          <Stacks />
        </div>
        <p>Inventory & purchasing</p>
      </section>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          login();
        }}
      >
        <Logo />
        <h1>Sign in</h1>
        <p>Open your inventory workspace.</p>
        <label>
          Username
          <input
            required
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label>
          Password
          <input
            required
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {err && (
          <p role="alert">
            {err.includes("Invalid")
              ? "Check your username and password."
              : "Unable to sign in. Please try again."}
          </p>
        )}
        <button className="primary" disabled={!canSubmit}>
          {busy ? "Signing in…" : "Sign in →"}
        </button>
        <fieldset>
          <legend>Try a demo account</legend>
          <button type="button" onClick={() => fillDemo("manager")}>
            Manager
          </button>
          <button type="button" onClick={() => fillDemo("viewer")}>
            Viewer
          </button>
        </fieldset>
        <p>Managers can change stock. Viewers have read-only access.</p>
      </form>
    </main>
  );
}
