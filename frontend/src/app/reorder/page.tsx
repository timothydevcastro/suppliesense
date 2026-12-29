"use client";

import { Sidebar, ProductName, Status, StockSummary, Filters } from "@/app/workspace";
import { RefreshCw, Download } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { authHeaders, clearAuth, getUser, type AuthUser } from "@/lib/auth";

/**
 * ✅ Logo note:
 * Put your logo here:
 *   frontend/public/assets/trdc.png
 * Then use:
 *   src="/assets/trdc.png"
 */

type ReorderItem = {
  id: string;
  sku: string;
  name: string;
  category?: string | null;

  // NEW fields (lead time + safety stock)
  supplier?: string | null;
  lead_time_days: number;
  avg_daily_demand: number;
  safety_stock: number;

  quantity: number;

  // legacy field (keep optional so old backend won’t crash UI)
  low_stock_threshold?: number;

  // optional if backend sends them, otherwise frontend computes
  rop?: number;
  target_stock?: number;
  suggested_reorder?: number;
};

type UIStatus = "GOOD" | "LOW" | "OUT";

type SortMode = "ORDER_DESC" | "ORDER_ASC" | "SKU" | "QTY_ASC" | "DEFICIT_DESC" | "ROP_DESC";

type ViewMode = "NEEDS_ORDER" | "ATTENTION";

type ToastVariant = "success" | "error";

const API = process.env.NEXT_PUBLIC_API_BASE_URL!;

function cleanCategory(x?: string | null) {
  const c = (x ?? "Uncategorized").trim();
  return c.length ? c : "Uncategorized";
}

function cleanText(x?: string | null, fallback = "—") {
  const t = (x ?? "").trim();
  return t.length ? t : fallback;
}

/* ---------- Lead time / Safety stock helpers ---------- */

function computeROP(x: ReorderItem) {
  // ROP = demand/day * lead time + safety stock
  const lead = Math.max(0, Number(x.lead_time_days ?? 0));
  const demand = Math.max(0, Number(x.avg_daily_demand ?? 0));
  const safety = Math.max(0, Number(x.safety_stock ?? 0));
  return Math.ceil(demand * lead + safety);
}

function computeTarget(x: ReorderItem, rop: number) {
  // order-up-to level = ROP + demand during lead time
  const lead = Math.max(0, Number(x.lead_time_days ?? 0));
  const demand = Math.max(0, Number(x.avg_daily_demand ?? 0));
  const extra = demand * lead;
  return Math.ceil(rop + extra);
}

/** ✅ FIXED / REVERTED STATUS: Out / Low / Good (user-centered) */
function computeStatus(x: ReorderItem, rop: number): UIStatus {
  const qty = Number(x.quantity ?? 0);
  if (qty === 0) return "OUT";
  if (qty <= rop) return "LOW";
  return "GOOD";
}

export default function ReorderPage() {
  const router = useRouter();

  const [authUser, setAuthUser] = useState<AuthUser | null>(null);

  const [items, setItems] = useState<ReorderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  // Account modal
  const [accountOpen, setAccountOpen] = useState(false);

  // UX controls
  const [viewMode, setViewMode] = useState<ViewMode>("NEEDS_ORDER");
  const [sortMode, setSortMode] = useState<SortMode>("ORDER_DESC");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("ALL");

  // Toast
  const [toast, setToast] = useState<null | { message: string; variant: ToastVariant }>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  function showToast(message: string, variant: ToastVariant = "success") {
    setToast({ message, variant });
  }

  function redirectToLogin() {
    clearAuth();
    router.replace("/login");
  }

  function makeHeaders(contentType?: boolean): HeadersInit {
    const base = authHeaders();
    const h = new Headers(base);

    if (contentType) h.set("Content-Type", "application/json");
    if (authUser?.name) h.set("X-Actor", authUser.name);

    return h;
  }

  async function fetchWithAuth(input: RequestInfo | URL, init?: RequestInit) {
    const res = await fetch(input, init);
    if (res.status === 401) {
      redirectToLogin();
      throw new Error("Session expired. Please login again.");
    }
    return res;
  }

  async function load() {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetchWithAuth(`${API}/api/reorder`, {
        headers: makeHeaders(false),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ReorderItem[];
      setItems(data);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Failed to load";
      setErr(msg);
      showToast(msg, "error");
    } finally {
      setLoading(false);
    }
  }

  async function exportCsv() {
    try {
      const res = await fetchWithAuth(`${API}/api/reorder.csv`, {
        headers: makeHeaders(false),
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || `HTTP ${res.status}`);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);

      const a = document.createElement("a");
      a.href = url;
      a.download = "reorder.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();

      URL.revokeObjectURL(url);
      showToast("Export started.", "success");
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : "Export failed", "error");
    }
  }

  // ✅ Require login for this page
  useEffect(() => {
    const u = getUser();
    if (!u) {
      router.replace("/login");
      return;
    }
    setAuthUser(u);
  }, [router]);

  // Load after authUser is known (prevents instant 401 spam)
  useEffect(() => {
    if (!authUser) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser]);

  // normalize + compute fields so the UI works even if backend doesn’t send rop/target/suggested
  const computed = useMemo(() => {
    return items.map((x) => {
      const rop = Number.isFinite(Number(x.rop)) ? Number(x.rop) : computeROP(x);
      const target = Number.isFinite(Number(x.target_stock))
        ? Number(x.target_stock)
        : computeTarget(x, rop);

      const suggested = Number.isFinite(Number(x.suggested_reorder))
        ? Number(x.suggested_reorder)
        : Math.max(0, target - Number(x.quantity ?? 0));

      const status = computeStatus(x, rop);

      return { ...x, rop, target_stock: target, suggested_reorder: suggested, status };
    });
  }, [items]);

  const categories = useMemo(() => {
    const s = new Set<string>();
    for (const x of computed) s.add(cleanCategory(x.category));
    return ["ALL", ...Array.from(s).sort((a, b) => a.localeCompare(b))];
  }, [computed]);

  const shown = useMemo(() => {
    let out = [...computed];

    // Search (SKU, name, category, supplier)
    const q = search.trim().toLowerCase();
    if (q) {
      out = out.filter((x) => {
        const cat = cleanCategory(x.category).toLowerCase();
        const sup = cleanText(x.supplier, "").toLowerCase();
        return (
          x.sku.toLowerCase().includes(q) ||
          x.name.toLowerCase().includes(q) ||
          cat.includes(q) ||
          sup.includes(q)
        );
      });
    }

    // Category filter
    if (category !== "ALL") {
      out = out.filter((x) => cleanCategory(x.category) === category);
    }

    // View mode
    if (viewMode === "NEEDS_ORDER") {
      out = out.filter((x) => (x.suggested_reorder ?? 0) > 0);
    } else {
      // ATTENTION: Out + Low
      out = out.filter((x) => x.status === "OUT" || x.status === "LOW");
    }

    // Sort
    out.sort((a, b) => {
      const deficitA = Math.max(0, (a.rop ?? 0) - a.quantity);
      const deficitB = Math.max(0, (b.rop ?? 0) - b.quantity);

      if (sortMode === "SKU") return a.sku.localeCompare(b.sku);
      if (sortMode === "QTY_ASC") return a.quantity - b.quantity;
      if (sortMode === "ORDER_ASC") return (a.suggested_reorder ?? 0) - (b.suggested_reorder ?? 0);
      if (sortMode === "DEFICIT_DESC") return deficitB - deficitA;
      if (sortMode === "ROP_DESC") return (b.rop ?? 0) - (a.rop ?? 0);
      return (b.suggested_reorder ?? 0) - (a.suggested_reorder ?? 0); // ORDER_DESC
    });

    return out;
  }, [computed, search, category, viewMode, sortMode]);

  const totals = useMemo(() => {
    const skuCount = shown.length;
    const totalUnits = shown.reduce((sum, x) => sum + (x.suggested_reorder ?? 0), 0);
    return { skuCount, totalUnits };
  }, [shown]);

  const attentionCount = useMemo(
    () => computed.filter((x) => (x.suggested_reorder ?? 0) > 0).length,
    [computed],
  );

  const counts = useMemo(() => {
    const outCount = computed.filter((x) => x.status === "OUT").length;
    const low = computed.filter((x) => x.status === "LOW").length;
    const good = computed.filter((x) => x.status === "GOOD").length;
    return { out: outCount, low, good };
  }, [computed]);

  const [details, setDetails] = useState(false);
  function reset() {
    setSearch("");
    setCategory("ALL");
    setViewMode("NEEDS_ORDER");
    setSortMode("ORDER_DESC");
  }
  return (
    <div className="shell">
      <Sidebar
        purchasing={true}
        user={authUser}
        account={() => setAccountOpen(true)}
        logout={() => {
          clearAuth();
          router.replace("/login");
        }}
      />
      <main>
        <header className="heading">
          <div>
            <h1>Reorder list</h1>
            <p>Plan purchases based on demand, delivery times and safety stock.</p>
          </div>
          <div className="commands">
            <button onClick={load} disabled={loading} aria-label="Refresh" title="Refresh">
              <RefreshCw />
            </button>
            <button className="primary" onClick={exportCsv}>
              <Download /> Export CSV
            </button>
          </div>
        </header>
        {err && <p role="alert">{err}</p>}
        <StockSummary title="Stock on the reorder list" counts={counts}>
          <div>
            <h2>Suggested order</h2>
            <p>Across {totals.skuCount} listed products</p>
          </div>
          <strong>{totals.totalUnits.toLocaleString()} units</strong>
        </StockSummary>
        <section className="panel">
          <div className="tabs">
            <button aria-pressed={viewMode === "NEEDS_ORDER"} onClick={() => setViewMode("NEEDS_ORDER")}>
              Suggested orders <b>{attentionCount}</b>
            </button>
            <button aria-pressed={viewMode === "ATTENTION"} onClick={() => setViewMode("ATTENTION")}>
              Low or empty <b>{counts.low + counts.out}</b>
            </button>
          </div>
          <Filters
            reset={reset}
            category={category}
            categories={categories}
            onCategory={setCategory}
            search={search}
            onSearch={setSearch}
            expanded={details}
            toggle={() => setDetails(!details)}
          >
            <select
              aria-label="Sort"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
            >
              <option value="ORDER_DESC">Order now (high → low)</option>
              <option value="ORDER_ASC">Order now (low → high)</option>
              <option value="DEFICIT_DESC">Most urgent (below Reorder point)</option>
              <option value="Reorder point_DESC">Reorder point (high → low)</option>
              <option value="QTY_ASC">On hand (low → high)</option>
              <option value="SKU">SKU (A → Z)</option>
            </select>
          </Filters>
          {loading ? (
            <p className="p-8">Loading products…</p>
          ) : items.length === 0 ? (
            <EmptyState />
          ) : !shown.length ? (
            <NoMatchesState onReset={reset} />
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Category</th>
                    <th>Supplier</th>
                    <th>On hand</th>
                    <th>Order now</th>
                    <th title="Restock at or below this quantity">Reorder point</th>
                    {details && (
                      <>
                        <th>Lead time</th>
                        <th>Demand/day</th>
                        <th>Safety stock</th>
                        <th>Shortfall</th>
                        <th>Target</th>
                      </>
                    )}
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((x) => (
                    <tr key={x.id}>
                      <td>
                        <ProductName name={x.name} sku={x.sku} />
                      </td>
                      <td data-label="Category">{cleanCategory(x.category)}</td>
                      <td data-label="Supplier">{cleanText(x.supplier)}</td>
                      <td data-label="On hand">{x.quantity}</td>
                      <td data-label="Order now" className="order">
                        {x.suggested_reorder} units
                      </td>
                      <td data-label="Reorder point">{x.rop}</td>
                      {details && (
                        <>
                          <td data-label="Lead time">{x.lead_time_days ?? 0} days</td>
                          <td data-label="Demand/day">{x.avg_daily_demand ?? 0}</td>
                          <td data-label="Safety stock">{x.safety_stock ?? 0}</td>
                          <td data-label="Shortfall">{Math.max(0, x.rop - x.quantity)}</td>
                          <td data-label="Target">{x.target_stock}</td>
                        </>
                      )}
                      <td>
                        <Status value={x.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
      {/* Account modal */}
      {accountOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-6">
          <div className="absolute inset-0 bg-black/50" onClick={() => setAccountOpen(false)} />
          <div className="relative w-full max-w-md rounded-2xl bg-white border border-zinc-200 shadow-[0_30px_90px_rgba(0,0,0,0.28)] overflow-hidden">
            <div className="px-6 py-5 border-b border-zinc-200">
              <div className="text-xs font-medium text-zinc-500">Account</div>
              <div className="text-lg font-semibold text-zinc-900 mt-1">Signed in</div>
              <div className="mt-2 text-sm text-zinc-600">
                Your role determines which changes you can make.
              </div>
            </div>

            <div className="px-6 py-5 space-y-3">
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                <div className="text-xs text-zinc-500">Name</div>
                <div className="text-sm font-semibold text-zinc-900">{authUser?.name ?? "—"}</div>
              </div>
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                <div className="text-xs text-zinc-500">Role</div>
                <div className="text-sm font-semibold text-zinc-900">
                  {authUser?.role ?? "—"} {authUser?.role === "viewer" ? "(read-only)" : ""}
                </div>
              </div>
            </div>

            <div className="px-6 py-5 border-t border-zinc-200 flex justify-end gap-2">
              <button
                onClick={() => setAccountOpen(false)}
                className="rounded-xl px-4 py-2 text-sm font-medium bg-white border border-zinc-200 text-zinc-900 hover:shadow"
              >
                Close
              </button>
              <button
                onClick={() => {
                  clearAuth();
                  router.replace("/login");
                }}
                className="rounded-xl px-4 py-2 text-sm font-semibold bg-zinc-900 text-white hover:bg-zinc-800 transition"
              >
                Logout
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] w-full max-w-lg px-6">
          <div
            className={[
              "rounded-2xl border shadow-[0_20px_60px_rgba(0,0,0,0.18)] px-4 py-3 flex items-center justify-between gap-3",
              toast.variant === "error" ? "bg-rose-50 border-rose-200" : "bg-white border-zinc-200",
            ].join(" ")}
          >
            <div
              className={["text-sm", toast.variant === "error" ? "text-rose-800" : "text-zinc-800"].join(
                " ",
              )}
            >
              {toast.message}
            </div>
            <button
              onClick={() => setToast(null)}
              className="rounded-xl px-3 py-2 text-sm font-medium bg-white border border-zinc-200 text-zinc-900 hover:shadow"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
function EmptyState() {
  return (
    <div className="p-10">
      <div className="rounded-2xl border border-emerald-100 bg-emerald-50/40 p-8">
        <div className="text-lg font-semibold text-zinc-900">No reorder items yet</div>
        <div className="mt-2 text-sm text-zinc-600 max-w-[820px]">
          Once you add products (and set lead time, demand/day, safety stock), this page will compute what
          to order.
        </div>
        <div className="mt-5">
          <Link
            href="/"
            className="inline-flex items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold bg-zinc-900 text-white hover:bg-zinc-800 transition"
          >
            Go to Products
          </Link>
        </div>
      </div>
    </div>
  );
}

function NoMatchesState({ onReset }: { onReset: () => void }) {
  return (
    <div className="p-10">
      <div className="rounded-2xl border border-zinc-200 bg-white p-8">
        <div className="text-lg font-semibold text-zinc-900">Nothing matches</div>
        <div className="mt-2 text-sm text-zinc-600">Try changing filters or reset to defaults.</div>
        <div className="mt-5">
          <button
            onClick={onReset}
            className="rounded-xl px-4 py-2 text-sm font-semibold bg-zinc-900 text-white hover:bg-zinc-800 transition"
          >
            Reset filters
          </button>
        </div>
      </div>
    </div>
  );
}
