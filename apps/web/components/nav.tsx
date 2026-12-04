const links = [
  { href: "/#wallet", label: "Wallet" },
  { href: "/#teach", label: "Teach" },
  { href: "/#activity", label: "Activity" },
];

export function Nav() {
  return (
    <header className="border-b">
      <nav aria-label="Main" className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-4">
        <a href="/" className="font-semibold">
          Alter
        </a>
        <ul className="flex items-center gap-4 text-sm">
          {links.map((link) => (
            <li key={link.href}>
              <a href={link.href} className="text-muted-foreground hover:text-foreground transition-colors">
                {link.label}
              </a>
            </li>
          ))}
        </ul>
        <span className="text-muted-foreground ml-auto text-xs">Hedera testnet only · not real funds</span>
      </nav>
    </header>
  );
}
