import Link from "next/link";
import { ServerStatus } from "./components/server-status";

export default function HomePage() {
  return (
    <>
      <h1>Twiggy Genie</h1>
      <p>
        Order food that fits your diet, allergies and budget. This is a demo: the restaurants are made up
        and nothing is really delivered.
      </p>
      <p>
        <Link href="/genie">Ask Genie</Link> or <Link href="/restaurants">look around yourself</Link>
      </p>
      <ServerStatus />
    </>
  );
}
