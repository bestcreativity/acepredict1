import { useState } from "react";

interface TeamCrestProps {
  logo: string;
  name: string;
  abbr: string;
  size?: "sm" | "md";
}

export function TeamCrest({ logo, name, abbr, size = "sm" }: TeamCrestProps) {
  const [failed, setFailed] = useState(false);
  const dim = size === "md" ? "size-9 text-[11px]" : "size-6 text-[9px]";

  if (!logo || failed) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center rounded-md border border-white/10 bg-secondary font-mono font-semibold text-muted-foreground ${dim}`}
      >
        {(abbr || name.slice(0, 3)).slice(0, 3).toUpperCase()}
      </span>
    );
  }

  return (
    <img
      src={logo}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`shrink-0 object-contain ${size === "md" ? "size-9" : "size-6"}`}
    />
  );
}
