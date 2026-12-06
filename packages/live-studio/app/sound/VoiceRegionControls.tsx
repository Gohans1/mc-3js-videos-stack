import { useId } from "react";

import { Field, FieldLabel } from "@/components/ui/field";

import { NumberField as NumericField } from "../components/NumberField";

const rangeNumber = (value: number) => String(Number(value.toFixed(3))).replace(/^-/, "−");

export function RegionNumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = 0.01,
  unit = "",
  disabled = false,
  hint,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  hint?: string;
}) {
  const id = useId();
  return (
    <Field className="min-w-0">
      <FieldLabel htmlFor={id} variant="compact">
        {label}
        {unit && ` · ${unit}`}
      </FieldLabel>
      <NumericField
        id={id}
        aria-describedby={`${id}-range`}
        name={`${label}${unit ? ` · ${unit}` : ""}`}
        variant="numeric"
        size="md"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onSave={(next) => onChange(next ?? value)}
      />
      <p
        id={`${id}-range`}
        className="text-reading-foreground text-xs leading-relaxed tabular-nums"
      >
        Range {rangeNumber(min)}–{rangeNumber(max)}
        {unit ? `\u00a0${unit}` : ""}
        {hint && (
          <>
            <br />
            {hint}
          </>
        )}
      </p>
    </Field>
  );
}
