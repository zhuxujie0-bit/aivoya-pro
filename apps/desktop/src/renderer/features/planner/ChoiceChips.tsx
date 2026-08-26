import { Check } from 'lucide-react'

export interface ChoiceChip {
  readonly value: string
  readonly label: string
  readonly recommended?: boolean
  readonly disabled?: boolean
}

export function ChoiceChips({
  choices,
  selected,
  onToggle,
}: {
  readonly choices: readonly ChoiceChip[]
  readonly selected: readonly string[]
  readonly onToggle: (value: string) => void
}) {
  return <div className="choice-chips">
    {choices.map((choice) => {
      const pressed = selected.includes(choice.value)
      return <button
        key={choice.value}
        type="button"
        disabled={choice.disabled}
        aria-pressed={pressed}
        onClick={() => onToggle(choice.value)}
      >
        {pressed && <Check size={12} className="chip-check" />}
        {choice.label}{choice.recommended && <small>推荐</small>}
      </button>
    })}
  </div>
}
