"use client";

import { Sidebar, ProductName, Status, StockSummary, Filters } from "@/app/workspace";
import { RefreshCw, Plus, History, Pencil, Trash2, ArrowRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { InputHTMLAttributes, ReactNode, Ref } from "react";

import { authHeaders, clearAuth, getToken, getUser, type AuthUser } from "@/lib/auth";

type Product = {
  id: string;
  sku: string;
  name: string;
  category?: string | null;
  supplier?: string | null;

  quantity: number;

  // New fields
  lead_time_days?: number | null;
  avg_daily_demand?: number | null;
  safety_stock?: number | null;

  // legacy / fallback backend field (we still send it for compatibility)
  low_stock_threshold: number;
};

type ProductCreate = {
  sku: string;
  name: string;
  category?: string;
  supplier?: string;

  quantity: number;

  lead_time_days: number;
  avg_daily_demand: number;
  safety_stock: number;

  // we still send this to backend (computed)
  low_stock_threshold: number;
};

type ProductEditDraft = {
  name: string;
  category: string;
  supplier: string;

  lead_time_days: number;
  avg_daily_demand: number;
  safety_stock: number;
};

type UIStatus = "GOOD" | "LOW" | "OUT";

type TableFilter = "ALL" | "ATTENTION" | "LOW" | "OUT" | "GOOD";
type SortMode = "ATTENTION" | "SKU" | "QTY_ASC" | "QTY_DESC";

type ToastVariant = "success" | "error";

type AuditLog = {
  id: number;
  action: string;
  product_id: number;
  sku: string;
  name: string;
  prev_quantity: number;
  new_quantity: number;
  delta: number;
  actor: string;
  ip?: string | null;
  created_at?: string | null;
};

const API = process.env.NEXT_PUBLIC_API_BASE_URL!;

/** ROP = demand * lead time + safety stock */
function calcROP(input: {
  lead_time_days?: number | null;
  avg_daily_demand?: number | null;
  safety_stock?: number | null;
}) {
  const lt = Number(input.lead_time_days ?? 0) || 0;
  const d = Number(input.avg_daily_demand ?? 0) || 0;
  const ss = Number(input.safety_stock ?? 0) || 0;
  const rop = d * lt + ss;
  return Math.max(0, Math.ceil(rop));
}

/** Use new formula if fields exist, else fallback to old low_stock_threshold */
function getReorderPoint(p: Product) {
  const hasNew =
    p.lead_time_days !== null &&
    p.lead_time_days !== undefined &&
    p.avg_daily_demand !== null &&
    p.avg_daily_demand !== undefined &&
    p.safety_stock !== null &&
    p.safety_stock !== undefined;

  return hasNew ? calcROP(p) : Number(p.low_stock_threshold ?? 0) || 0;
}

function getUIStatus(p: Product): UIStatus {
  const qty = Number(p.quantity ?? 0) || 0;
  const rop = getReorderPoint(p);

  if (qty === 0) return "OUT";
  if (qty <= rop) return "LOW";
  return "GOOD";
}

function statusRank(s: UIStatus) {
  if (s === "OUT") return 0;
  if (s === "LOW") return 1;
  return 2;
}

function prettyAction(action: string) {
  if (action === "stock_update") return "Stock update";
  if (action === "product_create") return "Product created";
  if (action === "product_update") return "Product updated";
  if (action === "product_delete") return "Product deleted";
  return action;
}

function fmtWhen(createdAt?: string | null) {
  if (!createdAt) return "—";
  try {
    const d = new Date(createdAt);
    if (Number.isNaN(d.getTime())) return createdAt;
    return d.toLocaleString();
  } catch {
    return createdAt;
  }
}

export default function Home() {
  const router = useRouter();

  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const canWrite = authUser?.role === "manager";

  const [items, setItems] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  // Account modal
  const [accountOpen, setAccountOpen] = useState(false);

  // History modal
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyProduct, setHistoryProduct] = useState<Product | null>(null);
  const [historyLogs, setHistoryLogs] = useState<AuditLog[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyErr, setHistoryErr] = useState<string | null>(null);

  // Add modal
  const [addOpen, setAddOpen] = useState(false);
  const skuInputRef = useRef<HTMLInputElement>(null);

  // Add form
  const [form, setForm] = useState<ProductCreate>({
    sku: "",
    name: "",
    category: "",
    supplier: "",
    quantity: 0,

    lead_time_days: 7,
    avg_daily_demand: 1,
    safety_stock: 5,

    low_stock_threshold: 10, // computed right before POST
  });

  // Row edit
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<ProductEditDraft>({
    name: "",
    category: "",
    supplier: "",

    lead_time_days: 7,
    avg_daily_demand: 1,
    safety_stock: 5,
  });
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  // Qty busy (for stepper)
  const [qtyBusyId, setQtyBusyId] = useState<string | null>(null);
  const [stepSize, setStepSize] = useState<number>(5);

  // Filters
  const [tableFilter, setTableFilter] = useState<TableFilter>("ALL");
  const [sortMode, setSortMode] = useState<SortMode>("ATTENTION");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");

  // Delete modal
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Toast with Undo + variants
  const [toast, setToast] = useState<null | {
    message: string;
    variant: ToastVariant;
    undo?: () => void;
  }>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  function showToast(message: string, variant: ToastVariant = "success", undo?: () => void) {
    setToast({ message, variant, undo });
  }

  function showError(e: unknown, fallback = "Something went wrong") {
    const msg = typeof e === "string" ? e : e instanceof Error ? e.message : fallback;
    showToast(msg, "error");
  }

  function redirectToLogin() {
    clearAuth();
    router.replace("/login");
  }

  function ensureManager() {
    if (!authUser) {
      redirectToLogin();
      return false;
    }
    if (authUser.role !== "manager") {
      showToast("Viewer account is read-only.", "error");
      return false;
    }
    return true;
  }

  // ✅ Auth headers (Authorization + optional X-Actor)
  function makeHeaders(contentType?: boolean): HeadersInit {
    const base = authHeaders();
    const h = new Headers(base);

    if (contentType) h.set("Content-Type", "application/json");
    if (authUser?.name) h.set("X-Actor", authUser.name);

    return h;
  }

  async function fetchWithAuth(input: RequestInfo | URL, init: RequestInit = {}) {
    // Force Authorization + X-Actor (never rely on callers to pass headers correctly)
    const merged = new Headers(init.headers);

    const authH = new Headers(makeHeaders(false));
    authH.forEach((v, k) => {
      if (!merged.has(k)) merged.set(k, v);
    });

    const res = await fetch(input, { ...init, headers: merged });

    if (res.status === 401) {
      redirectToLogin();
      throw new Error("Session expired. Please login again.");
    }
    return res;
  }

  function openAddModal() {
    if (!ensureManager()) return;
    setAddOpen(true);
    setTimeout(() => skuInputRef.current?.focus(), 80);
  }

  function closeAddModal() {
    setAddOpen(false);
  }

  async function load() {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetchWithAuth(`${API}/api/products`, {
        headers: makeHeaders(false),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Product[];
      setItems(data);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Failed to load");
      showError(e, "Failed to load");
    } finally {
      setLoading(false);
    }
  }

  async function addProduct() {
    try {
      if (!ensureManager()) return;

      if (!form.sku.trim() || !form.name.trim()) {
        showToast("SKU and Name are required.", "error");
        return;
      }

      const lead = Number(form.lead_time_days) || 0;
      const demand = Number(form.avg_daily_demand) || 0;
      const safety = Number(form.safety_stock) || 0;

      if (lead < 0 || demand < 0 || safety < 0 || Number(form.quantity) < 0) {
        showToast("Numbers must be 0 or higher.", "error");
        return;
      }

      const computedROP = calcROP({
        lead_time_days: lead,
        avg_daily_demand: demand,
        safety_stock: safety,
      });

      const payload: ProductCreate = {
        sku: form.sku.trim(),
        name: form.name.trim(),
        category: form.category?.trim() ? form.category.trim() : undefined,
        supplier: form.supplier?.trim() ? form.supplier.trim() : undefined,
        quantity: Number(form.quantity) || 0,

        lead_time_days: lead,
        avg_daily_demand: demand,
        safety_stock: safety,

        low_stock_threshold: computedROP,
      };

      const res = await fetchWithAuth(`${API}/api/products`, {
        method: "POST",
        headers: makeHeaders(true),
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg);
      }

      setForm({
        sku: "",
        name: "",
        category: "",
        supplier: "",
        quantity: 0,

        lead_time_days: 7,
        avg_daily_demand: 1,
        safety_stock: 5,

        low_stock_threshold: 10,
      });

      await load();
      showToast("Product added.", "success");
      closeAddModal();
    } catch (e: unknown) {
      showError(e, "Failed to add product");
    }
  }

  function startEdit(p: Product) {
    if (!ensureManager()) return;

    setEditingId(p.id);
    setEditDraft({
      name: p.name ?? "",
      category: p.category ?? "",
      supplier: p.supplier ?? "",

      lead_time_days: Number(p.lead_time_days ?? 7) || 0,
      avg_daily_demand: Number(p.avg_daily_demand ?? 1) || 0,
      safety_stock: Number(p.safety_stock ?? 5) || 0,
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setRowBusyId(null);
  }

  async function saveEdit(product: Product) {
    if (!ensureManager()) return;

    const name = editDraft.name.trim();
    const categoryTrim = editDraft.category.trim();
    const supplierTrim = editDraft.supplier.trim();

    const lead = Number(editDraft.lead_time_days) || 0;
    const demand = Number(editDraft.avg_daily_demand) || 0;
    const safety = Number(editDraft.safety_stock) || 0;

    if (!name) {
      showToast("Name cannot be empty.", "error");
      return;
    }
    if (lead < 0 || demand < 0 || safety < 0) {
      showToast("Numbers must be 0 or higher.", "error");
      return;
    }

    const computedROP = calcROP({
      lead_time_days: lead,
      avg_daily_demand: demand,
      safety_stock: safety,
    });

    setRowBusyId(product.id);

    try {
      const res = await fetchWithAuth(`${API}/api/products/${product.id}`, {
        method: "PATCH",
        headers: makeHeaders(true),
        body: JSON.stringify({
          name,
          category: categoryTrim ? categoryTrim : null,
          supplier: supplierTrim ? supplierTrim : null,

          lead_time_days: lead,
          avg_daily_demand: demand,
          safety_stock: safety,

          low_stock_threshold: computedROP,
        }),
      });

      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg);
      }

      const updated = (await res.json()) as Product;
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));

      setEditingId(null);
      setRowBusyId(null);
      showToast("Saved.", "success");
    } catch (e: unknown) {
      setRowBusyId(null);
      showError(e, "Failed to update product");
    }
  }

  async function patchStock(productId: string, nextQty: number) {
    if (nextQty < 0) nextQty = 0;

    const res = await fetchWithAuth(`${API}/api/products/${productId}/stock`, {
      method: "PATCH",
      headers: makeHeaders(true),
      body: JSON.stringify({ quantity: nextQty }),
    });

    if (!res.ok) {
      const msg = await res.text();
      throw new Error(msg);
    }

    return (await res.json()) as Product;
  }

  async function adjustQty(p: Product, delta: number) {
    if (!ensureManager()) return;

    const prevQty = p.quantity ?? 0;
    const next = Math.max(0, prevQty + delta);
    if (next === prevQty) return;

    setQtyBusyId(p.id);
    try {
      const updated = await patchStock(p.id, next);
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));

      showToast(`${p.name} updated to ${next}.`, "success", async () => {
        try {
          const undoed = await patchStock(p.id, prevQty);
          setItems((prev) => prev.map((x) => (x.id === undoed.id ? undoed : x)));
          showToast("Undone.", "success");
        } catch (e: unknown) {
          showError(e, "Undo failed.");
        }
      });
    } catch (e: unknown) {
      showError(e, "Failed to adjust quantity");
    } finally {
      setQtyBusyId(null);
    }
  }

  function requestDelete(p: Product) {
    if (!ensureManager()) return;
    setDeleteTarget(p);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    if (!ensureManager()) return;

    setDeleteBusy(true);
    try {
      const res = await fetchWithAuth(`${API}/api/products/${deleteTarget.id}`, {
        method: "DELETE",
        headers: makeHeaders(false),
      });

      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg);
      }

      setItems((prev) => prev.filter((x) => x.id !== deleteTarget.id));
      setDeleteTarget(null);
      setDeleteBusy(false);
      showToast("Deleted.", "success");
    } catch (e: unknown) {
      setDeleteBusy(false);
      showError(e, "Failed to delete product");
    }
  }

  async function openHistory(p: Product) {
    setHistoryProduct(p);
    setHistoryOpen(true);
    setHistoryLoading(true);
    setHistoryErr(null);
    setHistoryLogs([]);

    try {
      const res = await fetchWithAuth(
        `${API}/api/audit-logs?product_id=${encodeURIComponent(p.id)}&limit=100`,
        {
          headers: makeHeaders(false),
        },
      );
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as AuditLog[];
      setHistoryLogs(data);
    } catch (e: unknown) {
      setHistoryErr(e instanceof Error ? e.message : "Failed to load history");
    } finally {
      setHistoryLoading(false);
    }
  }

  function closeHistory() {
    setHistoryOpen(false);
    setHistoryProduct(null);
    setHistoryLogs([]);
    setHistoryErr(null);
    setHistoryLoading(false);
  }

  useEffect(() => {
    const u = getUser();
    const t = getToken();

    // You need BOTH user + token. Your screenshot shows localStorage empty => token missing.
    if (!u || !t) {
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

  // close add modal on ESC
  useEffect(() => {
    if (!addOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAddModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addOpen]);

  // close history modal on ESC
  useEffect(() => {
    if (!historyOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeHistory();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [historyOpen]);

  const categories = useMemo(() => {
    const s = new Set<string>();
    for (const p of items) s.add((p.category ?? "Uncategorized").trim());
    return ["ALL", ...Array.from(s).sort((a, b) => a.localeCompare(b))];
  }, [items]);

  const stats = useMemo(() => {
    const out = items.filter((p) => getUIStatus(p) === "OUT").length;
    const low = items.filter((p) => getUIStatus(p) === "LOW").length;
    const good = items.filter((p) => getUIStatus(p) === "GOOD").length;
    const totalQty = items.reduce((sum, p) => sum + (p.quantity ?? 0), 0);
    return { total: items.length, out, low, good, totalQty };
  }, [items]);

  const shownItems = useMemo(() => {
    let out = [...items];

    // search
    const q = search.trim().toLowerCase();
    if (q) {
      out = out.filter((p) => {
        const cat = (p.category ?? "Uncategorized").toLowerCase();
        const sup = (p.supplier ?? "").toLowerCase();
        return (
          p.sku.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          cat.includes(q) ||
          sup.includes(q)
        );
      });
    }

    // category filter
    if (categoryFilter !== "ALL") {
      out = out.filter((p) => (p.category ?? "Uncategorized").trim() === categoryFilter);
    }

    // table filter
    out = out.filter((p) => {
      const s = getUIStatus(p);
      if (tableFilter === "ALL") return true;
      if (tableFilter === "ATTENTION") return s === "OUT" || s === "LOW";
      if (tableFilter === "LOW") return s === "LOW";
      if (tableFilter === "OUT") return s === "OUT";
      return s === "GOOD";
    });

    // sort
    out.sort((a, b) => {
      if (sortMode === "SKU") return a.sku.localeCompare(b.sku);
      if (sortMode === "QTY_ASC") return (a.quantity ?? 0) - (b.quantity ?? 0);
      if (sortMode === "QTY_DESC") return (b.quantity ?? 0) - (a.quantity ?? 0);

      const sa = getUIStatus(a);
      const sb = getUIStatus(b);
      const r = statusRank(sa) - statusRank(sb);
      if (r !== 0) return r;

      const ropA = getReorderPoint(a);
      const ropB = getReorderPoint(b);
      const deficitA = Math.max(0, ropA - (a.quantity ?? 0));
      const deficitB = Math.max(0, ropB - (b.quantity ?? 0));
      return deficitB - deficitA;
    });

    return out;
  }, [items, search, categoryFilter, tableFilter, sortMode]);

  const [details, setDetails] = useState(false);
  function reset() {
    setSearch("");
    setCategoryFilter("ALL");
    setTableFilter("ALL");
    setSortMode("ATTENTION");
  }
  return (
    <div className="shell">
      <Sidebar
        purchasing={false}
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
            <h1>Inventory</h1>
            <p>Track stock levels and adjust quantities as supplies arrive or sell.</p>
          </div>
          <div className="commands">
            <button onClick={load} disabled={loading} aria-label="Refresh" title="Refresh">
              <RefreshCw />
            </button>
            <button
              className="primary"
              disabled={!canWrite}
              onClick={openAddModal}
              title={canWrite ? "Add product" : "Viewer is read-only"}
            >
              <Plus /> Add product
            </button>
          </div>
        </header>
        {err && <p role="alert">{err}</p>}
        <StockSummary counts={stats}>
          <div>
            <h2>
              {stats.out + stats.low} {stats.out + stats.low === 1 ? "product needs" : "products need"}{" "}
              attention
            </h2>
            <p>
              {stats.totalQty.toLocaleString()} units across {stats.total} products
            </p>
          </div>
          <Link href="/reorder">
            Review orders <ArrowRight />
          </Link>
        </StockSummary>
        <section className="panel">
          <div className="tabs">
            {(
              [
                ["ALL", "All products", stats.total],
                ["ATTENTION", "Needs attention", stats.out + stats.low],
                ["LOW", "Low stock", stats.low],
                ["OUT", "Out of stock", stats.out],
                ["GOOD", "In stock", stats.good],
              ] as const
            ).map(([id, title, count]) => (
              <button key={id} aria-pressed={id === tableFilter} onClick={() => setTableFilter(id)}>
                {title}
                <b>{count}</b>
              </button>
            ))}
            <label>
              Adjust by{" "}
              <select value={stepSize} onChange={(e) => setStepSize(Number(e.target.value))}>
                {[1, 5, 10].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          </div>
          <Filters
            reset={reset}
            category={categoryFilter}
            categories={categories}
            onCategory={setCategoryFilter}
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
              <option value="ATTENTION">Attention first</option>
              <option value="SKU">SKU (A → Z)</option>
              <option value="QTY_ASC">Qty (low → high)</option>
              <option value="QTY_DESC">Qty (high → low)</option>
            </select>
          </Filters>
          {loading ? (
            <p className="p-8">Loading products…</p>
          ) : items.length === 0 ? (
            <EmptyState onAdd={openAddModal} />
          ) : !shownItems.length ? (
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

                    <th title="Restock at or below this quantity">Reorder point</th>
                    {details && (
                      <>
                        <th>Lead time</th>
                        <th>Demand/day</th>
                        <th>Safety stock</th>
                        <th>Shortfall</th>
                      </>
                    )}
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shownItems.map((p) => {
                    const busy = rowBusyId === p.id || qtyBusyId === p.id;
                    const edit = editingId === p.id;
                    const point = edit ? calcROP(editDraft) : getReorderPoint(p);
                    function field(key: keyof typeof editDraft, label: string, numeric = false) {
                      return (
                        <input
                          aria-label={label}
                          type={numeric ? "number" : "text"}
                          min={numeric ? 0 : undefined}
                          step={key === "avg_daily_demand" ? 0.1 : 1}
                          value={editDraft[key]}
                          onChange={(e) => {
                            const value = e.target.value;
                            setEditDraft((d) => ({ ...d, [key]: numeric ? Number(value) : value }));
                          }}
                        />
                      );
                    }
                    return (
                      <tr key={p.id}>
                        <td>{edit ? field("name", "Name") : <ProductName name={p.name} sku={p.sku} />}</td>
                        <td data-label="Category">
                          {edit ? field("category", "Category") : p.category || "Uncategorized"}
                        </td>
                        <td data-label="Supplier">
                          {edit ? field("supplier", "Supplier") : p.supplier || "—"}
                        </td>
                        <td data-label="On hand">
                          <div className="step">
                            <button
                              disabled={busy || !canWrite || !p.quantity}
                              onClick={() => adjustQty(p, -stepSize)}
                              aria-label="Decrease stock"
                            >
                              −
                            </button>
                            {p.quantity}
                            <button
                              disabled={busy || !canWrite}
                              onClick={() => adjustQty(p, stepSize)}
                              aria-label="Increase stock"
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td data-label="Reorder point">{point}</td>
                        {details && (
                          <>
                            <td data-label="Lead time">
                              {edit
                                ? field("lead_time_days", "Lead time", true)
                                : (p.lead_time_days ?? 0) + " days"}
                            </td>
                            <td data-label="Demand/day">
                              {edit
                                ? field("avg_daily_demand", "Daily demand", true)
                                : (p.avg_daily_demand ?? 0)}
                            </td>
                            <td data-label="Safety stock">
                              {edit ? field("safety_stock", "Safety stock", true) : (p.safety_stock ?? 0)}
                            </td>
                            <td data-label="Shortfall">{Math.max(0, point - p.quantity)}</td>
                          </>
                        )}
                        <td>
                          <Status value={getUIStatus(p)} />
                        </td>
                        <td>
                          <div className="actions">
                            {edit ? (
                              <>
                                <button disabled={busy} onClick={() => saveEdit(p)}>
                                  Save
                                </button>
                                <button onClick={cancelEdit}>Cancel</button>
                              </>
                            ) : (
                              <>
                                <button
                                  title="View stock history"
                                  aria-label="History"
                                  onClick={() => openHistory(p)}
                                >
                                  <History />
                                </button>
                                {canWrite && (
                                  <>
                                    <button
                                      disabled={busy}
                                      title="Edit"
                                      aria-label="Edit"
                                      onClick={() => {
                                        setDetails(true);
                                        startEdit(p);
                                      }}
                                    >
                                      <Pencil />
                                    </button>
                                    <button
                                      disabled={busy}
                                      title="Delete"
                                      aria-label="Delete"
                                      onClick={() => requestDelete(p)}
                                    >
                                      <Trash2 />
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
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

      {/* History modal */}
      {historyOpen && historyProduct && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-6">
          <div className="absolute inset-0 bg-black/50" onClick={closeHistory} />
          <div className="relative w-full max-w-3xl rounded-2xl bg-white border border-zinc-200 shadow-[0_30px_90px_rgba(0,0,0,0.28)] overflow-hidden">
            <div className="px-6 py-5 border-b border-zinc-200 flex items-start justify-between gap-6">
              <div className="min-w-0">
                <div className="text-xs font-medium text-zinc-500">History</div>
                <div className="text-lg font-semibold text-zinc-900 mt-1 truncate">
                  {historyProduct.sku} — {historyProduct.name}
                </div>
                <div className="mt-2 text-sm text-zinc-600">Shows who changed stock and when.</div>
              </div>
              <button
                onClick={closeHistory}
                className="rounded-xl px-3 py-2 text-sm font-medium bg-white border border-zinc-200 text-zinc-900 hover:shadow"
              >
                Close
              </button>
            </div>

            <div className="px-6 py-6">
              {historyLoading ? (
                <div className="text-sm text-zinc-500">Loading history…</div>
              ) : historyErr ? (
                <div className="text-sm text-rose-700">Error: {historyErr}</div>
              ) : historyLogs.length === 0 ? (
                <div className="text-sm text-zinc-600">No history yet for this product.</div>
              ) : (
                <ol className="timeline">
                  {historyLogs.map((log) => (
                    <li key={log.id}>
                      <div>
                        <b>{prettyAction(log.action)}</b>
                        <small>
                          {log.actor || "System"} · {fmtWhen(log.created_at)}
                        </small>
                      </div>
                      <span>
                        {log.prev_quantity} → {log.new_quantity}
                      </span>
                      <b className={log.delta < 0 ? "text-rose-700" : "text-emerald-700"}>
                        {log.delta > 0 ? "+" : ""}
                        {log.delta}
                      </b>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="px-6 py-5 border-t border-zinc-200 flex items-center justify-between gap-3">
              <div className="text-xs text-zinc-500">Changes are shown newest first.</div>
              <button
                onClick={() => historyProduct && openHistory(historyProduct)}
                className="rounded-xl px-4 py-2 text-sm font-semibold bg-zinc-900 text-white hover:bg-zinc-800 transition"
              >
                Refresh history
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Product modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
          <div className="absolute inset-0 bg-black/50" onClick={closeAddModal} />
          <div className="relative w-full max-w-2xl rounded-2xl bg-white border border-emerald-100 shadow-[0_30px_90px_rgba(0,0,0,0.28)] overflow-hidden">
            <div className="px-6 py-5 border-b border-emerald-100 flex items-start justify-between gap-6">
              <div>
                <div className="text-xs font-medium text-zinc-500">Create</div>
                <div className="text-lg font-semibold text-zinc-900 mt-1">Add Product</div>
                <div className="mt-2 text-sm text-zinc-600">
                  Reorder point is your <span className="font-medium">safe minimum</span> while waiting for
                  delivery.
                </div>
              </div>

              <button
                onClick={closeAddModal}
                className="rounded-xl px-3 py-2 text-sm font-medium bg-white border border-zinc-200 text-zinc-900 hover:shadow"
              >
                Close
              </button>
            </div>

            <div className="px-6 py-6">
              <div className="grid grid-cols-12 gap-3 items-start">
                <Field className="col-span-12 md:col-span-4" label="SKU">
                  <LightInput
                    inputRef={skuInputRef}
                    placeholder="SKU-003"
                    value={form.sku}
                    onChange={(e) => setForm({ ...form, sku: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") addProduct();
                    }}
                  />
                </Field>

                <Field className="col-span-12 md:col-span-8" label="Name">
                  <LightInput
                    placeholder="e.g. Widget A"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") addProduct();
                    }}
                  />
                </Field>

                <Field className="col-span-12 md:col-span-6" label="Category (optional)">
                  <LightInput
                    placeholder="e.g. Widgets"
                    value={form.category ?? ""}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") addProduct();
                    }}
                  />
                </Field>

                <Field className="col-span-12 md:col-span-6" label="Supplier (optional)">
                  <LightInput
                    placeholder="e.g. ACME Co."
                    value={form.supplier ?? ""}
                    onChange={(e) => setForm({ ...form, supplier: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") addProduct();
                    }}
                  />
                </Field>

                <Field className="col-span-6 md:col-span-3" label="On hand">
                  <LightInput
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    value={form.quantity}
                    onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") addProduct();
                    }}
                    className="px-3 py-2 text-right"
                  />
                  <div className="mt-1 text-[11px] text-zinc-500">Current stock</div>
                </Field>

                <Field className="col-span-6 md:col-span-3" label="Lead time (days)">
                  <LightInput
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    value={form.lead_time_days}
                    onChange={(e) => setForm({ ...form, lead_time_days: Number(e.target.value) })}
                    className="px-3 py-2 text-right"
                  />
                  <div className="mt-1 text-[11px] text-zinc-500">Days to arrive</div>
                </Field>

                <Field className="col-span-6 md:col-span-3" label="Demand/day">
                  <LightInput
                    type="number"
                    min={0}
                    step={0.1}
                    inputMode="decimal"
                    value={form.avg_daily_demand}
                    onChange={(e) => setForm({ ...form, avg_daily_demand: Number(e.target.value) })}
                    className="px-3 py-2 text-right"
                  />
                  <div className="mt-1 text-[11px] text-zinc-500">Avg used per day</div>
                </Field>

                <Field className="col-span-6 md:col-span-3" label="Safety stock">
                  <LightInput
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    value={form.safety_stock}
                    onChange={(e) => setForm({ ...form, safety_stock: Number(e.target.value) })}
                    className="px-3 py-2 text-right"
                  />
                  <div className="mt-1 text-[11px] text-zinc-500">Extra buffer</div>
                </Field>

                <div className="col-span-12">
                  <div className="mt-1 rounded-2xl border border-emerald-100 bg-emerald-50/40 px-4 py-3 text-sm text-zinc-700">
                    Reorder point (auto):{" "}
                    <span className="font-semibold text-zinc-900 tabular-nums">{calcROP(form)}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-6 py-5 border-t border-emerald-100 flex justify-end gap-2">
              <button
                onClick={closeAddModal}
                className="rounded-xl px-4 py-2 text-sm font-medium bg-white border border-zinc-200 text-zinc-900 hover:shadow"
              >
                Cancel
              </button>
              <button
                onClick={addProduct}
                className="rounded-xl px-4 py-2 text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition"
              >
                Add product
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
          <div
            className="absolute inset-0 bg-black/50"
            onClick={() => (!deleteBusy ? setDeleteTarget(null) : null)}
          />
          <div className="relative w-full max-w-md rounded-2xl bg-white border border-emerald-100 shadow-[0_30px_80px_rgba(0,0,0,0.25)] overflow-hidden">
            <div className="px-6 py-5 border-b border-emerald-100">
              <div className="text-xs font-medium text-zinc-500">Confirm</div>
              <div className="text-lg font-semibold text-zinc-900 mt-1">Delete product?</div>
            </div>

            <div className="px-6 py-5 text-sm text-zinc-700">
              You’re about to delete:
              <div className="mt-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                <div className="font-mono text-zinc-900">{deleteTarget.sku}</div>
                <div className="text-zinc-700">{deleteTarget.name}</div>
              </div>
              <div className="mt-3 text-xs text-zinc-500">This will remove it from your active list.</div>
            </div>

            <div className="px-6 py-5 border-t border-emerald-100 flex justify-end gap-2">
              <button
                disabled={deleteBusy}
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl px-4 py-2 text-sm font-medium bg-white border border-zinc-200 text-zinc-900 hover:shadow disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                disabled={deleteBusy}
                onClick={confirmDelete}
                className="rounded-xl px-4 py-2 text-sm font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {deleteBusy ? "Deleting..." : "Delete"}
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

            <div className="flex items-center gap-2">
              {toast.undo && (
                <button
                  onClick={() => {
                    const fn = toast.undo;
                    setToast(null);
                    fn?.();
                  }}
                  className="rounded-xl px-3 py-2 text-sm font-semibold bg-zinc-900 text-white hover:bg-zinc-800"
                >
                  Undo
                </button>
              )}
              <button
                onClick={() => setToast(null)}
                className="rounded-xl px-3 py-2 text-sm font-medium bg-white border border-zinc-200 text-zinc-900 hover:shadow"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
function Field({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <div className="h-4 leading-4 text-[11px] font-medium text-zinc-600 mb-1 truncate">{label}</div>
      {children}
    </div>
  );
}

function LightInput({
  className = "",
  inputRef,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & {
  className?: string;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <input
      ref={inputRef}
      {...rest}
      className={[
        "w-full rounded-xl px-4 py-3 text-sm text-zinc-900",
        "bg-white border border-zinc-200 shadow-sm",
        "outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/15 transition",
        className,
      ].join(" ")}
    />
  );
}

function EmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="p-10">
      <div className="rounded-2xl border border-emerald-100 bg-emerald-50/40 p-8">
        <div className="text-lg font-semibold text-zinc-900">No products yet</div>
        <div className="mt-2 text-sm text-zinc-600 max-w-[720px]">
          Add your first product to start tracking stock. You can always edit supplier, lead time, demand,
          and safety stock later.
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            onClick={onAdd}
            className="rounded-xl px-4 py-2 text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition"
          >
            + Add product
          </button>
        </div>
      </div>
    </div>
  );
}

function NoMatchesState({ onReset }: { onReset: () => void }) {
  return (
    <div className="p-10">
      <div className="rounded-2xl border border-zinc-200 bg-white p-8">
        <div className="text-lg font-semibold text-zinc-900">No matches</div>
        <div className="mt-2 text-sm text-zinc-600">Try adjusting your search, category, or filters.</div>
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
