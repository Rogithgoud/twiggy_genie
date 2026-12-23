import { ServerStatus } from "./server-status";

export default function HomePage() {
  return (
    <main>
      <h1>Twiggy Genie</h1>
      <p>Food ordering with an AI assistant. The project is being built step by step.</p>
      <ServerStatus />
    </main>
  );
}
