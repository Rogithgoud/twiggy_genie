export function ErrorMessage({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p role="alert" className="status bad">
      {text}
    </p>
  );
}
