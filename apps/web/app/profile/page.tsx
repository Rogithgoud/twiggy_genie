"use client";

import { useState } from "react";
import { ErrorMessage } from "../components/message";
import { ProfileFields, readProfileFields } from "../components/profile-fields";
import { api, useAction, useLoad } from "../lib/api";
import type { Profile } from "../lib/types";

export default function ProfilePage() {
  const { data: profile, error: loadError } = useLoad<Profile>("/profile");
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);

  const submit = (form: FormData) => {
    setSaved(false);
    return run(async () => {
      await api("/profile", "PATCH", readProfileFields(form));
      setSaved(true);
    });
  };

  return (
    <>
      <h1>Profile</h1>
      <ErrorMessage text={loadError} />
      {profile && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit(new FormData(event.currentTarget));
          }}
        >
          <p className="muted">{profile.email}</p>
          <ProfileFields profile={profile} />
          <ErrorMessage text={error} />
          {saved && (
            <p role="status" className="status good">
              Saved.
            </p>
          )}
          <button disabled={busy}>Save</button>
        </form>
      )}
    </>
  );
}
