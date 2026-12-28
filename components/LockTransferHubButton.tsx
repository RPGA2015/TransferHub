"use client";
import { useState } from "react";
export default function LockTransferHubButton() {
  const [locking, setLocking] = useState(false);
async function handleLock() {
  setLocking(true);
  try {
  const response = await fetch("/api/access", {
  method: "DELETE",
  credentials: "same-origin",
  cache: "no-store",
  redirect: "error",
});

if (!response.ok || response.redirected) {
  throw new Error("Unable to lock TransferHub.");
}

const result = await response.json();

if (result?.success !== true) {
  throw new Error("Unable to confirm TransferHub session revocation.");
}
    window.location.replace("/access");
  } catch {
    window.alert("Unable to lock TransferHub. Please try again.");
  } finally {
    setLocking(false);
  }
}
  return (
    <button
      type="button"
      onClick={handleLock}
      disabled={locking}
      className="rounded-lg border border-white/20 px-3 py-2 text-sm font-semibold text-white transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {locking ? "Locking..." : "Lock TransferHub"}
    </button>
  );
}