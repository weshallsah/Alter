"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const links = [
  { href: "/wallet", label: "Wallet" },
  { href: "/teach", label: "Teach" },
  { href: "/activity", label: "Activity" },
];

export function Nav() {
  const pathname = usePathname();

  return (
    <header className="border-b">
      <nav aria-label="Main" className="mx-auto flex h-14 max-w-4xl items-center gap-6 px-4">
        <Link href="/" className="font-semibold">
          Alter
        </Link>
        <ul className="flex items-center gap-4 text-sm">
          {links.map((link) => {
            const active = pathname === link.href;
            return (
              <li key={link.href}>
                <Link
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "hover:text-foreground transition-colors",
                    active ? "text-foreground font-medium" : "text-muted-foreground",
                  )}
                >
                  {link.label}
                </Link>
              </li>
            );
          })}
        </ul>
        <span className="text-muted-foreground ml-auto text-xs">Hedera testnet</span>
      </nav>
    </header>
  );
}
