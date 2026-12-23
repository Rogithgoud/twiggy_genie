"use client";

import { useRouter } from "next/navigation";
import { ErrorMessage } from "../components/message";
import { ProfileFields, readProfileFields } from "../components/profile-fields";
import { api, useAction } from "../lib/api";

export default function SignUpPage() {
  const router = useRouter();
  const { busy, error, run } = useAction();

  const submit = (form: FormData) =>
    run(async () => {
      await api("/auth/signup", "POST", {
        email: form.get("email"),
        password: form.get("password"),
        profile: readProfileFields(form),
      });
      router.push("/restaurants");
    });

  return (
    <>
      <h1>Sign up</h1>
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
          <input name="password" type="password" required minLength={8} autoComplete="new-password" />
          <small>At least 8 characters.</small>
        </label>
        <ProfileFields />
        <ErrorMessage text={error} />
        <button disabled={busy}>Sign up</button>
      </form>
    </>
  );
}
