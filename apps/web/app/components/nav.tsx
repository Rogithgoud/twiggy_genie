"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "../lib/api";

export function Nav() {
  const pathname = usePathname();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    api("/profile").then(() => setSignedIn(true), () => setSignedIn(false));
  }, [pathname]);

  const logOut = async () => {
    await api("/auth/logout", "POST").catch(() => {});
    window.location.href = "/login";
  };
  const link = (href: string, text: string) => (
    <Link href={href} aria-current={pathname.startsWith(href) ? "page" : undefined}>
      {text}
    </Link>
  );

  return (
    <nav aria-label="Main">
      <Link href="/" className="brand">
        Twiggy Genie
      </Link>
      {signedIn === true && (
        <>
          {link("/genie", "Genie")}
          {link("/restaurants", "Restaurants")}
          {link("/cart", "Cart")}
          {link("/orders", "Orders")}
          {link("/profile", "Profile")}
          {link("/connect", "Connect an assistant")}
          <button type="button" className="plain" onClick={logOut}>
            Log out
          </button>
        </>
      )}
      {signedIn === false && (
        <>
          {link("/login", "Log in")}
          {link("/signup", "Sign up")}
        </>
      )}
    </nav>
  );
}
