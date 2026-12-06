"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function Header({ title, back }: { title?: string; back?: string }) {
  const pathname = usePathname();
  return (
    <header className="bg-ink text-white sticky top-[var(--offline-h,0px)] z-30">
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
        {pathname !== "/home" && pathname !== "/" && (
          <Link href="/home" className="tap ml-auto w-11 grid place-items-center text-sun text-2xl" aria-label="Home" data-testid="home-button">
            ⌂
          </Link>
        )}
      </div>
    </header>
  );
}
