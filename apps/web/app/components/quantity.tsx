/** Minus, the number, plus. */
export function Quantity({ name, value, max, disabled, onChange }: {
  name: string; value: number; max: number; disabled: boolean; onChange: (value: number) => void;
}) {
  return (
    <div className="quantity">
      <button type="button" disabled={disabled || value === 0} aria-label={`One less ${name}`} onClick={() => onChange(value - 1)}>
        −
      </button>
      <span>{value}</span>
      <button type="button" disabled={disabled || value >= max} aria-label={`One more ${name}`} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}
