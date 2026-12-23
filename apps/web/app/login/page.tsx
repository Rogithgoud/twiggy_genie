"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ErrorMessage } from "../components/message";
import { api, useAction } from "../lib/api";

export default function LoginPage() {
  const router = useRouter();
  const { busy, error, run } = useAction();

  const submit = (form: FormData) =>
    run(async () => {
      await api("/auth/login", "POST", { email: form.get("email"), password: form.get("password") });
      router.push("/restaurants");
    });

  return (
    <>
      <h1>Log in</h1>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit(new FormData(event.currentTarget));
        }}
      >
        <label>
          Email
          <input name="email" type="email" required autoComplete="email" />
        </label>
        <label>
          Password
          <input name="password" type="password" required autoComplete="current-password" />
        </label>
        <ErrorMessage text={error} />
        <button disabled={busy}>Log in</button>
      </form>
      <p>
        New here? <Link href="/signup">Sign up</Link>
      </p>
    </>
  );
}
