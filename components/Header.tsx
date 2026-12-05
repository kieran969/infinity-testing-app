"use client";

import Link from "next/link";

export function Header({ title, back }: { title?: string; back?: string }) {
  return (
    <header className="bg-ink text-white sticky top-0 z-30">
      <div className="h-1 bg-sun" />
      <div className="flex items-center gap-3 px-3 h-14">
        {back ? (
          <Link href={back} className="tap w-11 grid place-items-center text-sun text-2xl font-bold" aria-label="Back">
            ←
          </Link>
        ) : (
          <img src="/brand/logo.png" alt="" className="h-9 w-9" />
        )}
        <div className="leading-none min-w-0">
          <div className="font-bold tracking-wide text-sm">INFINITY APP</div>
          <div className="text-[10px] tracking-[0.16em] text-sun mt-1">{title || "ELECTRICAL SOLAR"}</div>
        </div>
      </div>
    </header>
  );
}
