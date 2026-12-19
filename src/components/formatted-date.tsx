"use client";

import { useSyncExternalStore } from "react";

const emptySubscribe = () => () => {};

function formatDeterministicUtc(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function FormattedDate({ value }: { value: string }) {
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  if (!isClient) {
    return <span suppressHydrationWarning>{formatDeterministicUtc(value)}</span>;
  }

  return <span>{new Date(value).toLocaleString()}</span>;
}
