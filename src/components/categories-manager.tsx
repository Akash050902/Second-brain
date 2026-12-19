"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  FolderTree,
  Sparkles,
  Check,
  Plus,
  Trash2,
  Tags,
  UserCheck,
  AlertCircle,
  Pencil,
} from "lucide-react";
import type {
  AuthorRuleWithCategory,
  CategoryWithCount,
  ClassificationSummary,
} from "@/lib/categories/service";

interface DraftSubcategory {
  name: string;
  description: string;
  user_edited?: boolean;
}

interface DraftTopCategory {
  name: string;
  description: string;
  user_edited?: boolean;
  subcategories: DraftSubcategory[];
}

export function CategoriesManager({
  initialCategories,
  initialRules,
  analyzedCount,
  organizedCount,
  onSelectCategory,
  onChanged,
}: {
  initialCategories: CategoryWithCount[];
  initialRules: AuthorRuleWithCategory[];
  analyzedCount: number;
  organizedCount: number;
  onSelectCategory?: (categoryId: string) => void;
  onChanged?: () => void | Promise<void>;
}) {
  const router = useRouter();
  const [categories, setCategories] =
    useState<CategoryWithCount[]>(initialCategories);
  const [rules, setRules] = useState<AuthorRuleWithCategory[]>(initialRules);
  const [draft, setDraft] = useState<DraftTopCategory[] | null>(null);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [classifyResult, setClassifyResult] =
    useState<ClassificationSummary | null>(null);

  // Add approved category form
  const [newCatName, setNewCatName] = useState("");
  const [newCatParent, setNewCatParent] = useState<string>("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editParentId, setEditParentId] = useState<string>("");

  useEffect(() => {
    let active = true;
    async function syncLatest() {
      const [catsRes, rulesRes] = await Promise.all([
        fetch("/api/categories", { cache: "no-store" }),
        fetch("/api/category-rules", { cache: "no-store" }),
      ]);
      if (!active) return;
      if (catsRes.ok) {
        const json = (await catsRes.json()) as {
          categories: CategoryWithCount[];
        };
        setCategories(json.categories);
      }
      if (rulesRes.ok) {
        const json = (await rulesRes.json()) as {
          rules: AuthorRuleWithCategory[];
        };
        setRules(json.rules);
      }
    }
    void syncLatest();
    return () => {
      active = false;
    };
  }, []);

  async function reloadAll() {
    const [catsRes, rulesRes] = await Promise.all([
      fetch("/api/categories", { cache: "no-store" }),
      fetch("/api/category-rules", { cache: "no-store" }),
    ]);
    if (catsRes.ok) {
      const json = (await catsRes.json()) as { categories: CategoryWithCount[] };
      setCategories(json.categories);
    }
    if (rulesRes.ok) {
      const json = (await rulesRes.json()) as { rules: AuthorRuleWithCategory[] };
      setRules(json.rules);
    }
    await onChanged?.();
  }

  async function handlePropose() {
    setBusy("propose");
    setError(null);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/categories/propose", { method: "POST" });
      const json = (await res.json()) as {
        sampleSize?: number;
        proposal?: { categories: DraftTopCategory[] };
        modelUsed?: string;
        error?: string;
      };
      if (!res.ok || !json.proposal) {
        setError(json.error ?? "Failed to propose categories.");
        return;
      }
      setDraft(json.proposal.categories);
      setStatusBanner(
        `Generated draft hierarchy from ${json.sampleSize} analyzed post(s) using ${json.modelUsed}. Review and edit below before approving.`
      );
    } catch {
      setError("Network error while proposing categories.");
    } finally {
      setBusy(null);
    }
  }

  async function handleApproveDraft() {
    if (!draft || draft.length === 0) return;
    setBusy("approve");
    setError(null);
    try {
      const res = await fetch("/api/categories/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categories: draft, replaceExisting }),
      });
      const json = (await res.json()) as {
        created?: number;
        categories?: CategoryWithCount[];
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Failed to approve hierarchy.");
        return;
      }
      setDraft(null);
      if (json.categories) setCategories(json.categories);
      setStatusBanner(
        `Approved category hierarchy (${json.created ?? 0} new categories saved).`
      );
      await onChanged?.();
      router.refresh();
    } catch {
      setError("Network error while approving hierarchy.");
    } finally {
      setBusy(null);
    }
  }

  async function handleClassify(includeAlreadyOrganized: boolean) {
    setBusy(includeAlreadyOrganized ? "reclassify" : "classify");
    setError(null);
    setClassifyResult(null);
    try {
      const res = await fetch("/api/categories/classify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ includeAlreadyOrganized }),
      });
      const json = (await res.json()) as ClassificationSummary & {
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Classification failed.");
        return;
      }
      setClassifyResult(json);
      await reloadAll();
      router.refresh();
    } catch {
      setError("Network error while classifying posts.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAddCategory(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setBusy("addCat");
    setError(null);
    try {
      const res = await fetch("/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newCatName.trim(),
          parent_id: newCatParent || null,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Failed to add category.");
        return;
      }
      setNewCatName("");
      setNewCatParent("");
      await reloadAll();
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveEdit(id: string) {
    if (!editName.trim()) return;
    setBusy(`edit:${id}`);
    setError(null);
    try {
      const res = await fetch(`/api/categories/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          parent_id: editParentId || null,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Failed to update category.");
        return;
      }
      setEditingId(null);
      await reloadAll();
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteCategory(id: string) {
    setBusy(`del:${id}`);
    setError(null);
    try {
      const res = await fetch(`/api/categories/${id}`, { method: "DELETE" });
      if (res.ok) {
        await reloadAll();
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteRule(id: string) {
    setBusy(`rule:${id}`);
    setError(null);
    try {
      const res = await fetch(`/api/category-rules/${id}`, { method: "DELETE" });
      if (res.ok) {
        await reloadAll();
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  const topCategories = categories.filter((c) => !c.parent_id);
  const childrenOf = (parentId: string) =>
    categories.filter((c) => c.parent_id === parentId);

  return (
    <div className="space-y-6">
      {/* Action Header */}
      <div className="rounded-xl border border-zinc-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-zinc-100">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-900 text-white">
              <FolderTree className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">
                AI Category Proposal &amp; Post Classification
              </h2>
              <p className="text-xs text-zinc-500">
                {analyzedCount} analyzed awaiting classification · {organizedCount}{" "}
                organized · {categories.length} approved categories
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handlePropose}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {busy === "propose"
                  ? "Proposing Tree..."
                  : "Propose Categories from Content"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleClassify(false)}
              disabled={busy !== null || categories.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
            >
              <Tags className="h-3.5 w-3.5" />
              <span>
                {busy === "classify"
                  ? "Classifying..."
                  : "Classify Analyzed Posts"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleClassify(true)}
              disabled={busy !== null || categories.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
            >
              <span>
                {busy === "reclassify"
                  ? "Re-classifying..."
                  : "Re-classify All (Keep Manual)"}
              </span>
            </button>
          </div>
        </div>

        {statusBanner ? (
          <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-900">
            {statusBanner}
          </div>
        ) : null}

        {classifyResult ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
            <div className="font-semibold">
              Classification Complete ({classifyResult.total} post(s)):{" "}
              {classifyResult.assignedByAI} classified by AI ·{" "}
              {classifyResult.assignedByRule} by author rule ·{" "}
              {classifyResult.preservedManual} manual preserved ·{" "}
              {classifyResult.failed} failed
            </div>
            <div className="mt-1 font-mono text-[11px] text-emerald-800">
              Estimated classification cost: $
              {classifyResult.estimatedCostUsd.toFixed(6)}
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        ) : null}
      </div>

      {/* Draft Proposal Approval Editor */}
      {draft ? (
        <div className="rounded-xl border-2 border-amber-300 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-zinc-100">
            <div>
              <span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 mb-1">
                Unapproved Draft Proposal
              </span>
              <h3 className="text-sm font-semibold text-zinc-900">
                Review &amp; Edit Proposed Hierarchy
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) => [
                    ...(prev ?? []),
                    {
                      name: "New Category",
                      description: "",
                      user_edited: true,
                      subcategories: [],
                    },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Category</span>
              </button>

              <button
                type="button"
                onClick={handleApproveDraft}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                <span>
                  {busy === "approve"
                    ? "Approving..."
                    : "Approve & Save Hierarchy"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs text-zinc-600 hover:bg-zinc-50 cursor-pointer"
              >
                Discard
              </button>
            </div>
          </div>

          {categories.length > 0 ? (
            <label className="inline-flex items-center gap-2 text-xs text-zinc-600 cursor-pointer">
              <input
                type="checkbox"
                checked={replaceExisting}
                onChange={(e) => setReplaceExisting(e.target.checked)}
              />
              <span>
                Replace existing approved categories before saving (unchecked =
                merge)
              </span>
            </label>
          ) : null}

          <div className="space-y-4">
            {draft.map((cat, pIdx) => (
              <div
                key={pIdx}
                className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={cat.name}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraft((prev) =>
                        prev!.map((item, idx) =>
                          idx === pIdx
                            ? { ...item, name: val, user_edited: true }
                            : item
                        )
                      );
                    }}
                    className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-base sm:text-xs font-semibold text-zinc-900 w-full sm:w-52"
                  />
                  <input
                    type="text"
                    value={cat.description}
                    placeholder="Description..."
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraft((prev) =>
                        prev!.map((item, idx) =>
                          idx === pIdx
                            ? { ...item, description: val, user_edited: true }
                            : item
                        )
                      );
                    }}
                    className="w-full sm:flex-1 sm:min-w-[180px] rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-base sm:text-xs text-zinc-700"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) =>
                        prev!.map((item, idx) =>
                          idx === pIdx
                            ? {
                                ...item,
                                subcategories: [
                                  ...item.subcategories,
                                  {
                                    name: "New Subcategory",
                                    description: "",
                                    user_edited: true,
                                  },
                                ],
                              }
                            : item
                        )
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Subcategory</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => prev!.filter((_, idx) => idx !== pIdx))
                    }
                    aria-label="Remove category"
                    className="rounded-md p-1.5 text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {cat.subcategories.length > 0 ? (
                  <div className="pl-5 space-y-2 border-l-2 border-zinc-200">
                    {cat.subcategories.map((sub, sIdx) => (
                      <div
                        key={sIdx}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <input
                          type="text"
                          value={sub.name}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraft((prev) =>
                              prev!.map((item, idx) =>
                                idx === pIdx
                                  ? {
                                      ...item,
                                      subcategories: item.subcategories.map(
                                        (s, si) =>
                                          si === sIdx
                                            ? {
                                                ...s,
                                                name: val,
                                                user_edited: true,
                                              }
                                            : s
                                      ),
                                    }
                                  : item
                              )
                            );
                          }}
                          className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-base sm:text-xs text-zinc-900 w-full sm:w-44"
                        />
                        <input
                          type="text"
                          value={sub.description}
                          placeholder="Description..."
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraft((prev) =>
                              prev!.map((item, idx) =>
                                idx === pIdx
                                  ? {
                                      ...item,
                                      subcategories: item.subcategories.map(
                                        (s, si) =>
                                          si === sIdx
                                            ? {
                                                ...s,
                                                description: val,
                                                user_edited: true,
                                              }
                                            : s
                                      ),
                                    }
                                  : item
                              )
                            );
                          }}
                          className="w-full sm:flex-1 sm:min-w-[160px] rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-base sm:text-xs text-zinc-600"
                        />
                        <select
                          value={String(pIdx)}
                          onChange={(e) => {
                            const targetPIdx = Number(e.target.value);
                            if (targetPIdx === pIdx) return;
                            setDraft((prev) => {
                              const moving = prev![pIdx]!.subcategories[sIdx]!;
                              return prev!.map((item, idx) => {
                                if (idx === pIdx) {
                                  return {
                                    ...item,
                                    subcategories: item.subcategories.filter(
                                      (_, si) => si !== sIdx
                                    ),
                                  };
                                }
                                if (idx === targetPIdx) {
                                  return {
                                    ...item,
                                    subcategories: [
                                      ...item.subcategories,
                                      { ...moving, user_edited: true },
                                    ],
                                  };
                                }
                                return item;
                              });
                            });
                          }}
                          title="Move to another parent category"
                          className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] text-zinc-600"
                        >
                          {draft.map((opt, optIdx) => (
                            <option key={optIdx} value={String(optIdx)}>
                              Parent: {opt.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((prev) =>
                              prev!.map((item, idx) =>
                                idx === pIdx
                                  ? {
                                      ...item,
                                      subcategories: item.subcategories.filter(
                                        (_, si) => si !== sIdx
                                      ),
                                    }
                                  : item
                              )
                            )
                          }
                          aria-label="Remove subcategory"
                          className="rounded-md p-1 text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Approved Categories Tree */}
      <div className="rounded-xl border border-zinc-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-zinc-100">
          <div>
            <h3 className="text-sm font-semibold text-zinc-900">
              Approved Category Hierarchy
            </h3>
            <p className="text-xs text-zinc-500">
              Add, rename, re-parent, or remove categories at any time.
            </p>
          </div>

          <form onSubmit={handleAddCategory} className="flex flex-wrap gap-2">
            <input
              type="text"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="New category name"
              className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs text-zinc-900"
            />
            <select
              value={newCatParent}
              onChange={(e) => setNewCatParent(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-700"
            >
              <option value="">Top-level category</option>
              {topCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  Subcategory of: {c.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={busy !== null || !newCatName.trim()}
              className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add</span>
            </button>
          </form>
        </div>

        {categories.length === 0 ? (
          <p className="py-6 text-center text-xs text-zinc-500">
            No approved categories yet. Click &ldquo;Propose Categories from
            Content&rdquo; above or add your own manually.
          </p>
        ) : (
          <div className="space-y-3">
            {topCategories.map((cat) => {
              const subs = childrenOf(cat.id);
              return (
                <div
                  key={cat.id}
                  className="rounded-lg border border-zinc-200 p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {editingId === cat.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="rounded border border-zinc-300 px-2 py-1 text-xs"
                        />
                        <select
                          value={editParentId}
                          onChange={(e) => setEditParentId(e.target.value)}
                          className="rounded border border-zinc-300 bg-white px-2 py-1 text-xs"
                        >
                          <option value="">Top-level</option>
                          {topCategories
                            .filter((c) => c.id !== cat.id)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                Parent: {c.name}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(cat.id)}
                          className="rounded bg-zinc-900 px-2.5 py-1 text-[11px] text-white cursor-pointer"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded border border-zinc-200 px-2 py-1 text-[11px] text-zinc-600 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 min-w-0">
                        {onSelectCategory ? (
                          <button
                            type="button"
                            onClick={() => onSelectCategory(cat.id)}
                            className="group/cat inline-flex items-center gap-2 text-left cursor-pointer"
                          >
                            <span className="text-xs font-semibold text-zinc-900 group-hover/cat:underline underline-offset-2">
                              {cat.name}
                            </span>
                            <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] text-zinc-600">
                              {cat.post_count}
                            </span>
                            <span className="text-[10px] font-medium text-indigo-600 opacity-0 group-hover/cat:opacity-100 transition">
                              View items →
                            </span>
                          </button>
                        ) : (
                          <>
                            <span className="text-xs font-semibold text-zinc-900">
                              {cat.name}
                            </span>
                            <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] text-zinc-600">
                              {cat.post_count}
                            </span>
                          </>
                        )}
                        {cat.description ? (
                          <span className="text-[11px] text-zinc-500 truncate">
                            — {cat.description}
                          </span>
                        ) : null}
                      </div>
                    )}

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(cat.id);
                          setEditName(cat.name);
                          setEditParentId(cat.parent_id ?? "");
                        }}
                        aria-label={`Edit ${cat.name}`}
                        className="rounded p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCategory(cat.id)}
                        aria-label={`Delete ${cat.name}`}
                        className="rounded p-1 text-red-500 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {subs.length > 0 ? (
                    <div className="pl-4 border-l-2 border-zinc-100 space-y-1.5">
                      {subs.map((sub) => (
                        <div
                          key={sub.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          {editingId === sub.id ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                className="rounded border border-zinc-300 px-2 py-1 text-xs"
                              />
                              <select
                                value={editParentId}
                                onChange={(e) => setEditParentId(e.target.value)}
                                className="rounded border border-zinc-300 bg-white px-2 py-1 text-xs"
                              >
                                <option value="">Promote to top-level</option>
                                {topCategories.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    Parent: {c.name}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => handleSaveEdit(sub.id)}
                                className="rounded bg-zinc-900 px-2.5 py-1 text-[11px] text-white cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="rounded border border-zinc-200 px-2 py-1 text-[11px] text-zinc-600 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              {onSelectCategory ? (
                                <button
                                  type="button"
                                  onClick={() => onSelectCategory(sub.id)}
                                  className="group/sub inline-flex items-center gap-2 text-left cursor-pointer"
                                >
                                  <span className="text-zinc-800 group-hover/sub:text-zinc-950 group-hover/sub:underline underline-offset-2">
                                    {sub.name}
                                  </span>
                                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] text-zinc-600">
                                    {sub.post_count}
                                  </span>
                                  <span className="text-[10px] font-medium text-indigo-600 opacity-0 group-hover/sub:opacity-100 transition">
                                    View →
                                  </span>
                                </button>
                              ) : (
                                <>
                                  <span className="text-zinc-800">{sub.name}</span>
                                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] text-zinc-600">
                                    {sub.post_count}
                                  </span>
                                </>
                              )}
                            </div>
                          )}

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(sub.id);
                                setEditName(sub.name);
                                setEditParentId(sub.parent_id ?? "");
                              }}
                              aria-label={`Edit ${sub.name}`}
                              className="rounded p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCategory(sub.id)}
                              aria-label={`Delete ${sub.name}`}
                              className="rounded p-1 text-red-500 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Author Rules */}
      <div className="rounded-xl border border-zinc-200 bg-white p-6 space-y-3">
        <div className="flex items-center gap-2">
          <UserCheck className="h-4 w-4 text-zinc-700" />
          <h3 className="text-sm font-semibold text-zinc-900">
            Author Auto-Organisation Rules ({rules.length})
          </h3>
        </div>
        <p className="text-xs text-zinc-500">
          When you manually move 3 or more posts from the same author into a
          category, you&apos;ll be offered an automatic rule. Rules always take
          precedence over AI classification (while manual edits always take top
          precedence).
        </p>

        {rules.length === 0 ? (
          <p className="text-xs text-zinc-400 py-2">
            No author rules created yet.
          </p>
        ) : (
          <ul className="divide-y divide-zinc-100 border border-zinc-200 rounded-lg">
            {rules.map((r) => (
              <li
                key={r.id}
                className="flex items-center justify-between px-4 py-2.5 text-xs"
              >
                <div>
                  <span className="font-mono text-zinc-900">
                    @{r.match_value}
                  </span>
                  <span className="text-zinc-400 mx-2">→</span>
                  <span className="font-medium text-zinc-800">
                    {r.category_name}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteRule(r.id)}
                  aria-label="Delete rule"
                  className="rounded p-1 text-red-500 hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
