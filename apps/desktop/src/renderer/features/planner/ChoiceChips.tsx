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
    {choices.map((choice) => <button
      key={choice.value}
      type="button"
      disabled={choice.disabled}
      aria-pressed={selected.includes(choice.value)}
      onClick={() => onToggle(choice.value)}
    >
      {choice.label}{choice.recommended && <small>推荐</small>}
    </button>)}
  </div>
}
