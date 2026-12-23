import type { Profile } from "../lib/types";

const CITIES = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];

/** The food and delivery fields, shared by the sign-up and profile forms. */
export function ProfileFields({ profile }: { profile?: Profile }) {
  return (
    <>
      <label>
        Diet
        <select name="diet" defaultValue={profile?.diet ?? "veg"}>
          <option value="jain">Jain</option>
          <option value="veg">Vegetarian</option>
          <option value="eggetarian">Vegetarian and egg</option>
          <option value="nonveg">Everything</option>
        </select>
      </label>
      <label>
        Allergies
        <input name="allergens" defaultValue={profile?.allergens.join(", ").replaceAll("_", " ")} placeholder="peanut, milk" />
        <small>Separate them with commas. Leave it empty if you have none.</small>
      </label>
      <label>
        City
        <select name="city" defaultValue={profile?.city ?? "Bengaluru"}>
          {CITIES.map((city) => (
            <option key={city}>{city}</option>
          ))}
        </select>
      </label>
      <label>
        Delivery address
        <input name="address" defaultValue={profile?.address ?? ""} autoComplete="street-address" maxLength={300} />
      </label>
      <label>
        Budget for one order (₹)
        <input name="budget" type="number" min={1} step={1} defaultValue={profile?.budget ?? ""} />
        <small>Optional. You are asked twice before an order goes above it.</small>
      </label>
    </>
  );
}

export function readProfileFields(form: FormData): Omit<Profile, "email"> {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  return {
    diet: text("diet"),
    allergens: text("allergens").split(",").map((word) => word.trim()).filter(Boolean),
    city: text("city"),
    address: text("address") || null,
    budget: text("budget") ? Number(text("budget")) : null,
  };
}
