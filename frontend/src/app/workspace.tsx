import Link from "next/link";
import {
  Boxes,
  ClipboardList,
  LogOut,
  Layers,
  ChevronDown,
  UserRound,
  Search,
  RotateCcw,
  Coffee,
  Milk,
  Package,
  Leaf,
  SlidersHorizontal,
} from "lucide-react";
import type { AuthUser } from "@/lib/auth";
import type { ReactNode } from "react";

export function Logo() {
  return (
    <span className="logo">
      <Layers size={30} strokeWidth={2.4} />
      SupplySense
    </span>
  );
}

export function Stacks() {
  return (
    <svg className="stacks" viewBox="0 0 460 315" aria-hidden="true">
      <defs>
        <g id="carton" stroke="#103e33" strokeWidth="1.4" strokeLinejoin="round">
          <path d="M0 35 65 0 130 35 65 70Z" fill="currentColor" />
          <path d="M0 35 65 70V144L0 109Z" fill="currentColor" />
          <path d="M65 70 130 35V109L65 144Z" fill="currentColor" />
          <path d="M65 70 130 35V109L65 144Z" fill="#052f2880" />
          <path d="m25 21 65 35v22l14-7V49L39 14Z" fill="#fff9" />
          <path d="m11 80 24 13v11L11 91Z" fill="#fff" />
        </g>
      </defs>
      <path d="M0 183 210 70 460 204 250 315Z" fill="#082f28" opacity=".4" />
      <use href="#carton" x="152" y="61" color="#c2eed5" />
      <use href="#carton" x="78" y="101" color="#7fc7a9" />
      <use href="#carton" x="227" y="101" color="#faf1ce" />
      <use href="#carton" x="152" y="142" color="#d6f48e" />
      <use href="#carton" x="152" y="61" color="#94cdb6" />
      <use href="#carton" x="227" y="20" color="#d6f48e" />
    </svg>
  );
}

export function Sidebar({
  user,
  account,
  logout,
  purchasing = false,
}: {
  user: AuthUser | null;
  account: () => void;
  logout: () => void;
  purchasing?: boolean;
}) {
  return (
    <aside className="rail">
      <Logo />
      <nav aria-label="Workspace">
        <Link href="/" aria-current={purchasing ? undefined : "page"}>
          <Boxes />
          Inventory
        </Link>
        <Link href="/reorder" aria-current={purchasing ? "page" : undefined}>
          <ClipboardList />
          Reorder list
        </Link>
      </nav>
      <div className="railfoot">
        <Stacks />
        <button onClick={account} aria-label="Account">
          <UserRound />
          <span>
            {user?.name}
            <small>{user?.role}</small>
          </span>
          <ChevronDown size={15} />
        </button>
        <button onClick={logout} aria-label="Sign out">
          <LogOut />
          <span>Sign out</span>
        </button>
      </div>
    </aside>
  );
}

export function StockSummary({
  counts,
  children,
  title = "Stock levels",
}: {
  title?: string;
  counts: { good: number; low: number; out: number };
  children: ReactNode;
}) {
  const values = [counts.good, counts.low, counts.out];
  const total = values.reduce((a, b) => a + b, 0);
  return (
    <div className="summary">
      <div>
        <h2>{title}</h2>
        <div className="segments" aria-hidden="true">
          {values.map((n, i) => (n > 0 ? <span key={i} style={{ flex: n }} /> : null))}
        </div>
        <div className="legend">
          {["In stock", "Low stock", "Out of stock"].map((label, i) => (
            <span key={label}>
              {label} <b>{values[i]}</b>
            </span>
          ))}
        </div>
      </div>
      <div className="focus">{total ? children : "No products yet"}</div>
    </div>
  );
}

export function Filters({
  search,
  onSearch,
  category,
  onCategory,
  categories,
  reset,
  children,
  expanded,
  toggle,
}: {
  search: string;
  onSearch: (v: string) => void;
  category: string;
  onCategory: (v: string) => void;
  categories: string[];
  reset: () => void;
  children: ReactNode;
  expanded: boolean;
  toggle: () => void;
}) {
  return (
    <div className="tools">
      <label>
        <Search size={17} />
        <input
          type="search"
          aria-label="Search inventory"
          placeholder="Search products, SKUs or suppliers"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
        />
      </label>
      <select aria-label="Category" value={category} onChange={(e) => onCategory(e.target.value)}>
        {categories.map((c) => (
          <option value={c} key={c}>
            {c === "ALL" ? "All categories" : c}
          </option>
        ))}
      </select>
      {children}
      <button
        onClick={toggle}
        aria-pressed={expanded}
        title="Show lead time, daily demand and safety stock"
      >
        <SlidersHorizontal />
        Planning details
      </button>
      <button onClick={reset} aria-label="Reset filters" title="Reset filters">
        <RotateCcw />
      </button>
    </div>
  );
}

export function ProductName({ name, sku }: { name: string; sku: string }) {
  const Icon = /coffee|roast|blend|beans|origin/i.test(name)
    ? Coffee
    : /milk|cream/i.test(name)
      ? Milk
      : /syrup|cocoa/i.test(name)
        ? Leaf
        : Package;
  return (
    <div className="product">
      <Icon />
      <div>
        <b>{name}</b>
        <small>{sku}</small>
      </div>
    </div>
  );
}

export function Status({ value }: { value: string }) {
  return (
    <span className={"badge " + value}>
      {value === "GOOD" ? "In stock" : value === "LOW" ? "Low stock" : "Out of stock"}
    </span>
  );
}
