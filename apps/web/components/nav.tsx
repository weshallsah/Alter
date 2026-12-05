const links = [
  { href: "/#habits", label: "Habits" },
  { href: "/#activity", label: "Activity" },
  { href: "/#wallet", label: "Wallet" },
];

export function Nav() {
  return (
    <header className="border-b">
      <nav aria-label="Main" className="mx-auto flex min-h-14 max-w-7xl flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2">
        <a href="/" className="font-semibold">
          Alter
        </a>
        <ul className="flex items-center gap-4 text-sm">
          {links.map((link) => (
            <li key={link.href}>
              <a href={link.href} className="text-muted-foreground hover:text-foreground transition-colors motion-reduce:transition-none">
                {link.label}
              </a>
            </li>
          ))}
        </ul>
        <span className="text-muted-foreground text-xs sm:ml-auto">Hedera testnet only · not real funds</span>
      </nav>
    </header>
  );
}
