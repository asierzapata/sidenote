import { Radio, RadioGroup } from '@ui-sdk/react/radio'
import { AgentMark } from '../design-system/primitives/AgentMark/AgentMark'
import {
  AGENT_MARK_COLORS,
  AGENT_MARK_SHAPES,
  type AgentMarkColor,
  type AgentMarkShape,
} from '../design-system/primitives/AgentMark/agent-marks'
import { Group, GroupRow } from '../design-system/patterns/Group/Group'

type Props = {
  color: AgentMarkColor
  shape: AgentMarkShape
  onColorChange: (color: AgentMarkColor) => void
  onShapeChange: (shape: AgentMarkShape) => void
  onReset: () => void
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** The agent's mark: two rows of choices, a color and a shape, then a way back to the default. */
export function AgentMarkPicker({ color, shape, onColorChange, onShapeChange, onReset }: Props) {
  return (
    <Group label="Character" footnote="How this agent's mark looks everywhere.">
      <GroupRow
        title={
          <RadioGroup
            aria-label="Color"
            className="ag-pick"
            value={color}
            onValueChange={(v) => v && onColorChange(v as AgentMarkColor)}
          >
            {AGENT_MARK_COLORS.map((c) => (
              <Radio key={c} value={c} aria-label={cap(c)} className="ag-pick-option">
                <AgentMark color={c} size="md" />
              </Radio>
            ))}
          </RadioGroup>
        }
      />
      <GroupRow
        title={
          <RadioGroup
            aria-label="Shape"
            className="ag-pick"
            value={shape}
            onValueChange={(v) => v && onShapeChange(v as AgentMarkShape)}
          >
            {AGENT_MARK_SHAPES.map((s) => (
              <Radio key={s} value={s} aria-label={cap(s)} className="ag-pick-option">
                <AgentMark color={color} shape={s} size="md" />
              </Radio>
            ))}
          </RadioGroup>
        }
      />
      <GroupRow title="Reset to default" onClick={onReset} />
    </Group>
  )
}
